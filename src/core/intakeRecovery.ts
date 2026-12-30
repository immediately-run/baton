import type { Graph } from './graph';
import type { Store } from './ports';

// S-BTN-45: only Baton can create these continuations. A posted leg, a prior
// claim, or a stale attempt on a different route does not establish one.
export function intakeRecovery(store: Store, repo: string, course: string, g: Graph) {
  const found = new Map<string, string>();
  const rows = store.exec<{ id: string; leg: string; retry: number }>(
    `SELECT d.ticket_id AS id, s.next_leg AS leg, 0 AS retry
     FROM reconcile_displaced d JOIN ticket_stations s ON s.ticket_id = d.ticket_id
     JOIN tickets t ON t.id = d.ticket_id
     WHERE t.repository_id = ? AND t.course_id = ? AND s.station = ?
       AND d.station = s.station AND s.next_source = 'baton' AND s.next_leg <> d.leg
       AND EXISTS (SELECT 1 FROM ticket_evidence e WHERE e.ticket_id = d.ticket_id AND e.weighed_at IS NULL)
     UNION ALL
     SELECT d.ticket_id, s.next_leg, 1
     FROM conditions d JOIN ticket_overrides o ON o.ticket_id = d.ticket_id
     JOIN ticket_stations s ON s.ticket_id = d.ticket_id JOIN tickets t ON t.id = d.ticket_id
     WHERE d.repository_id = ? AND t.course_id = ? AND s.station = ?
       AND d.type = 'baton.retries' AND d.outcome = 'open' AND o.hold = 0
       AND json_extract(o.exhausted_retry_position, '$.awaiting_alarm') IS NULL
       AND json_extract(o.exhausted_retry_position, '$.station') = s.station
       AND json_extract(o.exhausted_retry_position, '$.leg') = s.next_leg
     UNION ALL
     SELECT o.ticket_id, s.next_leg, 1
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
    if (r.retry || g.legs.get(r.leg)?.reconciles) found.set(r.id, r.leg);
  }
  return found;
}
