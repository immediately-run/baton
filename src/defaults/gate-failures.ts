import { lstatSync, readFileSync } from 'node:fs';

export const GATE_REPORT = 'BATON_GATE_FAILURES';
export const GATE_FILES = 'BATON_GATE_FILES';

interface Failure { name: string; fingerprint: string; file?: string }

function validFile(file: unknown): file is string {
  return typeof file === 'string' && /^[\w./-]{1,512}$/.test(file)
    && !file.split('/').some((part) => !part || part === '.' || part === '..');
}

/** No complete report means no comparison, even if npm returned the same exit status. */
export function readGateFailures(path: string): Failure[] | undefined {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 256 * 1024) return;
    const list: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!Array.isArray(list) || !list.length || list.length > 200) return;
    if (!list.every((x) => x && typeof x.name === 'string' && x.name.trim() && x.name.length <= 512
        && !/[\x00-\x1f\x7f]/.test(x.name) && typeof x.fingerprint === 'string'
        && /^[a-f0-9]{64}$/.test(x.fingerprint) && (x.file === undefined || validFile(x.file)))) return;
    return list;
  } catch { return undefined; }
}

export function failingFiles(failures: Failure[]): string[] {
  return [...new Set(failures.flatMap((f) => f.file ? [f.file] : []))];
}

export function sharedFailures(candidate: Failure[], base: Failure[]): boolean {
  const key = ({ name, fingerprint, file }: Failure) => JSON.stringify([file, name, fingerprint]);
  const remaining = new Map<string, number>();
  for (const f of base) remaining.set(key(f), (remaining.get(key(f)) ?? 0) + 1);
  return candidate.every((f) => {
    const k = key(f);
    const count = remaining.get(k) ?? 0;
    remaining.set(k, count - 1);
    return count > 0;
  });
}
