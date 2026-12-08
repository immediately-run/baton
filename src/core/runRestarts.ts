import { resolveLeg, runsOf, type Graph, type Step } from './graph';
import type { Store } from './ports';

/** R-BTN-63: a restart keeps the traversal; only runs after its boundary use the new allowance. */
export function countedRuns(store: Store, graph: Graph, ticket: string, leg: string, path: Step[], claim: number | null = null): number {
  const restart = store.exec<{ leg: string; path_len: number; last_claim: number }>(`SELECT r.leg,
    COALESCE(h.detail_json->>'$.path_len', 0) AS path_len, COALESCE(h.detail_json->>'$.last_claim', 0) AS last_claim
    FROM run_restarts r LEFT JOIN ticket_history h ON h.id = r.history_id AND h.ticket_id = r.ticket_id
    WHERE r.ticket_id = ? ORDER BY r.history_id DESC`, ticket).toArray();
  const boundary = restart.find((r) => resolveLeg(graph, r.leg) === leg);
  const runs = store.exec<{ leg: string }>(`SELECT l.leg FROM claims c JOIN claim_legs l ON l.claim_id = c.id
    WHERE c.ticket_id = ? AND c.id > ? AND (c.id = ? OR (c.end_reason = 'released:unsupported' AND l.abandoned_at IS NOT NULL))`,
  ticket, boundary?.last_claim ?? 0, claim).toArray();
  return runsOf(graph, leg, [...path.slice(boundary?.path_len ?? 0).map((s) => s.leg), ...runs.map((r) => r.leg)]);
}
