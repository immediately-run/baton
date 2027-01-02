// R-BTN-12, R-BTN-199. The caller serializes the change with allocation or
// the holder check. Sync never writes a reservation.
import type { BatonCore } from './baton';
import { logEvent, randomHex } from './db';
import { BatonError } from './http';
import type { Store } from './ports';
import { repositoryOf } from './validate';
import { requirePublicationAdmission } from './publicationGuard';

export function reserveExternal(store: Store, now: number, actor: string, ticket: string) {
  requirePublicationAdmission(store, ticket);
  const reservation_id = randomHex(16);
  store.exec('INSERT INTO external_tickets (ticket_id, reservation_id, set_by, set_at) VALUES (?, ?, ?, ?)',
    ticket, reservation_id, actor, now);
  logEvent(store, now, 'override', actor, { execution: 'external', reservation_id }, ticket);
  return reservation_id;
}

/** A delayed release must not stop another claim, including a person's session. */
export function stopHolder(store: Store, now: number, actor: string, ticket: string) {
  store.exec(`INSERT INTO messages (kind, payload_json, from_principal, to_runner_id, to_claim_id, sent_at, status)
    SELECT 'release', json_object('ticket_id', ticket_id, 'claim_id', id, 'reason', 'owner-stop'), ?,
      runner_id, CASE WHEN runner_id IS NULL THEN id END, ?, 'pending'
    FROM claims WHERE ticket_id = ? AND status = 'active'`, actor, now, ticket);
}

export function requestExecution(c: Pick<BatonCore, 'store' | 'now' | 'queues' | 'sql' | 'outsideWork' | 'conditions' | 'stations' | 'blocks' | 'noProgress'>,
  ticket: string, actor: string, execution: 'external' | 'factory', reservation?: string) {
  const row = c.sql<{ reservation_id: string | null; pending: number }>(
    `SELECT e.reservation_id, EXISTS (SELECT 1 FROM claims k WHERE k.ticket_id = t.id
       AND (k.status = 'active' OR (k.status = 'reaped' AND k.fence_pending = 1))) AS pending
     FROM tickets t LEFT JOIN external_tickets e ON e.ticket_id = t.id
     WHERE t.id = ? AND NOT EXISTS (SELECT 1 FROM closed_tickets x WHERE x.ticket_id = t.id)`, ticket)[0];
  if (!row) throw new BatonError('not-found', `${ticket} is not live`);
  const now = c.now();
  const repo = repositoryOf(ticket);
  let reservation_id = row.reservation_id;
  if (execution === 'external') {
    if (reservation_id) return { ok: true, execution, reservation_id, handover_pending: !!row.pending };
    reservation_id = reserveExternal(c.store, now, actor, ticket);
    if (row.pending) stopHolder(c.store, now, actor, ticket);
    c.blocks.cancelWake(repo, ticket);
    c.conditions.closeMissingNext(ticket, now);
    c.conditions.closeCore(repo, 'baton.stalled', null, ticket);
  } else {
    if (!reservation_id || reservation_id !== reservation) throw new BatonError('conflict', `${ticket}: reservation changed`);
    if (row.pending) throw new BatonError('conflict', `${ticket}: wait for the holder and fence to clear`);
    requirePublicationAdmission(c.store, ticket);
    c.store.exec('DELETE FROM external_tickets WHERE ticket_id = ?', ticket);
    logEvent(c.store, now, 'override', actor, { execution, reservation_id }, ticket);
    c.outsideWork.queue(ticket);
    c.noProgress.settle(ticket);
    if (c.stations.missingNext(repo).has(ticket)) c.conditions.arrivalNeedsNext(ticket, now, false);
  }
  c.conditions.contractWaits(repo, now, ticket);
  c.store.exec(`UPDATE course_intake SET dirty = 1 WHERE dirty = 0 AND (repository_id, course_id) =
    (SELECT repository_id, course_id FROM tickets WHERE id = ?)`, ticket);
  c.queues.touch(ticket);
  return execution === 'external' ? { ok: true, execution, reservation_id, handover_pending: !!row.pending } : { ok: true, execution };
}
