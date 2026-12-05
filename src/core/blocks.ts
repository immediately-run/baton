import type { AttestationBlock } from './attestationRequirements';
// blocks.ts — why a ticket cannot move, stored, not recomputed (BATON_SPEC §2g R-BTN-75, R-BTN-77,
// R-BTN-78; R3-1251). The one writer of `ticket_blocks` and `tickets.blocked_since`: every cause —
// a snapshot's `blocked_by`, `requires`, `needs` or `decisions`, a fleet count crossing zero, an
// instance changing state, a claim starting or ending — calls `write` (or `held`) inside its own
// transaction, and nothing else writes either. The fleet counts (`fleet_capabilities`,
// `resource_fleet`) are kept here too, rewritten only where they change, and only a crossing of
// zero, or a flip of a resource's blocked condition, rewrites a ticket's rows. A resource's
// usable instances are the repository's — the `service` instance and the account instances that
// serve it and list the repository — one set for every runner granted there (R-BTN-76, B-168).
// Asking reads the rows: one index per question (G-BTN-70). No name a course gives a resource, an
// capability or a decision means anything here: they are compared, never read.
import { executorTypes, uncounted } from './executorCaps';
import { claimFleetSql } from './runnerLiveness';
import { BatonError } from './http';
import { logEvent } from './db';
import { grantedKeySql, isGrantedKey, qualify, repositoryOf, RESOURCE_NAME, TICKET_ID, type OutsideNeed } from './validate';
import { DISPATCH_WINDOW_MS } from './webhook';
import { ticketRepositories } from './codeRepos';
import type { Forge } from './links';
import { underWebBase } from '../shared/links.mjs';
import type { PostedDecisionOption, PostedStation } from './board';
import type { Store } from './ports';
import type { History } from './history';
import { TicketPrerequisites } from './ticketPrerequisites';
import { BATON_DECISIONS, isImplementDependencyDecision, NO_PROGRESS, type BatonDecision } from './decisionTypes';

export const BLOCK_KINDS = ['ticket', 'capability', 'resource', 'decision', 'need', 'attestation'] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];
export interface Block {
  kind: BlockKind; leg?: string; ref: string; since: number; until?: number;
  /** B-133: a `decision` block's computed view — the agent's question (shown as such) and the
   *  exact action each option takes, computed by `decisionOptionActions`, never the packet's
   *  summary of itself. Set on the dashboard's read alone (`view`). */
  binds?: 'gate' | 'advice';
  why?: string;
  asks?: string;
  question?: string;
  options?: (Pick<PostedDecisionOption, 'id' | 'label' | 'recommended'> & { action: string })[];
}
/** A block whose removal cleared a ticket (R-BTN-77's `cleared`). */
export interface Cleared { kind: BlockKind; ref: string; leg?: string }
/** `tickets.answer_lost`: the `resource` rows cleared silently when no one could answer, and the
 *  `blocked_since` they cleared (R-BTN-77 as amended by R3-1251). */
interface LostAnswer { since: number; rows: Cleared[] }
/** A `ticket_blocks` row as a cause asks for it: `leg` '' is the whole ticket. */
interface BlockRow { kind: BlockKind; ref: string; leg: string; until: number | null; binds?: Block['binds']; why?: string | null }
/** What one ticket's row rewrites removed and wrote, keyed by `rowKey`, until its evaluation. */
interface RowChanges { cleared: Map<string, Cleared>; added: Map<string, BlockRow> }
const rowKey = (r: { kind: BlockKind; ref: string; leg?: string }) => `${r.kind}\u0000${r.ref}\u0000${r.leg ?? ''}`;

/** R-BTN-77: an `unblocked` dispatch is coalesced like the sync's (one window, `DISPATCH_WINDOW_MS`),
 *  capped at 100 entries; an `unblocked` message names at most 20 tickets. */
export const UNBLOCKED_DISPATCH_MAX = 100;
export const UNBLOCKED_MESSAGE_MAX = 20;
/** R-BTN-75, §14: how long a capability block or an `unknown` instance waits before Needs you. */
export const NEEDS_YOU_AFTER_MS = 24 * 3_600_000;
/** `blocked` with no `on`: a page's size; `transitive=1`: at most this many levels. */
export const BLOCKED_PAGE = 100;
export const TRANSITIVE_LEVELS = 5;

export interface Ctx {
  store: Store;
  now: () => number;
  /** Whether runner `id` would pass the claim gates for the ticket now (R-BTN-77's messages). */
  fits: (runnerId: number, ticketId: string) => boolean;
  /** R-BTN-80: a ticket's decisions were first stored, or closed — their notices follow, in the
   *  same transaction. */
  decisions: { opened: (ticket: string, ids: string[], at?: number) => void; closed: (ticket: string, ids: string[]) => void };
  /** R-BTN-81: a logged `blocked` or `unblocked` is a history row too. */
  history: Pick<History, 'record'>;
  /** R-BTN-79: whatever is re-evaluated here — the queued leg, the course, the hold — is what
   *  moves a ticket between leg queues, in the same transaction (Queues.touch). */
  queued: (ticketId: string) => void;
  syncWanted: (repository: string) => void;
  attestationBlocks?: (id: string, repo: string, course: string) => AttestationBlock[];
}

/** R-BTN-78: the decisions Baton raises itself, each `asks: owner` on the whole ticket, answered in
 *  Baton (`resolve`). `baton:contract` arrives with B-39. */
/** B-133 (OWASP ASI09): the exact action each option of a decision takes, computed — what
 *  `Claims.resolveDecision` does when the owner answers with that option — beside the packet's
 *  own words, wherever a decision is shown (the dashboard's blocked view, `baton decision
 *  list`). Baton's own decisions offer their fixed `retry`/`park` (they store no options); a
 *  posted decision's option (B-110) records the answer and carries its grant — a grant is runs
 *  of a leg on this ticket, never a credential. Pure, so every surface prints the same action
 *  for the same answer. */
export function decisionOptionActions(decision: string, options: readonly PostedDecisionOption[] | null): (Pick<PostedDecisionOption, 'id' | 'label' | 'recommended'> & { action: string })[] {
  if (isImplementDependencyDecision(decision)) return (options ?? []).map(({ id, label, recommended }) => ({ id, label, recommended,
    action: id === 'park' ? 'sets a parked hold and closes this decision'
      : id === 'depend' ? 'closes this decision once the dependency is on the synced ticket'
        : 'closes this decision and remembers not to ask about this dependency again',
  }));
  if (decision === NO_PROGRESS) return (options ?? []).map(({ id, grants }) => ({ id,
    action: grants ? `grants one more run of ${grants.leg} and closes this decision`
      : id === 'retry' ? 'closes this decision and allows one more claim if the other gates pass'
        : 'sets a parked hold and closes this decision',
  }));
  if ((BATON_DECISIONS as readonly string[]).includes(decision)) {
    return [
      { id: 'retry', action: decision !== 'baton:stalled'
        ? 'lifts the hold and clears its backoff — the failed-attempt count starts again and the ticket becomes claimable'
        : 'closes this decision and restarts the queued leg’s 72-hour stall clock from now' },
      { id: 'park', action: decision !== 'baton:stalled'
        ? 'keeps the hold — the ticket stays parked until an owner lifts the hold'
        : 'holds the ticket (parked) until an owner lifts the hold' },
    ];
  }
  // A posted decision's option: the answer is recorded, the decision and its notices close, the
  // ticket unblocks — and the option's grant, when it carries one, is applied by the answer
  // itself (the owner, 2026-11-03, "The answer carries the grant").
  return (options ?? []).map((o) => ({
    id: o.id,
    ...(o.label !== undefined ? { label: o.label } : {}),
    ...(o.recommended ? { recommended: true } : {}),
    action: o.hold ? 'records this answer, closes the decision, and holds the ticket until an owner lifts the hold' : `records this answer, closes the decision and its notices, and unblocks the ticket${o.grants ? `, granting the leg ‘${o.grants.leg}’ ${o.grants.runs} more run${o.grants.runs === 1 ? '' : 's'} beyond the course’s max_runs` : ''}`,
  }));
}
/** R-BTN-78: a queued leg posted `waiting` this long without a break raises `baton:stalled`. */
export const STALLED_AFTER_MS = 72 * 3_600_000;
/** The waits Baton stores itself, which raise no `baton:stalled`: each is under Needs you
 *  already (`policy` R-BTN-67, `course-changed` R-BTN-83; `input-missing`, `input-version` and
 *  `not-before-invalid` arrive with B-39 and R3-1259), and `time` (R-BTN-89) is a wait by design. */
export const BATON_WAITS = ['policy', 'course-changed', 'input-missing', 'input-version', 'not-before-invalid', 'time'] as const;

/** Rule 3's one definition of a held ticket, as SQL (R-BTN-39): a claim active, completed but
 *  unconfirmed, or reaped with its fence still pending. `Blocks.isHeld` reads it over one
 *  ticket; queries that must exclude held tickets inline it. */
export const HELD_CLAIMS_SQL = `(status = 'active' OR (status = 'completed' AND confirmed_at IS NULL) OR (status = 'reaped' AND fence_pending = 1))`;

/** A live runner as the counts see it: the repositories its key works on, the capabilities it may
 *  use in each (null: all it declares) and what it declares. */
interface FleetRunner {
  id: number;
  repos: Map<string, Set<string> | null>;
  caps: Set<string>;
  /** R-BTN-107: those its executor provides. */
  provided: Set<string>;
}

/** A registered resource as the counts need it: its scope and who serves it, with each instance's
 *  repositories — the `service` instance's own. */
interface ResourceInfo {
  scope: 'account' | 'service';
  instances: Map<string, string[]>;
}

/** What the per-runner answer reads (R-BTN-75, R-BTN-76): rows as the fleet's would be, for one. */
export interface RunnerAnswer {
  blocks: Block[];
  noInstance: { leg: string; resource: string }[];
}

/** The statements G-BTN-70's cost claim rests on — one index each — shared with the test that
 *  checks their query plans. */
export const BLOCK_SQL = {
  /** A ticket's rows, by primary key. */
  rows: 'SELECT kind, leg, ref, since, until, binds, why FROM ticket_blocks WHERE ticket_id = ? ORDER BY kind, ref, leg',
  /** The tickets with a row on any of the refs, through `blocks_by_ref`. */
  on: 'SELECT DISTINCT ticket_id FROM ticket_blocks WHERE repository_id = ? AND kind = ? AND ref IN (SELECT value FROM json_each(?)) ORDER BY ticket_id',
  /** The tickets with a row of the kind, through `blocks_by_ref`. */
  onAny: 'SELECT DISTINCT ticket_id FROM ticket_blocks WHERE repository_id = ? AND kind = ? ORDER BY ticket_id',
  /** A page of the repository's blocked tickets, through `tickets_blocked`. */
  page: 'SELECT id, blocked_since FROM tickets INDEXED BY tickets_blocked WHERE repository_id = ? AND blocked_since IS NOT NULL AND id > ? ORDER BY id LIMIT ?',
} as const;

// Whole-ticket and leg-specific requirements share the same fleet counts.
const CAPABILITY_NEEDS = `SELECT t.repository_id, t.id AS ticket_id, '' AS leg, r.name FROM tickets t JOIN ticket_requires r ON r.ticket_id = t.id
  UNION ALL SELECT t.repository_id, t.id, c.leg, c.capability FROM tickets t JOIN course_leg_capabilities c
    ON c.repository_id = t.repository_id AND c.course_id = t.course_id`;

export class Blocks {
  private readonly ticketPrerequisites: TicketPrerequisites;

  constructor(private readonly c: Ctx) {
    this.ticketPrerequisites = new TicketPrerequisites(c.store, c.now);
  }

  postPrerequisites(repo: string) {
    this.write(this.ticketPrerequisites.posted(repo), ['ticket']);
  }

  refreshPrerequisiteVisibility() {
    this.write(this.ticketPrerequisites.refresh([]), ['ticket']);
  }

  courseCapabilitiesChanged(repo: string) {
    const ids = this.rows<{ id: string }>(`SELECT t.id FROM tickets t WHERE t.repository_id = ? AND (
      EXISTS (SELECT 1 FROM course_leg_capabilities c WHERE c.repository_id = t.repository_id AND c.course_id = t.course_id)
      OR EXISTS (SELECT 1 FROM ticket_blocks b WHERE b.ticket_id = t.id AND b.kind = 'capability' AND b.leg <> ''))`, repo);
    if (!ids.length) return;
    this.recount();
    this.write(ids.map((t) => t.id), ['capability']);
  }

  refreshAttestations(repo: string | null = null) {
    const ids = this.rows<{ id: string }>(`SELECT t.id FROM tickets t JOIN courses c ON c.repository_id = t.repository_id AND c.id = t.course_id
      WHERE (? IS NULL OR t.repository_id = ?) AND (EXISTS (SELECT 1 FROM ticket_blocks b WHERE b.ticket_id = t.id AND b.kind = 'attestation')
        OR EXISTS (SELECT 1 FROM json_each(c.course_json, '$.legs') AS l WHERE json_array_length(l.value, '$.requires.attestations') > 0))`, repo, repo);
    this.write(ids.map((t) => t.id), ['attestation']);
  }

  lapseAttestations(scheduleNext = true): number | null {
    const now = this.c.now();
    const pending = 'lapses_at IS NOT NULL AND lapse_refreshed = 0 AND superseded_by IS NULL AND revoked_at IS NULL';
    const due = this.rows<{ id: number; ticket_id: string }>(`SELECT id, ticket_id FROM attestations WHERE ${pending} AND lapses_at <= ?`, now);
    for (const { id } of due) this.c.store.exec('UPDATE attestations SET lapse_refreshed = 1 WHERE id = ?', id);
    if (due.length) this.write(new Set(due.map((a) => a.ticket_id)), ['attestation']);
    return scheduleNext ? this.rows<{ lapses_at: number }>(`SELECT lapses_at FROM attestations WHERE ${pending} AND lapses_at > ? ORDER BY lapses_at LIMIT 1`, now)[0]?.lapses_at ?? null : null;
  }

  positionChanged(id: string) {
    this.batch(() => {
      this.write([id]);
      this.write(this.ticketPrerequisites.refresh([], id), ['ticket']);
    });
  }

  private rows<T>(q: string, ...p: unknown[]): T[] {
    return this.c.store.exec<T>(q, ...p).toArray();
  }
  private exec(q: string, ...p: unknown[]) {
    return this.c.store.exec(q, ...p);
  }
  private named<T>(q: string, params: Record<string, unknown>): T[] {
    const values: unknown[] = [];
    const sql = q.replace(/:([a-z_]+)/g, (m, name: string) => {
      if (!(name in params)) return m;
      values.push(params[name]);
      return '?';
    });
    return this.rows<T>(sql, ...values);
  }

  /** R-BTN-77 via R-BTN-98: a block change or an instance's change of state drops the
   *  repository's cached recommendations. Baton keeps none since the `recommend` cache was withdrawn,
   *  so this is the seam R3-1269's `fleet_version` bumps through; it does nothing yet. */
  invalidateRecommend(_repository: string | null) {}

  // ── the writer ──────────────────────────────────────────────────────────────────────────

  /**
   * Rewrite the rows of `kinds` for each ticket from their stored causes, writing only what
   * changed, then re-evaluate whether it is blocked. Inside a `batch` the evaluation waits for the
   * batch's end.
   */
  write(ticketIds: Iterable<string>, kinds: readonly BlockKind[] = BLOCK_KINDS, destination?: { leg: string; blocks: AttestationBlock[] }) {
    if (this.pending) return this.rewrite(ticketIds, kinds, this.pending, destination);
    const changes = new Map<string, RowChanges>();
    this.rewrite(ticketIds, kinds, changes, destination);
    this.settle(changes);
  }

  /**
   * Run `fn` with every evaluation its row writes call for deferred to its end, so a transaction
   * that rewrites several kinds of row, or the same kind twice, evaluates each ticket once, after
   * its last row change (R-BTN-75; B-49): a fleet coming back to a ticket that needs a capability
   * and an unavailable resource clears one row and writes the other, and the ticket was blocked
   * throughout. A batch inside a batch joins it. `held` is not deferred: a claim's start or end
   * is its own transition — a start silent, an end an event that wakes no one (R-BTN-77;
   * R-BTN-75 as amended by R3-1254, B-26).
   */
  batch<T>(fn: () => T): T {
    if (this.pending) return fn();
    const changes = new Map<string, RowChanges>();
    this.pending = changes;
    let out: T;
    try {
      out = fn();
    } finally {
      this.pending = null;
    }
    this.settle(changes);
    return out;
  }

  /** The row writes a running `batch` holds for its evaluation; null outside one. */
  private pending: Map<string, RowChanges> | null = null;

  /** Rewrite the rows of `kinds` for each ticket, adding what went and what came to `into`. */
  private rewrite(ticketIds: Iterable<string>, kinds: readonly BlockKind[], into: Map<string, RowChanges>, destination?: { leg: string; blocks: AttestationBlock[] }) {
    const now = this.c.now();
    for (const id of new Set(ticketIds)) {
      const t = this.rows<{ repository_id: string; blocked_by: string; course_id: string }>('SELECT repository_id, blocked_by, course_id FROM tickets WHERE id = ?', id)[0];
      if (!t) continue;
      const want = new Map<string, BlockRow>();
      for (const kind of kinds) {
        const rows = this.desired(id, t.repository_id, t.blocked_by, kind, t.course_id);
        for (const r of rows) if (kind !== 'attestation' || r.leg !== destination?.leg) want.set(rowKey(r), r);
        if (kind === 'attestation' && destination) for (const r of destination.blocks) want.set(rowKey(r), { ...r, until: null });
      }
      const have = this.rows<BlockRow>(
        `SELECT kind, ref, leg, until, binds, why FROM ticket_blocks WHERE ticket_id = ? AND kind IN (SELECT value FROM json_each(?))`, id, JSON.stringify(kinds));
      const c = into.get(id) ?? { cleared: new Map(), added: new Map() };
      into.set(id, c);
      let changed = false;
      for (const h of have) {
        const key = rowKey(h);
        const w = want.get(key);
        if (!w) {
          this.exec('DELETE FROM ticket_blocks WHERE ticket_id = ? AND kind = ? AND ref = ? AND leg = ?', id, h.kind, h.ref, h.leg);
          c.cleared.set(key, { kind: h.kind, ref: h.ref, ...(h.leg ? { leg: h.leg } : {}) });
          changed = true;
        } else if (w.until !== h.until || (w.binds ?? 'gate') !== h.binds || (w.why ?? null) !== h.why) {
          if (w.binds && w.binds !== h.binds) {
            this.exec('DELETE FROM ticket_blocks WHERE ticket_id = ? AND kind = ? AND ref = ? AND leg = ?', id, h.kind, h.ref, h.leg);
            changed = true;
            continue; // Insert below so ready-projection triggers observe the change.
          }
          this.exec('UPDATE ticket_blocks SET until = ?, why = ? WHERE ticket_id = ? AND kind = ? AND ref = ? AND leg = ?', w.until, w.why ?? null, id, h.kind, h.ref, h.leg);
          if (w.why !== undefined) changed = true;
        }
        want.delete(key);
      }
      for (const [key, w] of want) {
        this.exec('INSERT INTO ticket_blocks (repository_id, ticket_id, leg, kind, ref, since, until, binds, why) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', t.repository_id, id, w.leg, w.kind, w.ref, now, w.until, w.binds ?? 'gate', w.why ?? null);
        c.added.set(key, w);
        changed = true;
      }
      if (changed) this.invalidateRecommend(t.repository_id);
    }
  }

  /** Evaluate each ticket once, on what its rows' rewrites cleared and added. */
  private settle(changes: Map<string, RowChanges>) {
    for (const [id, c] of changes) {
      const t = this.rows<{ blocked_since: number | null; answer_lost: string | null }>('SELECT blocked_since, answer_lost FROM tickets WHERE id = ?', id)[0];
      if (!t) continue;
      const cleared = [...c.cleared.values()];
      const added = [...c.added.values()];
      // A `resource` row that went only because no live runner has a usable instance left (the
      // fleet emptied overnight) — its leg still needs the resource, and the count says no one can
      // answer — is an answer lost, not a resource back: like a claim, it clears `blocked_since`
      // without an `unblocked`, and the ticket remembers what it lost, and since when it was
      // blocked, until the fleet can answer again (`settleLost`; R-BTN-77 as amended by R3-1251).
      // A row that went because its need went (the leg moved past, the need was dropped) is an
      // ordinary unblocking. Any other row cleared with a lost one on the queued leg (the capability
      // the same recount brings back, a resource whose reading lapsed in the same tick) leaves the
      // unblocking unknown, so it is a lost answer too: the ticket would still be blocked had the
      // fleet been able to answer, and only the lost rows are kept (R-BTN-77, amended by B-49). A
      // lost row on another next leg never blocked the ticket, so it silences nothing. An answer that
      // comes back blocked on exactly what was lost writes the row again silently, with the evening's
      // `blocked_since`: that `blocked` still stands.
      const marker = t.answer_lost ? (JSON.parse(t.answer_lost) as LostAnswer) : null;
      const lostRows = cleared.filter((r) => r.kind === 'resource' && this.lostAnswer(id, r));
      const queued = this.queuedLeg(id);
      const lost = queued != null && lostRows.some((r) => r.leg === queued);
      const reblock = marker != null && added.length > 0
        && added.every((w) => w.kind === 'resource' && marker.rows.some((r) => r.ref === w.ref && (r.leg ?? '') === w.leg));
      // A logged transition names only the rows whose removal unblocked it: a lost row is not one.
      this.evaluate(id, lost || reblock ? cleared : cleared.filter((r) => !lostRows.includes(r)), lost || reblock, reblock ? marker.since : null);
      if (lost && t.blocked_since != null && this.blockedSince(id) == null) {
        const next: LostAnswer = { since: marker?.since ?? t.blocked_since, rows: [...(marker?.rows ?? []), ...lostRows] };
        this.exec('UPDATE tickets SET answer_lost = ? WHERE id = ?', JSON.stringify(next), id);
      } else if (marker) {
        this.settleLost(id);
      }
    }
  }

  private blockedSince(id: string): number | null {
    return this.rows<{ b: number | null }>('SELECT blocked_since AS b FROM tickets WHERE id = ?', id)[0]?.b ?? null;
  }

  /** Whether a cleared `resource` row is an answer lost: the ticket's leg still needs the resource,
   *  and the fleet's count for it says no live granted runner has a usable instance. */
  private lostAnswer(id: string, c: Cleared): boolean {
    return this.rows(`SELECT 1 FROM leg_needs l JOIN resource_fleet f ON f.repository_id = l.repository_id AND f.resource = l.resource
                      WHERE l.ticket_id = ? AND l.leg = ? AND l.resource = ? AND (f.live_runner = 0 OR f.usable_instances = 0)`, id, c.leg ?? '', c.ref).length > 0;
  }

  /** Settle what a ticket lost its answer for (R-BTN-77 as amended by R3-1251). A lost row is
   *  settled once its need is gone or the fleet can answer for it again; until every one is, the
   *  marker stays. Then, if the ticket is still unblocked, unheld and has a queued leg, the
   *  resource came back while nobody could see it (or its need went meanwhile) — that is the
   *  `unblocked` the evening's `blocked` was owed, with its message and trigger. Blocked again, or
   *  held, it is settled silently. A logged transition settles it too (`evaluate`). */
  private settleLost(id: string) {
    const t = this.rows<{ repository_id: string; blocked_since: number | null; answer_lost: string | null }>(
      'SELECT repository_id, blocked_since, answer_lost FROM tickets WHERE id = ?', id)[0];
    if (!t?.answer_lost) return;
    const marker = JSON.parse(t.answer_lost) as LostAnswer;
    const pending = marker.rows.filter((c) => this.lostAnswer(id, c));
    if (pending.length) return;
    this.exec('UPDATE tickets SET answer_lost = NULL WHERE id = ?', id);
    const queued = this.queuedLeg(id);
    if (t.blocked_since != null || queued == null || this.isHeld(id)) return;
    logEvent(this.c.store, this.c.now(), 'unblocked', 'baton', { ticket: id, cleared: marker.rows }, id);
    this.unblocked(t.repository_id, id, marker.rows);
  }

  /** A claim started, ended, was confirmed or its fence cleared: whether the ticket is held
   *  changed, and only that (R-BTN-75). A start is silent (R-BTN-77); an end, a confirmation and
   *  a fence clear are events — an end is never an unblocking, and one that leaves the ticket
   *  blocked logs `blocked` (R-BTN-75 as amended by R3-1254, B-26). */
  held(ticketId: string, silent: boolean) {
    this.evaluate(ticketId, [], silent);
  }

  /** The rows one kind of cause asks for, from what is stored. */
  private desired(id: string, repo: string, blockedBy: string, kind: BlockKind, course: string): BlockRow[] {
    if (kind === 'attestation') return (this.c.attestationBlocks?.(id, repo, course) ?? []).map((r) => ({ ...r, until: null }));
    if (kind === 'need') return this.outsideNeeds(id).filter((n) => !n.met)
      .map((n) => ({ kind, ref: n.ref, leg: '', until: null }));
    if (kind === 'ticket') {
      // The posted list taken as given: the course's sync knows what is still open (R-BTN-75).
      return [
        ...[...new Set(JSON.parse(blockedBy) as string[])].map((local) => ({ kind, ref: TICKET_ID.test(local) ? local : qualify(repo, local), leg: '', until: null })),
        ...this.rows<{ leg: string; ref: string }>('SELECT DISTINCT leg, ref FROM ticket_dependents WHERE ticket_id = ? AND why IS NOT NULL', id)
          .map((r) => ({ ...r, kind, until: null })),
      ];
    }
    if (kind === 'capability') {
      // Absent from the counts is zero: a count is written for every needed pair (`recount`).
      return this.rows<{ name: string; leg: string }>(
        `SELECT r.name, r.leg FROM (${CAPABILITY_NEEDS}) r LEFT JOIN fleet_capabilities f ON f.repository_id = ? AND f.capability = r.name
         WHERE r.ticket_id = ? AND COALESCE(f.runners, 0) = 0`, repo, id).map((r) => ({ kind, ref: r.name, leg: r.leg, until: null }));
    }
    if (kind === 'resource') {
      // No row while the repository has no live runner or no usable instance: unanswerable, so
      // `no-instance` (R-BTN-76).
      return this.rows<{ leg: string; resource: string }>(
        `SELECT l.leg, l.resource FROM leg_needs l JOIN resource_fleet f ON f.repository_id = l.repository_id AND f.resource = l.resource
         WHERE l.ticket_id = ? AND f.live_runner = 1 AND f.usable_instances > 0 AND f.open_instances = 0`, id)
        .map((n) => ({ kind, ref: n.resource, leg: n.leg, until: this.expectedBack(n.resource) }));
    }
    // The automatic retry leaves the question and its notices open, not the scheduling block.
    return this.rows<{ decision_id: string; leg: string }>(`SELECT d.decision_id, d.leg FROM ticket_decisions d
      LEFT JOIN ticket_overrides o ON o.ticket_id = d.ticket_id WHERE d.ticket_id = ?
      AND NOT (d.source = 'baton' AND d.decision_id = 'baton:retries'
        AND COALESCE(o.hold, 0) = 0 AND o.exhausted_retry_position IS NOT NULL
        AND json_extract(o.exhausted_retry_position, '$.awaiting_alarm') IS NOT 1)`, id)
      .map((d) => ({ kind, ref: d.decision_id, leg: d.leg, until: null }));
  }

  private outsideNeeds(id: string) {
    return this.rows<{ idx: number; need: string; acknowledged: number }>(`SELECT CAST(n.key AS INTEGER) + 1 AS idx, n.value AS need,
      m.idx IS NOT NULL AS acknowledged FROM tickets t, json_each(t.outside_needs) n
      LEFT JOIN person_needs_met m ON m.ticket_id = t.id AND m.idx = CAST(n.key AS INTEGER) + 1
        AND m.text = json_extract(n.value, '$.text') WHERE t.id = ? ORDER BY idx`, id).map((row) => {
      const need = JSON.parse(row.need) as OutsideNeed;
      return { ...need, index: row.idx, ref: `${row.idx}: ${need.kind}:${need.text}`, met: need.kind === 'release' ? need.met : !!row.acknowledged };
    });
  }

  markNeedMet(id: string, index: number, actor: string) {
    const need = this.outsideNeeds(id).find((n) => n.index === index);
    if (need?.kind !== 'person') throw new BatonError('not-found', `no person need ${index} on ${id}`);
    if (!need.met) {
      this.exec('INSERT INTO person_needs_met (ticket_id, idx, text) VALUES (?, ?, ?)', id, index, need.text);
      logEvent(this.c.store, this.c.now(), 'admin', actor, { act: 'need-met', index, text: need.text }, id);
      this.write([id], ['need']);
    }
    return { ok: true };
  }

  /** When the first instance of `resource` is expected back: the earliest `until` of its
   *  unavailable instances, or null when none says. */
  private expectedBack(resource: string): number | null {
    return this.rows<{ u: number | null }>(
      `SELECT MIN(s.until) AS u FROM instance_states s
       WHERE s.state = 'unavailable' AND s.until IS NOT NULL
         AND s.instance IN (SELECT instance FROM instance_serves WHERE resource = ?)`,
      resource)[0]?.u ?? null;
  }

  /** The ticket's queued leg, or null when it has none (R-BTN-83). */
  private queuedLeg(id: string): string | null {
    return this.rows<{ next_leg: string | null }>('SELECT next_leg FROM ticket_stations WHERE ticket_id = ?', id)[0]?.next_leg ?? null;
  }

  /** Whether a claim holds the ticket — rule 3's check, the one definition (R-BTN-75). */
  isHeld(id: string): boolean {
    return this.rows(`SELECT 1 FROM claims WHERE ticket_id = ? AND (${HELD_CLAIMS_SQL}) LIMIT 1`, id).length > 0;
  }

  /** R-BTN-75: blocked when not held, with a queued leg, and with a whole-ticket row or a row on
   *  that leg — a ticket with no queued leg (done, or placed nowhere) is not blocked; `blocked_since`
   *  follows, and its transitions are the `blocked` and `unblocked` events. */
  private evaluate(id: string, cleared: Cleared[], silent: boolean, since: number | null = null) {
    this.c.queued(id);
    const t = this.rows<{ repository_id: string; blocked_since: number | null }>('SELECT repository_id, blocked_since FROM tickets WHERE id = ?', id)[0];
    if (!t) return;
    const queued = this.queuedLeg(id);
    const blocking = queued == null || this.isHeld(id) ? [] : this.rows<{ kind: BlockKind; leg: string; ref: string }>(
      `SELECT kind, leg, ref FROM ticket_blocks WHERE ticket_id = ? AND (leg = '' OR leg = ?) AND binds = 'gate' ORDER BY kind, ref, leg`, id, queued);
    const now = this.c.now();
    if (blocking.length && t.blocked_since == null) {
      // A logged transition ends any lost answer: the events are paired again. A new block while
      // the evening's is still open (a lost answer, then a different block) first closes that one
      // with the `unblocked` it was owed — logged only: the ticket is blocked again at once, so
      // no runner is woken and no trigger is sent (R-BTN-77 as amended by R3-1251).
      const lostRows = silent ? null : this.rows<{ a: string | null }>('SELECT answer_lost AS a FROM tickets WHERE id = ?', id)[0]?.a;
      if (lostRows) logEvent(this.c.store, now, 'unblocked', 'baton', { ticket: id, cleared: (JSON.parse(lostRows) as LostAnswer).rows }, id);
      this.exec(`UPDATE tickets SET blocked_since = ?${silent ? '' : ', answer_lost = NULL'} WHERE id = ?`, since ?? now, id);
      if (!silent) {
        const blocks = blocking.map((b) => ({ kind: b.kind, ref: b.ref, ...(b.leg ? { leg: b.leg } : {}) }));
        logEvent(this.c.store, now, 'blocked', 'baton', { ticket: id, blocks }, id);
        this.c.history.record(id, { kind: 'blocked', detail: { blocks } });
      }
    } else if (!blocking.length && t.blocked_since != null) {
      this.exec(`UPDATE tickets SET blocked_since = NULL${silent ? '' : ', answer_lost = NULL'} WHERE id = ?`, id);
      if (!silent) {
        logEvent(this.c.store, now, 'unblocked', 'baton', { ticket: id, cleared }, id);
        this.c.history.record(id, { kind: 'unblocked', detail: { cleared } });
        this.unblocked(t.repository_id, id, cleared);
      }
    }
  }

  /** A ticket left the board: its rows go with it (its claims and events stay). */
  forget(id: string) {
    this.ticketPrerequisites.forget(id);
    this.exec('DELETE FROM ticket_blocks WHERE ticket_id = ?', id);
    this.exec('DELETE FROM leg_needs WHERE ticket_id = ?', id);
    // Its decisions close with it, and so do their notices (R-BTN-80).
    this.closeDecisions(id, false);
  }

  closeDecisions(id: string, refresh = true) {
    const ids = this.rows<{ decision_id: string }>('SELECT decision_id FROM ticket_decisions WHERE ticket_id = ?', id).map((d) => d.decision_id);
    if (!ids.length) return;
    this.c.decisions.closed(id, ids);
    this.exec('DELETE FROM ticket_decisions WHERE ticket_id = ?', id);
    if (refresh) this.write([id], ['decision']);
  }

  // ── Baton's own decisions (R-BTN-78) ─────────────────────────────────────────────────────

  /** Whether Baton's decision `id` is open on `ticket`. */
  hasDecision(ticket: string, id: BatonDecision): boolean {
    return this.rows(`SELECT 1 FROM ticket_decisions WHERE ticket_id = ? AND decision_id = ? AND source = 'baton'`, ticket, id).length > 0;
  }

  /** Raise Baton's decision `id` on the whole ticket, `asks: owner`, in the caller's transaction:
   *  a `decision` block with its notices (R-BTN-78, R-BTN-80). A decision already open is left. */
  raise(ticket: string, id: BatonDecision, detail: string | null = null, openedAt?: number, options?: PostedDecisionOption[]): boolean {
    if (this.hasDecision(ticket, id)) return false;
    this.exec(`INSERT INTO ticket_decisions (ticket_id, decision_id, leg, asks, url, source, question, options_json) VALUES (?, ?, '', 'owner', NULL, 'baton', ?, ?)`, ticket, id, detail, options ? JSON.stringify(options) : null);
    this.c.decisions.opened(ticket, [id], openedAt);
    this.write([ticket], ['decision']);
    return true;
  }

  batonOptions(ticket: string, id: BatonDecision): PostedDecisionOption[] | null {
    const row = this.rows<{ options_json: string | null }>(`SELECT options_json FROM ticket_decisions WHERE ticket_id = ? AND decision_id = ? AND source = 'baton'`, ticket, id)[0];
    return row?.options_json ? JSON.parse(row.options_json) as PostedDecisionOption[] : null;
  }

  /** Close Baton's decision `id` — answered, or its cause gone — and its notices, with the
   *  `unblocked` its end may bring (R-BTN-77). Returns whether one was open. */
  answer(ticket: string, id: BatonDecision): boolean {
    if (!this.hasDecision(ticket, id)) return false;
    this.exec(`DELETE FROM ticket_decisions WHERE ticket_id = ? AND decision_id = ? AND source = 'baton'`, ticket, id);
    this.c.decisions.closed(ticket, [id]);
    this.write([ticket], ['decision']);
    return true;
  }

  /** B-110 / B-442: the open question on the ticket and the options the owner may answer. */
  postedDecision(ticket: string, id: string): { options: PostedDecisionOption[] } | null {
    const source = isImplementDependencyDecision(id) ? 'baton' : 'sync';
    const row = this.rows<{ options_json: string | null }>('SELECT options_json FROM ticket_decisions WHERE ticket_id = ? AND decision_id = ? AND source = ?', ticket, id, source)[0];
    if (!row) return null;
    try {
      return { options: row.options_json ? (JSON.parse(row.options_json) as PostedDecisionOption[]) : [] };
    } catch {
      return { options: [] };
    }
  }

  /** B-110: the owner answered a sync-posted decision — recorded once, the decision and its
   *  notices closed in the caller's transaction; the sync reads the answer in its observation. */
  answerPosted(ticket: string, id: string, answer: string, owner: string, at: number, label?: string): void {
    this.exec('INSERT INTO decision_answers (ticket_id, decision_id, answer, answered_by, answered_at, answer_label) VALUES (?, ?, ?, ?, ?, ?)', ticket, id, answer, owner, at, label ?? null);
    if (isImplementDependencyDecision(id)) {
      this.answer(ticket, id);
      return;
    }
    this.exec(`DELETE FROM ticket_decisions WHERE ticket_id = ? AND decision_id = ? AND source = 'sync'`, ticket, id);
    this.c.decisions.closed(ticket, [id]);
    this.write([ticket], ['decision']);
  }

  /**
   * The alarm (R-BTN-78): `baton:stalled` on a ticket no hold keeps whose queued leg has been
   * posted `waiting` for 72 hours without a break. Only the waits a sync posts count: the ones
   * Baton stores itself are under Needs you already, and `time` (R-BTN-89) is a wait by design.
   */
  raiseStalled(now: number) {
    const stalled = this.rows<{ ticket_id: string }>(
      `SELECT s.ticket_id FROM ticket_stations s JOIN ticket_next_legs n ON n.ticket_id = s.ticket_id AND n.leg = s.next_leg
       WHERE n.state = 'waiting' AND n.waiting_since <= ? AND COALESCE(n.waiting_on, '') NOT IN (SELECT value FROM json_each(?))
         AND NOT EXISTS (SELECT 1 FROM ticket_overrides o WHERE o.ticket_id = s.ticket_id AND o.hold = 1)
         AND NOT EXISTS (SELECT 1 FROM ticket_decisions d WHERE d.ticket_id = s.ticket_id AND d.decision_id = 'baton:stalled')
       ORDER BY s.ticket_id`, now - STALLED_AFTER_MS, JSON.stringify(BATON_WAITS));
    for (const t of stalled) this.raise(t.ticket_id, 'baton:stalled');
    return stalled.length;
  }

  /** R-BTN-78: `baton:stalled` closes by itself once its ticket's queued leg is no longer posted
   *  waiting — run in the transaction that accepts a repository's snapshot. */
  settleStalled(repo: string) {
    for (const t of this.rows<{ ticket_id: string }>(
      `SELECT d.ticket_id FROM ticket_decisions d JOIN tickets t ON t.id = d.ticket_id
       WHERE d.decision_id = 'baton:stalled' AND d.source = 'baton' AND t.repository_id = ?
         AND NOT EXISTS (SELECT 1 FROM ticket_stations s JOIN ticket_next_legs n ON n.ticket_id = s.ticket_id AND n.leg = s.next_leg
                         WHERE s.ticket_id = d.ticket_id AND n.state = 'waiting')`, repo)) {
      this.answer(t.ticket_id, 'baton:stalled');
    }
  }

  // ── a snapshot's causes: `needs` and `decisions` (R-BTN-76, R-BTN-78) ─────────────────────

  /**
   * Store what a snapshot posts with each placed ticket — the resources each next leg needs and
   * the ticket's open decisions — and clear them for a live ticket it placed nowhere. Returns the
   * tickets whose stored causes changed, for `write`. A need that fails the resource rule is kept
   * out (it blocks nothing); a decision whose id is Baton's own (`baton:`) is dropped, one naming
   * a leg that is not a posted next leg sits on the whole ticket, and a `url` outside the ticket's
   * repositories is dropped — the decision stays (R-BTN-78, §10.4). A well-formed need for a
   * resource not registered is kept (registering it later takes effect) and reported as
   * `<ticket>:needs:<name>:unregistered` (R-BTN-76). What was dropped or is unregistered is returned,
   * for the snapshot's event: logged, never refused.
   */
  posted(repo: string, stations: Map<string, PostedStation>, live: string[]): { changed: string[]; dropped: string[] } {
    const changed: string[] = [];
    const dropped: string[] = [];
    const home = this.rows<{ id: string }>('SELECT id FROM repositories WHERE id = ?', repo)[0];
    const registered = new Set(this.rows<{ name: string }>('SELECT name FROM external_resources').map((r) => r.name));
    const courseNeeds = new Map(this.rows<{ id: string; course_json: string }>('SELECT id, course_json FROM courses WHERE repository_id = ? AND instr(course_json, \'"resources"\') > 0', repo)
      .map(({ id, course_json }) => [id, (JSON.parse(course_json) as { legs: Record<string, { requires?: { resources?: string[] } }> }).legs]));
    const ticketCourses = courseNeeds.size ? new Map(this.rows<{ local_id: string; course_id: string }>('SELECT local_id, course_id FROM tickets WHERE repository_id = ?', repo).map((t) => [t.local_id, t.course_id])) : null;
    // B-241: what the repository's tickets hold — their owner-answered decisions, needs and the
    // sync's decisions — read once for the post, not three times per ticket; each ticket's
    // writes below touch only its own rows.
    // A ticket's id is `<repository>:<local id>`: the repository's rows are a key range.
    const mine = `ticket_id >= ? || ':' AND ticket_id < ? || ';'`;
    const byTicket = <T extends { ticket_id: string }>(list: T[]) => {
      const out = new Map<string, Omit<T, 'ticket_id'>[]>();
      for (const { ticket_id, ...rest } of list) {
        const l = out.get(ticket_id);
        if (l) l.push(rest);
        else out.set(ticket_id, [rest]);
      }
      return out;
    };
    const answeredAll = byTicket(this.rows<{ ticket_id: string; decision_id: string }>(
      `SELECT ticket_id, decision_id FROM decision_answers WHERE ${mine}`, repo, repo));
    const needsAll = byTicket(this.rows<{ ticket_id: string; leg: string; resource: string }>(
      `SELECT ticket_id, leg, resource FROM leg_needs WHERE ${mine} ORDER BY ticket_id, leg, resource`, repo, repo));
    const decisionsAll = byTicket(this.rows<{ ticket_id: string; decision_id: string; leg: string; asks: string; url: string | null; question: string | null; options_json: string | null }>(
      `SELECT ticket_id, decision_id, leg, asks, url, question, options_json FROM ticket_decisions WHERE ${mine} AND source = 'sync' ORDER BY ticket_id, decision_id`, repo, repo));
    // R-BTN-92's link bases, read only when a ticket posts a decision, and once per distinct
    // `repos:` list (B-241) — the home's forge and code repositories are the post's own.
    let reposOf: Map<string, string> | null = null;
    const bases = new Map<string, { forge: Forge; webBase: string }[]>();
    const basesOf = (id: string) => {
      if (!home) return [];
      reposOf ??= new Map(this.rows<{ id: string; repos: string }>('SELECT id, repos FROM tickets WHERE repository_id = ?', repo).map((t) => [t.id, t.repos]));
      const key = reposOf.get(id) ?? '[]';
      let b = bases.get(key);
      if (!b) bases.set(key, (b = ticketRepositories(this.c.store, home.id, JSON.parse(key) as string[])));
      return b;
    };
    for (const local of live) {
      const id = qualify(repo, local);
      const st = stations.get(local) ?? null;
      const legs = new Set((st?.next ?? []).map((n) => n.leg));
      // A need that fails the name rule is dropped; an unregistered one is kept (a later
      // registration takes effect) — both blocking nothing, both logged (R-BTN-76).
      for (const n of st?.next ?? []) for (const r of n.needs ?? []) {
        if (!RESOURCE_NAME.test(r)) dropped.push(`${id}:needs:${r.slice(0, 100)}`);
        else if (!registered.has(r)) dropped.push(`${id}:needs:${r}:unregistered`);
      }
      const configured = courseNeeds.get(ticketCourses?.get(local) ?? '') ?? {};
      const needs = [...new Set([
        ...(st?.next ?? []).flatMap((n) => (n.needs ?? []).filter((r) => RESOURCE_NAME.test(r)).map((r) => `${n.leg}\u0000${r}`)),
        ...Object.entries(configured).flatMap(([leg, def]) => (def.requires?.resources ?? []).map((r) => `${leg}\u0000${r}`)),
      ])].sort();
      const repos = () => basesOf(id);
      // B-110: a decision the owner has answered (`decision_answers`) is never posted open again —
      // a sync that read its observation before the answer would otherwise reopen it.
      const answered = new Set((answeredAll.get(id) ?? []).map((r) => r.decision_id));
      const decisions = (st?.decisions ?? []).filter((d) => {
        if (answered.has(d.id)) return false;
        if (!d.id.startsWith('baton:') && d.id !== 'baton.contract' && !isImplementDependencyDecision(d.id)) return true;
        dropped.push(`${id}:decision:${d.id}`);
        return false;
      }).map((d) => ({
        id: d.id, leg: d.leg && legs.has(d.leg) ? d.leg : '', asks: d.asks, url: d.url && repos().some((b) => underWebBase(d.url!, b.webBase)) ? d.url : null,
        question: d.question ?? null, options: d.options?.length ? JSON.stringify(d.options.map((o) => ({ id: o.id, ...(o.label !== undefined ? { label: o.label } : {}), ...(o.recommended ? { recommended: true } : {}), ...(o.hold ? { hold: o.hold } : {}), ...(o.grants ? { grants: { leg: o.grants.leg, runs: o.grants.runs } } : {}) }))) : null,
      }))
        .sort((a, b) => (a.id < b.id ? -1 : 1));
      const haveNeeds = (needsAll.get(id) ?? []).map((n) => `${n.leg}\u0000${n.resource}`).sort();
      const haveDecisions = decisionsAll.get(id) ?? [];
      const needsChanged = haveNeeds.join('\n') !== needs.join('\n');
      const decisionsChanged = JSON.stringify(haveDecisions.map((d) => ({ id: d.decision_id, leg: d.leg, asks: d.asks, url: d.url, question: d.question, options: d.options_json }))) !== JSON.stringify(decisions);
      if (needsChanged) {
        this.exec('DELETE FROM leg_needs WHERE ticket_id = ?', id);
        for (const n of needs) {
          const [leg, resource] = n.split('\u0000');
          this.exec('INSERT INTO leg_needs (repository_id, ticket_id, leg, resource) VALUES (?, ?, ?, ?)', repo, id, leg, resource);
        }
      }
      if (decisionsChanged) {
        // A snapshot rewrites only the sync's own rows; Baton's are answered in Baton (R-BTN-78).
        this.exec(`DELETE FROM ticket_decisions WHERE ticket_id = ? AND source = 'sync'`, id);
        for (const d of decisions) {
          this.exec(`INSERT INTO ticket_decisions (ticket_id, decision_id, leg, asks, url, source, question, options_json) VALUES (?, ?, ?, ?, ?, 'sync', ?, ?)
                     ON CONFLICT (ticket_id, decision_id) DO NOTHING`, id, d.id, d.leg, d.asks, d.url, d.question, d.options);
        }
        // A decision the snapshot no longer posts is answered — git shows it — and one it posts
        // for the first time is new: their notices close or are queued here (R-BTN-80). One whose
        // `asks` changed now goes to other couriers, so it is closed and queued again; one whose
        // leg or link changed is the same decision, and its notices read it afresh.
        const before = new Map(haveDecisions.map((d) => [d.decision_id, d.asks]));
        const after = new Map(decisions.map((d) => [d.id, d.asks]));
        this.c.decisions.closed(id, [...before].filter(([x, asks]) => after.get(x) !== asks).map(([x]) => x));
        this.c.decisions.opened(id, [...after].filter(([x, asks]) => before.get(x) !== asks).map(([x]) => x));
      }
      if (needsChanged || decisionsChanged) changed.push(id);
    }
    return { changed, dropped };
  }

  /** R-BTN-92's link rule's bases for a ticket: its home repository's `web_base` and each of its
   *  `repos:` as a forge path on the home's host. */
  private ticketRepos(id: string, home: { id: string }): { forge: Forge; webBase: string }[] {
    const repos = JSON.parse(this.rows<{ repos: string }>('SELECT repos FROM tickets WHERE id = ?', id)[0]?.repos ?? '[]') as string[];
    // B-182 (R-BTN-92): each repository a link is judged for carries its own `web_base` — the
    // home's, and each `repos:` name resolving to a `code_repos` entry's (R-BTN-140), whatever
    // its host; while the home lists none, every name keeps today's reading under the home's
    // own host.
    return ticketRepositories(this.c.store, home.id, repos);
  }

  /** Those bases by ticket id, for a reader that judges a link the same way `posted` judges a
   *  decision's `url` (R-BTN-92) — a person leg's question among them (R-BTN-116). */
  linkBases(id: string): string[] {
    const home = this.rows<{ id: string }>('SELECT id FROM repositories WHERE id = ?', repositoryOf(id))[0];
    return home ? this.ticketRepos(id, home).map((b) => b.webBase) : [];
  }

  // ── unblocking wakes work (R-BTN-77) ──────────────────────────────────────────────────────

  private unblocked(repo: string, ticket: string, cleared: Cleared[]) {
    this.c.syncWanted(repo);
    const now = this.c.now();
    const entry = { ticket_id: ticket, cleared };
    // One pending `unblocked` message per alive, idle runner granted on the repository that the
    // ticket would now pass the gates for — updated in place, the oldest dropped past 20.
    // ORDER BY +w.id lets the planner range-scan runners_live rather than walk every runner in id order.
    for (const w of this.named<{ id: number }>(
      `SELECT w.id FROM runners w JOIN credentials c ON c.id = w.credential_id
       WHERE ${claimFleetSql(':now')}
         AND (SELECT COUNT(*) FROM claims k WHERE k.runner_id = w.id AND k.status = 'active') < w.concurrency  -- B-188: a runner with room, not only an idle one
         AND (NOT COALESCE(${grantedKeySql('c.created_by')}, 0) OR EXISTS (SELECT 1 FROM runner_grants g WHERE g.credential_id = w.credential_id AND g.repository_id = :repo AND g.revoked_at IS NULL))
       ORDER BY +w.id`, { now, repo })) {
      if (!this.c.fits(w.id, ticket)) continue;
      const pending = this.rows<{ id: number; payload_json: string }>(`SELECT id, payload_json FROM messages WHERE to_runner_id = ? AND kind = 'unblocked' AND status = 'pending' ORDER BY id DESC LIMIT 1`, w.id)[0];
      if (pending) {
        const list = (JSON.parse(pending.payload_json) as { tickets: { ticket_id: string }[] }).tickets.filter((x) => x.ticket_id !== ticket);
        this.exec('UPDATE messages SET payload_json = ?, sent_at = ? WHERE id = ?', JSON.stringify({ tickets: [...list, entry].slice(-UNBLOCKED_MESSAGE_MAX) }), now, pending.id);
      } else {
        // A delivered one not yet acknowledged is superseded, not re-sent beside the new one: what
        // it named was a cue to ask for recommendations, which the new one is too (§9).
        this.exec(`UPDATE messages SET status = 'expired' WHERE to_runner_id = ? AND kind = 'unblocked' AND status = 'delivered'`, w.id);
        this.exec(`INSERT INTO messages (kind, payload_json, from_principal, to_runner_id, sent_at, status) VALUES ('unblocked', ?, 'baton', ?, ?, 'pending')`,
          JSON.stringify({ tickets: [entry] }), w.id, now);
      }
    }
    // The repository's unblocked trigger, coalesced: one dispatch per window per repository, with
    // a trailing one carrying every ticket the window unblocked (`due`).
    this.queueTrigger(repo, { ticket, cleared });
  }

  /** Idle alerts share the owner's dispatch window, but carry no unblocked tickets. */
  queueIdleTrigger(repo: string): boolean {
    return this.queueTrigger(repo, 'runner-idle');
  }

  private queueTrigger(repo: string, entry: 'runner-idle' | { ticket: string; cleared: { kind: string; ref: string }[] }): boolean {
    if (this.rows<{ t: string | null }>('SELECT unblocked_trigger AS t FROM repositories WHERE id = ?', repo)[0]?.t == null) return false;
    const now = this.c.now();
    const row = this.rows<{ last_sent_at: number | null; pending_json: string }>('SELECT last_sent_at, pending_json FROM unblocked_dispatch WHERE repository_id = ?', repo)[0];
    const pending = [...(row ? (JSON.parse(row.pending_json) as unknown[]) : []), entry];
    const due = row?.last_sent_at == null ? now : Math.max(now, row.last_sent_at + DISPATCH_WINDOW_MS);
    this.exec(`INSERT INTO unblocked_dispatch (repository_id, pending_json, due_at) VALUES (?, ?, ?)
               ON CONFLICT (repository_id) DO UPDATE SET pending_json = excluded.pending_json, due_at = excluded.due_at`, repo, JSON.stringify(pending), due);
    return true;
  }

  /** The unblocked dispatches due now, taken: each repository's window's tickets, at most 100,
   *  the rest counted as `{truncated: n}` (R-BTN-77). The caller sends them after its commit. */
  takeDue(): { repository: string; tickets: unknown[] }[] {
    const now = this.c.now();
    const out: { repository: string; tickets: unknown[] }[] = [];
    for (const r of this.rows<{ repository_id: string; pending_json: string }>(`SELECT repository_id, pending_json FROM unblocked_dispatch WHERE due_at IS NOT NULL AND due_at <= ?`, now)) {
      const all = JSON.parse(r.pending_json) as unknown[];
      // Send every pending unblock in this window. Coalesce idle alerts into one empty
      // dispatch, deferred until a window without unblocks.
      const unblocks = all.filter((entry) => entry !== 'runner-idle');
      const rest = unblocks.length > 0 && unblocks.length < all.length ? ['runner-idle'] : [];
      const tickets = unblocks.length > UNBLOCKED_DISPATCH_MAX
        ? [...unblocks.slice(0, UNBLOCKED_DISPATCH_MAX), { truncated: unblocks.length - UNBLOCKED_DISPATCH_MAX }]
        : unblocks;
      this.exec(`UPDATE unblocked_dispatch SET pending_json = ?, due_at = ?, last_sent_at = ? WHERE repository_id = ?`,
        JSON.stringify(rest), rest.length ? now + DISPATCH_WINDOW_MS : null, now, r.repository_id);
      if (all.length) out.push({ repository: r.repository_id, tickets });
    }
    return out;
  }

  /** When the next trailing dispatch is due, for the alarm. */
  nextDue(): number | null {
    return this.rows<{ d: number | null }>('SELECT MIN(due_at) AS d FROM unblocked_dispatch')[0]?.d ?? null;
  }

  /** The alarm's share: a pending `unblocked` message whose runner stopped being alive expires. */
  expireMessages() {
    this.named(`UPDATE messages SET status = 'expired' WHERE kind = 'unblocked' AND status = 'pending'
                AND to_runner_id NOT IN (SELECT w.id FROM runners w JOIN credentials c ON c.id = w.credential_id WHERE ${claimFleetSql(':now')})`, { now: this.c.now() });
  }

  // ── the fleet counts (R-BTN-75, R-BTN-76) ─────────────────────────────────────────────────

  /** Every live runner — or only `only`, if it is live — with its repositories and capabilities. */
  private fleet(only: number | null = null): FleetRunner[] {
    const now = this.c.now();
    const all = this.rows<{ id: string }>('SELECT id FROM repositories WHERE retired_at IS NULL').map((r) => r.id);
    return this.named<{ id: number; credential_id: string; created_by: string | null }>(
      `SELECT w.id, w.credential_id, c.created_by, c.allowed_capabilities FROM runners w JOIN credentials c ON c.id = w.credential_id WHERE ${claimFleetSql(':now')} AND (:only IS NULL OR w.id = :only) ORDER BY +w.id`, { now, only })
      .map((w) => {
        // R-BTN-58: a key an owner or administrator granted works where it is granted; another
        // (a bearer token, a BATON_KEYS seed key) is bounded by its allow-list on every
        // repository — B-104 (round 2, r2-3): nothing is unbounded, here as in rule 4.
        const granted = isGrantedKey(w.created_by);
        const allowList = () => {
          const cred = this.rows<{ allowed_capabilities: string }>('SELECT allowed_capabilities FROM credentials WHERE id = ?', w.credential_id)[0];
          return new Set<string>(cred ? (JSON.parse(cred.allowed_capabilities) as string[]) : []);
        };
        const wildcards = (set: Set<string>, c: string) => set.has(c) || set.has(`${c.split(':')[0]}:*`);
        const repos = new Map<string, Set<string> | null>(granted
          ? this.rows<{ repository_id: string; capabilities: string }>('SELECT repository_id, capabilities FROM runner_grants WHERE credential_id = ? AND revoked_at IS NULL', w.credential_id)
            .map((g) => {
              const caps = new Set(JSON.parse(g.capabilities) as string[]);
              // The wildcard admits the type's holdings — serve the expanded view.
              return [g.repository_id, new Set([...caps, ...[...this.rows<{ capability: string }>('SELECT capability FROM runner_capabilities WHERE runner_id = ?', w.id).map((r) => r.capability)].filter((c) => c.includes(':') && wildcards(caps, c))])] as [string, Set<string>];
            })
          : all.map((r) => [r, allowList()] as [string, Set<string>]));
        return {
          id: w.id,
          repos,
          ...this.heldBy(w.id),
        };
      });
  }

  private heldBy(runner: number) {
    const held = this.rows<{ capability: string; provided: number }>('SELECT capability, provided FROM runner_capabilities WHERE runner_id = ?', runner);
    return { caps: new Set(held.map((r) => r.capability)), provided: new Set(held.filter((r) => r.provided).map((r) => r.capability)) };
  }

  private resources(): Map<string, ResourceInfo> {
    const out = new Map<string, ResourceInfo>();
    for (const r of this.rows<{ name: string; scope: ResourceInfo['scope'] }>('SELECT name, scope FROM external_resources')) out.set(r.name, { scope: r.scope, instances: new Map() });
    for (const s of this.rows<{ instance: string; resource: string; repositories: string }>(
      `SELECT s.instance, s.resource, i.repositories FROM instance_serves s JOIN resource_instances i ON i.name = s.instance`)) out.get(s.resource)?.instances.set(s.instance, JSON.parse(s.repositories) as string[]);
    return out;
  }

  private states(): Map<string, string> {
    return new Map(this.rows<{ instance: string; state: string }>('SELECT instance, state FROM instance_states').map((s) => [s.instance, s.state]));
  }

  /** The repository's usable instances of `resource` (R-BTN-76): the `service` instance — its own —
   *  and the account instances that serve the resource and list the repository. Every runner
   *  granted there has the same ones, so this takes no runner. */
  private usable(repo: string, resource: string, info: ResourceInfo): string[] {
    if (info.scope === 'service') return [resource];
    return [...info.instances].filter(([, repos]) => repos.includes(repo)).map(([name]) => name);
  }

  /** R-BTN-76: no usable instances means no advice; a missing state counts as unknown.
   * Reads only the accounts this repository may use for this resource (`usable_instances`). */
  resourceUnavailable(repo: string, resource: string): boolean {
    return this.named(`WITH usable(instance) AS (
      SELECT name FROM external_resources WHERE name = :resource AND scope = 'service'
      UNION ALL
      SELECT u.instance FROM external_resources e
      CROSS JOIN usable_instances u ON u.resource = e.name AND u.repository_id = :repo
      WHERE e.name = :resource AND e.scope = 'account'
    )
    SELECT COUNT(*) FROM usable u LEFT JOIN instance_states t ON t.instance = u.instance
    HAVING COUNT(*) > 0 AND COUNT(*) FILTER (WHERE t.state = 'unavailable') = COUNT(*)`, { repo, resource }).length > 0;
  }

  unavailableReadings(repo: string, resources: string[], read: (instance: string) => { available: number; source: string; until: number | null } | undefined) {
    const info = this.resources();
    return resources.flatMap((resource) => {
      const r = info.get(resource);
      return r ? this.usable(repo, resource, r).sort().flatMap((instance) => {
        const reading = read(instance);
        return reading?.available === 0 ? [{ resource, instance, writer: reading.source, until: reading.until }] : [];
      }) : [];
    });
  }

  /**
   * Recount what changed: per (repository, capability) a ticket requires, the live runners granted
   * there that declare it; per (repository, resource) a posted leg needs, the repository's usable
   * instances, how many are not `unavailable`, and whether a live runner is granted there. Only a
   * count crossing zero, or the resource condition (`live_runner AND usable > 0 AND open = 0`)
   * flipping, rewrites the rows of exactly the tickets the indexes name. Cheap to call after
   * anything that could move a count: a runner registering or changing what it declares, liveness
   * (the alarm), a reap, a grant, an instance's state, a resource or instance registered.
   */
  recount() {
    // Both kinds' rows are rewritten before any ticket is evaluated (B-49).
    this.batch(() => this.recountRows());
  }

  private recountRows() {
    const fleet = this.fleet();
    this.exec(`INSERT INTO baton_settings (key, value) VALUES ('fleet_live', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(fleet.map((w) => w.id)));
    const types = new Map<string, Set<string>>();
    const typesIn = (repo: string) => {
      let t = types.get(repo);
      if (!t) types.set(repo, t = executorTypes(this.c.store, repo));
      return t;
    };
    const capsOf = (w: FleetRunner, repo: string) => {
      const g = w.repos.get(repo);
      if (g === undefined) return null;
      // R-BTN-174: declarations alone — the grant bounds holdings (wildcards served expanded by
      // fleet(), an interim credential bounded by its allow-list), its `runner:` capabilities
      // beside them (R-BTN-133), and nothing derived. R-BTN-121 (B-429): a type a course there
      // leaves to the executor counts only from what the executor provides.
      const skip = uncounted(w.caps, w.provided, typesIn(repo));
      if (skip.size) return new Set([...w.caps].filter((c) => !skip.has(c) && (!g || c.startsWith('runner:') || g.has(c))));
      return g ? new Set([...w.caps].filter((c) => c.startsWith('runner:') || g.has(c))) : w.caps;
    };
    // Capabilities.
    const needCaps = this.rows<{ repository_id: string; name: string }>(
      `SELECT DISTINCT repository_id, name FROM (${CAPABILITY_NEEDS})`);
    const haveCaps = new Map(this.rows<{ repository_id: string; capability: string; runners: number }>('SELECT repository_id, capability, runners FROM fleet_capabilities')
      .map((f) => [`${f.repository_id}\u0000${f.capability}`, f.runners]));
    const touched = new Set<string>();
    for (const n of needCaps) {
      const key = `${n.repository_id}\u0000${n.name}`;
      const count = fleet.filter((w) => capsOf(w, n.repository_id)?.has(n.name)).length;
      const before = haveCaps.get(key);
      haveCaps.delete(key);
      if (before === count) continue;
      this.exec(`INSERT INTO fleet_capabilities (repository_id, capability, runners) VALUES (?, ?, ?)
                 ON CONFLICT (repository_id, capability) DO UPDATE SET runners = excluded.runners`, n.repository_id, n.name, count);
      if (before === undefined || (before === 0) !== (count === 0)) {
        for (const t of this.rows<{ ticket_id: string }>(`SELECT DISTINCT ticket_id FROM (${CAPABILITY_NEEDS}) WHERE name = ? AND repository_id = ?`, n.name, n.repository_id)) touched.add(t.ticket_id);
      }
    }
    for (const key of haveCaps.keys()) {
      const [repo, cap] = key.split('\u0000');
      this.exec('DELETE FROM fleet_capabilities WHERE repository_id = ? AND capability = ?', repo, cap);
    }
    if (touched.size) this.write(touched, ['capability']);

    // Resources.
    const info = this.resources();
    const states = this.states();
    const granted = new Set(fleet.flatMap((w) => [...w.repos.keys()]));
    const needs = this.rows<{ repository_id: string; resource: string }>(
      'SELECT DISTINCT l.repository_id, l.resource FROM leg_needs l JOIN external_resources e ON e.name = l.resource');
    const haveRes = new Map(this.rows<{ repository_id: string; resource: string; usable_instances: number; open_instances: number; live_runner: number }>('SELECT * FROM resource_fleet')
      .map((f) => [`${f.repository_id}\u0000${f.resource}`, f]));
    const flipped = new Set<string>();
    for (const n of needs) {
      const key = `${n.repository_id}\u0000${n.resource}`;
      const mine = this.usable(n.repository_id, n.resource, info.get(n.resource)!);
      const live = granted.has(n.repository_id) ? 1 : 0;
      const usable = mine.length;
      const open = mine.filter((i) => (states.get(i) ?? 'unknown') !== 'unavailable').length;
      const before = haveRes.get(key);
      haveRes.delete(key);
      if (before && before.usable_instances === usable && before.open_instances === open && before.live_runner === live) continue;
      this.exec(`INSERT INTO resource_fleet (repository_id, resource, usable_instances, open_instances, live_runner) VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT (repository_id, resource) DO UPDATE SET usable_instances = excluded.usable_instances, open_instances = excluded.open_instances,
                   live_runner = excluded.live_runner`,
        n.repository_id, n.resource, usable, open, live);
      const blocked = (f: { usable_instances: number; open_instances: number; live_runner: number } | undefined) => !!f && f.live_runner === 1 && f.usable_instances > 0 && f.open_instances === 0;
      const answers = (f: { usable_instances: number; live_runner: number } | undefined) => !!f && f.live_runner === 1 && f.usable_instances > 0;
      // The condition flipping rewrites the rows; the fleet becoming able to answer at all settles
      // what the tickets lost while it could not (`settleLost`).
      if (!before || blocked(before) !== blocked({ usable_instances: usable, open_instances: open, live_runner: live }) || answers(before) !== answers({ usable_instances: usable, live_runner: live })) flipped.add(key);
    }
    for (const key of haveRes.keys()) {
      const [repo, resource] = key.split('\u0000');
      this.exec('DELETE FROM resource_fleet WHERE repository_id = ? AND resource = ?', repo, resource);
      flipped.add(key);
    }
    const needers = new Set<string>();
    for (const key of flipped) {
      const [repo, resource] = key.split('\u0000');
      for (const t of this.rows<{ ticket_id: string }>('SELECT ticket_id FROM leg_needs WHERE repository_id = ? AND resource = ?', repo, resource)) needers.add(t.ticket_id);
    }
    if (needers.size) this.write(needers, ['resource']);
  }

  /** Whether the set of live runners changed since the counts were last taken — time alone moves
   *  liveness, so the alarm asks this every tick and recounts only on a change (one read of the
   *  runners, never of the board). */
  liveChanged(ids: number[]): boolean {
    return this.rows<{ value: string }>(`SELECT value FROM baton_settings WHERE key = 'fleet_live'`)[0]?.value !== JSON.stringify(ids);
  }

  /** Instances changed state, were registered, or changed what they serve (R-BTN-76): one recount,
   *  and the expected-back `until` refreshed on the rows of the tickets whose legs need what they serve. */
  instancesChanged(instances: string[]) {
    if (!instances.length) return;
    this.invalidateRecommend(null);
    // The `until` refresh after the recount finds the rows the recount wrote, so it changes no
    // row today; the batch keeps the evaluation at one if it ever does (R-BTN-75; B-49).
    this.batch(() => this.instancesRows(instances));
  }

  private instancesRows(instances: string[]) {
    this.recountRows();
    const served = new Set(this.rows<{ resource: string }>('SELECT DISTINCT resource FROM instance_serves WHERE instance IN (SELECT value FROM json_each(?))', JSON.stringify(instances)).map((r) => r.resource));
    const ids = this.rows<{ ticket_id: string }>('SELECT DISTINCT ticket_id FROM leg_needs WHERE resource IN (SELECT value FROM json_each(?))', JSON.stringify([...served])).map((r) => r.ticket_id);
    if (ids.length) this.write(ids, ['resource']);
  }

  // ── asking (R-BTN-75, §11) ────────────────────────────────────────────────────────────────

  private blockRows(ticketId: string): Block[] {
    return this.rows<{ kind: BlockKind; leg: string; ref: string; since: number; until: number | null; binds: Block['binds']; why: string | null }>(
      BLOCK_SQL.rows, ticketId)
      .map((b) => ({ kind: b.kind, ...(b.leg ? { leg: b.leg } : {}), ref: b.ref, since: b.since, ...(b.kind === 'attestation' ? { binds: b.binds, why: b.why ?? undefined } : {}), ...(b.until != null ? { until: b.until } : {}) }));
  }

  /** One runner's `capability` and `resource` answer for a ticket, computed on the spot: rule 4's
   *  comparison against what it declares and is granted, and its own usable instances. */
  forRunner(runnerId: number, ticketId: string): RunnerAnswer {
    const w = this.fleet(runnerId)[0] ?? { id: runnerId, repos: new Map<string, Set<string> | null>(), caps: new Set<string>(), provided: new Set<string>() };
    const repo = repositoryOf(ticketId);
    const now = this.c.now();
    const g = w.repos.get(repo);
    // B-104 (round 1 B8, round 2 r2-3): the asking runner's own answer is rule 4's — its
    // declarations with the grant's wildcards (fleet() serves them expanded) and `runner:`
    // beside; an interim credential's map entry is its allow-list, never null.
    const grantAdmits = (c: string) => g !== undefined && (g === null || g.has(c));
    const caps = new Set([...w.caps].filter((c) => c.startsWith('runner:') || grantAdmits(c)));
    const blocks: Block[] = this.rows<{ name: string; leg: string }>(`SELECT name, leg FROM (${CAPABILITY_NEEDS}) WHERE ticket_id = ? ORDER BY name`, ticketId)
      .filter((r) => !caps.has(r.name)).map((r) => ({ kind: 'capability' as const, ref: r.name, since: now, ...(r.leg ? { leg: r.leg } : {}) }));
    const info = this.resources();
    const noInstance: RunnerAnswer['noInstance'] = [];
    for (const n of this.rows<{ leg: string; resource: string }>('SELECT leg, resource FROM leg_needs WHERE ticket_id = ? ORDER BY leg, resource', ticketId)) {
      const r = info.get(n.resource);
      if (!r) continue; // an unregistered name blocks nothing (R-BTN-76)
      const mine = this.usable(repo, n.resource, r);
      // Only this runner's usable instances' states are read.
      const stateOf = new Map(this.rows<{ instance: string; state: string; until: number | null }>(
        'SELECT instance, state, until FROM instance_states WHERE instance IN (SELECT value FROM json_each(?))', JSON.stringify(mine)).map((s) => [s.instance, s]));
      if (!mine.length) {
        noInstance.push({ leg: n.leg, resource: n.resource });
        continue;
      }
      if (mine.every((i) => stateOf.get(i)?.state === 'unavailable')) {
        const untils = mine.map((i) => stateOf.get(i)?.until).filter((u): u is number => u != null);
        blocks.push({ kind: 'resource', leg: n.leg, ref: n.resource, since: now, ...(untils.length ? { until: Math.min(...untils) } : {}) });
      }
    }
    return { blocks, noInstance };
  }

  /** `GET …/tickets/{ticket}/blocks[?runner=me]` (R-BTN-75): the rows by primary key, and `other`
   *  — what else keeps it from being offered that is not a block. With a runner, its own
   *  `capability` and `resource` rows replace the fleet's. */
  blocksOf(ticketId: string, runnerId: number | null) {
    const t = this.rows<{ blocked_since: number | null }>('SELECT blocked_since FROM tickets WHERE id = ?', ticketId)[0];
    if (!t) throw new BatonError('not-found', `${ticketId} is not on the board`);
    const now = this.c.now();
    let blocks = this.blockRows(ticketId);
    const other: { kind: string; detail: unknown }[] = [];
    const held = this.rows<{ id: number; status: string }>(`SELECT id, status FROM claims WHERE ticket_id = ? AND (status = 'active' OR (status = 'completed' AND confirmed_at IS NULL)
                                                           OR (status = 'reaped' AND fence_pending = 1)) ORDER BY id`, ticketId);
    for (const h of held) other.push({ kind: h.status === 'active' ? 'claimed' : h.status === 'completed' ? 'unconfirmed-end' : 'fence-pending', detail: { claim_id: h.id } });
    const o = this.rows<{ hold: number; hold_reason: string | null; retry_after: number | null }>('SELECT hold, hold_reason, retry_after FROM ticket_overrides WHERE ticket_id = ?', ticketId)[0];
    if (o?.hold) other.push({ kind: 'hold', detail: { reason: o.hold_reason } });
    if (o?.retry_after != null && o.retry_after > now) other.push({ kind: 'backoff', detail: { retry_after: o.retry_after } });
    const queued = this.queuedLeg(ticketId);
    for (const n of this.rows<{ leg: string; waiting_on: string | null }>(`SELECT leg, waiting_on FROM ticket_next_legs WHERE ticket_id = ? AND state = 'waiting' AND waiting_on IS NOT NULL ORDER BY leg`, ticketId)) {
      other.push({ kind: 'waiting_on', detail: { leg: n.leg, on: n.waiting_on } });
    }
    // R-BTN-67: an owner bar in force on the ticket's course (or every course) and on its queued
    // leg (or every leg), whose tag every live runner granted on the repository carries.
    const repo = repositoryOf(ticketId);
    const course = this.rows<{ course_id: string }>('SELECT course_id FROM tickets WHERE id = ?', ticketId)[0]?.course_id ?? null;
    const live = this.fleet().filter((w) => w.repos.has(repo));
    if (live.length) {
      for (const b of this.rows<{ id: number; tag: string; course: string; legs: string }>(
        `SELECT id, tag, course, legs FROM owner_bars WHERE repository_id = ? AND lifted_at IS NULL AND starts_at <= ? AND (ends_at IS NULL OR ends_at > ?)
           AND (course = '*' OR course = ?) ORDER BY id`, repo, now, now, course)) {
        const legs = JSON.parse(b.legs) as string[];
        if (legs.length && (queued == null || !legs.includes(queued))) continue;
        if (live.every((w) => this.rows('SELECT 1 FROM runner_tags WHERE runner_id = ? AND tag = ?', w.id, b.tag).length)) other.push({ kind: 'bars', detail: { bar: b.id, tag: b.tag } });
      }
    }
    let blocked = t.blocked_since != null;
    if (runnerId != null) {
      const mine = this.forRunner(runnerId, ticketId);
      blocks = [...blocks.filter((b) => b.kind !== 'capability' && b.kind !== 'resource'), ...mine.blocks];
      for (const n of mine.noInstance) other.push({ kind: 'no-instance', detail: n });
      blocked = !held.length && queued != null && blocks.some((b) => !b.leg || b.leg === queued);
    } else {
      // R-BTN-76: with no live runner holding a usable instance the question has no answer.
      for (const n of this.rows<{ leg: string; resource: string }>(
        `SELECT l.leg, l.resource FROM leg_needs l JOIN external_resources e ON e.name = l.resource
         LEFT JOIN resource_fleet f ON f.repository_id = l.repository_id AND f.resource = l.resource
         WHERE l.ticket_id = ? AND (COALESCE(f.live_runner, 0) = 0 OR COALESCE(f.usable_instances, 0) = 0) ORDER BY l.leg, l.resource`, ticketId)) other.push({ kind: 'no-instance', detail: n });
    }
    return { blocked, ...(t.blocked_since != null && runnerId == null ? { since: t.blocked_since } : {}), blocks, other };
  }

  /** Read the stored answers and block rows, never re-evaluate a referenced ticket. */
  prerequisitesOf(id: string, requested: string | null, runner: number | null) {
    const t = this.rows<{ station: string | null; next_leg: string | null; course_id: string }>(
      'SELECT s.station, s.next_leg, t.course_id FROM tickets t LEFT JOIN ticket_stations s ON s.ticket_id = t.id WHERE t.id = ?', id)[0];
    if (!t) throw new BatonError('not-found', `${id} is not on the board`);
    const leg = requested ?? t.next_leg;
    const repo = repositoryOf(id);
    const applies = (legOf: string | undefined) => !legOf || legOf === leg;
    const blocks = new Map(this.blockRows(id).filter((b) => applies(b.leg)).map((b) => [rowKey(b), b]));
    const prerequisites: { kind: string; ref: string; met: boolean; why: string | null; since?: number; until?: number; station?: string | null }[] = [];
    const add = (kind: BlockKind, ref: string, leg: string, why: string | null, detail = {}) => {
      const key = rowKey({ kind, ref, leg });
      const block = why == null ? undefined : blocks.get(key);
      prerequisites.push({ kind, ref, met: why == null, why, ...(block && { since: block.since, ...(block.until != null ? { until: block.until } : {}) }), ...detail });
      if (why != null) blocks.delete(key);
    };
    const indexedTicketRefs = new Set<string>();
    for (const n of this.outsideNeeds(id)) add('need', n.ref, '', n.met ? null : n.text);
    for (const r of this.rows<{ ref: string; leg: string; why: string | null; station: string | null }>(
      'SELECT ref, leg, why, station FROM ticket_dependents WHERE ticket_id = ? AND leg IN (\'\', ?) ORDER BY leg, ref, selector', id, leg)) {
      add('ticket', r.ref, r.leg, r.why, { station: r.station });
      indexedTicketRefs.add(rowKey({ kind: 'ticket', ref: r.ref, leg: r.leg }));
    }
    const typed = runner == null ? new Set<string>() : executorTypes(this.c.store, repo);
    for (const r of this.rows<{ name: string; leg: string }>(`SELECT name, leg FROM (${CAPABILITY_NEEDS}) WHERE ticket_id = ? AND leg IN ('', ?) ORDER BY leg, name`, id, leg)) {
      const key = rowKey({ kind: 'capability', ref: r.name, leg: r.leg });
      const personal = runner == null ? null : this.named<{ declared: number; granted: number }>(`SELECT
        EXISTS (SELECT 1 FROM runner_capabilities WHERE runner_id = w.id AND capability = :cap AND (provided = 1 OR :executor = 0)) AS declared,
        CASE WHEN :builtin THEN 1 WHEN COALESCE(${grantedKeySql('c.created_by')}, 0) THEN EXISTS (
          SELECT 1 FROM runner_grants g JOIN grant_capabilities p USING (credential_id, repository_id)
          WHERE g.credential_id = c.id AND g.repository_id = :repo AND g.revoked_at IS NULL AND p.capability_pattern IN (:cap, :wildcard))
        ELSE EXISTS (SELECT 1 FROM json_each(c.allowed_capabilities) WHERE value = :cap) END AS granted
        FROM runners w JOIN credentials c ON c.id = w.credential_id WHERE w.id = :runner`, {
          runner, repo, cap: r.name, builtin: r.name.startsWith('runner:') ? 1 : 0, executor: typed.has(r.name.split(':')[0]) ? 1 : 0,
          wildcard: r.name.includes(':') ? `${r.name.split(':')[0]}:*` : r.name,
        })[0];
      let why = runner == null ? (blocks.has(key) ? 'no-live-runner' : null)
        : !personal?.declared ? 'not-declared' : !personal.granted ? 'not-granted' : null;
      const seats = why == null ? this.rows<{ id: number; ticket_id: string; capacity: number }>(
        `SELECT k.id, k.ticket_id, c.capacity FROM capability_capacity c JOIN claim_seats s ON s.capability = c.capability
         JOIN claims k ON k.id = s.claim_id WHERE c.capability = ? AND (k.status = 'active' OR (k.status = 'reaped' AND k.fence_pending = 1))
         ORDER BY k.id`, r.name) : [];
      if (seats.length && seats.length >= seats[0].capacity) why = 'full';
      add('capability', r.name, r.leg, why, why === 'full' ? {
        holders: seats.filter((s) => repositoryOf(s.ticket_id) === repositoryOf(id)).map(({ id: claim_id, ticket_id }) => ({ claim_id, ticket_id })),
      } : {});
      blocks.delete(key);
    }
    for (const r of this.rows<{ resource: string; leg: string }>('SELECT resource, leg FROM leg_needs WHERE ticket_id = ? AND leg IN (\'\', ?) ORDER BY leg, resource', id, leg)) {
      const blocked = blocks.has(rowKey({ kind: 'resource', ref: r.resource, leg: r.leg }));
      add('resource', r.resource, r.leg, blocked ? 'unavailable' : null);
    }
    for (const key of indexedTicketRefs) blocks.delete(key);
    for (const b of [...blocks.values()]) add(b.kind, b.ref, b.leg ?? '', b.kind === 'ticket' ? 'not-done' : 'open');
    const at = leg == null ? null : this.rows<{ state: string; waiting_on: string | null }>(
      'SELECT state, waiting_on FROM ticket_next_legs WHERE ticket_id = ? AND leg = ?', id, leg)[0];
    if (leg != null) prerequisites.unshift({ kind: 'station', ref: leg, met: !!at, why: at ? null : 'not-at', station: t.station });
    const now = this.c.now();
    const other: { kind: string; detail: unknown }[] = [];
    if (at?.state === 'waiting' && at.waiting_on) other.push({ kind: 'waiting_on', detail: { leg, on: at.waiting_on } });
    for (const h of this.rows<{ id: number; status: string }>(`SELECT id, status FROM claims WHERE ticket_id = ? AND
      (status = 'active' OR (status = 'completed' AND confirmed_at IS NULL) OR (status = 'reaped' AND fence_pending = 1)) ORDER BY id`, id)) {
      other.push({ kind: h.status === 'active' ? 'claimed' : h.status === 'completed' ? 'unconfirmed-end' : 'fence-pending', detail: { claim_id: h.id } });
    }
    const o = this.rows<{ hold: number; hold_reason: string | null; retry_after: number | null }>(
      'SELECT hold, hold_reason, retry_after FROM ticket_overrides WHERE ticket_id = ?', id)[0];
    if (o?.hold) other.push({ kind: 'hold', detail: { reason: o.hold_reason } });
    if (o?.retry_after != null && o.retry_after > now) other.push({ kind: 'backoff', detail: { retry_after: o.retry_after } });
    // Match the requested leg and use only the eligibility facts needed for the bar, not fleet holdings.
    for (const b of this.named<{ id: number; tag: string }>(`WITH eligible AS (
      SELECT w.id FROM runners w JOIN credentials c ON c.id = w.credential_id WHERE ${claimFleetSql(':now')}
      AND (:runner IS NULL OR w.id = :runner)
      AND (NOT COALESCE(${grantedKeySql('c.created_by')}, 0) OR EXISTS (
        SELECT 1 FROM runner_grants g WHERE g.credential_id = c.id AND g.repository_id = :repo AND g.revoked_at IS NULL))
    ) SELECT b.id, b.tag FROM owner_bars b WHERE b.repository_id = :repo AND b.lifted_at IS NULL
      AND b.starts_at <= :now AND (b.ends_at IS NULL OR b.ends_at > :now) AND b.course IN ('*', :course)
      AND (b.legs = '[]' OR EXISTS (SELECT 1 FROM json_each(b.legs) WHERE value = :leg))
      AND EXISTS (SELECT 1 FROM eligible) AND NOT EXISTS (SELECT 1 FROM eligible w WHERE NOT EXISTS (
        SELECT 1 FROM runner_tags r WHERE r.runner_id = w.id AND r.tag = b.tag)) ORDER BY b.id`,
      { repo, now, runner, course: t.course_id, leg })) other.push({ kind: 'bars', detail: { bar: b.id, tag: b.tag } });
    for (const n of this.rows<{ leg: string; resource: string }>(`SELECT l.leg, l.resource FROM leg_needs l
      JOIN external_resources e ON e.name = l.resource LEFT JOIN resource_fleet f ON f.repository_id = l.repository_id AND f.resource = l.resource
      WHERE l.ticket_id = ? AND l.leg IN ('', ?) AND (COALESCE(f.live_runner, 0) = 0 OR COALESCE(f.usable_instances, 0) = 0)`, id, leg)) {
      other.push({ kind: 'no-instance', detail: n });
    }
    return { leg, ready: at?.state === 'ready' && !other.some((r) => r.kind !== 'no-instance') && prerequisites.every((p) => p.met), prerequisites, other };
  }

  /** `GET …/blocked?on=<kind>:<ref>[&transitive=1]` (R-BTN-75): every ticket of the repository
   *  with a row on it, from `blocks_by_ref`, each with its blocks and whether it is blocked;
   *  `transitive` follows `ticket` rows through tickets blocked on those, at most 5 levels. */
  blockedOn(repo: string, on: { kind: BlockKind; ref: string }, transitive: boolean) {
    const ref = on.kind === 'ticket' && on.ref !== '*' && !TICKET_ID.test(on.ref) ? qualify(repo, on.ref) : on.ref;
    const level = (refs: string[]) => [...new Set(this.rows<{ ticket_id: string }>(
      on.ref === '*' ? BLOCK_SQL.onAny : BLOCK_SQL.on,
      ...(on.ref === '*' ? [repo, on.kind] : [repo, on.kind, JSON.stringify(refs)])).map((r) => r.ticket_id))];
    const seen = new Map<string, number>();
    let frontier = level([ref]);
    for (let depth = 1; frontier.length; depth++) {
      const next: string[] = [];
      for (const id of frontier) if (!seen.has(id)) {
        seen.set(id, depth);
        next.push(id);
      }
      if (!transitive || on.kind !== 'ticket' || on.ref === '*' || depth >= TRANSITIVE_LEVELS) break;
      frontier = next.length ? this.rows<{ ticket_id: string }>(BLOCK_SQL.on, repo, 'ticket', JSON.stringify(next)).map((r) => r.ticket_id) : [];
    }
    return {
      tickets: [...seen].map(([id, depth]) => ({
        ticket_id: id,
        blocked: this.rows<{ b: number | null }>('SELECT blocked_since AS b FROM tickets WHERE id = ?', id)[0]?.b != null,
        ...(transitive ? { level: depth } : {}),
        blocks: this.blockRows(id),
      })),
    };
  }

  /** `GET …/blocked` with no `on`: the repository's blocked tickets from `tickets_blocked`, 100 a
   *  page after `cursor`, and their blocks grouped by kind and `ref`. */
  blockedAll(repo: string, cursor: string | null) {
    const page = this.rows<{ id: string; blocked_since: number }>(
      BLOCK_SQL.page, repo, cursor ?? '', BLOCKED_PAGE + 1);
    const more = page.length > BLOCKED_PAGE;
    const tickets = page.slice(0, BLOCKED_PAGE).map((t) => ({ ticket_id: t.id, since: t.blocked_since, blocks: this.blockRows(t.id) }));
    const groups = new Map<string, { kind: BlockKind; ref: string; tickets: string[] }>();
    for (const t of tickets) {
      for (const b of t.blocks) {
        const key = `${b.kind}\u0000${b.ref}`;
        const g = groups.get(key) ?? { kind: b.kind, ref: b.ref, tickets: [] };
        if (!g.tickets.includes(t.ticket_id)) g.tickets.push(t.ticket_id);
        groups.set(key, g);
      }
    }
    return { tickets, groups: [...groups.values()], ...(more ? { next_cursor: tickets.at(-1)!.ticket_id } : {}) };
  }

  /** §14 Needs you: tickets blocked a day on a capability no live runner has, and instances
   *  `unknown` a day while a posted leg needs what they serve. */
  needsYou(now: number) {
    return {
      blocked_capability: this.rows(`SELECT b.ticket_id, b.ref AS capability, b.since FROM ticket_blocks b JOIN tickets t ON t.id = b.ticket_id
                                     WHERE b.kind = 'capability' AND b.since <= ? AND t.blocked_since IS NOT NULL ORDER BY b.since, b.ticket_id`, now - NEEDS_YOU_AFTER_MS),
      instances_unknown: this.rows(`SELECT s.instance, s.changed_at AS since FROM instance_states s
                                    WHERE s.state = 'unknown' AND s.changed_at <= ?
                                      AND EXISTS (SELECT 1 FROM instance_serves v JOIN leg_needs l ON l.resource = v.resource WHERE v.instance = s.instance)
                                    ORDER BY s.instance`, now - NEEDS_YOU_AFTER_MS),
    };
  }

  /** The dashboard: each repository's blocked tickets with their blocks (§14). A decision block
   *  carries its computed options (B-133): what answering each one does, beside the question. */
  view() {
    const tickets = this.rows<{ id: string; repository_id: string; blocked_since: number }>(
      'SELECT id, repository_id, blocked_since FROM tickets WHERE blocked_since IS NOT NULL ORDER BY repository_id, blocked_since, id LIMIT 500');
    // B-240: the listed tickets' blocks and decisions in one query each, not one per ticket and
    // per decision block — each ticket's blocks in `BLOCK_SQL.rows`' order.
    const ids = JSON.stringify(tickets.map((t) => t.id));
    const blocks = new Map<string, Block[]>();
    for (const b of this.rows<{ ticket_id: string; kind: BlockKind; leg: string; ref: string; since: number; until: number | null; binds: Block['binds']; why: string | null }>(
      'SELECT ticket_id, kind, leg, ref, since, until, binds, why FROM ticket_blocks WHERE ticket_id IN (SELECT value FROM json_each(?)) ORDER BY ticket_id, kind, ref, leg', ids)) {
      const row = { kind: b.kind, ...(b.leg ? { leg: b.leg } : {}), ref: b.ref, since: b.since, ...(b.kind === 'attestation' ? { binds: b.binds, why: b.why ?? undefined } : {}), ...(b.until != null ? { until: b.until } : {}) } as Block;
      const list = blocks.get(b.ticket_id);
      if (list) list.push(row);
      else blocks.set(b.ticket_id, [row]);
    }
    const decisions = new Map(this.rows<{ ticket_id: string; decision_id: string; asks: string; question: string | null; options_json: string | null }>(
      'SELECT ticket_id, decision_id, asks, question, options_json FROM ticket_decisions WHERE ticket_id IN (SELECT value FROM json_each(?))', ids)
      .map((d) => [`${d.ticket_id}\u0000${d.decision_id}`, d]));
    return tickets.map((t) => ({
      ticket_id: t.id, repository_id: t.repository_id, since: t.blocked_since,
      blocks: (blocks.get(t.id) ?? []).map((b) => {
        if (b.kind !== 'decision') return b;
        const d = decisions.get(`${t.id}\u0000${b.ref}`);
        if (!d) return b;
        let options: PostedDecisionOption[] | null = null;
        try {
          options = d.options_json ? (JSON.parse(d.options_json) as PostedDecisionOption[]) : null;
        } catch { /* stored by Blocks.posted from a checked post: never malformed */ }
        return { ...b, asks: d.asks, ...(d.question != null ? { question: d.question } : {}), options: decisionOptionActions(b.ref, options) } as Block;
      }),
    }));
  }

}
