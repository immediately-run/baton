import { maskLegOutput, secretValues } from '../runner/mask';

/** Keep command diagnostics as data, and mask the full text before bounding it. */
export function verificationCause(error: unknown, extraSecrets: readonly string[] = []): string {
  const command = error as { status?: number | null; stderr?: string; code?: string } | null;
  const message = (typeof command?.stderr === 'string' && command.stderr.trim())
    || (error instanceof Error ? error.message : String(error));
  const status = command?.status != null ? `exit ${command.status}: ` : command?.code ? `${command.code}: ` : '';
  const text = maskLegOutput(status + message, [...secretValues(process.env), ...extraSecrets])
    .replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
  return text.length > 200 ? `${text.slice(0, 199)}\u2026` : text;
}
