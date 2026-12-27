import type { Store } from './ports';

export const CLEAR_HELD_POSITIONS_MIGRATION = 219;

/** R-BTN-83's held-position kinds. The schema keeps no CHECK on them, so a new kind is a code
 * change here, not a table rebuild; every writer and the owner-state import check this list. */
export const HELD_POSITION_KINDS = ['baton', 'owner'] as const;
export type HeldPositionKind = typeof HELD_POSITION_KINDS[number];

/** Why an imported `ticket_overrides` row's held position is malformed, or null when it is sound:
 * all three columns set (a known kind, a station and a leg by name) or all three null. */
export function heldPositionFault(row: Record<string, unknown>, name: RegExp): string | null {
  const { override_kind: kind, route_station: station, route_leg: leg } = row;
  if (kind == null && station == null && leg == null) return null;
  if (kind == null || station == null || leg == null) return 'override_kind, route_station and route_leg are all set or all null';
  if (!(HELD_POSITION_KINDS as readonly unknown[]).includes(kind)) return `override_kind ${JSON.stringify(kind)} is not one of ${HELD_POSITION_KINDS.join(', ')}`;
  if (typeof station !== 'string' || !name.test(station)) return `route_station ${JSON.stringify(station)} is not a station name`;
  if (typeof leg !== 'string' || !name.test(leg)) return `route_leg ${JSON.stringify(leg)} is not a leg name`;
  return null;
}

/** Record an override of the queue just written by the caller in this transaction.
 * Leave any independent hold, expedite or retry data intact. */
export function holdPosition(store: Store, ticket: string, position: { station: string; leg: string; kind: HeldPositionKind }, at: number, actor: string = position.kind): void {
  store.exec(`INSERT INTO ticket_overrides (ticket_id, route_station, route_leg, override_kind, set_by, set_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (ticket_id) DO UPDATE SET route_station = excluded.route_station,
      route_leg = excluded.route_leg, override_kind = excluded.override_kind`,
  ticket, position.station, position.leg, position.kind, actor, at);
}
