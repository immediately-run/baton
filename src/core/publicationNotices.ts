import { notifyCore } from './conditions';
import { sha256HexSync } from './policy';
import type { Store } from './ports';
import type { PublicationOperation } from './publicationOperations';

type Key = Pick<PublicationOperation, 'arena' | 'lineage' | 'operation_id'>;
type Notice = Key & Pick<PublicationOperation, 'recovery_repository' | 'responder' | 'deadline'>;
export const PUBLICATION_RECOVERY_NOTICE = 'baton.publication-recovery';

export function publicationNoticeRef(op: Key): string {
  return sha256HexSync(JSON.stringify([op.arena, op.lineage, op.operation_id]));
}

export function publicationNotice(store: Store, now: number, op: Notice, reason: 'response-overdue' | 'conflicting-evidence') {
  if (!op.recovery_repository) return;
  // Needs you can have a wider audience than the recovery CLI.
  notifyCore(store, now, { repo: op.recovery_repository, type: PUBLICATION_RECOVERY_NOTICE,
    ref: publicationNoticeRef(op), detail: { reason, deadline: op.deadline } });
}

export function nextPublicationDeadline(store: Store): number | null {
  return store.exec<{ at: number | null }>(`SELECT MIN(deadline) AS at FROM publication_operations
    WHERE escalated = 0 AND disposition IS NULL`).one().at;
}

/** Called under the alarm's transaction. No reader work is performed by the alarm. */
export function escalatePublications(store: Store, now: number) {
  const due = store.exec<Notice>(`UPDATE publication_operations SET escalated = 1
    WHERE deadline <= ? AND escalated = 0 AND disposition IS NULL
    RETURNING arena, lineage, operation_id, recovery_repository, responder, deadline`, now).toArray();
  for (const op of due) publicationNotice(store, now, op, 'response-overdue');
}
