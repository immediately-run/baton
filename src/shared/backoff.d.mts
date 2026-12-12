export interface Backoff {
  first_s: number;
  factor: number;
  cap_s: number;
}

export function fixedBackoff(seconds: number): Backoff;
export function backoffMs(backoff: Backoff, step: number, sample: number): number;
