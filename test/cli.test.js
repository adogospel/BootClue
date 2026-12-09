import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runCheck } from '../dist/check.js';
import { createReport } from '../dist/report.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const baseConfig = { version: 1, postgres: { composeFile: 'compose.yaml', service: 'db' } };

async function fixture(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'bootclue-test-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const write = (path, contents) => writeFile(join(cwd, path), contents);
  const config = (value, path = 'bootclue.config.json') => write(path, JSON.stringify(value));
  await write('compose.yaml', 'services: {}\n');
  await config(baseConfig);

  function run(args, overrides = {}) {
    const env = { ...process.env };
    for (const name of Object.keys(env)) {
      if (['DATABASE_URL', 'TOKEN', 'CUSTOM_URL', 'MULTILINE', 'DOCKER_CONTEXT', 'DOCKER_HOST'].includes(name.toUpperCase())) delete env[name];
    }
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd,
      env: { ...env, DOCKER_HOST: 'ssh://remote.example', ...overrides },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.ifError(result.error);
    return result;
  }

  return { cwd, write, config, run };
}

function readReport(result, exitCode) {
  assert.equal(result.status, exitCode, result.stderr);
  assert.equal(result.stderr, '');
  const report = JSON.parse(result.stdout);
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.exitCode, exitCode);
  return report;
}

test('help and version use stdout and succeed without a configuration', async (t) => {
  const { cwd, run } = await fixture(t);
  await rm(join(cwd, 'bootclue.config.json'));
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.equal(help.stderr, '');
  assert.match(help.stdout, /bootclue check \[--config <path>\] \[--json\] \[--strict\]/);
  const version = run(['--version']);
  assert.equal(version.status, 0);
  assert.equal(version.stderr, '');
  assert.equal(version.stdout.trim(), '0.1.0');
});

test('invalid usage writes only to stderr and does not echo arguments', async (t) => {
  const { run } = await fixture(t);
  for (const args of [[], ['bad-command'], ['check', '--secret-argument', '--json'], ['check', '--config'], ['check', '--config', '--json'], ['check', 'bad-argument']]) {
    const result = run(args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /--help/);
    assert.doesNotMatch(result.stderr, /secret-argument|bad-command|bad-argument/);
  }
});

test('an unsupported target skips both external checks and strict mode preserves warnings', async (t) => {
  const { run } = await fixture(t);
  const env = { DATABASE_URL: 'postgresql://user:url-secret@remote.example/db?token=query-secret' };
  const result = run(['check'], env);
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /Skipped checks.*Docker Compose.*PostgreSQL TCP/);
  assert.doesNotMatch(result.stdout, /url-secret|query-secret|remote\.example/);

  const json = run(['check', '--json', '--strict'], env);
  const report = readReport(json, 1);
  assert.deepEqual(report.checks, { environment: 'warn', compose: 'skipped', postgresTcp: 'skipped' });
  assert.equal(report.status, 'fail');
  assert.deepEqual(report.diagnostics.map(({ severity }) => severity), ['warning', 'warning']);
  assert.match(report.skippedReasons.compose, /remote/);
  assert.match(report.skippedReasons.postgresTcp, /loopback/);
  assert.doesNotMatch(json.stdout, /url-secret|query-secret|remote\.example/);
});

test('dotenv syntax and custom file paths work from the configuration directory', async (t) => {
  const { cwd, config, run, write } = await fixture(t);
  await mkdir(join(cwd, 'custom config'));
  await config({
    ...baseConfig,
    envFile: 'local.env',
    requiredEnv: ['TOKEN', 'MULTILINE'],
    postgres: { ...baseConfig.postgres, urlEnv: 'CUSTOM_URL', containerPort: 65535, service: 'db.prod_v1-primary' },
  }, 'custom config/setup.json');
  await write('custom config/compose.yaml', 'services: {}\n');
  await write('custom config/local.env', '\uFEFFexport TOKEN = "#file-secret" # comment\r\nMULTILINE="line1\r\nline2"\r\nCUSTOM_URL=postgres://remote.example/db\r\n');

  const result = run(['check', '--config', join('custom config', 'setup.json'), '--json']);
  const report = readReport(result, 0);
  assert.deepEqual(report.diagnostics.map(({ code }) => code), ['POSTGRES_TARGET_UNSUPPORTED', 'COMPOSE_UNAVAILABLE']);
  assert.doesNotMatch(result.stdout, /file-secret|line1|postgres:\/\//);
});

test('process values win even when empty, and required variables are reported once', async (t) => {
  const { config, run, write } = await fixture(t);
  await config({ ...baseConfig, requiredEnv: ['TOKEN', 'DATABASE_URL', 'TOKEN'] });
  await write('.env', 'DATABASE_URL=postgres://user:file-secret@remote.example/db\nTOKEN="   "\n');
  const env = { DATABASE_URL: '' };
  const result = run(['check', '--json'], env);
  const report = readReport(result, 1);
  assert.equal(report.status, 'fail');
  assert.equal(report.checks.environment, 'fail');
  assert.deepEqual(report.diagnostics.map(({ code, message, source }) => [code, message, source]), [
    ['ENV_MISSING', 'TOKEN is missing or empty.', '.env'],
    ['ENV_MISSING', 'DATABASE_URL is missing or empty.', 'process environment'],
    ['COMPOSE_UNAVAILABLE', 'Could not verify Compose service db because the effective Docker endpoint is remote or could not be verified as local.', undefined],
  ]);

  const plain = run(['check'], env);
  assert.equal(plain.status, 1);
  assert.equal(plain.stderr, '');
  assert.match(plain.stdout, /ERROR ENV_MISSING.*DATABASE_URL/);
  assert.doesNotMatch(result.stdout + plain.stdout, /file-secret|postgres:\/\//);
  assert.equal(readReport(run(['check', '--json'], { TOKEN: 'shell-secret' }), 0).status, 'warn');
});

test('configuration and input file errors produce a single redacted JSON report', async (t) => {
  const { cwd, config, run, write } = await fixture(t);

  function assertInvalid(message) {
    const result = run(['check', '--json']);
    const report = readReport(result, 2);
    assert.equal(report.status, 'error');
    assert.deepEqual(report.checks, { environment: 'skipped', compose: 'skipped', postgresTcp: 'skipped' });
    assert.match(report.skippedReasons.environment, /invalid/i);
    assert.equal(report.diagnostics[0].code, 'CONFIG_INVALID');
    assert.match(report.diagnostics[0].message, message);
    assert.doesNotMatch(result.stdout, /config-secret/);
  }

  await rm(join(cwd, 'bootclue.config.json'));
  assertInvalid(/Cannot read/);
  await write('bootclue.config.json', '{ "config-secret"');
  assertInvalid(/valid JSON/);

  const invalid = [
    [null, /must be an object/],
    [{ ...baseConfig, version: 2 }, /version/],
    [{ ...baseConfig, 'config-secret': true }, /unknown field/],
    [{ ...baseConfig, envFile: ' ' }, /envFile/],
    [{ ...baseConfig, requiredEnv: ['7INVALID'] }, /requiredEnv/],
    [{ version: 1 }, /postgres/],
    ...[
      [{ extra: 'config-secret' }, /unknown field/],
      [{ urlEnv: 'INVALID=NAME' }, /urlEnv/],
      [{ composeFile: '' }, /composeFile/],
      [{ composeFile: 'missing-config-secret.yaml' }, /composeFile/],
      [{ service: '-db' }, /service/],
      [{ containerPort: 0 }, /containerPort/],
      [{ containerPort: 65536 }, /containerPort/],
      [{ containerPort: 5432.5 }, /containerPort/],
    ].map(([postgres, message]) => [{ ...baseConfig, postgres: { ...baseConfig.postgres, ...postgres } }, message]),
  ];
  for (const [value, message] of invalid) {
    await config(value);
    assertInvalid(message);
  }

  await config(baseConfig);
  await mkdir(join(cwd, '.env'));
  assertInvalid(/envFile/);
});

test('strict mode preserves warning severity and returns exit code 1', () => {
  const diagnostics = [{ code: 'COMPOSE_UNAVAILABLE', severity: 'warning', message: 'Compose is unavailable.', hint: 'Retry.' }];
  const checks = { environment: 'pass', compose: 'warn', postgresTcp: 'pass' };
  const normal = createReport(checks, diagnostics, false);
  assert.equal(normal.status, 'warn');
  assert.equal(normal.exitCode, 0);
  const strict = createReport(checks, diagnostics, true);
  assert.equal(strict.status, 'fail');
  assert.equal(strict.exitCode, 1);
  assert.equal(strict.diagnostics[0].severity, 'warning');
});

test('unexpected errors produce an internal error report without raw error details', async (t) => {
  const { cwd } = await fixture(t);
  const processEnv = new Proxy({}, {
    getOwnPropertyDescriptor() {
      throw new Error('internal-secret');
    },
  });
  const report = await runCheck(join(cwd, 'bootclue.config.json'), processEnv, false);
  assert.equal(report.status, 'error');
  assert.equal(report.exitCode, 2);
  assert.equal(report.diagnostics[0].code, 'INTERNAL_ERROR');
  assert.match(report.skippedReasons.environment, /internal error/);
  assert.doesNotMatch(JSON.stringify(report), /internal-secret/);
});
