import { BatonError } from '../http';
import { cursorOf, PAGE_DEFAULT, pageOf, queryOf, type ReadRoute } from './kit';

export const PUBLICATION_READS: ReadRoute[] = [{
  action: 'publication.recovery',
  etag: false,
  run(cx, call) {
    queryOf(call);
    const after = cursorOf<[number, string]>(cx, call);
    if (after !== null && (!Array.isArray(after) || after.length !== 2 || !Number.isSafeInteger(after[0]) ||
      typeof after[1] !== 'string' || !/^[0-9a-f]{64}$/.test(after[1]))) {
      throw new BatonError('invalid-params', 'cursor: must be from the previous page');
    }
    const rows = cx.sql<{ recovery_ref: string; state: string; revision: number;
      dispatched_at: number; responder: string; deadline: number; next_check: number | null; escalated: number; observed_at: number | null; result: string | null }>(`
      SELECT p.recovery_ref, COALESCE(p.disposition, p.state) AS state, p.revision,
        p.dispatched_at, p.responder, p.deadline, p.next_check, p.escalated, o.observed_at, o.result
      FROM publication_operations p LEFT JOIN publication_observations o USING (arena, lineage, operation_id, revision)
      WHERE p.recovery_repository = ? AND p.recovery_ref IS NOT NULL
        ${after === null ? '' : 'AND (p.dispatched_at, p.recovery_ref) < (?, ?)'}
      ORDER BY p.dispatched_at DESC, p.recovery_ref DESC LIMIT ?`,
    call.repository, ...(after ?? []), PAGE_DEFAULT + 1);
    const { items, ...page } = pageOf(cx, call, rows, row => [row.dispatched_at, row.recovery_ref]);
    return { ...page, operations: items.map(r => ({
      ref: r.recovery_ref, state: r.state, revision: r.revision, age_ms: Math.max(0, cx.now() - r.dispatched_at),
      responder: r.responder, deadline: r.deadline, next_check: r.next_check, escalated: !!r.escalated,
      last_observation: r.observed_at === null ? null : { at: r.observed_at, result: r.result },
    })) };
  },
}];
