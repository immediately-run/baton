import type { Store } from '../../src/core/ports';
import { ROSTER_MIGRATION } from '../../src/core/roster';

/** Restore the pre-roster schema and its migration ledger for S-BTN-50. */
export function rewindRosterMigration(store: Store): void {
  store.transaction(() => {
    // Rewind later migrations too, so MAX(id) describes the fixture.
    store.exec('DROP TRIGGER runner_pin_notice_reap');
    store.exec('DROP INDEX conditions_open_rollouts');
    store.exec('ALTER TABLE repositories DROP COLUMN runner_target');
    store.exec('DELETE FROM _baton_migrations WHERE id = 218');
    store.exec('DROP TRIGGER runner_receipts_retire');
    store.exec('DROP TABLE runner_receipts');
    store.exec('DELETE FROM _baton_migrations WHERE id = 213');
    store.exec('DROP TABLE roster_attestations');
    store.exec('ALTER TABLE repositories DROP COLUMN roster_source');
    store.exec('DELETE FROM _baton_migrations WHERE id = ?', ROSTER_MIGRATION);
  });
}
