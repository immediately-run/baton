import type { Store } from '../../src/core/ports';

/** Restore the pre-roster schema and its migration ledger for S-BTN-50. */
export function rewindRosterMigration(store: Store): void {
  store.transaction(() => {
    store.exec('DROP TABLE roster_attestations');
    store.exec('ALTER TABLE repositories DROP COLUMN roster_source');
    store.exec('DELETE FROM _baton_migrations WHERE id = 209');
  });
}
