export interface Diagnostic {
  code: string;
  severity: 'warning' | 'error';
  message: string;
  hint: string;
  source?: string;
}

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'skipped';
type CheckName = 'environment' | 'compose' | 'postgresTcp';
type Checks = Record<CheckName, CheckStatus>;

export interface Report {
  schemaVersion: 1;
  status: 'pass' | 'warn' | 'fail' | 'error';
  exitCode: 0 | 1 | 2;
  checks: Checks;
  diagnostics: Diagnostic[];
  skippedReasons?: Partial<Record<CheckName, string>>;
}

const checkLabels: Record<CheckName, string> = {
  environment: 'Environment',
  compose: 'Docker Compose',
  postgresTcp: 'PostgreSQL TCP',
};

export function createReport(
  checks: Checks,
  diagnostics: Diagnostic[],
  strict: boolean,
  skippedReasons?: Report['skippedReasons'],
): Report {
  let status: Report['status'] = 'pass';
  let exitCode: Report['exitCode'] = 0;
  if (diagnostics.some(({ code }) => code === 'CONFIG_INVALID' || code === 'INTERNAL_ERROR')) {
    status = 'error';
    exitCode = 2;
  } else if (diagnostics.some(({ severity }) => severity === 'error') || (strict && diagnostics.length > 0)) {
    status = 'fail';
    exitCode = 1;
  } else if (diagnostics.length > 0) {
    status = 'warn';
  }
  return { schemaVersion: 1, status, exitCode, checks, diagnostics, skippedReasons };
}

export function formatReport(report: Report): string {
  const skipped = (Object.keys(checkLabels) as CheckName[])
    .filter((name) => report.checks[name] === 'skipped')
    .map((name) => `${checkLabels[name]} (${report.skippedReasons?.[name]})`);
  const skippedSummary = skipped.length ? `Skipped checks — ${skipped.join(', ')}.` : '';

  if (report.status === 'pass') {
    return ['BootClue checks passed.', skippedSummary].filter(Boolean).join(' ');
  }

  const lines = report.diagnostics.map(({ severity, code, message, hint, source }) => {
    const location = source ? ` [${JSON.stringify(source)}]` : '';
    return `${severity.toUpperCase()} ${code} — ${message}${location}\n  ${hint}`;
  });
  if (skippedSummary) lines.push(skippedSummary);
  return lines.join('\n');
}
