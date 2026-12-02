// B-456: the leg supplies display text; only an authenticated decision can permit a head.
import { createHash } from 'node:crypto';
import type { PostedDecision } from '../core/board';
import { checkMergeOwner, MERGE_OWNER_SCHEMA, type MergeOwner } from '../core/validate';
import { LegError } from '../runner/legClient.mjs';

const NAME = 'merge-owner';
const RECORD = 'Merge-Owner: ';
export const mergeOwnerId = (claim: number) => `${NAME}-${claim}`;
export const isMergeOwnerId = (id: string) => /^merge-owner-\d+$/.test(id);

export interface MergeOwnerRequest {
  ticket: string;
  leg: string;
  claim: number;
  value: MergeOwner;
  answer: string | null;
  advanced: boolean;
}

export type PrHead = Pick<MergeOwner, 'pr' | 'head'>;

export function mergePermission({ pr, head }: PrHead): string {
  const key = createHash('sha256').update(JSON.stringify([pr, head])).digest('hex').slice(0, 24);
  return `merge-${key}`;
}

export function mergeOwnerOutput(stdout: string, pr: string | null) {
  const records = stdout.split('\n').filter((s) => s.startsWith(RECORD));
  try {
    if (records.length !== 1 || records[0].length > 4096) throw new Error('expected one bounded Merge-Owner JSON line');
    const raw: unknown = JSON.parse(records[0].slice(RECORD.length));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some((k) => !['head', 'reason', 'delegable'].includes(k))) {
      throw new Error('expected a Merge-Owner object with head, reason and optional delegable');
    }
    const value = checkMergeOwner({ ...raw, pr });
    return { name: NAME, schema: MERGE_OWNER_SCHEMA, value };
  } catch (e) {
    throw new LegError('error.contract-output', (e as Error).message);
  }
}

export function mergeOwnerDecision({ claim, value }: MergeOwnerRequest): PostedDecision {
  return {
    id: mergeOwnerId(claim), leg: 'merge', asks: 'owner', url: value.pr, question: value.reason,
    options: [
      { id: 'owner', label: `I will land ${value.head}` },
      ...(value.delegable === true ? [{ id: mergePermission(value), label: `Merge may land ${value.head}` }] : []),
      { id: 'fix', label: 'Send back to fix' },
    ],
  };
}
