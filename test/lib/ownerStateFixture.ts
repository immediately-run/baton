import { withCore } from '../helpers';
import { holdPosition } from '../../src/core/heldPosition';
import { rewindClearHeldPositionsMigration } from './migrationRewind';

/** S-BTN-50: fabricate an empty import target in one host call. Keep the migration
 *  ledger and state version. Only this fixture drops the policy log's append-only
 *  triggers (R-BTN-188); the real target starts empty. */
export function wipeForImport(): Promise<void> {
  return withCore(({ store }) => {
    store.exec('DROP TRIGGER IF EXISTS repository_policies_no_update');
    store.exec('DROP TRIGGER IF EXISTS repository_policies_no_delete');
    const tables = store.exec<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_baton_%' AND name NOT LIKE '_cf_%' AND name != 'state_version'`).toArray();
    let stuck: string[] = [];
    for (let pass = 0; pass < 20; pass++) {
      stuck = [];
      for (const { name } of tables) {
        try {
          store.exec(`DELETE FROM "${name}"`).toArray();
        } catch (e) {
          // A foreign key can keep a parent until its children are gone.
          stuck.push(`${name}: ${String(e).slice(0, 100)}`);
        }
      }
      if (!stuck.length) return;
    }
    throw new Error(`the wipe could not empty the instance: ${stuck.join(' | ')}`);
  });
}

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

/** S-BTN-50: older code could write a pair before its station was placed. */
export function insertStationAfterHeldPair(ticket: string, sha: string, station: string, leg: string): Promise<void> {
  return withCore((core) => core.store.transaction(() => {
    core.store.exec('DELETE FROM ticket_stations WHERE ticket_id = ?', ticket);
    holdPosition(core.store, ticket, { station: 'reviewed', leg: 'fix', kind: 'baton' }, core.now());
    core.store.exec(`INSERT INTO ticket_stations (ticket_id, station, path, path_len, to_end, next_leg, next_source, snapshot_sha, observation)
      VALUES (?, ?, '[]', 0, 1, ?, 'baton', ?, 0)`, ticket, station, leg, sha);
  }));
}

/** S-BTN-50: rewind only B-635 and reproduce the old import and replacement writes. */
export function seedPreRepairHeldPositions(): Promise<void> {
  return withCore((core) => core.store.transaction(() => {
    const store = core.store;
    rewindClearHeldPositionsMigration(store);
    const [position] = core.sql("SELECT * FROM ticket_stations WHERE ticket_id = 'docs:A'");
    store.exec("INSERT INTO pending_owner_state (repository_id, ticket_id, kind, key, row_json) VALUES ('docs', 'docs:A', 'station', '', ?)",
      JSON.stringify(position));
    store.exec("DELETE FROM ticket_stations WHERE ticket_id = 'docs:A'");
    holdPosition(store, 'docs:A', { station: 'filed', leg: 'implement', kind: 'owner' }, core.now());
    for (const ticket of ['docs:B', 'docs:C']) {
      holdPosition(store, ticket, { station: 'pr-open', leg: 'review', kind: 'baton' }, core.now());
    }
  }));
}
