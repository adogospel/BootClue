import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parse } from 'dotenv';
import { ConfigError } from './config.js';
import type { Config } from './config.js';
import type { Diagnostic } from './report.js';

interface EnvironmentCheck {
  diagnostics: Diagnostic[];
  postgresUrl?: { value: string; source: string };
}

export async function checkEnvironment(config: Config, processEnv: NodeJS.ProcessEnv): Promise<EnvironmentCheck> {
  const fileEnv = await readEnvironmentFile(resolve(config.directory, config.envFile));
  const diagnostics: Diagnostic[] = [];
  let postgresUrl: EnvironmentCheck['postgresUrl'];

  for (const name of config.requiredEnv) {
    const fromProcess = Object.hasOwn(processEnv, name);
    const fromFile = Object.hasOwn(fileEnv, name);
    const value = fromProcess ? processEnv[name] : fromFile ? fileEnv[name] : undefined;
    if (value?.trim()) {
      if (name === config.postgres.urlEnv) {
        postgresUrl = { value, source: fromProcess ? 'process environment' : config.envFile };
      }
      continue;
    }

    const diagnostic: Diagnostic = {
      code: 'ENV_MISSING',
      severity: 'error',
      message: `${name} is missing or empty.`,
      hint: `Set ${name} to a non-empty value in your environment or environment file.`,
    };
    if (fromProcess) {
      diagnostic.source = 'process environment';
      diagnostic.hint = `Set ${name} to a non-empty value in your process environment, or unset it to use the environment file.`;
    } else if (fromFile) {
      diagnostic.source = config.envFile;
    }
    diagnostics.push(diagnostic);
  }

  return { diagnostics, postgresUrl };
}

async function readEnvironmentFile(path: string): Promise<Record<string, string>> {
  let contents: string;
  try {
    contents = await readFile(path, 'utf8');
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return {};
    }
    throw new ConfigError('Cannot read the file specified by envFile.');
  }
  return parse(contents);
}
