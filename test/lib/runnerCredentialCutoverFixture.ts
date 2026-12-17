import type { Store } from '../../src/core/ports';
import { RUNNER_CUTOVER_MIGRATION } from '../../src/core/runnerKeyPolicy';
import { MIGRATIONS } from '../../src/migrations';

/** Align the installed cutover's observation window with the scenario clock. */
export function seedCutoverCollectionStart(store: Store, at: number): void {
  store.exec('UPDATE runner_cutover SET collect_at = ?', at);
}

/** Mark the historical schemas installed by hand before resuming the production migrator. */
export function seedPreCutoverMigrationLedger(sql: SqlStorage, at: number): void {
  sql.exec('CREATE TABLE _baton_migrations (id INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
  for (const { id } of MIGRATIONS.filter((m) => m.id < RUNNER_CUTOVER_MIGRATION)) {
    sql.exec('INSERT INTO _baton_migrations (id, applied_at) VALUES (?, ?)', id, at);
  }
}
