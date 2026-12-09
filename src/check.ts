import { basename } from 'node:path';
import { performance } from 'node:perf_hooks';
import { findPublishedPort, inspectCompose } from './compose.js';
import { ConfigError, loadConfig } from './config.js';
import type { Config } from './config.js';
import { runDocker } from './docker-command.js';
import type { DockerRunner } from './docker-command.js';
import { checkEnvironment } from './environment.js';
import { parsePostgresUrl, probeTcp } from './postgres.js';
import type { PostgresTarget, TcpProbe } from './postgres.js';
import { createReport } from './report.js';
import type { CheckStatus, Diagnostic, Report } from './report.js';

type ComposeObservation = Awaited<ReturnType<typeof inspectCompose>>;

interface CheckDependencies {
  docker?: DockerRunner;
  tcp?: TcpProbe;
  now?: () => number;
}

interface CheckOutcome {
  status: CheckStatus;
  diagnostic?: Diagnostic;
  skippedReason?: string;
}

const totalBudgetMs = 6000;
const tcpBudgetMs = 1000;

export async function runCheck(
  configPath: string,
  processEnv: NodeJS.ProcessEnv,
  strict: boolean,
  { docker = runDocker, tcp = probeTcp, now = () => performance.now() }: CheckDependencies = {},
): Promise<Report> {
  try {
    const config = await loadConfig(configPath);
    const { diagnostics, postgresUrl } = await checkEnvironment(config, processEnv);
    const target = postgresUrl && parsePostgresUrl(postgresUrl.value.trim());
    const name = config.postgres.urlEnv;
    if (target === 'invalid') {
      diagnostics.push({
        code: 'POSTGRES_URL_INVALID',
        severity: 'error',
        message: `${name} is not a valid PostgreSQL URL.`,
        hint: `Set ${name} to a postgres:// or postgresql:// URL with a hostname and a valid port.`,
        source: postgresUrl?.source,
      });
    } else if (target === 'unsupported') {
      diagnostics.push({
        code: 'POSTGRES_TARGET_UNSUPPORTED',
        severity: 'warning',
        message: `${name} points outside the supported loopback addresses.`,
        hint: `Use localhost, 127.0.0.1 or ::1 in ${name} for a database on this machine.`,
        source: postgresUrl?.source,
      });
    }
    const environment = diagnostics.some(({ severity }) => severity === 'error') ? 'fail' : diagnostics.length ? 'warn' : 'pass';

    const deadline = now() + totalBudgetMs;
    const remainingMs = () => Math.max(0, Math.floor(deadline - now()));
    const observation = await inspectCompose(config.postgres, processEnv, docker, remainingMs);
    const localTarget = typeof target === 'object' ? target : undefined;
    const compose = diagnoseCompose(config.postgres, observation, localTarget, postgresUrl?.source);
    if (compose.diagnostic) diagnostics.push(compose.diagnostic);

    const tcpCheck = await diagnoseTcp(name, target, observation, compose, tcp, remainingMs, postgresUrl?.source);
    if (tcpCheck.diagnostic) diagnostics.push(tcpCheck.diagnostic);
    const skippedReasons: NonNullable<Report['skippedReasons']> = {};
    if (compose.skippedReason) skippedReasons.compose = compose.skippedReason;
    if (tcpCheck.skippedReason) skippedReasons.postgresTcp = tcpCheck.skippedReason;
    return createReport({ environment, compose: compose.status, postgresTcp: tcpCheck.status },
      diagnostics, strict, Object.keys(skippedReasons).length ? skippedReasons : undefined);
  } catch (error) {
    const invalidConfig = error instanceof ConfigError;
    const diagnostic: Diagnostic = invalidConfig ? {
      code: 'CONFIG_INVALID',
      severity: 'error',
      message: error.message,
      hint: 'Check bootclue.config.json (or the file selected with --config) and the files it references.',
    } : {
      code: 'INTERNAL_ERROR',
      severity: 'error',
      message: 'BootClue encountered an unexpected error.',
      hint: 'Retry the check and report the error code if it persists.',
    };

    const reason = invalidConfig ? 'the configuration or an input file is invalid' : 'an internal error interrupted the check';
    return createReport({ environment: 'skipped', compose: 'skipped', postgresTcp: 'skipped' }, [diagnostic], strict, {
      environment: reason, compose: reason, postgresTcp: reason,
    });
  }
}

function diagnoseCompose(
  { service, composeFile, urlEnv }: Config['postgres'],
  observation: ComposeObservation,
  target: PostgresTarget | undefined,
  source: string | undefined,
): CheckOutcome {
  switch (observation.state) {
    case 'unavailable':
    case 'skipped':
      return {
        status: observation.state === 'skipped' ? 'skipped' : 'warn',
        skippedReason: observation.state === 'skipped' ? observation.reason : undefined,
        diagnostic: {
          code: 'COMPOSE_UNAVAILABLE',
          severity: 'warning',
          message: `Could not verify Compose service ${service} because ${observation.reason}.`,
          hint: 'Check that Docker Compose v2 is available and the active Docker endpoint is local.',
        },
      };
    case 'starting':
      return {
        status: 'warn',
        diagnostic: {
          code: 'COMPOSE_SERVICE_STARTING',
          severity: 'warning',
          message: `Compose service ${service} is starting or changing state.`,
          hint: `Wait for ${service} to finish starting, then rerun bootclue check.`,
        },
      };
    case 'stopped': {
      const file = basename(composeFile);
      const safeName = /^[A-Za-z0-9._ -]+$/.test(file);
      const argument = safeName ? `"./${file}"` : 'FILE';
      return {
        status: 'fail',
        diagnostic: {
          code: 'COMPOSE_SERVICE_NOT_RUNNING',
          severity: 'error',
          message: `Compose service ${service} is stopped or has no container.`,
          hint: `From the Compose file's directory run docker compose -f ${argument} up -d ${service}.` +
            (safeName ? '' : ' Replace FILE with the file configured in postgres.composeFile.'),
        },
      };
    }
    case 'mapping-unknown':
      return unknownMapping(service, observation.reason);
    case 'running': {
      const port = findPublishedPort(observation.bindings, target?.host ?? 'localhost');
      if (port === undefined) return unknownMapping(service, 'no single compatible loopback port was found');
      if (!target || port === target.port) return { status: 'pass' };
      return {
        status: 'fail',
        diagnostic: {
          code: 'POSTGRES_PORT_MISMATCH',
          severity: 'error',
          message: `${urlEnv} uses host port ${target.port}, but ${service} publishes port ${port}.`,
          hint: `Set the host port in ${urlEnv} to ${port}.`,
          source,
        },
      };
    }
  }
}

function unknownMapping(service: string, reason: string): CheckOutcome {
  return {
    status: 'warn',
    diagnostic: {
      code: 'COMPOSE_MAPPING_UNKNOWN',
      severity: 'warning',
      message: `Could not verify a single published port for ${service} because ${reason}.`,
      hint: `Check the replica count and loopback port publication for ${service} in the Compose project.`,
    },
  };
}

async function diagnoseTcp(
  name: string,
  target: ReturnType<typeof parsePostgresUrl> | undefined,
  observation: ComposeObservation,
  compose: CheckOutcome,
  probe: TcpProbe,
  remainingMs: () => number,
  source: string | undefined,
): Promise<CheckOutcome> {
  if (!target) return { status: 'skipped', skippedReason: `${name} is missing or empty` };
  if (target === 'invalid') return { status: 'skipped', skippedReason: `${name} is invalid` };
  if (target === 'unsupported') return { status: 'skipped', skippedReason: `${name} does not specify a loopback address` };
  if (compose.status === 'fail') {
    const reason = observation.state === 'stopped' ? 'the Compose service is stopped or absent' : 'Compose confirmed a host port mismatch';
    return { status: 'skipped', skippedReason: reason };
  }
  const timeoutMs = Math.min(remainingMs(), tcpBudgetMs);
  if (timeoutMs <= 0) return { status: 'skipped', skippedReason: 'the diagnostic time budget expired before the TCP probe' };
  const outcome = await probe(target, timeoutMs);
  if (outcome === 'connected') return { status: 'pass' };
  if (observation.state === 'starting' && (outcome === 'refused' || outcome === 'timeout')) return { status: 'warn' };
  const reason = { refused: 'was refused', timeout: 'timed out', unreachable: 'could not be opened' }[outcome];
  return {
    status: 'fail',
    diagnostic: {
      code: 'POSTGRES_TCP_UNREACHABLE',
      severity: 'error',
      message: `The TCP connection to ${target.host} on port ${target.port} from ${name} ${reason}.`,
      hint: `Check that PostgreSQL is listening and that ${name} uses the published host port, then rerun bootclue check.`,
      source,
    },
  };
}
