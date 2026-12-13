import type { Store } from './ports';

export type HeldPositionKind = 'baton' | 'owner';

/** Record an override of the queue just written by the caller in this transaction.
 * Leave any independent hold, expedite or retry data intact. */
export function holdPosition(store: Store, ticket: string, position: { station: string; leg: string; kind: HeldPositionKind }, at: number): void {
  store.exec(`INSERT INTO ticket_overrides (ticket_id, route_station, route_leg, override_kind, set_by, set_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (ticket_id) DO UPDATE SET route_station = excluded.route_station,
      route_leg = excluded.route_leg, override_kind = excluded.override_kind`,
  ticket, position.station, position.leg, position.kind, position.kind, at);
}
