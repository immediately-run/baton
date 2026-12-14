import { resolveLeg, runsOf, type Graph, type Step } from './graph';
import type { Store } from './ports';

export function atRunLimit(graph: Graph, leg: string, ran: number, grants: number): boolean {
  const max = graph.legs.get(leg)?.maxRuns;
  return max != null && ran >= max + grants;
}

/** S-BTN-378: unsupported runs use allowance without joining the completed path. */
export function countedRuns(store: Store, graph: Graph, ticket: string, leg: string, path: Step[], claim: number | null = null): number {
  const restart = store.exec<{ leg: string; history_id: number; path_len: number }>(
    'SELECT leg, history_id, path_len FROM run_restarts WHERE ticket_id = ? ORDER BY history_id DESC, at DESC', ticket).toArray()
    .find((r) => resolveLeg(graph, r.leg) === leg);
  const runs = store.exec<{ leg: string }>(`SELECT l.leg FROM claims c JOIN claim_legs l ON l.claim_id = c.id
    WHERE c.ticket_id = ? AND (c.id = ? OR (c.end_reason = 'released:unsupported' AND l.abandoned_at IS NOT NULL
      AND (? IS NULL OR EXISTS (SELECT 1 FROM ticket_history h WHERE h.ticket_id = c.ticket_id
        AND h.id > ? AND h.run_id = l.run_id AND h.kind = 'leg-started'))))`, ticket, claim,
    restart?.history_id ?? null, restart?.history_id ?? null).toArray();
  return runsOf(graph, leg, [...path.slice(restart?.path_len ?? 0).map((s) => s.leg), ...runs.map((r) => r.leg)]);
}
