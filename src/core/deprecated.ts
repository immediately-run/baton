// deprecated.ts — the one writer of the `deprecated-field` events B-166's "part 4's retired
// fields" window (BATON_SPEC_HISTORY, Migrations) and R-BTN-132's board-post window log:
// fields accepted during a compatibility window. One row per field, actor and day is kept,
// and the event is logged only when that row is written, including across restarts.
import { logEvent } from './db';
import { BatonError } from './http';
import type { Store } from './ports';

export const DAY_MS = 86_400_000;
export const DROP_TIERS_MIGRATION = 142;
const TIER_FIELDS = ['ticket.tier', 'heartbeat.tier_ceiling', 'heartbeat.tier_ceilings', 'grant.max_tier', 'repository.tiers', 'tickets.tier'];

export class Deprecated {
  constructor(private readonly store: Store) {}

  /** Start at migration, then close permanently after 30 days without legacy traffic.
   * Keep the last sighting even when today's event has already been emitted. */
  tierFields(now: number, actor: string, fields: string[], what: string, repository: string | null = null) {
    if (!fields.length) return;
    this.store.transaction(() => {
      const last = this.store.exec<{ seen: number }>(`SELECT MAX(seen) AS seen FROM (
        SELECT applied_at AS seen FROM _baton_migrations WHERE id = ?
        UNION ALL SELECT seen_at FROM deprecated_fields WHERE field IN (${TIER_FIELDS.map(() => '?').join(', ')}))`,
      DROP_TIERS_MIGRATION, ...TIER_FIELDS).toArray()[0].seen;
      if (now - last >= 30 * DAY_MS) throw new BatonError('invalid-params', `${fields[0]} is no longer accepted`);
      const day = Math.floor(now / DAY_MS);
      for (const field of fields) {
        const inserted = this.store.exec(`INSERT INTO deprecated_fields (field, actor, day, seen_at) VALUES (?, ?, ?, ?)
          ON CONFLICT (field, actor, day) DO NOTHING RETURNING field`, field, actor, day, now).toArray().length;
        if (inserted) logEvent(this.store, now, 'deprecated-field', actor, { field, what }, null, null, repository);
        else this.store.exec('UPDATE deprecated_fields SET seen_at = CASE WHEN seen_at > ? THEN seen_at ELSE ? END WHERE field = ? AND actor = ? AND day = ?', now, now, field, actor, day);
      }
    });
  }

  /** Log a compatibility field once per actor and day. The field is its wire name;
   *  `what` describes where it was used or which key to write instead. */
  note(now: number, actor: string, field: string, what: string, repository: string | null = null) {
    const day = Math.floor(now / DAY_MS);
    this.store.transaction(() => {
      const inserted = this.store.exec(`INSERT INTO deprecated_fields (field, actor, day, seen_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (field, actor, day) DO NOTHING RETURNING field`, field, actor, day, now).toArray().length;
      if (inserted) logEvent(this.store, now, 'deprecated-field', actor, { field, what }, null, null, repository);
    });
  }
}
