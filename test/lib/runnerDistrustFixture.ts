import type { Store } from '../../src/core/ports';

export function seedBoardSource(store: Store, repository: string, kind: 'markdown' | 'external'): void {
  store.exec('UPDATE board_head SET source_kind = ? WHERE repository_id = ?', kind, repository);
}

export function seedLegacyProtectionCondition(store: Store, repository: string, at: number): void {
  store.exec("INSERT INTO policy_conditions (repository_id, type, ref, raised_at, detail_json) VALUES (?, 'baton.unprotected', '', ?, '{}')", repository, at);
}
