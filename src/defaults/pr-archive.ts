// S-BTN-232: confirm the delivery against the default branch, then let Baton record
// the existing archive edge without changing the ticket or its path.
import { gitText } from './git.mjs';
import { LegError } from '../runner/legClient.mjs';
import type { CloseCtx } from './pr-close';
import { resolveDelivered } from './pr-verify';
import { ticketsBranch } from './ticket-state';

interface ArchiveCtx extends CloseCtx {
  claim?: CloseCtx['claim'] & { station?: string };
  person_answer?: { leg: string; option: string; answered_at: number; answered_by: string };
  previous_attempts?: {
    end_reason: string | null;
    ended_at: number | null;
    ended_at_sha?: string;
    detail: string | null;
    legs: { leg: string; reached: string | null; outcome: string }[];
  }[];
}

export function archiveClose(ctx: ArchiveCtx, result: { reached?: string }): string {
  const answer = ctx.person_answer;
  if (ctx.leg !== 'archive' || ctx.claim?.station !== 'confirmed' || result?.reached !== 'archived' ||
      answer?.leg !== 'confirm' || answer.option !== 'confirmed' || !/^(owner|human):/.test(answer.answered_by)) {
    throw new LegError('error.spec', "archive requires the owner's applied confirmed answer");
  }
  // An archive retry can follow a failed archive attempt. Use the latest completed delivery,
  // not simply the most recent claim. A filed answer followed by a new delivery uses the new end.
  const end = ctx.previous_attempts?.find((p) => p.end_reason === 'suspended:delivered' &&
    p.legs.some((l) => l.reached === 'delivered' && l.outcome === 'finished'));
  const first = end?.ended_at_sha;
  const detail = end?.detail ?? '';
  // B-257 truncated at character 199. Never resolve a partial hash or guess the missing tail.
  const legacy = /^delivered at ((?:[0-9a-f]{10}, ){14}[0-9a-f]{10}), [0-9a-f]{6}…$/.exec(detail);
  const commits = (legacy?.[1] ?? /^delivered at ([0-9a-f]{10}(?:, [0-9a-f]{10})*)(?:: |$)/.exec(detail)?.[1])?.split(', ');
  if (!end || end.ended_at == null || end.ended_at > answer.answered_at || !first || !/^[0-9a-f]{40}$/.test(first) || commits?.[0] !== first.slice(0, 10)) {
    throw new LegError('error.spec', "archive requires the confirmed delivery's end evidence");
  }
  const branch = ticketsBranch(ctx.checkout, ctx.default_branch);
  gitText(ctx.checkout, 'fetch', '-q', 'origin', branch);
  const head = gitText(ctx.checkout, 'rev-parse', '--verify', 'FETCH_HEAD^{commit}');
  resolveDelivered([first, ...commits.slice(1)], head, ctx.checkout, (_cmd, args, cwd) => gitText(cwd, ...args));
  return head;
}
