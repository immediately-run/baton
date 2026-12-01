export const NO_PROGRESS = 'baton:no-progress';
export const BATON_DECISIONS = ['baton:retries', 'baton:stalled', 'baton.contract', NO_PROGRESS] as const;
export type BatonDecision = (typeof BATON_DECISIONS)[number];
