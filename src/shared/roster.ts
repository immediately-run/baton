export const ROSTER_TYPE = 'std:roster@1';
export const ROSTER_MAX_MEMBERS = 4096;
export type RosterSource = 'repo-writers' | 'org-members';
export interface RosterValue { host: string; source: RosterSource; members: string[] }
export interface RosterAttestation { type: typeof ROSTER_TYPE; value: RosterValue }

export const isRosterSource = (v: unknown): v is RosterSource => v === 'repo-writers' || v === 'org-members';
export const isAccountId = (v: unknown): v is string => typeof v === 'string' && /^[1-9][0-9]{0,19}$/.test(v);
