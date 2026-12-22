import type { Store } from '../../src/core/ports';
import { ROSTER_MIGRATION } from '../../src/core/roster';

/** Restore the pre-roster schema and its migration ledger for S-BTN-50. */
export function rewindRosterMigration(store: Store): void {
  store.transaction(() => {
    // Rewind the dependent schema version too, so MAX(id) describes this
    // fixture and migrate() can apply both migrations again.
    store.exec('DROP TRIGGER runner_receipts_retire');
    store.exec('DROP TABLE runner_receipts');
    store.exec('DELETE FROM _baton_migrations WHERE id = 213');
    store.exec('DROP TABLE roster_attestations');
    store.exec('ALTER TABLE repositories DROP COLUMN roster_source');
    store.exec('DELETE FROM _baton_migrations WHERE id = ?', ROSTER_MIGRATION);
  });
}
