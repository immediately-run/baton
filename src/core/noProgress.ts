// B-435 (S-BTN-371): compare accepted position and gate facts, not a runner's explanation
// or the observation and timestamps that change on an otherwise identical sync.
import { DEPENDENCY, NO_PROGRESS, type Conditions } from './conditions';
import { resolveLeg, type Graph, type Step } from './graph';
import type { Store } from './ports';
import { repositoryOf } from './registry';
import { atRunLimit, countedRuns } from './runRestarts';

type Position = { course: string; station: string; path: string; leg: string; ready: number; grants: string | null };
type SampleState = { at: number; facts: string };

export class NoProgress {
  constructor(private store: Store, private conditions: Pick<Conditions, 'raiseBlocking' | 'closeBlocking' | 'refreshBlocks'>,
    private graph: (repo: string, course: string) => Graph | null, private now: () => number) {}

  private position(ticket: string) {
    return this.store.exec<Position>(`SELECT t.course_id AS course, s.station, s.path, s.next_leg AS leg,
      COALESCE(n.state = 'ready', 0) AND NOT EXISTS (SELECT 1 FROM external_tickets e WHERE e.ticket_id = t.id)
        AND NOT EXISTS (SELECT 1 FROM conditions d
        WHERE d.ticket_id = t.id AND d.outcome = 'open' AND d.type = ?) AS ready, o.runs_json AS grants
      FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
      LEFT JOIN ticket_next_legs n ON n.ticket_id = t.id AND n.leg = s.next_leg
      LEFT JOIN ticket_overrides o ON o.ticket_id = t.id
      WHERE t.id = ? AND s.next_leg IS NOT NULL AND t.status NOT IN ('done', 'withdrawn', 'superseded')
        AND NOT EXISTS (SELECT 1 FROM closed_tickets c WHERE c.ticket_id = t.id)`, DEPENDENCY, ticket).toArray()[0];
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
    const facts = [p.course, p.station, p.path, p.leg, p.grants, ownerBars,
      read('SELECT required_bars FROM repositories WHERE id = ?', repo),
      read('SELECT leg, state, waiting_on FROM ticket_next_legs WHERE ticket_id = ? ORDER BY leg', ticket),
      read('SELECT leg, tag FROM ticket_bars WHERE ticket_id = ? ORDER BY leg, tag', ticket),
      read('SELECT * FROM ticket_decisions WHERE ticket_id = ? ORDER BY decision_id', ticket),
      read('SELECT * FROM decision_answers WHERE ticket_id = ? ORDER BY decision_id', ticket),
      read('SELECT * FROM ticket_questions WHERE ticket_id = ? ORDER BY leg', ticket),
      read(`SELECT id, outcome, restart FROM conditions WHERE ticket_id = ? AND type <> ?
        AND (outcome = 'open' OR restart IS NOT NULL) ORDER BY id`, ticket, NO_PROGRESS),
      read('SELECT leg, history_id FROM run_restarts WHERE ticket_id = ? ORDER BY leg', ticket),
    ];
    // Omit empty condition/restart facts, but retain all 12 slots in a pre-migration sample.
    while (facts.length > 12 && Array.isArray(facts.at(-1)) && (facts.at(-1) as unknown[]).length === 0) facts.pop();
    return JSON.stringify(facts);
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

  private open(ticket: string) {
    return this.store.exec<{ leg: string | null; station: string | null; grant: number }>(`SELECT detail_json->>'$.leg' AS leg,
      detail_json->>'$.station' AS station, json_type(restarts_json, '$.grant') IS NOT NULL AS grant
      FROM conditions WHERE ticket_id = ? AND type = ? AND outcome = 'open'`, ticket, NO_PROGRESS).toArray()[0];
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
      if (previous && !repeats && !this.open(ticket)?.grant) {
        this.conditions.closeBlocking(ticket, NO_PROGRESS);
      }
      this.store.exec(`INSERT INTO suspension_samples (ticket_id, claim_id, state) VALUES (?, ?, ?)
        ON CONFLICT(ticket_id) DO UPDATE SET claim_id = excluded.claim_id, state = excluded.state`, ticket, claim, JSON.stringify(state));
      const open = this.open(ticket);
      const elsewhere = open?.grant && open.leg !== p.leg;
      if (repeats && (!open || elsewhere)) {
        // One question is open at a time, and this leg's repeat is the one that blocks it.
        if (elsewhere) this.conditions.closeBlocking(ticket, NO_PROGRESS);
        this.conditions.raiseBlocking(NO_PROGRESS, ticket, { retry: 'Allow one more claim', park: 'Hold the ticket' },
          { station: p.station, leg: p.leg, claims: [previous.claim_id, claim] });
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
    const open = this.open(ticket);
    if (open && !open.grant && (changed || !sample)) this.conditions.closeBlocking(ticket, NO_PROGRESS);

    const graph = p ? this.graph(repositoryOf(ticket), p.course) : null;
    const exhausted = !!p?.ready && !!graph && this.exhausted(ticket, p, graph, p.leg);
    // The cause of a `grant` question is that its leg has no runs left at this station. The sync
    // can queue another leg here meanwhile (stale tests queue the gate): that leg is offered,
    // and the owner can still answer.
    const stands = !!open?.grant && !!open.leg && !!p && !!graph && open.station === p.station
      && !!graph.legs.get(open.leg)?.from.includes(p.station) && this.exhausted(ticket, p, graph, open.leg);
    if (stands) this.conditions.refreshBlocks(ticket);
    else if (open?.grant) this.conditions.closeBlocking(ticket, NO_PROGRESS);
    if (!exhausted || !p || (stands && open?.leg === p.leg)) return;
    if (this.store.exec("SELECT 1 FROM ticket_overrides WHERE ticket_id = ? AND hold_reason = 'parked'", ticket).toArray().length) return;
    this.conditions.closeBlocking(ticket, NO_PROGRESS);
    this.conditions.raiseBlocking(NO_PROGRESS, ticket, { grant: 'Restart the leg count', park: 'Hold the ticket' },
      { station: p.station, leg: p.leg });
  }

  /** A runner leg with no runs left, by Baton's own count. */
  private exhausted(ticket: string, p: Position, graph: Graph, leg: string): boolean {
    const def = graph.legs.get(leg);
    if (def?.maxRuns == null || def.person || def.arrives) return false;
    const grants = p.grants ? JSON.parse(p.grants) as Record<string, number> : {};
    return atRunLimit(graph, leg, countedRuns(this.store, graph, ticket, leg, JSON.parse(p.path) as Step[]), grants[leg] ?? 0);
  }

  settleRepository(repo?: string, includeReady = false) {
    const known = this.store.exec<{ ticket_id: string }>(`SELECT ticket_id FROM suspension_samples
      UNION SELECT ticket_id FROM conditions WHERE type = ? AND outcome = 'open'`, NO_PROGRESS).toArray();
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
