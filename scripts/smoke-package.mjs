import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const npm = process.env.npm_execpath;
assert.ok(npm, 'Run this script with npm run smoke:package.');

const run = promisify(execFile);
const runNpm = (cwd, args, env = process.env) => run(process.execPath, [npm, ...args], {
  cwd, env, timeout: 120_000, windowsHide: true,
});

const expectedFiles = [
  'CHANGELOG.md', 'LICENSE', 'README.md', 'package.json',
  ...['check', 'cli', 'compose', 'config', 'docker-command', 'environment', 'postgres', 'report']
    .map((name) => `dist/${name}.js`),
].sort();

for (const args of [['pack', '--dry-run', '--json'], ['pack', '--json']]) {
  const { stdout } = await runNpm(root, args);
  const [pack] = JSON.parse(stdout);
  assert.equal(pack.filename, `bootclue-${version}.tgz`);
  assert.deepEqual(pack.files.map(({ path }) => path).sort(), expectedFiles);
  console.log(`npm ${args.join(' ')} verified ${expectedFiles.length} package files.`);
}

const project = await mkdtemp(join(tmpdir(), 'bootclue-package-'));
try {
  await writeFile(join(project, 'package.json'), JSON.stringify({
    name: 'bootclue-package-smoke',
    private: true,
    scripts: { predev: 'bootclue check', dev: 'node app.cjs' },
  }));
  const started = 'Smoke application started.';
  await writeFile(join(project, 'app.cjs'), `console.log(${JSON.stringify(started)});\n`);
  await writeFile(join(project, 'compose.yaml'), 'services: {}\n');
  await writeFile(join(project, 'bootclue.config.json'), JSON.stringify({
    version: 1,
    postgres: { composeFile: 'compose.yaml', service: 'db' },
  }));
  await runNpm(project, ['install', '--save-dev', '--no-audit', '--no-fund', join(root, `bootclue-${version}.tgz`)]);
  const { stdout: installedVersion } = await runNpm(project, ['exec', '--no', '--', 'bootclue', '--version']);
  assert.equal(installedVersion.trim(), version);

  // Force the Compose skip so this runs even on machines with Docker unavailable.
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (['DATABASE_URL', 'DOCKER_CONTEXT', 'DOCKER_HOST'].includes(key.toUpperCase())) delete env[key];
  }
  env.DOCKER_HOST = 'ssh://remote.example';

  const server = createServer((socket) => socket.end());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await writeFile(join(project, '.env'), `DATABASE_URL=postgresql://127.0.0.1:${server.address().port}/smoke\n`);
    const { stdout } = await runNpm(project, ['run', 'dev'], env);
    assert.ok(stdout.includes(started), stdout);
    assert.match(stdout, /WARNING COMPOSE_UNAVAILABLE/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  await assert.rejects(runNpm(project, ['run', 'dev'], { ...env, DATABASE_URL: '' }), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stdout, /ERROR ENV_MISSING.*DATABASE_URL/);
    assert.ok(!error.stdout.includes(started), error.stdout);
    return true;
  });
  console.log(`Installed BootClue ${version} in a fresh project. npm run dev passed with a reachable port and blocked on a missing variable.`);
} finally {
  await rm(project, { recursive: true, force: true });
}
