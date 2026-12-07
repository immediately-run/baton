// B-435 (S-BTN-371): compare accepted position and gate facts, not a runner's explanation
// or the observation and timestamps that change on an otherwise identical sync.
import type { Blocks } from './blocks';
import { IMPLEMENT_DEPENDENCY, NO_PROGRESS } from './decisionTypes';
import { resolveLeg, runsOf, type Graph, type Step } from './graph';
import type { Store } from './ports';
import { repositoryOf } from './registry';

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

type Position = { course: string; station: string; path: string; leg: string; ready: number; grants: string | null };
type SampleState = { at: number; facts: string };

export class NoProgress {
  constructor(private store: Store, private blocks: Pick<Blocks, 'raise' | 'answer' | 'hasDecision' | 'batonOptions'>,
    private graph: (repo: string, course: string) => Graph | null, private now: () => number) {}

  private position(ticket: string) {
    return this.store.exec<Position>(`SELECT t.course_id AS course, s.station, s.path, s.next_leg AS leg,
      COALESCE(n.state = 'ready', 0) AND NOT EXISTS (SELECT 1 FROM ticket_decisions d
        WHERE d.ticket_id = t.id AND d.source = 'baton' AND d.decision_id GLOB ?) AS ready, o.runs_json AS grants
      FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
      LEFT JOIN ticket_next_legs n ON n.ticket_id = t.id AND n.leg = s.next_leg
      LEFT JOIN ticket_overrides o ON o.ticket_id = t.id
      WHERE t.id = ? AND s.next_leg IS NOT NULL AND t.status NOT IN ('done', 'withdrawn', 'superseded')
        AND NOT EXISTS (SELECT 1 FROM closed_tickets c WHERE c.ticket_id = t.id)`, `${IMPLEMENT_DEPENDENCY}*`, ticket).toArray()[0];
  }

  private matchingBars<T extends { legs: string }>(ticket: string, p: Position, bars: T[]): T[] {
    const graph = this.graph(repositoryOf(ticket), p.course);
    return bars.filter(({ legs }) => {
      const names = JSON.parse(legs) as string[];
      return !names.length || names.some((l) => (graph ? resolveLeg(graph, l) : l) === p.leg);
    });
  }

  private state(ticket: string, p: Position, now: number): string {
    const repo = repositoryOf(ticket);
    const read = (sql: string, ...args: (string | number)[]) => this.store.exec(sql, ...args).toArray();
    const ownerBars = this.matchingBars(ticket, p, this.store.exec<{ tag: string; legs: string; applies: string }>(
      `SELECT tag, legs, applies FROM owner_bars WHERE repository_id = ? AND course IN ('*', ?)
      AND lifted_at IS NULL AND starts_at <= ? AND (ends_at IS NULL OR ends_at > ?) ORDER BY tag, legs, applies`,
      repo, p.course, now, now).toArray());
    return JSON.stringify([p.course, p.station, p.path, p.leg, p.grants, ownerBars,
      read('SELECT required_bars FROM repositories WHERE id = ?', repo),
      read('SELECT leg, state, waiting_on FROM ticket_next_legs WHERE ticket_id = ? ORDER BY leg', ticket),
      read('SELECT leg, tag FROM ticket_bars WHERE ticket_id = ? ORDER BY leg, tag', ticket),
      read('SELECT * FROM ticket_decisions WHERE ticket_id = ? AND decision_id <> ? ORDER BY decision_id', ticket, NO_PROGRESS),
      read('SELECT * FROM decision_answers WHERE ticket_id = ? ORDER BY decision_id', ticket),
      read('SELECT * FROM ticket_questions WHERE ticket_id = ? ORDER BY leg', ticket),
    ]);
  }

  private sample(ticket: string) {
    const row = this.store.exec<{ claim_id: number; state: string }>('SELECT claim_id, state FROM suspension_samples WHERE ticket_id = ?', ticket).toArray()[0];
    return row && { claim_id: row.claim_id, state: JSON.parse(row.state) as SampleState };
  }

  private unchanged(ticket: string, p: Position, before: SampleState, after: SampleState): boolean {
    if (before.facts !== after.facts) return false;
    if (before.at >= after.at) return true;
    // Equal endpoints can hide an entire bar window when no alarm ran inside it. A bar
    // lifted before it started was never in force. Check the recorded interval even at end().
    const started = this.store.exec<{ legs: string }>(`SELECT legs FROM owner_bars
      WHERE repository_id = ? AND course IN ('*', ?) AND starts_at > ? AND starts_at <= ?
        AND (lifted_at IS NULL OR lifted_at > starts_at)`, repositoryOf(ticket), p.course, before.at, after.at).toArray();
    return this.matchingBars(ticket, p, started).length === 0;
  }

  private clearSample(ticket: string) {
    this.store.exec('DELETE FROM suspension_samples WHERE ticket_id = ?', ticket);
  }

  option(ticket: string, answer: string) {
    return this.blocks.batonOptions(ticket, NO_PROGRESS)?.find((o) => o.id === answer);
  }

  ended(ticket: string, claim: number, reason: string, station: string, next: string | null) {
    const p = this.position(ticket);
    const previous = this.sample(ticket);
    const waits = next != null && p?.leg !== next && this.store.exec(
      "SELECT 1 FROM ticket_next_legs WHERE ticket_id = ? AND leg = ? AND state = 'waiting'", ticket, next).toArray().length > 0;
    if (!reason.startsWith('suspended:') || !p?.ready || p.station !== station || waits) {
      this.clearSample(ticket);
    } else {
      const at = this.now();
      const state = { at, facts: this.state(ticket, p, at) };
      const repeats = previous && this.unchanged(ticket, p, previous.state, state);
      // Discard any old suspension question before replacing its sample.
      if (previous && !repeats && !this.blocks.batonOptions(ticket, NO_PROGRESS)?.some((o) => o.id === 'grant')) {
        this.blocks.answer(ticket, NO_PROGRESS);
      }
      this.store.exec(`INSERT INTO suspension_samples (ticket_id, claim_id, state) VALUES (?, ?, ?)
        ON CONFLICT(ticket_id) DO UPDATE SET claim_id = excluded.claim_id, state = excluded.state`, ticket, claim, JSON.stringify(state));
      if (repeats && !this.blocks.hasDecision(ticket, NO_PROGRESS)) {
        this.blocks.raise(ticket, NO_PROGRESS, `${p.station}: ${p.leg} made no progress in suspensions of claims ${previous.claim_id} and ${claim}.`,
          undefined, [{ id: 'retry' }, { id: 'park' }]);
      }
    }
    this.settle(ticket, p);
  }

  /** Re-evaluate after a write of accepted facts. A changed sample is discarded even if a
   * later post restores the old state. A retry closes the question but keeps the last sample. */
  settle(ticket: string, p = this.position(ticket)) {
    const sample = this.sample(ticket);
    const at = this.now();
    const changed = sample != null && (!p || !this.unchanged(ticket, p, sample.state, { at, facts: this.state(ticket, p, at) }));
    if (changed) this.clearSample(ticket);
    const options = this.blocks.batonOptions(ticket, NO_PROGRESS);
    const grant = options?.find((o) => o.id === 'grant')?.grants;
    if (options && !grant && (changed || !sample)) this.blocks.answer(ticket, NO_PROGRESS);

    const graph = p?.ready ? this.graph(repositoryOf(ticket), p.course) : null;
    const def = p && graph?.legs.get(p.leg);
    const grants = p?.grants ? JSON.parse(p.grants) as Record<string, number> : {};
    const exhausted = p?.ready && graph && def?.maxRuns != null && !def.person && !def.arrives
      && atRunLimit(graph, p.leg, countedRuns(this.store, graph, ticket, p.leg, JSON.parse(p.path) as Step[]), grants[p.leg] ?? 0);
    if (grant && (!exhausted || grant.leg !== p?.leg)) this.blocks.answer(ticket, NO_PROGRESS);
    if (!exhausted || !p) return;
    const question = `${p.station}: ${p.leg} has no runs left.`;
    if (grant?.leg === p.leg) {
      this.store.exec(`UPDATE ticket_decisions SET question = ?
        WHERE ticket_id = ? AND decision_id = ? AND source = 'baton' AND question IS NOT ?`, question, ticket, NO_PROGRESS, question);
      return;
    }
    if (this.store.exec("SELECT 1 FROM ticket_overrides WHERE ticket_id = ? AND hold_reason = 'parked'", ticket).toArray().length) return;
    this.blocks.answer(ticket, NO_PROGRESS);
    this.blocks.raise(ticket, NO_PROGRESS, question, undefined,
      [{ id: 'grant', grants: { leg: p.leg, runs: 1 } }, { id: 'park' }]);
  }

  settleRepository(repo?: string, includeReady = false) {
    const known = this.store.exec<{ ticket_id: string }>(`SELECT ticket_id FROM suspension_samples
      UNION SELECT ticket_id FROM ticket_decisions WHERE decision_id = ?`, NO_PROGRESS).toArray();
    const ids = new Set(known.map((r) => r.ticket_id).filter((id) => !repo || repositoryOf(id) === repo));
    if (includeReady && repo) {
      for (const { id } of this.store.exec<{ id: string }>(`SELECT t.id FROM tickets t
        JOIN ticket_stations s ON s.ticket_id = t.id
        JOIN ticket_next_legs n ON n.ticket_id = t.id AND n.leg = s.next_leg AND n.state = 'ready'
        WHERE t.repository_id = ? AND (s.path_len > 0 OR EXISTS (SELECT 1 FROM claims c
          JOIN claim_legs l ON l.claim_id = c.id WHERE c.ticket_id = t.id
          AND c.end_reason = 'released:unsupported' AND l.abandoned_at IS NOT NULL))`, repo).toArray()) ids.add(id);
    }
    for (const id of ids) this.settle(id);
  }
}
