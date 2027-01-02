import type { Conditions } from './conditions';
import type { AttestationBlock } from './attestationRequirements';
// blocks.ts — why a ticket cannot move, stored, not recomputed (BATON_SPEC §2g R-BTN-75, R-BTN-77,
// R-BTN-78; R3-1251). The one writer of `ticket_blocks` and `tickets.blocked_since`: every cause —
// a snapshot's prerequisites and decisions, a fleet capability crossing zero, or a claim
// starting or ending -- calls `write` (or `held`) inside its own transaction.
// Asking reads the rows: one index per question (G-BTN-70).
import { executorTypes, uncounted } from './executorCaps';
import { claimFleetSql } from './runnerLiveness';
import { BatonError } from './http';
import { logEvent } from './db';
import { grantedKeySql, isGrantedKey, qualify, releaseSpec, repositoryOf, TICKET_ID, type OutsideNeed } from './validate';
import { releaseTarget } from './repoReleaseNeeds';
import { DISPATCH_WINDOW_MS } from './webhook';
import { ticketRepositories } from './codeRepos';
import type { Forge } from './links';
import { underWebBase } from '../shared/links.mjs';
import type { PostedDecisionOption, PostedStation } from './board';
import type { Store } from './ports';
import type { History } from './history';
import { TicketPrerequisites } from './ticketPrerequisites';
import { isDependencyAnswerId } from './decisionTypes';
import { GATE_CODES, meetsCourseFloor } from './gates';
import { refusalEnvelope, type RefusalEnvelope, type RefusalReason } from '../shared/refusals';
import { protocolBlockMessages } from './protocolDiagnostics';
import { resolveLeg, type Graph } from './graph';

export const BLOCK_KINDS = ['ticket', 'capability', 'decision', 'need', 'condition', 'attestation'] as const;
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
/** A `ticket_blocks` row as a cause asks for it: `leg` '' is the whole ticket. */
interface BlockRow { kind: BlockKind; ref: string; leg: string; until: number | null; binds?: Block['binds']; why?: string | null }
const rowKey = (r: { kind: BlockKind; ref: string; leg?: string }) => `${r.kind}\u0000${r.ref}\u0000${r.leg ?? ''}`;

function explainCapability(block: Block, repo: string, explain: ReturnType<typeof protocolBlockMessages>): Block {
  const why = block.kind === 'capability' ? explain(repo, block.ref) : undefined;
  return why ? { ...block, why } : block;
}

/** R-BTN-77: an `unblocked` dispatch is coalesced like the sync's (one window, `DISPATCH_WINDOW_MS`),
 *  capped at 100 entries; an `unblocked` message names at most 20 tickets. */
export const UNBLOCKED_DISPATCH_MAX = 100;
export const UNBLOCKED_MESSAGE_MAX = 20;
export const CAPABILITY_MISSING = 'baton.capability-missing';
const CAPABILITY_NOTICE_MS = 24 * 3_600_000;
/** `blocked` with no `on`: a page's size; `transitive=1`: at most this many levels. */
export const BLOCKED_PAGE = 100;
export const TRANSITIVE_LEVELS = 5;

export interface Ctx {
  store: Store;
  now: () => number;
  graph: (repo: string, course: string) => Graph | null;
  /** Whether runner `id` would pass the claim gates for the ticket now (R-BTN-77's messages). */
  fits: (runnerId: number, ticketId: string) => boolean;
  /** R-BTN-80: a ticket's decisions were first stored, or closed — their notices follow, in the
   *  same transaction. */
  decisions: { opened: (ticket: string, ids: string[]) => void; closed: (ticket: string, ids: string[]) => void };
  /** R-BTN-81: a logged `blocked` or `unblocked` is a history row too. */
  history: Pick<History, 'record'>;
  /** R-BTN-79: whatever is re-evaluated here — the queued leg, the course, the hold — is what
   *  moves a ticket between leg queues, in the same transaction (Queues.touch). */
  queued: (ticketId: string) => void;
  syncWanted: (repository: string) => void;
  notifications?: Pick<Conditions, 'notifyCore' | 'closeCore'>;
  attestationBlocks?: (id: string, repo: string, course: string) => AttestationBlock[];
}

/** B-133: describe the effect of each posted decision option, not the packet's summary of itself. */
export function decisionOptionActions(options: readonly PostedDecisionOption[] | null): (Pick<PostedDecisionOption, 'id' | 'label' | 'recommended'> & { action: string })[] {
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
/** May an administrator's session answer with this option (R-BTN-155)? Only where the answer does
 *  what that session may already do: grant runs, or hold the ticket. Any other option is the
 *  owner's word on the work itself (`merge` waives a review), and an administrator is never the
 *  owner (R-BTN-57). */
export const sessionMayAnswer = (o: Pick<PostedDecisionOption, 'grants' | 'hold'>): boolean => o.grants !== undefined || o.hold !== undefined;

/** An open decision the ticket's sync posted, as the reads list it. */
export interface OpenDecision {
  ticket_id: string;
  title: string;
  decision_id: string;
  leg: string | null;
  asks: string;
  question: string | null;
  url: string | null;
  since: number | null;
  options: (ReturnType<typeof decisionOptionActions>[number] & { answerable: boolean })[];
}

/** R-BTN-78: a queued leg posted `waiting` this long without a break raises `baton.stalled`. */
export const STALLED_AFTER_MS = 72 * 3_600_000;
/** The waits Baton stores itself, which raise no `baton.stalled`: each is under Needs you
 *  already (`policy` R-BTN-67, `course-changed` R-BTN-83; `input-missing`, `input-version` and
 *  `not-before-invalid` arrive with B-39 and R3-1259), and `time` (R-BTN-89) is a wait by design. */
export const BATON_WAITS = ['policy', 'course-changed', 'input-missing', 'input-version', 'not-before-invalid', 'time'] as const;

/** Rule 3's one definition of a held ticket, as SQL (R-BTN-39): a claim active, completed but
 *  unconfirmed, or reaped with its fence still pending. `Blocks.isHeld` reads it over one
 *  ticket; queries that must exclude held tickets inline it. */
export const HELD_CLAIMS_SQL = `(status = 'active' OR (status = 'completed' AND confirmed_at IS NULL) OR (status = 'reaped' AND fence_pending = 1))`;

export const NEXT_UNHELD_PERSON_EXPIRY_SQL = `SELECT MIN(s.person_expires_at) AS d FROM ticket_stations s
  LEFT JOIN ticket_questions q ON q.ticket_id = s.ticket_id
  WHERE s.person_expires_at IS NOT NULL AND s.next_leg IS NOT NULL
    AND (q.answered_at IS NULL OR q.leg != s.next_leg)
    AND EXISTS (SELECT 1 FROM tickets t WHERE t.id = s.ticket_id)
    AND NOT EXISTS (SELECT 1 FROM closed_tickets c WHERE c.ticket_id = s.ticket_id)
    AND NOT EXISTS (SELECT 1 FROM claims cl WHERE cl.ticket_id = s.ticket_id AND ${HELD_CLAIMS_SQL})`;

/** A live runner as the counts see it: the repositories its key works on, the capabilities it may
 *  use in each (null: all it declares) and what it declares. */
interface FleetRunner {
  id: number;
  repos: Map<string, Set<string> | null>;
  caps: Set<string>;
  /** R-BTN-107: those its executor provides. */
  provided: Set<string>;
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

// Whole-ticket and leg-specific requirements share the same fleet counts. R-BTN-75 (B-329): on a
// course with operator legs the ticket's `human-operator` has no row — it counts only there
// (R-BTN-121), where a session claim or a join request may meet it, so no count of runners blocks it.
const CAPABILITY_NEEDS = `SELECT t.repository_id, t.id AS ticket_id, '' AS leg, r.name FROM tickets t JOIN ticket_requires r ON r.ticket_id = t.id
    WHERE r.name <> 'human-operator' OR NOT EXISTS (SELECT 1 FROM courses k WHERE k.repository_id = t.repository_id
      AND k.id = t.course_id AND json_array_length(k.operator_legs_json) > 0)
  UNION ALL SELECT t.repository_id, t.id, c.leg, c.capability FROM tickets t JOIN course_leg_capabilities c
    ON c.repository_id = t.repository_id AND c.course_id = t.course_id`;
// What rule 4 asks at each leg, for the readers that explain it (`prerequisitesOf`, one runner's
// answer): the needs above, and on a course with operator legs the ticket's `human-operator` at
// each of them, where it binds (R-BTN-121, B-329). Never a row or a count.
const CAPABILITY_ASKED = `${CAPABILITY_NEEDS}
  UNION ALL SELECT t.repository_id, t.id, o.value, r.name FROM tickets t JOIN ticket_requires r ON r.ticket_id = t.id AND r.name = 'human-operator'
    JOIN courses k ON k.repository_id = t.repository_id AND k.id = t.course_id, json_each(k.operator_legs_json) o`;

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
    this.write(this.rows<{ id: string }>(`SELECT id FROM tickets WHERE EXISTS (
      SELECT 1 FROM json_each(tickets.outside_needs) n WHERE json_extract(n.value, '$.kind') = 'release'
      AND substr(json_extract(n.value, '$.text'), 1, 5) = 'repo:')`).map((t) => t.id), ['need']);
  }

  /** Every ticket whose capability blocks a course or type change can move: a leg's needs, a leg
   *  block, and any whole-ticket requires clause — B-551: an arena type's `from: executor` changes
   *  what counts for it; B-329: its course's operator legs may have moved. */
  courseCapabilitiesChanged(repo: string) {
    const ids = this.rows<{ id: string }>(`SELECT t.id FROM tickets t WHERE t.repository_id = ? AND (
      EXISTS (SELECT 1 FROM course_leg_capabilities c WHERE c.repository_id = t.repository_id AND c.course_id = t.course_id)
      OR EXISTS (SELECT 1 FROM ticket_blocks b WHERE b.ticket_id = t.id AND b.kind = 'capability' AND b.leg <> '')
      OR EXISTS (SELECT 1 FROM ticket_requires r WHERE r.ticket_id = t.id))`, repo);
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

  /** R-BTN-77 via R-BTN-98: a block change drops the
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
    const changes = new Map<string, Map<string, Cleared>>();
    this.rewrite(ticketIds, kinds, changes, destination);
    this.settle(changes);
  }

  /**
   * Run `fn` with every evaluation its row writes call for deferred to its end, so a transaction
   * that rewrites several kinds of row, or the same kind twice, evaluates each ticket once, after
   * its last row change (R-BTN-75; B-49). A batch inside a batch joins it. `held` is not deferred: a claim's start or end
   * is its own transition — a start silent, an end an event that wakes no one (R-BTN-77;
   * R-BTN-75 as amended by R3-1254, B-26).
   */
  batch<T>(fn: () => T): T {
    if (this.pending) return fn();
    const changes = new Map<string, Map<string, Cleared>>();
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
  private pending: Map<string, Map<string, Cleared>> | null = null;

  /** Rewrite the rows of `kinds` for each ticket, recording what went to `into`. */
  private rewrite(ticketIds: Iterable<string>, kinds: readonly BlockKind[], into: Map<string, Map<string, Cleared>>, destination?: { leg: string; blocks: AttestationBlock[] }) {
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
      const cleared = into.get(id) ?? new Map<string, Cleared>();
      into.set(id, cleared);
      let changed = false;
      for (const h of have) {
        const key = rowKey(h);
        const w = want.get(key);
        if (!w) {
          this.exec('DELETE FROM ticket_blocks WHERE ticket_id = ? AND kind = ? AND ref = ? AND leg = ?', id, h.kind, h.ref, h.leg);
          cleared.set(key, { kind: h.kind, ref: h.ref, ...(h.leg ? { leg: h.leg } : {}) });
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
      for (const w of want.values()) {
        this.exec('INSERT INTO ticket_blocks (repository_id, ticket_id, leg, kind, ref, since, until, binds, why) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', t.repository_id, id, w.leg, w.kind, w.ref, now, w.until, w.binds ?? 'gate', w.why ?? null);
        changed = true;
      }
      if (changed) this.invalidateRecommend(t.repository_id);
    }
  }

  /** Evaluate each ticket once, after all its row changes. */
  private settle(changes: Map<string, Map<string, Cleared>>) {
    const removed = new Map<string, Set<string>>();
    for (const [id, cleared] of changes) {
      this.evaluate(id, [...cleared.values()], false);
      for (const b of cleared.values()) {
        if (b.kind !== 'capability') continue;
        const repo = repositoryOf(id);
        const refs = removed.get(repo) ?? new Set<string>();
        refs.add(b.ref);
        removed.set(repo, refs);
      }
    }
    for (const [repo, refs] of removed) for (const ref of refs) this.closeCapabilityMissing(repo, ref);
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
    // R-BTN-163: the question about a leg without runs left blocks only while that leg is queued.
    if (kind === 'condition') return this.rows<{ id: number }>(`SELECT id FROM conditions c WHERE ticket_id = ? AND outcome = 'open'
      AND type IN ('baton.no-progress', 'baton.dependency')
      AND NOT (type = 'baton.no-progress' AND json_type(restarts_json, '$.grant') IS NOT NULL
        AND EXISTS (SELECT 1 FROM ticket_stations s WHERE s.ticket_id = c.ticket_id AND s.next_leg <> c.detail_json->>'$.leg'))`, id).map(({ id }) => ({ kind, ref: String(id), leg: '', until: null }));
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
    return this.rows<{ decision_id: string; leg: string }>(`SELECT decision_id, leg FROM ticket_decisions WHERE ticket_id = ?`, id)
      .map((d) => ({ kind, ref: d.decision_id, leg: d.leg, until: null }));
  }

  outsideNeeds(id: string) {
    return this.rows<{ idx: number; need: string; posted_by: string | null; acknowledged: number }>(`SELECT CAST(n.key AS INTEGER) + 1 AS idx, n.value AS need,
      t.leg_needs_from -> ('$."' || (CAST(n.key AS INTEGER) + 1) || '"') AS posted_by,
      m.idx IS NOT NULL AS acknowledged FROM tickets t, json_each(t.outside_needs) n
      LEFT JOIN person_needs_met m ON m.ticket_id = t.id AND m.idx = CAST(n.key AS INTEGER) + 1
        AND m.text = json_extract(n.value, '$.text') WHERE t.id = ? ORDER BY idx`, id).map((row) => {
      const need = JSON.parse(row.need) as OutsideNeed;
      const spec = need.kind === 'release' && need.met ? releaseSpec(need.text) : null;
      const met = need.kind === 'person' ? !!row.acknowledged : need.met && (spec?.source !== 'repo'
        || releaseTarget((q, ...args) => this.rows(q, ...args), repositoryOf(id), spec.name) !== null);
      return { ...need, index: row.idx, ref: `${row.idx}: ${need.kind}:${need.text}`, met,
        ...(row.posted_by ? { posted_by: JSON.parse(row.posted_by) as { leg: string; run_id: string | null } } : {}) };
    });
  }

  markNeedMet(id: string, index: number, text: string, actor: string) {
    const need = this.outsideNeeds(id).find((n) => n.index === index);
    if (need?.kind !== 'person' || need.text !== text) {
      throw new BatonError('conflict', `person need ${index} on ${id} no longer matches; read the current prerequisites`);
    }
    if (!need.met) {
      this.exec('INSERT INTO person_needs_met (ticket_id, idx, text) VALUES (?, ?, ?)', id, index, need.text);
      logEvent(this.c.store, this.c.now(), 'admin', actor, { act: 'need-met', index, text: need.text }, id);
      this.write([id], ['need']);
    }
    return { ok: true };
  }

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
  private evaluate(id: string, cleared: Cleared[], silent: boolean) {
    this.c.queued(id);
    const t = this.rows<{ repository_id: string; blocked_since: number | null }>('SELECT repository_id, blocked_since FROM tickets WHERE id = ?', id)[0];
    if (!t) return;
    const queued = this.queuedLeg(id);
    const blocking = queued == null || this.isHeld(id) ? [] : this.rows<{ kind: BlockKind; leg: string; ref: string }>(
      `SELECT kind, leg, ref FROM ticket_blocks WHERE ticket_id = ? AND (leg = '' OR leg = ?) AND binds = 'gate' ORDER BY kind, ref, leg`, id, queued);
    const now = this.c.now();
    if (blocking.length && t.blocked_since == null) {
      this.exec('UPDATE tickets SET blocked_since = ? WHERE id = ?', now, id);
      if (!silent) {
        const blocks = blocking.map((b) => ({ kind: b.kind, ref: b.ref, ...(b.leg ? { leg: b.leg } : {}) }));
        logEvent(this.c.store, now, 'blocked', 'baton', { ticket: id, blocks }, id);
        this.c.history.record(id, { kind: 'blocked', detail: { blocks } });
      }
    } else if (!blocking.length && t.blocked_since != null) {
      this.exec('UPDATE tickets SET blocked_since = NULL WHERE id = ?', id);
      if (!silent) {
        logEvent(this.c.store, now, 'unblocked', 'baton', { ticket: id, cleared }, id);
        this.c.history.record(id, { kind: 'unblocked', detail: { cleared } });
        this.unblocked(t.repository_id, id, cleared);
      }
    }
  }

  /** S-BTN-44: the alarm is the first observer of an aged capability block. */
  flagCapabilityMissing(now: number) {
    for (const { repository_id, ref } of this.rows<{ repository_id: string; ref: string }>(
      `SELECT DISTINCT b.repository_id, b.ref FROM ticket_blocks b JOIN repositories r ON r.id = b.repository_id
       WHERE r.retired_at IS NULL AND b.kind = 'capability' AND b.since <= ?`, now - CAPABILITY_NOTICE_MS)) {
      this.c.notifications?.notifyCore(repository_id, CAPABILITY_MISSING, ref, { capability: ref });
    }
  }

  private closeCapabilityMissing(repo: string, ref: string) {
    if (!this.c.notifications || this.rows(`SELECT 1 FROM ticket_blocks
      WHERE repository_id = ? AND kind = 'capability' AND ref = ? AND since <= ? LIMIT 1`, repo, ref, this.c.now() - CAPABILITY_NOTICE_MS).length) return;
    this.c.notifications.closeCore(repo, CAPABILITY_MISSING, ref);
  }

  /** A ticket left the board: its rows go with it (its claims and events stay). */
  forget(id: string) {
    this.ticketPrerequisites.forget(id);
    const removed = this.rows<{ kind: string; ref: string }>('DELETE FROM ticket_blocks WHERE ticket_id = ? RETURNING kind, ref', id);
    for (const ref of new Set(removed.filter((b) => b.kind === 'capability').map((b) => b.ref))) this.closeCapabilityMissing(repositoryOf(id), ref);
    // Its decisions close with it, and so do their notices (R-BTN-80).
    this.closeDecisions(id, false);
  }

  closeDecisions(id: string, refresh = true) {
    const ids = this.rows<{ decision_id: string }>('SELECT decision_id FROM ticket_decisions WHERE ticket_id = ?', id).map((d) => d.decision_id);
    if (!ids.length) return;
    this.c.decisions.closed(id, ids);
    this.exec('DELETE FROM ticket_decisions WHERE ticket_id = ?', id);
    for (const decision of ids) this.c.history.record(id, { kind: 'decision-withdrawn', detail: { decision } });
    if (refresh) this.write([id], ['decision']);
  }

  /** B-110 / B-442: the open question on the ticket and the options the owner may answer. */
  postedDecision(ticket: string, id: string): { options: PostedDecisionOption[] } | null {
    const row = this.rows<{ options_json: string | null }>(`SELECT options_json FROM ticket_decisions WHERE ticket_id = ? AND decision_id = ? AND source = 'sync'`, ticket, id)[0];
    if (!row) return null;
    try {
      return { options: row.options_json ? (JSON.parse(row.options_json) as PostedDecisionOption[]) : [] };
    } catch {
      return { options: [] };
    }
  }

  /** The open decisions of a repository, or of one ticket: what the dashboard draws (R-BTN-163).
   *  `answers` says which options the caller may take; the write decides again. */
  openDecisions(repository: string, answers: (o: PostedDecisionOption) => boolean, ticket?: string): OpenDecision[] {
    return this.rows<Omit<OpenDecision, 'options'> & { options_json: string | null }>(
      `SELECT d.ticket_id, t.title, d.decision_id, NULLIF(d.leg, '') AS leg, d.asks, d.question, d.url, d.options_json,
              (SELECT MIN(b.since) FROM ticket_blocks b WHERE b.ticket_id = d.ticket_id AND b.kind = 'decision' AND b.ref = d.decision_id) AS since
       FROM ticket_decisions d JOIN tickets t ON t.id = d.ticket_id
       WHERE t.repository_id = ? AND d.source = 'sync' AND (? IS NULL OR d.ticket_id = ?)
       ORDER BY since IS NULL, since, d.ticket_id, d.decision_id`, repository, ticket ?? null, ticket ?? null)
      .map(({ options_json, ...d }) => {
        const options = options_json ? (JSON.parse(options_json) as PostedDecisionOption[]) : [];
        const actions = decisionOptionActions(options);
        return { ...d, options: options.map((o, i) => ({ ...actions[i], answerable: answers(o) })) };
      });
  }

  /** B-110: the owner answered a sync-posted decision — recorded once, the decision and its
   *  notices closed in the caller's transaction; the sync reads the answer in its observation. */
  answerPosted(ticket: string, id: string, answer: string, owner: string, at: number, label?: string): void {
    this.exec('INSERT INTO decision_answers (ticket_id, decision_id, answer, answered_by, answered_at, answer_label) VALUES (?, ?, ?, ?, ?, ?)', ticket, id, answer, owner, at, label ?? null);
    this.exec(`DELETE FROM ticket_decisions WHERE ticket_id = ? AND decision_id = ? AND source = 'sync'`, ticket, id);
    this.c.decisions.closed(ticket, [id]);
    this.c.history.record(ticket, { kind: 'decision-answered', detail: { decision: id } }, at);
    this.write([ticket], ['decision']);
  }

  // Snapshot decisions: rewrite only changed causes, reporting dropped ids.

  posted(repo: string, stations: Map<string, PostedStation>): { changed: string[]; dropped: string[] } {
    const changed: string[] = [];
    const dropped: string[] = [];
    const home = this.rows<{ id: string }>('SELECT id FROM repositories WHERE id = ?', repo)[0];
    // B-241: read the repository's answered and posted decisions once per snapshot.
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
    const decisionsAll = byTicket(this.rows<{ ticket_id: string; decision_id: string; leg: string; asks: string; url: string | null; question: string | null; options_json: string | null }>(
      `SELECT ticket_id, decision_id, leg, asks, url, question, options_json FROM ticket_decisions WHERE ${mine} AND source = 'sync' ORDER BY ticket_id, decision_id`, repo, repo));
    // R-BTN-92's current link bases, read only when checking a decision URL, and once per
    // distinct `repos:` list (B-241).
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
    const live = this.rows<{ id: string; local_id: string; course_id: string; closed_as: string | null; owner_wait: string | null }>(
      `SELECT t.id, t.local_id, t.course_id, c.closed_as,
              CASE WHEN n.state = 'waiting' AND n.waiting_on = 'owner' THEN n.leg END AS owner_wait
       FROM tickets t LEFT JOIN closed_tickets c ON c.ticket_id = t.id
       LEFT JOIN ticket_stations s ON s.ticket_id = t.id
       LEFT JOIN ticket_next_legs n ON n.ticket_id = t.id AND n.leg = s.next_leg
       WHERE t.repository_id = ?`, repo);
    for (const { id, local_id, course_id, closed_as, owner_wait } of live) {
      const st = closed_as == null ? stations.get(local_id) : undefined;
      const stored = decisionsAll.get(id) ?? [];
      if (!st?.decisions?.length && !stored.length) continue;
      const graph = this.c.graph(repo, course_id);
      const name = (leg: string) => (graph && resolveLeg(graph, leg)) ?? leg;
      const legs = new Set((st?.next ?? []).map((n) => name(n.leg)));
      const waitingLeg = owner_wait == null ? null : name(owner_wait);
      // The snapshot's advisory next list need not include the leg Baton is waiting on.
      if (waitingLeg != null) legs.add(waitingLeg);
      const checkedUrl = (url: string | null | undefined) => url && basesOf(id).some((b) => underWebBase(url, b.webBase)) ? url : null;
      // B-110: a decision the owner has answered (`decision_answers`) is never posted open again —
      // a sync that read its observation before the answer would otherwise reopen it.
      const answered = new Set((answeredAll.get(id) ?? []).map((r) => r.decision_id));
      const decisions = (st?.decisions ?? []).filter((d) => {
        if (answered.has(d.id)) return false;
        if (!/^baton[.:]/.test(d.id) && !isDependencyAnswerId(d.id)) return true;
        dropped.push(`${id}:decision:${d.id}`);
        return false;
      }).map((d) => ({
        id: d.id, leg: d.leg && legs.has(name(d.leg)) ? name(d.leg) : '', asks: d.asks, url: checkedUrl(d.url),
        question: d.question ?? null, options: d.options?.length ? JSON.stringify(d.options.map((o) => ({ id: o.id, ...(o.label !== undefined ? { label: o.label } : {}), ...(o.recommended ? { recommended: true } : {}), ...(o.hold ? { hold: o.hold } : {}), ...(o.grants ? { grants: { leg: o.grants.leg, runs: o.grants.runs } } : {}) }))) : null,
      }));
      const haveDecisions = stored.map(({ decision_id, leg, asks, url, question, options_json }) =>
        ({ id: decision_id, leg, asks, url, question, options: options_json }));
      // A missing post is not an answer. Keep the checked question and options while Baton's
      // queued leg still waits for the owner, unless the post supplies a replacement for it.
      if (closed_as == null && waitingLeg != null && !decisions.some((d) => d.leg === waitingLeg)) {
        const postedIds = new Set(decisions.map((d) => d.id));
        decisions.push(...haveDecisions.filter((d) => name(d.leg) === waitingLeg && !postedIds.has(d.id) && !answered.has(d.id))
          .map((d) => ({ ...d, leg: waitingLeg, url: checkedUrl(d.url) })));
      }
      decisions.sort((a, b) => (a.id < b.id ? -1 : 1));
      const decisionsChanged = JSON.stringify(haveDecisions) !== JSON.stringify(decisions);
      if (decisionsChanged) {
        // A snapshot rewrites only the sync's own rows; Baton's are answered in Baton (R-BTN-78).
        this.exec(`DELETE FROM ticket_decisions WHERE ticket_id = ? AND source = 'sync'`, id);
        for (const d of decisions) {
          this.exec(`INSERT INTO ticket_decisions (ticket_id, decision_id, leg, asks, url, source, question, options_json) VALUES (?, ?, ?, ?, ?, 'sync', ?, ?)
                     ON CONFLICT (ticket_id, decision_id) DO NOTHING`, id, d.id, d.leg, d.asks, d.url, d.question, d.options);
        }
        // Notices follow openings and withdrawals. A change to `asks` reroutes a notice but
        // does not close or reopen the decision itself (R-BTN-80, R-BTN-81).
        const before = new Map(haveDecisions.map((d) => [d.id, d.asks]));
        const after = new Map(decisions.map((d) => [d.id, d.asks]));
        this.c.decisions.closed(id, [...before].filter(([x, asks]) => after.get(x) !== asks).map(([x]) => x));
        this.c.decisions.opened(id, [...after].filter(([x, asks]) => before.get(x) !== asks).map(([x]) => x));
        for (const decision of before.keys()) if (!after.has(decision)) {
          this.c.history.record(id, { kind: 'decision-withdrawn', detail: { decision } });
        }
        for (const decision of after.keys()) if (!before.has(decision)) {
          this.c.history.record(id, { kind: 'decision-opened', detail: { decision } });
        }
        changed.push(id);
      }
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
    if (this.rows('SELECT 1 FROM external_tickets WHERE ticket_id = ?', ticket).length) return;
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

  /** R-BTN-77: a takeover can race a pending heartbeat or trailing dispatch. */
  cancelWake(repo: string, ticket: string) {
    this.exec(`UPDATE messages SET
      status = CASE WHEN json_array_length(payload_json, '$.tickets') = 1 THEN 'expired' ELSE status END,
      payload_json = json_set(payload_json, '$.tickets', json((SELECT json_group_array(json(value))
        FROM json_each(payload_json, '$.tickets') WHERE value->>'ticket_id' <> ?)))
      WHERE kind = 'unblocked' AND status = 'pending'
        AND EXISTS (SELECT 1 FROM json_each(payload_json, '$.tickets') WHERE value->>'ticket_id' = ?)`, ticket, ticket);
    const row = this.rows<{ pending_json: string }>(
      'SELECT pending_json FROM unblocked_dispatch WHERE repository_id = ? AND due_at IS NOT NULL', repo)[0];
    if (!row) return;
    const pending = JSON.parse(row.pending_json) as ('runner-idle' | { ticket: string })[];
    const rest = pending.filter(entry => entry === 'runner-idle' || entry.ticket !== ticket);
    if (rest.length !== pending.length) this.exec(`UPDATE unblocked_dispatch SET pending_json = ?,
      due_at = CASE WHEN ? = 0 THEN NULL ELSE due_at END WHERE repository_id = ?`, JSON.stringify(rest), rest.length, repo);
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

  /** Refresh fleet capability counts and rewrite rows when a count crosses zero. */
  recount() {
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

  }

  /** Whether the set of live runners changed since the counts were last taken — time alone moves
   *  liveness, so the alarm asks this every tick and recounts only on a change (one read of the
   *  runners, never of the board). */
  liveChanged(ids: number[]): boolean {
    return this.rows<{ value: string }>(`SELECT value FROM baton_settings WHERE key = 'fleet_live'`)[0]?.value !== JSON.stringify(ids);
  }

  // ── asking (R-BTN-75, §11) ────────────────────────────────────────────────────────────────

  private blockRows(ticketId: string): Block[] {
    return this.rows<{ kind: BlockKind; leg: string; ref: string; since: number; until: number | null; binds: Block['binds']; why: string | null }>(
      BLOCK_SQL.rows, ticketId)
      .map((b) => ({ kind: b.kind, ...(b.leg ? { leg: b.leg } : {}), ref: b.ref, since: b.since, ...(b.kind === 'attestation' ? { binds: b.binds, why: b.why ?? undefined } : {}), ...(b.until != null ? { until: b.until } : {}) }));
  }

  /** One runner's rule 4 answer, computed on the spot. */
  private forRunner(runnerId: number, ticketId: string): Block[] {
    const w = this.fleet(runnerId)[0] ?? { id: runnerId, repos: new Map<string, Set<string> | null>(), caps: new Set<string>(), provided: new Set<string>() };
    const repo = repositoryOf(ticketId);
    const now = this.c.now();
    const g = w.repos.get(repo);
    // B-104 (round 1 B8, round 2 r2-3): the asking runner's own answer is rule 4's — its
    // declarations with the grant's wildcards (fleet() serves them expanded) and `runner:`
    // beside; an interim credential's map entry is its allow-list, never null.
    const grantAdmits = (c: string) => g !== undefined && (g === null || g.has(c));
    const caps = new Set([...w.caps].filter((c) => c.startsWith('runner:') || grantAdmits(c)));
    return this.rows<{ name: string; leg: string }>(`SELECT name, leg FROM (${CAPABILITY_ASKED}) WHERE ticket_id = ? ORDER BY name`, ticketId)
      .filter((r) => !caps.has(r.name)).map((r) => ({ kind: 'capability' as const, ref: r.name, since: now, ...(r.leg ? { leg: r.leg } : {}) }));
  }

  /** `GET …/tickets/{ticket}/blocks[?runner=me]` (R-BTN-75): the rows by primary key, and `other`
   *  — what else keeps it from being offered that is not a block. With a runner, its own
   *  `capability` rows replace the fleet's. */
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
    if (this.rows('SELECT 1 FROM external_tickets WHERE ticket_id = ?', ticketId).length) other.push({ kind: 'externally-managed', detail: null });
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
      blocks = [...blocks.filter((b) => b.kind !== 'capability'), ...this.forRunner(runnerId, ticketId)];
      blocked = !held.length && queued != null && blocks.some((b) => b.binds !== 'advice' && (!b.leg || b.leg === queued));
    }
    const explain = protocolBlockMessages(this.c.store, now);
    return { blocked, ...(t.blocked_since != null && runnerId == null ? { since: t.blocked_since } : {}),
      blocks: blocks.map((b) => explainCapability(b, repo, explain)), other };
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
    const prerequisites: ({ kind: string; ref: string; met: boolean; why: string | null; since?: number; until?: number; station?: string | null } & Partial<RefusalEnvelope>)[] = [];
    const add = (kind: BlockKind, ref: string, leg: string, why: string | null, detail = {}, reason: RefusalReason = 'blocked') => {
      const key = rowKey({ kind, ref, leg });
      const block = why == null ? undefined : blocks.get(key);
      prerequisites.push({ kind, ref, met: why == null, why, ...(block && { since: block.since, ...(block.until != null ? { until: block.until } : {}) }),
        ...(why != null && refusalEnvelope(reason, block?.until)), ...detail });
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
    for (const r of this.rows<{ name: string; leg: string }>(`SELECT name, leg FROM (${CAPABILITY_ASKED}) WHERE ticket_id = ? AND leg IN ('', ?) ORDER BY leg, name`, id, leg)) {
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
      } : {}, why === 'full' ? 'capacity-full' : why === 'not-granted' ? 'capability-not-granted' : why === 'no-live-runner' ? why : 'missing-capability');
      blocks.delete(key);
    }
    for (const key of indexedTicketRefs) blocks.delete(key);
    for (const b of [...blocks.values()]) {
      if (b.kind === 'condition') {
        const c = this.rows<{ type: string; restarts_json: string }>('SELECT type, restarts_json FROM conditions WHERE id = ?', Number(b.ref))[0];
        add(b.kind, b.ref, '', c?.type ?? 'open', c ? { restarts: JSON.parse(c.restarts_json) } : {});
      } else add(b.kind, b.ref, b.leg ?? '', b.kind === 'ticket' ? 'not-done' : 'open');
    }
    const at = leg == null ? null : this.rows<{ state: string; waiting_on: string | null }>(
      'SELECT state, waiting_on FROM ticket_next_legs WHERE ticket_id = ? AND leg = ?', id, leg)[0];
    if (leg != null) prerequisites.unshift({ kind: 'station', ref: leg, met: !!at, why: at ? null : 'not-at', station: t.station, ...(!at && refusalEnvelope('not-ready')) });
    const now = this.c.now();
    const other: ({ kind: string; detail: unknown } & RefusalEnvelope)[] = [];
    if (runner != null && at) {
      // Rule 9 applies to the authenticated runner, not to the fleet's explanation.
      const versions = this.rows<{ version: number | null; min_runner_version: number }>(
        `SELECT r.version, c.min_runner_version FROM courses c LEFT JOIN runner_courses r
         ON r.repository_id = c.repository_id AND r.course_id = c.id AND r.runner_id = ?
         WHERE c.repository_id = ? AND c.id = ?`, runner, repo, t.course_id)[0];
      if (!meetsCourseFloor(versions?.version, versions?.min_runner_version)) {
        other.push({ kind: GATE_CODES[9], detail: versions ?? { version: null, min_runner_version: null }, ...refusalEnvelope(GATE_CODES[9]) });
      }
    }
    if (at?.state === 'waiting' && at.waiting_on) other.push({ kind: 'waiting_on', detail: { leg, on: at.waiting_on }, ...refusalEnvelope('not-ready') });
    for (const h of this.rows<{ id: number; status: string }>(`SELECT id, status FROM claims WHERE ticket_id = ? AND
      (status = 'active' OR (status = 'completed' AND confirmed_at IS NULL) OR (status = 'reaped' AND fence_pending = 1)) ORDER BY id`, id)) {
      other.push({ kind: h.status === 'active' ? 'claimed' : h.status === 'completed' ? 'unconfirmed-end' : 'fence-pending', detail: { claim_id: h.id }, ...refusalEnvelope('claimed') });
    }
    const o = this.rows<{ hold: number; hold_reason: string | null; retry_after: number | null }>(
      'SELECT hold, hold_reason, retry_after FROM ticket_overrides WHERE ticket_id = ?', id)[0];
    if (this.rows('SELECT 1 FROM external_tickets WHERE ticket_id = ?', id).length) other.push({ kind: 'externally-managed', detail: null, ...refusalEnvelope('externally-managed') });
    if (o?.hold) other.push({ kind: 'hold', detail: { reason: o.hold_reason }, ...refusalEnvelope('held') });
    if (o?.retry_after != null && o.retry_after > now) other.push({ kind: 'backoff', detail: { retry_after: o.retry_after }, ...refusalEnvelope('backing-off', o.retry_after) });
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
      { repo, now, runner, course: t.course_id, leg })) other.push({ kind: 'bars', detail: { bar: b.id, tag: b.tag }, ...refusalEnvelope('barred-tag') });
    return { leg, ready: at?.state === 'ready' && !other.length && prerequisites.every((p) => p.met), prerequisites, other };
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
    const explain = protocolBlockMessages(this.c.store, this.c.now());
    return {
      tickets: [...seen].map(([id, depth]) => ({
        ticket_id: id,
        blocked: this.rows<{ b: number | null }>('SELECT blocked_since AS b FROM tickets WHERE id = ?', id)[0]?.b != null,
        ...(transitive ? { level: depth } : {}),
        blocks: this.blockRows(id).map((b) => explainCapability(b, repo, explain)),
      })),
    };
  }

  /** `GET …/blocked` with no `on`: the repository's blocked tickets from `tickets_blocked`, 100 a
   *  page after `cursor`, and their blocks grouped by kind and `ref`. */
  blockedAll(repo: string, cursor: string | null) {
    const page = this.rows<{ id: string; blocked_since: number }>(
      BLOCK_SQL.page, repo, cursor ?? '', BLOCKED_PAGE + 1);
    const more = page.length > BLOCKED_PAGE;
    const explain = protocolBlockMessages(this.c.store, this.c.now());
    const tickets = page.slice(0, BLOCKED_PAGE).map((t) => ({ ticket_id: t.id, since: t.blocked_since,
      blocks: this.blockRows(t.id).map((b) => explainCapability(b, repo, explain)) }));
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
    const explain = protocolBlockMessages(this.c.store, this.c.now());
    return tickets.map((t) => ({
      ticket_id: t.id, repository_id: t.repository_id, since: t.blocked_since,
      blocks: (blocks.get(t.id) ?? []).map((b) => {
        if (b.kind !== 'decision') return explainCapability(b, t.repository_id, explain);
        const d = decisions.get(`${t.id}\u0000${b.ref}`);
        if (!d) return b;
        let options: PostedDecisionOption[] | null = null;
        try {
          options = d.options_json ? (JSON.parse(d.options_json) as PostedDecisionOption[]) : null;
        } catch { /* stored by Blocks.posted from a checked post: never malformed */ }
        return { ...b, asks: d.asks, ...(d.question != null ? { question: d.question } : {}), options: decisionOptionActions(options) } as Block;
      }),
    }));
  }

}
