import { spawn } from 'node:child_process';

export type CommandResult =
  | { status: 'ok'; stdout: string }
  | { status: 'unavailable' | 'timeout' | 'output-limit' };

export interface CommandOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
}

export type DockerRunner = (args: string[], options: CommandOptions) => Promise<CommandResult>;

const maxOutputBytes = 256 * 1024;

export const runDocker: DockerRunner = (args, options) => runCommand('docker', args, options);

export const runCommand = (executable: string, args: string[], { cwd, env, timeoutMs }: CommandOptions) => new Promise<CommandResult>((resolve) => {
  const child = spawn(executable, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const stdout: Buffer[] = [];
  let outputBytes = 0;
  let settled = false;
  const timer = setTimeout(() => finish({ status: 'timeout' }, true), timeoutMs);

  function finish(result: CommandResult, terminate = false) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    if (terminate) {
      child.kill('SIGKILL');
      child.stdout.destroy();
      child.stderr.destroy();
    }
    resolve(result);
  }

  function count(chunk: Buffer) {
    outputBytes += chunk.length;
    if (outputBytes > maxOutputBytes) finish({ status: 'output-limit' }, true);
  }

  child.stdout.on('data', (chunk: Buffer) => {
    count(chunk);
    if (!settled) stdout.push(chunk);
  });
  child.stderr.on('data', count);
  child.on('error', () => finish({ status: 'unavailable' }, true));
  child.on('close', (code) => {
    finish(code === 0 ? { status: 'ok', stdout: Buffer.concat(stdout).toString('utf8') } : { status: 'unavailable' });
  });
});
