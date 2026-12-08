import type { Store } from '../../src/core/ports';
import { rewindArenaTables } from './migrationRewind';

/** Rewind to before 0174 (and so before 0183's arena table names), restore the two columns 0174
 *  removed, and seed a pre-upgrade repository and instance; the next migrate runs 0174 then 0183. */
export function seedLegacyCheckSettings(store: Pick<Store, 'exec'>, repository: string): void {
  rewindArenaTables(store);
  store.exec('DELETE FROM _baton_migrations WHERE id = 174');
  store.exec("ALTER TABLE repositories ADD COLUMN checks TEXT NOT NULL DEFAULT '{}'");
  store.exec('ALTER TABLE instance_settings ADD COLUMN check_app_id TEXT');
  store.exec("UPDATE repositories SET checks = ?, scope_policy = 'hold' WHERE id = ?", '{"check":{"conclusions":{"passed":"success","failed":"failure"}}}', repository);
  store.exec('UPDATE instance_settings SET check_app_id = ?, link_hosts = ?, session_hosts = ? WHERE id = 1', '12345', '["links.example"]', '[]');
}
