import { execRaw } from './ticket-state';
import { sha as isSha } from './forges/rest';

export const LANDING_LINE = 'baton: landing-observation@1 ';

export interface LandingAttempt {
  run: string;
  ordinal: number;
  repository: string | null;
  ref: string;
  pr: number | null;
  head: string;
  base: string;
  draft: boolean | null;
  stage: 'draft' | 'initial-test' | 'final-test' | 'merge-preflight';
  start: number;
}

export interface LandingObservation extends LandingAttempt {
  version: 1;
  at: number;
  phase: 'start' | 'finish' | 'publication';
  outcome?: 'green' | 'red' | 'conflict' | 'error' | 'invalidated' | 'published';
  marker?: string;
  update?: { before: string; after: string };
}

// Diagnostic stderr, not an output/attestation. The runner collects it even when the leg throws.
export function observeLanding(attempt: LandingAttempt | undefined, phase: LandingObservation['phase'],
  result: Pick<LandingObservation, 'outcome' | 'marker' | 'update'> = {}, at = new Date().getTime()) {
  if (!attempt) return;
  try {
    const row: LandingObservation = { ...attempt, ...result, version: 1, at, phase };
    process.stderr.write(LANDING_LINE + JSON.stringify(row) + '\n');
  } catch { /* Diagnostics do not decide the leg. */ }
}

export function readLandingTip(checkout: string | undefined, remote: string, ref: string): string {
  const [tip, returned] = execRaw('git', ['ls-remote', '--exit-code', '--refs', '--', remote, ref], checkout, { timeoutMs: 5_000 }).trim().split('\t');
  if (!isSha(tip) || returned !== ref) throw new Error('default tip not readable');
  return tip;
}

export function observedBaseMove(checkout: string, { base, ref }: LandingAttempt) {
  try {
    const after = readLandingTip(checkout, 'origin', ref);
    if (after !== base) return { before: base, after };
  } catch { /* A missing read does not prove that the base stayed put. */ }
}
