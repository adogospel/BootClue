#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { runCheck } from './check.js';
import { formatReport } from './report.js';

const help = `BootClue checks local development prerequisites.

Usage
  bootclue check [--config <path>] [--json] [--strict]
  bootclue --help
  bootclue --version

Options
  --config <path>  Use a different configuration file (default: bootclue.config.json).
  --json           Print a single JSON report.
  --strict         Exit with code 1 when the report contains a warning.`;

async function main(args: string[]): Promise<number> {
  if (args.length === 1 && args[0] === '--help') {
    process.stdout.write(`${help}\n`);
    return 0;
  }
  if (args.length === 1 && args[0] === '--version') {
    const metadata = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    process.stdout.write(`${metadata.version}\n`);
    return 0;
  }
  if (args[0] !== 'check') return invalidUsage();

  const options = parseCheckOptions(args.slice(1));
  if (!options) return invalidUsage();

  const report = await runCheck(resolve(options.config), process.env, options.strict);
  process.stdout.write(`${options.json ? JSON.stringify(report) : formatReport(report)}\n`);
  return report.exitCode;
}

function parseCheckOptions(args: string[]) {
  try {
    const { values } = parseArgs({
      args,
      options: {
        config: { type: 'string', default: 'bootclue.config.json' },
        json: { type: 'boolean', default: false },
        strict: { type: 'boolean', default: false },
      },
    });
    if (values.config.trim() && !values.config.includes('\0')) return values;
  } catch {
    return undefined;
  }
}

function invalidUsage(): number {
  process.stderr.write('Invalid command or options. Run bootclue --help for usage.\n');
  return 2;
}

process.exitCode = await main(process.argv.slice(2));
