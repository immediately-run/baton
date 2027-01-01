import { publicationNoticeRef } from '../publicationNotices';
import { BatonError } from '../http';
import { cursorOf, pageOf, queryOf, type ReadRoute } from './kit';

export const PUBLICATION_READS: ReadRoute[] = [{
  action: 'publication.recovery',
  etag: false,
  run(cx, call) {
    queryOf(call);
    const after = cursorOf<number>(cx, call);
    if (after !== null && (!Number.isSafeInteger(after) || after < 1)) throw new BatonError('invalid-params', 'cursor: the previous page’s');
    const limit = 100;
    const rows = cx.sql<{ seq: number; arena: string; lineage: string; operation_id: string; state: string; revision: number;
      dispatched_at: number; responder: string; deadline: number; next_check: number | null; escalated: number; observed_at: number | null; result: string | null }>(`
      SELECT p.rowid AS seq, p.arena, p.lineage, p.operation_id, COALESCE(p.disposition, p.state) AS state, p.revision,
        p.dispatched_at, p.responder, p.deadline, p.next_check, p.escalated, o.observed_at, o.result
      FROM publication_operations p LEFT JOIN publication_observations o USING (arena, lineage, operation_id, revision)
      WHERE p.recovery_repository = ? AND (? IS NULL OR p.rowid < ?) ORDER BY p.rowid DESC LIMIT ?`,
    call.repository, after, after, limit + 1);
    const { items, ...page } = pageOf(cx, call, rows, row => row.seq, limit);
    return { ...page, operations: items.map(r => ({
      ref: publicationNoticeRef(r), state: r.state, revision: r.revision, age_ms: Math.max(0, cx.now() - r.dispatched_at),
      responder: r.responder, deadline: r.deadline, next_check: r.next_check, escalated: !!r.escalated,
      last_observation: r.observed_at === null ? null : { at: r.observed_at, result: r.result },
    })) };
  },
}];
