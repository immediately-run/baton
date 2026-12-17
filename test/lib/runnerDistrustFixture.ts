import { DROP_PROTECTION_MIGRATION } from '../../src/core/deprecated';
import type { Store } from '../../src/core/ports';

export function seedBoardSource(store: Store, repository: string, kind: 'markdown' | 'external'): void {
  store.exec('UPDATE board_head SET source_kind = ? WHERE repository_id = ?', kind, repository);
}

export function seedLegacyProtectionCondition(store: Store, repository: string, at: number): void {
  store.exec("INSERT INTO policy_conditions (repository_id, type, ref, raised_at, detail_json) VALUES (?, 'baton.unprotected', '', ?, '{}')", repository, at);
}

/** Restore the protection table and mark migration 0208 as not yet applied. */
export function rewindRunnerDistrust(store: Store): void {
  store.exec('DROP INDEX conditions_open_rollouts');
  store.exec('ALTER TABLE repositories DROP COLUMN runner_target');
  store.exec('DELETE FROM _baton_migrations WHERE id > ?', DROP_PROTECTION_MIGRATION);
  store.exec('DELETE FROM _baton_migrations WHERE id = ?', DROP_PROTECTION_MIGRATION);
  store.exec(`CREATE TABLE protection_reports (
    repository_id TEXT NOT NULL PRIMARY KEY REFERENCES repositories(id),
    matched INTEGER NOT NULL, reading_hash TEXT NOT NULL, matched_hash TEXT,
    by TEXT NOT NULL, at INTEGER NOT NULL
  )`);
}
