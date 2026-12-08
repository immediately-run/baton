import type { Store } from './ports';

/** A live pre-upgrade exhaustion has no retry marker. Its final counted claim supplies the
 *  failed leg and start of the hold even after the event log is archived. `set_at` can change
 *  when the owner expedites the held ticket, so it is not a hold clock. */
export function legacyExhaustion(store: Store, ticket: string) {
  return store.exec<{ leg: string | null; held_at: number }>(
    `SELECT COALESCE((SELECT l.leg FROM claim_legs l WHERE l.claim_id = c.id ORDER BY l.seq DESC LIMIT 1), c.offered_leg) AS leg,
            c.ended_at AS held_at
     FROM claims c WHERE c.ticket_id = ? AND c.failed_attempt = 1 AND c.ended_at IS NOT NULL
     ORDER BY c.ended_at DESC, c.id DESC LIMIT 1`, ticket).toArray()[0];
}
