import { isIP } from 'node:net';
import { dirname } from 'node:path';
import type { Config } from './config.js';
import type { CommandResult, DockerRunner } from './docker-command.js';
import type { LoopbackHost } from './postgres.js';

type ComposeResult =
  | { state: 'skipped' | 'unavailable' | 'mapping-unknown'; reason: string }
  | { state: 'stopped' | 'starting' }
  | { state: 'running'; bindings: Binding[] };

interface Binding {
  family: 4 | 6;
  address: string;
  loopback: boolean;
  port: number;
}

interface Container {
  state: string;
  health: string;
  publishers: unknown;
}

const maxCommandMs = 2000;
const endpointFormat = '{{json .Endpoints.docker.Host}}';

export async function inspectCompose(
  postgres: Config['postgres'],
  env: NodeJS.ProcessEnv,
  runner: DockerRunner,
  remainingMs: () => number,
): Promise<ComposeResult> {
  const cwd = dirname(postgres.composeFile);
  const command = (args: string[], commandEnv = env): Promise<CommandResult> => {
    const timeoutMs = Math.min(remainingMs(), maxCommandMs);
    return timeoutMs > 0 ? runner(args, { cwd, env: commandEnv, timeoutMs }) : Promise.resolve({ status: 'timeout' });
  };

  let endpoint: unknown = env.DOCKER_HOST;
  if (env.DOCKER_CONTEXT || !endpoint) {
    const metadata = await command(['context', 'inspect', '--format', endpointFormat]);
    if (metadata.status !== 'ok') {
      return { state: 'skipped', reason: commandFailure(metadata.status, 'Docker context inspection') };
    }
    try {
      endpoint = JSON.parse(metadata.stdout);
    } catch {
      return { state: 'skipped', reason: 'Docker context inspection returned an unrecognized endpoint' };
    }
  }

  const localEndpoint = localDockerEndpoint(endpoint);
  if (!localEndpoint) {
    return { state: 'skipped', reason: 'the effective Docker endpoint is remote or could not be verified as local' };
  }

  // Pin the endpoint inspected above. Compose still receives the rest of its process environment.
  const composeEnv = Object.fromEntries(Object.entries(env).filter(([key]) => !['DOCKER_HOST', 'DOCKER_CONTEXT'].includes(key.toUpperCase())));
  const compose = (args: string[]) => command(['--host', localEndpoint, 'compose', '-f', postgres.composeFile, ...args], composeEnv);
  const ps = await compose(['ps', '--all', '--format', 'json', postgres.service]);
  if (ps.status !== 'ok') return { state: 'unavailable', reason: commandFailure(ps.status, 'Docker Compose ps') };

  const containers = readContainers(ps.stdout, postgres.service);
  if (!containers) return { state: 'unavailable', reason: 'Docker Compose ps returned unrecognized output' };
  if (containers.length > 1) return { state: 'mapping-unknown', reason: 'multiple containers were returned for the service' };
  if (containers.length === 0) return { state: 'stopped' };

  const [{ state, health, publishers }] = containers;
  if (['created', 'exited', 'dead'].includes(state)) return { state: 'stopped' };
  if (['starting', 'restarting', 'removing'].includes(state) || (state === 'running' && health === 'starting')) {
    return { state: 'starting' };
  }
  if (state !== 'running') return { state: 'unavailable', reason: 'the service state could not be established' };

  const mapping = await compose(['port', postgres.service, String(postgres.containerPort)]);
  if (mapping.status !== 'ok') {
    return {
      state: mapping.status === 'unavailable' ? 'mapping-unknown' : 'unavailable',
      reason: commandFailure(mapping.status, 'Docker Compose port'),
    };
  }
  const bindings = readBindings(mapping.stdout);
  if (!bindings?.length) {
    return { state: 'mapping-unknown', reason: 'Docker Compose port returned no usable publication information' };
  }
  if (publishers === undefined) return { state: 'running', bindings };

  // Some Compose versions show only one binding in `port`. Cross-check it against the full list from `ps`.
  const published = readPublishers(publishers, postgres.containerPort);
  if (!published || !bindings.every((binding) => published.some(({ address, port }) => address === binding.address && port === binding.port))) {
    return { state: 'mapping-unknown', reason: 'Docker Compose ps and port did not establish consistent publications' };
  }
  return { state: 'running', bindings: published };
}

function commandFailure(status: Exclude<CommandResult['status'], 'ok'>, label: string): string {
  switch (status) {
    case 'timeout': return `${label} timed out`;
    case 'output-limit': return `${label} exceeded its output limit`;
    case 'unavailable': return `${label} was unavailable or returned an error`;
  }
}

function localDockerEndpoint(endpoint: unknown): string | undefined {
  if (typeof endpoint !== 'string' || endpoint.includes('\0')) return;
  if (/^unix:\/\/\/[^/\\\s][^\r\n]*$/.test(endpoint)) return endpoint;
  if (/^npipe:\/\/\/\/\.\/pipe\/[a-z0-9._-]+$/i.test(endpoint)) return endpoint;

  const tcp = /^tcp:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?$/i.exec(endpoint);
  if (!tcp || (tcp[2] && !validPort(Number(tcp[2])))) return;
  // Avoid name resolution for daemon endpoints as well as for the PostgreSQL probe.
  const host = tcp[1].toLowerCase() === 'localhost' ? '127.0.0.1' : tcp[1];
  return `tcp://${host}${tcp[2] ? `:${tcp[2]}` : ''}`;
}

function readContainers(output: string, service: string): Container[] | undefined {
  const trimmed = output.trim();
  if (!trimmed) return [];
  try {
    const parsed: unknown[] = trimmed.startsWith('[') ? JSON.parse(trimmed) : trimmed.split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line));
    const containers: Container[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || !('Service' in item) || item.Service !== service ||
          !('State' in item) || typeof item.State !== 'string' ||
          ('Health' in item && typeof item.Health !== 'string' && item.Health !== null)) return;
      containers.push({
        state: item.State.toLowerCase(),
        health: 'Health' in item && typeof item.Health === 'string' ? item.Health.toLowerCase() : '',
        publishers: 'Publishers' in item ? item.Publishers : undefined,
      });
    }
    return containers;
  } catch {
    return undefined;
  }
}

function readBindings(output: string): Binding[] | undefined {
  const trimmed = output.trim();
  if (!trimmed) return [];
  const bindings: Binding[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const match = /^(?:\[([^\]]+)\]|([^\s]+)):(\d{1,5})$/.exec(line.trim());
    if (!match) return;
    const binding = readBinding(match[1] ?? match[2], Number(match[3]));
    if (!binding) return;
    bindings.push(binding);
  }
  return bindings;
}

function readPublishers(publishers: unknown, containerPort: number): Binding[] | undefined {
  if (!Array.isArray(publishers)) return;
  const bindings: Binding[] = [];
  for (const entry of publishers) {
    if (!entry || typeof entry !== 'object' || !Number.isInteger(entry.TargetPort) || typeof entry.Protocol !== 'string') return;
    if (entry.TargetPort !== containerPort || entry.Protocol !== 'tcp' || entry.PublishedPort === 0) continue;
    if (typeof entry.URL !== 'string' || typeof entry.PublishedPort !== 'number') return;
    const host = entry.URL.startsWith('[') && entry.URL.endsWith(']') ? entry.URL.slice(1, -1) : entry.URL;
    const binding = readBinding(host, entry.PublishedPort);
    if (!binding) return;
    bindings.push(binding);
  }
  return bindings;
}

function readBinding(host: string, port: number): Binding | undefined {
  const family = isIP(host);
  if (!validPort(port) || host.includes('%') || (family !== 4 && family !== 6)) return;
  const address = family === 6 ? new URL(`http://[${host}]`).hostname : host;
  const loopback = ['0.0.0.0', '127.0.0.1', '[::]', '[::1]'].includes(address);
  return { address, family, loopback, port };
}

function validPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

export function findPublishedPort(bindings: Binding[], host: LoopbackHost): number | undefined {
  const family = host === '127.0.0.1' ? 4 : host === '::1' ? 6 : undefined;
  const ports = new Set(bindings
    .filter((binding) => binding.loopback && (family === undefined || binding.family === family))
    .map((binding) => binding.port));
  if (ports.size === 1) return ports.values().next().value;
}
