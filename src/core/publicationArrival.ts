import type { BatonCore } from './baton';
import { ARRIVAL_TYPE, WorkAttestations, mayWriteWork, type WorkAttestation } from './attestations';
import { publicationNoticeRef } from './publicationNotices';
import type { PublicationOperation } from './publicationOperations';
import { checkServiceArrival, checkWorkAttestation } from './validate';

type Arrivals = Pick<BatonCore, 'store' | 'now' | 'policies' | 'outsideWork' | 'blocks'>;

/** Within the caller's write transaction. The ticket, writer and value have been admitted. */
export function recordServiceArrival(core: Arrivals, repo: string, a: WorkAttestation, writer: string, arrival: ReturnType<typeof checkServiceArrival>) {
  core.outsideWork.checkServiceContinuation(a.subject.ticket, arrival.leg);
  const recorded = new WorkAttestations(core.store, () => core.now()).add(repo, a, { kind: 'service', key: writer });
  core.outsideWork.serviceArrival(a.subject.ticket, arrival, recorded.id);
  core.blocks.write([a.subject.ticket], ['attestation']);
  return recorded;
}

/** A trusted adapter maps the stable operation lineage to a current ticket in the same arena
 * and supplies the ordinary course fact. Recovery cannot invent a ticket or a continuation. */
export function acceptPublicationArrival(core: Arrivals, operation: PublicationOperation, writer: string,
  fact: { ticket: string; ref: string; leg: string; reached: string }) {
  const repo = operation.recovery_repository;
  if (!repo || !mayWriteWork(ARRIVAL_TYPE, core.policies.current(repo)?.policy.attestations, { kind: 'service', key: writer })
    || core.policies.serviceWriterConflict(writer)) return false;
  const { ticket, ...value } = fact;
  const a = checkWorkAttestation({ type: ARRIVAL_TYPE, subject: { ticket, ref: value.ref }, value, nonce: publicationNoticeRef(operation) }, repo);
  const arrival = checkServiceArrival(a);
  if (!core.store.exec(`SELECT 1 FROM tickets WHERE id = ? AND repository_id = ?
    AND NOT EXISTS (SELECT 1 FROM closed_tickets WHERE ticket_id = ?)`, a.subject.ticket, repo, a.subject.ticket).toArray().length) return false;
  const records = new WorkAttestations(core.store, () => core.now());
  if (!records.arrival(repo, a.subject, writer, a.nonce)) recordServiceArrival(core, repo, a, writer, arrival);
  return true;
}
