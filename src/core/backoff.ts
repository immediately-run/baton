export interface Backoff {
  first_s: number;
  factor: number;
  cap_s: number;
}

export const fixedBackoff = (seconds: number): Backoff => ({ first_s: seconds, factor: 1, cap_s: seconds });

/** A one-based step. The cap bounds the nominal delay; jitter applies afterward (R-BTN-122). */
export function backoffMs({ first_s, factor, cap_s }: Backoff, step: number, sample: number): number {
  const nominal = first_s === 0 ? 0 : Math.min(cap_s, first_s * factor ** (step - 1));
  return Math.round(nominal * 1000 * (0.9 + 0.2 * sample));
}

/** A stable sample: replaying a decision must not move its deadline just by drawing again. */
export function backoffSample(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193);
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  return (hash >>> 0) / 0x100000000;
}
