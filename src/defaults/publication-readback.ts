// R-BTN-381: the course interprets bounded observations for a single registered push.
import type { BatonCore } from '../core/baton';
import type { PublicationOperation, PublicationOperations } from '../core/publicationOperations';
import { sha256HexSync } from '../core/policy';
import { GIT_SHA, SHA256_HEX, type checkPublicationObservation } from '../core/validate';

type Target = Pick<PublicationOperation['request']['candidate'], 'forge' | 'host' | 'repository' | 'ref'>;
type Identity = Pick<PublicationOperation, 'arena' | 'lineage' | 'operation_id'> & { digest: string; generation: number };
type Receipt = Identity & { reference: string } & (
  { outcome: 'accepted' } |
  { outcome: 'rejected'; fenced: true } |
  { outcome: 'cancelled-before-send'; fenced: true; publisher: string }
);
const READ_TIMEOUT_MS = 10_000;

export type PublicationReadback = {
  // Compare against a pinned tip of the exact ref. No ancestry guess from a missing object or a 404.
  history(target: Target, commit: string, signal: AbortSignal): Promise<{
    tip: string; contains: boolean; commit?: { sha: string; tree: string; parents: readonly string[] };
  } | null>;
  // Only authenticated, authoritative receipts. A negative receipt certifies a durable fence
  // at the effect boundary, not a local intent to cancel or a request that merely timed out.
  receipts(operation: Identity, signal: AbortSignal): Promise<readonly Receipt[]>;
};

type Caller = Parameters<PublicationOperations['due']>[0];
type WithOperations = <T>(fn: (ops: PublicationOperations, core: Pick<BatonCore, 'armPublicationDeadline'>) => T | Promise<T>) => Promise<T>;

/** Host-side recovery for one registered lineage. The publisher uses this boundary for dispatch
 * and reply loss. When the host starts a reader, it runs this loop against durable due state;
 * no forge I/O runs in the operation or alarm transactions. */
export class PublicationRecoveryDriver {
  constructor(private withOperations: WithOperations, private publisher: Caller, private reader: string,
    private resolver: string, private source: PublicationReadback, private now: () => number,
    private timeoutMs = READ_TIMEOUT_MS) {}

  dispatch(id: string) {
    return this.withOperations(async (ops, core) => {
      const grant = ops.dispatch(this.publisher, id);
      if (grant.granted) await core.armPublicationDeadline(grant.operation.deadline);
      return grant;
    });
  }

  async replyLost(id: string) {
    const operation = await this.withOperations(ops => ops.replyLost(this.publisher, id));
    return this.check(operation);
  }

  async poll() {
    const operation = await this.withOperations(ops => ops.due({ ...this.publisher, actor: this.reader }));
    return operation && this.check(operation);
  }

  async run(signal: AbortSignal) {
    while (!signal.aborted) {
      await this.poll();
      if (!signal.aborted) await new Promise<void>(resolve => {
        const timer = setTimeout(finish, 1_000);
        signal.addEventListener('abort', finish, { once: true });
        function finish() {
          clearTimeout(timer);
          signal.removeEventListener('abort', finish);
          resolve();
        }
      });
    }
  }

  private async check(operation: PublicationOperation) {
    if (operation.state !== 'outstanding' || operation.next_check === null || operation.next_check > this.now()) return operation;
    const reading = await readPublication(operation, this.source, this.now, this.timeoutMs);
    return this.withOperations(ops => ops.resolve({ ...this.publisher, actor: this.resolver }, this.reader,
      operation.operation_id, operation.revision, reading));
  }
}

async function available<T>(read: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<null>(resolve => {
    timer = setTimeout(() => { resolve(null); controller.abort(); }, timeoutMs);
  });
  try { return await Promise.race([read(controller.signal), expired]); }
  catch { return null; }
  finally { clearTimeout(timer); }
}

/** The merge publication course binds an ordered pair of parents: expected base, approved head. */
export async function readPublication(operation: PublicationOperation, source: PublicationReadback, now: () => number,
  timeoutMs = READ_TIMEOUT_MS) {
  const { arena, lineage, operation_id, request } = operation;
  const { digest, commit, base, head, tree, forge, host, repository, ref } = request.candidate;
  const identity = { arena, lineage, operation_id, digest, generation: request.generation };
  // Do not date an old read at the end of a slow request.
  const observed_at = now();
  const attempt_id = crypto.randomUUID();
  const budget = Math.min(timeoutMs, READ_TIMEOUT_MS);
  const [history, receipts] = await Promise.all([
    available(signal => source.history({ forge, host, repository, ref }, commit, signal), budget),
    available(signal => source.receipts(identity, signal), budget),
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
  return { arena, lineage, operation_id, digest, observed_at, result, evidence_ref, attempt_id,
    accepted_ref: accepted?.reference ?? null, fenced_ref: negative?.reference ?? null, exact_history: exact };
}
