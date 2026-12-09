import { ConfigError, loadConfig } from './config.js';
import { checkEnvironment } from './environment.js';
import { createReport } from './report.js';
import type { Diagnostic, Report } from './report.js';

const pendingChecks = {
  compose: 'Compose inspection is planned for phase 2',
  postgresTcp: 'TCP probing is planned for phase 2',
};

export async function runCheck(configPath: string, processEnv: NodeJS.ProcessEnv, strict: boolean): Promise<Report> {
  try {
    const config = await loadConfig(configPath);
    const diagnostics = await checkEnvironment(config, processEnv);
    return createReport({
      environment: diagnostics.length ? 'fail' : 'pass',
      compose: 'skipped',
      postgresTcp: 'skipped',
    }, diagnostics, strict, pendingChecks);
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

    return createReport({
      environment: 'skipped',
      compose: 'skipped',
      postgresTcp: 'skipped',
    }, [diagnostic], strict, {
      environment: invalidConfig ? 'the configuration or an input file is invalid' : 'an internal error interrupted the check',
      ...pendingChecks,
    });
  }
}
