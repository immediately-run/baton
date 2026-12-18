import { withCore } from '../helpers';
import { holdPosition } from '../../src/core/heldPosition';

/** S-BTN-50: recreate the stale station and queue written by the old held-post path. */
export function seedLegacyHeldPlacement(
  ticket: string,
  held: { sha: string; observation: number },
  placement: { station: string; path: { leg: string; reached: string }[] },
  leg: string,
): Promise<void> {
  return withCore((core) => core.store.transaction(() => {
    core.store.exec(`INSERT INTO ticket_stations (ticket_id, station, path, path_len, to_end, next_leg, next_source, snapshot_sha, observation)
      VALUES (?, ?, ?, ?, 1, ?, 'course', ?, ?)`,
    ticket, placement.station, JSON.stringify(placement.path), placement.path.length, leg, held.sha, held.observation);
    core.store.exec(`INSERT INTO ticket_next_legs (ticket_id, leg, state, ready_since) VALUES (?, ?, 'ready', ?)`,
    ticket, leg, core.now());
  }));
}

/** S-BTN-50 (R-BTN-83): an owner's expedite on a ticket, so the export carries a
 *  `ticket_overrides` row whose held-position columns the import then validates. */
export function seedExpediteOverride(ticket: string, at: number): Promise<void> {
  return withCore((core) => {
    core.store.exec(`INSERT INTO ticket_overrides (ticket_id, expedite, set_by, set_at) VALUES (?, 1, 'owner', ?)`, ticket, at);
  });
}

/** S-BTN-50: exercise station deletion independently of a subsequent insert. */
export function replaceHeldStation(ticket: string, sha: string): Promise<{ afterDelete: unknown[] }> {
  return withCore((core) => core.store.transaction(() => {
    holdPosition(core.store, ticket, { station: 'reviewed', leg: 'fix', kind: 'baton' }, core.now());
    core.store.exec('DELETE FROM ticket_stations WHERE ticket_id = ?', ticket);
    const afterDelete = core.sql('SELECT ticket_id FROM ticket_overrides WHERE ticket_id = ?', ticket);
    core.store.exec(`INSERT INTO ticket_stations (ticket_id, station, path, path_len, to_end, next_leg, next_source, snapshot_sha, observation)
      VALUES (?, 'filed', '[]', 0, 1, 'implement', 'baton', ?, 0)`, ticket, sha);
    return { afterDelete };
  }));
}
