import { Socket } from 'node:net';
import type { LookupFunction } from 'node:net';

export type LoopbackHost = 'localhost' | '127.0.0.1' | '::1';

export interface PostgresTarget {
  host: LoopbackHost;
  port: number;
}

export type ProbeResult = 'connected' | 'refused' | 'timeout' | 'unreachable';
export type TcpProbe = (target: PostgresTarget, timeoutMs: number) => Promise<ProbeResult>;

export function parsePostgresUrl(value: string): PostgresTarget | 'invalid' | 'unsupported' {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'invalid';
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || url.port === '0') return 'invalid';
  const host = url.hostname.toLowerCase() === '[::1]' ? '::1' : url.hostname.toLowerCase();
  if (host !== 'localhost' && host !== '127.0.0.1' && host !== '::1') return 'unsupported';
  return { host, port: url.port ? Number(url.port) : 5432 };
}

const localhostLookup: LookupFunction = (_hostname, options, callback) => {
  const addresses = [{ address: '::1', family: 6 }, { address: '127.0.0.1', family: 4 }];
  const candidates = options.family ? addresses.filter(({ family }) => family === options.family) : addresses;
  if (options.all) callback(null, candidates);
  else callback(null, candidates[0].address, candidates[0].family);
};

export const probeTcp: TcpProbe = (target, timeoutMs) => new Promise((resolve) => {
  const socket = new Socket();
  const timer = setTimeout(() => finish('timeout'), timeoutMs);
  let settled = false;

  function finish(outcome: ProbeResult) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    socket.destroy();
    resolve(outcome);
  }

  socket.once('connect', () => finish('connected'));
  socket.on('error', (error: NodeJS.ErrnoException) => {
    const errors = error instanceof AggregateError ? error.errors as NodeJS.ErrnoException[] : [error];
    if (errors.every(({ code }) => code === 'ECONNREFUSED')) finish('refused');
    else if (errors.some(({ code }) => code === 'ETIMEDOUT')) finish('timeout');
    else finish('unreachable');
  });
  socket.connect({ ...target, autoSelectFamily: true, lookup: localhostLookup });
});
