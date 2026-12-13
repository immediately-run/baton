import { legMaskEnv, maskLegOutput, secretValues } from '../runner/mask';

/** Keep command diagnostics as data, and mask the full text before bounding it. */
export function verificationCause(error: unknown, extraSecrets: readonly string[] = []): string {
  const command = error as { status?: number | null; stderr?: string; code?: string } | null;
  const message = typeof command?.stderr === 'string' && command.stderr.trim() ? command.stderr
    : error instanceof Error ? error.message : String(error);
  // HTTP errors also carry a status; only command errors carry stderr.
  const status = command?.status != null && typeof command.stderr === 'string'
    ? `exit ${command.status}: ` : command?.code ? `${command.code}: ` : '';
  const maskEnv = legMaskEnv(process.env);
  if (maskEnv === null) return 'diagnostic withheld: invalid masking metadata';
  const text = maskLegOutput(status + message, [...secretValues(process.env, maskEnv), ...extraSecrets])
    .replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
  return text.length > 200 ? `${text.slice(0, 199)}\u2026` : text;
}
