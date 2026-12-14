import { withCore } from '../helpers';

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
