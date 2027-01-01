// R-BTN-381: the course interprets bounded observations for a single registered push.
import type { PublicationOperation } from '../core/publicationOperations';
import { sha256HexSync } from '../core/policy';
import { GIT_SHA, SHA256_HEX, type checkPublicationObservation } from '../core/validate';

type Target = Pick<PublicationOperation['request']['candidate'], 'forge' | 'host' | 'repository' | 'ref'>;
type Identity = Pick<PublicationOperation, 'arena' | 'lineage' | 'operation_id'> & { digest: string; generation: number };
type Receipt = Identity & { reference: string } & (
  { outcome: 'accepted' } |
  { outcome: 'rejected'; fenced: true } |
  { outcome: 'cancelled-before-send'; fenced: true; publisher: string }
);

export type PublicationReadback = {
  // Compare against a pinned tip of the exact ref. No ancestry guess from a missing object or a 404.
  history(target: Target, commit: string): Promise<{
    tip: string; contains: boolean; commit?: { sha: string; tree: string; parents: readonly string[] };
  } | null>;
  // Only authenticated, authoritative receipts. A negative receipt certifies a durable fence
  // at the effect boundary, not a local intent to cancel or a request that merely timed out.
  receipts(operation: Identity): Promise<readonly Receipt[]>;
};

/** Use the publisher's reply-loss report to advance the first check, or read the registered
 * operation on a later poll. Connection loss before that report still leaves the initial check
 * scheduled by dispatch. The authenticated resolver owns races and the persisted retry budget. */
export async function checkPublication(
  operation: PublicationOperation,
  source: PublicationReadback,
  now: () => number,
  submit: (revision: number, observation: Awaited<ReturnType<typeof readPublication>>) => Promise<PublicationOperation>,
): Promise<PublicationOperation> {
  if (operation.state !== 'outstanding' || operation.next_check === null || operation.next_check > now()) return operation;
  return submit(operation.revision, await readPublication(operation, source, now));
}

async function available<T>(read: () => Promise<T>): Promise<T | null> {
  try { return await read(); } catch { return null; }
}

/** The merge publication course binds an ordered pair of parents: expected base, approved head. */
export async function readPublication(operation: PublicationOperation, source: PublicationReadback, now: () => number) {
  const { arena, lineage, operation_id, request } = operation;
  const { digest, commit, base, head, tree, forge, host, repository, ref } = request.candidate;
  const identity = { arena, lineage, operation_id, digest, generation: request.generation };
  // Do not date an old read at the end of a slow request.
  const observed_at = now();
  const [history, receipts] = await Promise.all([
    available(() => source.history({ forge, host, repository, ref }, commit)),
    available(() => source.receipts(identity)),
  ]);
  const scoped = (receipts ?? []).filter(r => r.arena === arena && r.lineage === lineage && r.operation_id === operation_id
    && r.digest === digest && r.generation === request.generation && SHA256_HEX.test(r.reference));
  const accepted = scoped.find(r => r.outcome === 'accepted');
  const negative = scoped.find(r => r.outcome !== 'accepted' && r.fenced === true
    && (r.outcome === 'rejected' || (r.outcome === 'cancelled-before-send' && r.publisher === request.actor)));
  const member = history?.contains === true && GIT_SHA.test(history.tip);
  const object = history?.commit;
  const exact = member && object?.sha === commit && object.tree === tree && object.parents.length === 2
    && object.parents[0] === base && object.parents[1] === head;
  let result: ReturnType<typeof checkPublicationObservation>['result'];
  if ((accepted && negative) || (exact && negative) || (member && object?.sha === commit && !exact)) result = 'conflicting-evidence';
  else if (exact && accepted) result = 'delivered';
  else if (negative?.outcome === 'rejected' || negative?.outcome === 'cancelled-before-send') result = negative.outcome;
  else if (!history || !GIT_SHA.test(history.tip) || (member && !exact)) result = 'history-unavailable';
  else result = exact || accepted ? 'receipt-unavailable' : 'in-flight';

  // Keep opaque evidence references (not HTTP bodies, receipt payloads or hidden work).
  const evidence_ref = sha256HexSync(JSON.stringify([result, history?.tip ?? null, accepted?.reference, negative?.reference]));
  return { arena, lineage, operation_id, digest, observed_at, result, evidence_ref };
}
