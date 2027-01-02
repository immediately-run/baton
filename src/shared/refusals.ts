// BATON_SPEC §6.6: one vocabulary for the wire, explanations and reports.
export const REFUSAL_CLASSES = {
  race: ['not-ready', 'claimed', 'awaiting-sync', 'not-queued', 'not-selected', 'gone', 'off-graph',
    'claim-ended', 'not-holder', 'leg-timeout', 'no-eligible-ticket'],
  waiting: ['blocked', 'backing-off', 'runner-backing-off', 'transcript-pending', 'rate-limited', 'publication-outstanding', 'publication-scope-unknown'],
  capacity: ['capacity-full', 'leg-full', 'station-pressure', 'max-claims', 'quota'],
  policy: ['held', 'externally-managed', 'arena-not-granted', 'capability-not-granted', 'barred-tag', 'policy', 'sessions', 'chain', 'isolation',
    'person', 'unsigned-control', 'floor-broken', 'not-cut-over', 'frozen', 'forbidden', 'unauthenticated', 'not-checker', 'intake'],
  incompatible: ['missing-capability', 'runner-protocol', 'no-live-runner', 'stale-skills', 'client-too-old', 'dibber-pin', 'max-runs', 'entry',
    'output-invalid', 'input-missing', 'input-version'],
  invalid: ['invalid-params', 'not-found', 'too-large', 'session-taken', 'runner-reaped', 'run-deadline', 'conflict'],
  unavailable: ['unavailable', 'internal', 'sealed'],
} as const;

export type RefusalClass = keyof typeof REFUSAL_CLASSES;
export type RefusalReason = (typeof REFUSAL_CLASSES)[RefusalClass][number];
export interface RefusalEnvelope {
  class: RefusalClass;
  reason: RefusalReason;
  /** Unix epoch milliseconds, only when Baton knows a useful retry time. */
  retry_at?: number;
}

const classes = /* @__PURE__ */ new Map<string, RefusalClass>(Object.entries(REFUSAL_CLASSES)
  .flatMap(([kind, reasons]) => reasons.map((reason) => [reason, kind as RefusalClass])));

export const isRefusalReason = (reason: unknown): reason is RefusalReason => typeof reason === 'string' && classes.has(reason);

export function refusalEnvelope(reason: RefusalReason, retryAt?: number | null): RefusalEnvelope {
  return { class: classes.get(reason)!, reason, ...(retryAt == null ? {} : { retry_at: retryAt }) };
}
