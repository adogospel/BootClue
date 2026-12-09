import { constants } from 'node:fs';
import { access, readFile, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export interface Config {
  directory: string;
  envFile: string;
  requiredEnv: string[];
  postgres: {
    urlEnv: string;
    composeFile: string;
    service: string;
    containerPort: number;
  };
}

export class ConfigError extends Error {}

const envNamePattern = /^[A-Za-z_][A-Za-z0-9_]*$/;
const servicePattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export async function loadConfig(configPath: string): Promise<Config> {
  let contents: string;
  try {
    contents = await readFile(configPath, 'utf8');
  } catch {
    throw new ConfigError('Cannot read the BootClue configuration file.');
  }

  let input: unknown;
  try {
    input = JSON.parse(contents.replace(/^\uFEFF/, ''));
  } catch {
    throw new ConfigError('The BootClue configuration file must contain valid JSON.');
  }

  const config = validateConfig(input, dirname(configPath));
  try {
    if (!(await stat(config.postgres.composeFile)).isFile()) {
      throw new ConfigError('postgres.composeFile must point to a regular file.');
    }
    await access(config.postgres.composeFile, constants.R_OK);
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError('Cannot read the file specified by postgres.composeFile.');
  }
  return config;
}

function validateConfig(input: unknown, directory: string): Config {
  const root = validateObject(input, ['version', 'envFile', 'requiredEnv', 'postgres'], 'configuration');
  if (root.version !== 1) throw new ConfigError('version must be 1.');

  const envFile = validatePath(root.envFile === undefined ? '.env' : root.envFile, 'envFile');
  const requiredEnv = root.requiredEnv === undefined ? [] : root.requiredEnv;
  if (!Array.isArray(requiredEnv) || !requiredEnv.every(isEnvName)) {
    throw new ConfigError('requiredEnv must be an array of valid environment variable names.');
  }

  const postgres = validateObject(root.postgres, ['urlEnv', 'composeFile', 'service', 'containerPort'], 'postgres');
  const composeFile = validatePath(postgres.composeFile, 'postgres.composeFile');
  const urlEnv = postgres.urlEnv === undefined ? 'DATABASE_URL' : postgres.urlEnv;
  if (!isEnvName(urlEnv)) throw new ConfigError('postgres.urlEnv must be a valid environment variable name.');

  const { service } = postgres;
  if (typeof service !== 'string' || !servicePattern.test(service)) {
    throw new ConfigError('postgres.service must start with a letter or digit and contain only letters, digits, dots, hyphens or underscores.');
  }

  const containerPort = postgres.containerPort === undefined ? 5432 : postgres.containerPort;
  if (typeof containerPort !== 'number' || !Number.isInteger(containerPort) || containerPort < 1 || containerPort > 65535) {
    throw new ConfigError('postgres.containerPort must be an integer from 1 to 65535.');
  }

  return {
    directory,
    envFile,
    requiredEnv: [...new Set([...requiredEnv, urlEnv])],
    postgres: { urlEnv, composeFile: resolve(directory, composeFile), service, containerPort },
  };
}

function validateObject(input: unknown, fields: string[], label: string): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ConfigError(`The ${label} must be an object.`);
  }
  if (Object.keys(input).some((key) => !fields.includes(key))) {
    throw new ConfigError(`The ${label} contains an unknown field.`);
  }
  return input as Record<string, unknown>;
}

function validatePath(input: unknown, field: string): string {
  if (typeof input !== 'string' || input.trim() === '' || input.includes('\0')) {
    throw new ConfigError(`${field} must be a non-empty file path.`);
  }
  return input;
}

function isEnvName(input: unknown): input is string {
  return typeof input === 'string' && envNamePattern.test(input);
}
