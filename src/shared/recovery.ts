// S-BTN-289. A sync observation, never a permission to retry or merge.
export type ForgeReading = {
  head: string;
  checks: 'unknown' | 'red' | 'green' | 'running';
  review: 'unknown' | 'approve' | 'changes';
  merge: 'unknown' | 'conflict' | 'clean';
  candidate?: 'changed' | 'unchanged' | 'unknown';
};

export function forgeSummary(reading: ForgeReading) {
  return `Checks: ${reading.checks} · Review: ${reading.review} · Merge: ${reading.merge}`
    + (reading.candidate ? ` · Tree since failed gate: ${reading.candidate}` : '');
}

export const remedies = [
  'gate', 'conflict', 'checks', 'changes', 'waiting', 'recurred', 'revision',
  'environment', 'verify', 'contract', 'spec', 'capability', 'owner', 'inspect',
] as const;
export type Remedy = typeof remedies[number];
export type Finding = {
  remedy: Remedy; count: number; decisions: number; other_leg: boolean;
  runners: number; changed: number; reheld: number; matches: number; reports: number;
  history?: { retries: number; finished: number; held: number };
};
export type Evidence = {
  remedy: Remedy; gate: string | null; changed: boolean; reheld: boolean;
  runner: number | null; claim: number | null; ended: number | null;
  forge: ForgeReading | null; synced: number | null; attempts: number; failed_activity: string | null;
};
export type Trigger = 'stalled' | 'retry' | 'pattern' | 'idle' | 'progress' | 'manual';
export type Focus = 'priority' | 'retry' | 'recurrence' | 'runner';
export type Analysis = {
  hypothesis: string; check: string; uncertainty: string; sources: string[]; created: number; expires?: number;
  priority?: number[]; trigger?: Trigger; focus?: Focus;
};
