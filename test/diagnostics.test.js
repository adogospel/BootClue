import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runCheck } from '../dist/check.js';
import { runCommand } from '../dist/docker-command.js';
import { parsePostgresUrl, probeTcp } from '../dist/postgres.js';
import { formatReport } from '../dist/report.js';

const endpoint = 'unix:///var/run/docker.sock';
const container = { Service: 'db', State: 'running', Health: 'healthy' };
const ok = (stdout) => ({ status: 'ok', stdout });
const codes = (report) => report.diagnostics.map(({ code }) => code);

async function fixture(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'bootclue-diagnostics-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const configPath = join(cwd, 'bootclue.config.json');
  const composeFile = join(cwd, 'compose test.yaml');
  await writeFile(composeFile, 'services: {}\n');
  await writeFile(configPath, JSON.stringify({
    version: 1, postgres: { composeFile: 'compose test.yaml', service: 'db' },
  }));

  async function check({
    url = 'postgresql://localhost:5433/db',
    env = {},
    context = ok(JSON.stringify(endpoint)),
    ps = ok(JSON.stringify([container])),
    port = ok('0.0.0.0:5433\n[::]:5433\n'),
    tcp = 'connected',
    steps = [],
    strict = false,
  } = {}) {
    const commands = [];
    const probes = [];
    let clock = 0;
    const processEnv = { DATABASE_URL: url, ...env };
    if (processEnv.DATABASE_URL === undefined) delete processEnv.DATABASE_URL;
    const report = await runCheck(configPath, processEnv, strict, {
      docker: async (args, options) => {
        const index = commands.length;
        commands.push({ args, ...options });
        clock += steps[index] ?? 0;
        if (args[0] === 'context') return context;
        return args[5] === 'ps' ? ps : port;
      },
      tcp: async (target, timeout) => {
        probes.push({ ...target, timeout });
        return tcp;
      },
      now: () => clock,
    });
    return { report, commands, probes };
  }
  return { check, cwd, composeFile };
}

test('a running service and matching port produce a one-line success', async (t) => {
  const { check, cwd, composeFile } = await fixture(t);
  const { report, commands, probes } = await check();
  assert.equal(report.status, 'pass');
  assert.deepEqual(report.checks, { environment: 'pass', compose: 'pass', postgresTcp: 'pass' });
  assert.equal(report.skippedReasons, undefined);
  assert.equal(formatReport(report), 'BootClue checks passed.');
  assert.deepEqual(commands[0].args, ['context', 'inspect', '--format', '{{json .Endpoints.docker.Host}}']);
  assert.deepEqual(commands[1].args, ['--host', endpoint, 'compose', '-f', composeFile, 'ps', '--all', '--format', 'json', 'db']);
  assert.deepEqual(commands[2].args, ['--host', endpoint, 'compose', '-f', composeFile, 'port', 'db', '5432']);
  assert.ok(commands.every((command) => command.cwd === cwd && command.timeoutMs === 2000));
  assert.deepEqual(probes, [{ host: 'localhost', port: 5433, timeout: 1000 }]);
});

test('Compose confirms a port mismatch and reports the real URL source', async (t) => {
  const { check, cwd } = await fixture(t);
  await writeFile(join(cwd, '.env'), 'DATABASE_URL=postgres://name:file-secret@localhost/db?key=query-secret\n');
  const { report, probes } = await check({ env: { DATABASE_URL: undefined }, ps: ok(JSON.stringify(container)) });
  assert.equal(report.exitCode, 1);
  assert.deepEqual(codes(report), ['POSTGRES_PORT_MISMATCH']);
  assert.equal(report.diagnostics[0].source, '.env');
  assert.match(report.diagnostics[0].message, /DATABASE_URL uses host port 5432, but db publishes port 5433/);
  assert.deepEqual(probes, []);
  assert.match(report.skippedReasons.postgresTcp, /mismatch/);
  assert.doesNotMatch(formatReport(report) + JSON.stringify(report), /file-secret|query-secret|postgres:\/\//);
});

test('successful empty output and stopped containers block development and skip TCP', async (t) => {
  const { check } = await fixture(t);
  for (const stdout of ['', '[]', JSON.stringify([{ ...container, State: 'exited' }]), JSON.stringify([{ ...container, State: 'created' }])]) {
    const { report, commands, probes } = await check({ ps: ok(stdout) });
    assert.equal(report.exitCode, 1);
    assert.deepEqual(codes(report), ['COMPOSE_SERVICE_NOT_RUNNING']);
    assert.match(report.diagnostics[0].hint, /docker compose -f "\.\/compose test.yaml" up -d db/);
    assert.match(report.skippedReasons.postgresTcp, /stopped or absent/);
    assert.equal(commands.length, 2);
    assert.deepEqual(probes, []);
  }
});

test('Compose unavailable still permits TCP and preserves uncertainty', async (t) => {
  const { check } = await fixture(t);
  for (const ps of [{ status: 'timeout' }, { status: 'unavailable' }, ok('docker-output-secret'), ok('{"Service":"another","State":"running"}')]) {
    const { report, probes } = await check({ ps });
    assert.equal(report.status, 'warn');
    assert.deepEqual(codes(report), ['COMPOSE_UNAVAILABLE']);
    assert.equal(report.checks.postgresTcp, 'pass');
    assert.equal(probes.length, 1);
    assert.doesNotMatch(JSON.stringify(report) + formatReport(report), /docker-output-secret|another/);
  }
  const { report } = await check({ ps: { status: 'unavailable' }, tcp: 'refused' });
  assert.deepEqual(codes(report), ['COMPOSE_UNAVAILABLE', 'POSTGRES_TCP_UNREACHABLE']);
  assert.equal(report.exitCode, 1);
  assert.match(report.diagnostics[1].message, /was refused/);
});

test('remote and indeterminate Docker metadata never triggers daemon commands', async (t) => {
  const { check } = await fixture(t);
  for (const context of [ok('"ssh://user:docker-secret@remote.example"'), ok('"npipe:////remote/pipe/engine"'), ok('unrecognized'), { status: 'timeout' }]) {
    const { report, commands, probes } = await check({ context });
    assert.equal(commands.length, 1);
    assert.equal(commands[0].args[0], 'context');
    assert.equal(probes.length, 1);
    assert.equal(report.checks.compose, 'skipped');
    assert.ok(report.skippedReasons.compose);
    assert.doesNotMatch(JSON.stringify(report), /docker-secret|remote\.example/);
  }

  const hostOnly = await check({ env: { DOCKER_HOST: 'tcp://localhost:2375' } });
  assert.deepEqual(hostOnly.commands[0].args.slice(0, 2), ['--host', 'tcp://127.0.0.1:2375']);
  assert.equal(hostOnly.commands[0].env.DOCKER_HOST, undefined);
  assert.deepEqual((await check({ env: { DOCKER_HOST: 'ssh://remote.example' } })).commands, []);
  const override = await check({
    env: { DOCKER_HOST: 'ssh://remote.example', DOCKER_CONTEXT: 'desktop-linux' },
    context: ok('"npipe:////./pipe/docker_engine"'),
  });
  assert.equal(override.commands[0].env.DOCKER_CONTEXT, 'desktop-linux');
  assert.deepEqual(override.commands[1].args.slice(0, 2), ['--host', 'npipe:////./pipe/docker_engine']);
  assert.equal(override.commands[1].env.DOCKER_CONTEXT, undefined);
});

test('confirmed starting suppresses refused and timed-out TCP errors, including in strict mode', async (t) => {
  const { check } = await fixture(t);
  for (const [state, health] of [['running', 'starting'], ['restarting', '']]) {
    for (const [tcp, strict] of [['refused', false], ['timeout', true]]) {
      const { report, commands, probes } = await check({ ps: ok(JSON.stringify({ ...container, State: state, Health: health })), tcp, strict });
      assert.equal(report.exitCode, strict ? 1 : 0);
      assert.deepEqual(codes(report), ['COMPOSE_SERVICE_STARTING']);
      assert.equal(report.diagnostics[0].severity, 'warning');
      assert.equal(report.checks.postgresTcp, 'warn');
      assert.equal(commands.length, 2);
      assert.equal(probes.length, 1);
    }
  }
});

test('IPv6 and multi-line port output only use compatible bindings', async (t) => {
  const { check } = await fixture(t);
  const v6 = await check({ url: 'postgres://[::1]:5433/db', port: ok('127.0.0.1:5435\r\n::1:5433\r\n[0:0:0:0:0:0:0:1]:5433') });
  assert.equal(v6.report.status, 'pass');
  assert.equal(v6.probes[0].host, '::1');

  for (const stdout of ['127.0.0.1:5433\n[::]:5434', '192.0.2.1:5433', '[fe80::1%eth0]:5433', '127.0.0.1:5433\ninvalid', '']) {
    const { report, probes } = await check({ port: ok(stdout) });
    assert.equal(report.exitCode, 0);
    assert.deepEqual(codes(report), ['COMPOSE_MAPPING_UNKNOWN']);
    assert.equal(probes.length, 1);
  }
  const wrongFamily = await check({ url: 'postgres://127.0.0.1:5433/db', port: ok('[::1]:5434') });
  assert.deepEqual(codes(wrongFamily.report), ['COMPOSE_MAPPING_UNKNOWN']);
});

test('multiple replicas in NDJSON never produce a definitive port mismatch', async (t) => {
  const { check } = await fixture(t);
  const line = JSON.stringify(container);
  const { report, commands, probes } = await check({ ps: ok(`${line}\n${line}\n`) });
  assert.deepEqual(codes(report), ['COMPOSE_MAPPING_UNKNOWN']);
  assert.equal(commands.length, 2);
  assert.equal(probes.length, 1);
});

test('Compose publishers expose ambiguity when the port command reports only its first binding', async (t) => {
  const { check } = await fixture(t);
  const publishers = [
    { URL: '127.0.0.1', TargetPort: 5432, PublishedPort: 5434, Protocol: 'tcp' },
    { URL: '::', TargetPort: 5432, PublishedPort: 5433, Protocol: 'tcp' },
  ];
  const ps = ok(JSON.stringify([{ ...container, Publishers: publishers }]));
  const port = ok('127.0.0.1:5434');
  const ambiguous = await check({ ps, port });
  assert.deepEqual(codes(ambiguous.report), ['COMPOSE_MAPPING_UNKNOWN']);
  const ipv6 = await check({ url: 'postgres://[::1]:5433/db', ps, port });
  assert.equal(ipv6.report.status, 'pass');
  const contradictory = await check({ ps, port: ok('127.0.0.1:5435') });
  assert.deepEqual(codes(contradictory.report), ['COMPOSE_MAPPING_UNKNOWN']);
});

test('invalid, missing and external URLs skip TCP but leave Compose checks available', async (t) => {
  const { check } = await fixture(t);
  for (const [url, code, exitCode] of [
    ['', 'ENV_MISSING', 1],
    ['not-a-url-secret', 'POSTGRES_URL_INVALID', 1],
    ['https://localhost/db', 'POSTGRES_URL_INVALID', 1],
    ['postgres:///missing-host', 'POSTGRES_URL_INVALID', 1],
    ['postgres://localhost:0/db', 'POSTGRES_URL_INVALID', 1],
    ['postgres://user:pass-secret@remote.example/db', 'POSTGRES_TARGET_UNSUPPORTED', 0],
  ]) {
    const { report, commands, probes } = await check({ url });
    assert.deepEqual(codes(report), [code]);
    assert.equal(report.exitCode, exitCode);
    assert.equal(report.checks.compose, 'pass');
    assert.equal(report.checks.postgresTcp, 'skipped');
    assert.equal(commands.length, 3);
    assert.deepEqual(probes, []);
    assert.doesNotMatch(JSON.stringify(report), /not-a-url-secret|pass-secret|remote\.example/);
  }
  assert.deepEqual(parsePostgresUrl('postgresql://LOCALHOST/db'), { host: 'localhost', port: 5432 });
});

test('diagnostic time budget limits commands and TCP, and explains an expired budget', async (t) => {
  const { check } = await fixture(t);
  const nearDeadline = await check({ steps: [1950, 1950, 1950] });
  assert.equal(nearDeadline.probes[0].timeout, 150);
  const expired = await check({ steps: [2000, 2000, 2000], port: { status: 'timeout' } });
  assert.equal(expired.report.exitCode, 0);
  assert.deepEqual(codes(expired.report), ['COMPOSE_UNAVAILABLE']);
  assert.deepEqual(expired.probes, []);
  assert.match(expired.report.skippedReasons.postgresTcp, /time budget expired/);
});

test('TCP timeout outside startup is a blocking observation', async (t) => {
  const { check } = await fixture(t);
  const { report } = await check({ tcp: 'timeout' });
  assert.equal(report.exitCode, 1);
  assert.deepEqual(codes(report), ['POSTGRES_TCP_UNREACHABLE']);
  assert.match(report.diagnostics[0].message, /timed out/);
});

test('child process time and output are bounded and stderr is excluded', async () => {
  const run = (script, timeoutMs = 3000) => runCommand(process.execPath, ['-e', script], {
    cwd: process.cwd(), env: process.env, timeoutMs,
  });
  assert.deepEqual(await run("process.stderr.write('stderr-secret'); process.stdout.write('ok')"), ok('ok'));
  assert.deepEqual(await run("process.stderr.write('stderr-secret'); process.exitCode = 1"), { status: 'unavailable' });
  assert.deepEqual(await run("process.stderr.write('stderr-secret'.repeat(30000))"), { status: 'output-limit' });
  assert.deepEqual(await run('setInterval(() => {}, 1000)', 100), { status: 'timeout' });
});

test('the TCP adapter reaches the IPv4 loopback through localhost', async (t) => {
  const server = createServer((socket) => socket.end());
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  assert.equal(await probeTcp({ host: 'localhost', port }, 1000), 'connected');
});
