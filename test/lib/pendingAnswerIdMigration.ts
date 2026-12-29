import type { Store } from '../../src/core/ports';
import { PENDING_ANSWER_ID_MIGRATION } from '../../src/core/questions';

/** Restore the pre-migration schema without removing any deferred answers. */
export function rewindPendingAnswerIdMigration(store: Store): void {
  store.transaction(() => {
    store.exec('ALTER TABLE ticket_questions DROP COLUMN pending_id');
    store.exec('DELETE FROM _baton_migrations WHERE id = ?', PENDING_ANSWER_ID_MIGRATION);
  });
}
