import type { Graph } from './graph';
import type { Store } from './ports';

export function reconcileIntakeContinuation(g: Graph, station: string, leg: string | null, source: string,
  displaced: { station: string; leg: string } | null, unweighed: boolean) {
  return unweighed && displaced?.station === station && leg !== null && leg !== displaced.leg
    && source === 'baton' && g.legs.get(leg)?.reconciles ? leg : null;
}

// S-BTN-45: only Baton can create these continuations. A posted leg, a prior
// claim, or a stale attempt on a different route does not establish one.
export function intakeRecovery(store: Store, repo: string, course: string, g: Graph) {
  const found = new Map<string, string>();
  const rows = store.exec<{ id: string; leg: string | null } & ({ retry: 1 } |
    { retry: 0; source: string; displaced_station: string; displaced_leg: string })>(
    `SELECT d.ticket_id AS id, s.next_leg AS leg, 0 AS retry, s.next_source AS source,
       d.station AS displaced_station, d.leg AS displaced_leg
     FROM reconcile_displaced d JOIN ticket_stations s ON s.ticket_id = d.ticket_id
     JOIN tickets t ON t.id = d.ticket_id
     WHERE t.repository_id = ? AND t.course_id = ? AND s.station = ?
       AND EXISTS (SELECT 1 FROM ticket_evidence e WHERE e.ticket_id = d.ticket_id AND e.weighed_at IS NULL)
     UNION ALL
     SELECT d.ticket_id, s.next_leg, 1, NULL, NULL, NULL
     FROM conditions d JOIN ticket_overrides o ON o.ticket_id = d.ticket_id
     JOIN ticket_stations s ON s.ticket_id = d.ticket_id JOIN tickets t ON t.id = d.ticket_id
     WHERE d.repository_id = ? AND t.course_id = ? AND s.station = ?
       AND d.type = 'baton.retries' AND d.outcome = 'open' AND o.hold = 0
       AND json_extract(o.exhausted_retry_position, '$.awaiting_alarm') IS NULL
       AND json_extract(o.exhausted_retry_position, '$.station') = s.station
       AND json_extract(o.exhausted_retry_position, '$.leg') = s.next_leg
     UNION ALL
     SELECT o.ticket_id, s.next_leg, 1, NULL, NULL, NULL
     FROM ticket_overrides o JOIN ticket_stations s ON s.ticket_id = o.ticket_id
     JOIN tickets t ON t.id = o.ticket_id
     JOIN claims k ON k.id = (SELECT MAX(id) FROM claims WHERE ticket_id = o.ticket_id)
     WHERE t.repository_id = ? AND t.course_id = ? AND s.station = ? AND s.admitted
       AND o.retry_after IS NOT NULL AND o.hold = 0 AND o.exhausted_retry_position IS NULL
       AND k.failed_attempt = 1 AND k.course_id = t.course_id AND k.station = s.station
       AND COALESCE((SELECT l.leg FROM claim_legs l WHERE l.claim_id = k.id ORDER BY l.seq DESC LIMIT 1),
                    k.offered_leg) = s.next_leg`,
    repo, course, g.start, repo, course, g.start, repo, course, g.start);
  for (const r of rows) {
    const leg = r.retry ? r.leg : reconcileIntakeContinuation(g, g.start, r.leg, r.source,
      { station: r.displaced_station, leg: r.displaced_leg }, true);
    if (leg !== null) found.set(r.id, leg);
  }
  return found;
}
