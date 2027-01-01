// conditions.ts — the raised conditions Baton holds (BATON_SPEC §7.1 R-BTN-160, §7.1 R-BTN-195,
// §7.3 R-BTN-163's list; B-234): the report a runner sends for each raise, the Needs-you and
// list reads a delivery runner polls, and the closes this slice owns — an open `interact` of
// a run closing `superseded` when the same run raises again, `closed` when its run ends, and
// a retired repository's still-open conditions closing with it (R-BTN-47, B-173).
// Everything runs inside the caller's transaction, as questions.ts does.
//
// Not built here, by design (B-234 is R-BTN-195's slice): handler tickets and bindings
// (R-BTN-161) — no `handler` is filed for any type, and a binding of `interact` is ignored
// —, the in-claim suspend wait and its restart (retired, B-564), and an owner's resolve
// (R-BTN-163). A `suspend` raise is recorded and listed; nothing waits on it yet.
import { DIBBER_NOTICE } from './dibber';
import { BatonError } from './http';
import { logEvent } from './db';
import { checkConditionReport, localOf, repositoryOf, type ConditionReport } from './validate';
import { dispositionOf, type ConditionDeclaration } from './conditionTypes';
import { resolveStation, type Graph, type Step } from './graph';
import { atRunLimit, countedRuns } from './runRestarts';
import type { History } from './history';
import type { Store } from './ports';
import { BATON_WAITS, CAPABILITY_MISSING, STALLED_AFTER_MS } from './blocks';
import { protocolBlockMessages } from './protocolDiagnostics';
import { DEPENDENCY_UNCONSENTED } from './dependencies';
import { ticketRepositories } from './codeRepos';
import { isPullRequestUrl } from './links';

/** R-BTN-160: a claim holds at most 20 open conditions. */
export const OPEN_CONDITIONS_MAX = 20;
/** R-BTN-160: a ticket raises at most 200 conditions a day. */
export const DAILY_CONDITIONS_MAX = 200;
/** R-BTN-163: the list route pages 100 at a time. */
export const CONDITIONS_PAGE_MAX = 100;
export const MISSING_NEXT = 'baton.missing-next';
export const NO_LEG_QUEUED = 'No leg is queued';
const SELECTION_ATTENTION = 'baton.selection-attention';
const UNRANKED = 'baton.unranked';
export const UNSUPPORTED = 'baton.unsupported';
export const FOLLOW_UP_PROPOSED = 'baton.follow-up-proposed';
const UNCONFIRMED = 'baton.unconfirmed';
export const OLD_FORM = 'baton.old-form';
const HOUR = 3_600_000;
export const NO_PROGRESS = 'baton.no-progress';
export const DEPENDENCY = 'baton.dependency';
export const PERSON_NEED = 'baton.person-need';
type BlockingSuspend = typeof NO_PROGRESS | typeof DEPENDENCY;
export const CORE_SUSPENDS = ['baton.retries', 'baton.contract', 'baton.stalled'] as const;
export type CoreSuspend = typeof CORE_SUSPENDS[number];
const PERSON_FLOOR = `(type = 'hitl' OR type LIKE 'hitl.%' OR type IN ('baton.retries','baton.contract','baton.stalled','${NO_PROGRESS}','${DEPENDENCY}','${PERSON_NEED}'))`;

/** R-BTN-163: of `ids`, the tickets with an open condition Needs you lists (`handler` unset or
 *  under the person floor), `except` aside — a stuck end's own entries, here beside the floor. */
export function openEntryTickets(store: Store, ids: string[], except: string): Set<string> {
  if (!ids.length) return new Set();
  return new Set(store.exec<{ id: string }>(`SELECT DISTINCT ticket_id AS id FROM conditions
    WHERE ticket_id IN (SELECT value FROM json_each(?)) AND outcome = 'open' AND type <> ?
      AND (handler IS NULL OR ${PERSON_FLOOR})`, JSON.stringify(ids), except).toArray().map((r) => r.id));
}

/** R-BTN-163: refresh an open repository/runner notice or reopen its recent entry. */
export function notifyCore(store: Store, now: number, entry: {
  repo: string; type: string; ref: string | null; detail: Record<string, unknown>;
}, { log = true } = {}) {
  const { repo, type, ref, detail } = entry;
  const prior = store.exec<{ id: number; outcome: string }>(`SELECT id, outcome FROM conditions
    WHERE repository_id = ? AND type = ? AND ticket_id IS NULL AND COALESCE(ref, '') = ?
      AND (outcome = 'open' OR closed_at >= ?) ORDER BY outcome = 'open' DESC, closed_at DESC, id DESC LIMIT 1`,
  repo, type, ref ?? '', now - HOUR).toArray()[0];
  const json = JSON.stringify(detail);
  if (prior?.outcome === 'open') {
    store.exec('UPDATE conditions SET detail_json = ? WHERE id = ? AND detail_json IS NOT ?', json, prior.id, json);
    return;
  }
  if (prior) store.exec(`UPDATE conditions SET outcome = 'open', raised_at = ?, closed_at = NULL, closed_how = NULL,
    detail_json = ?, reraised = reraised + 1 WHERE id = ?`, now, json, prior.id);
  else store.exec(`INSERT INTO conditions (repository_id, type, ref, disposition, raised_at, detail_json)
    VALUES (?, ?, ?, 'notify', ?, ?)`, repo, type, ref, now, json);
  if (log) logEvent(store, now, 'condition', 'baton', { type, ref, disposition: 'notify' }, null, null, repo);
}

export interface Ctx {
  store: Store;
  now: () => number;
  /** The course file's graph, as the registry holds it (Stations.graph, cached per post). */
  graph: (repo: string, course: string) => Graph | null;
  conditionBlocks?: (ticket: string) => void;
  history: Pick<History, 'record'>;
  grantedRuns: (ticket: string, leg: string) => number;
  /** R-BTN-92's link bases for a ticket: a `suspend` raise's `url` is kept only under one of
   *  them, as a question's is. */
  linkBases: (ticketId: string) => string[];
}

/** One condition row, as the table holds it. */
interface ConditionRow {
  id: number;
  repository_id: string;
  ticket_id: string | null;
  run_id: string | null;
  leg: string | null;
  type: string;
  disposition: 'interrupt' | 'suspend' | 'notify';
  severity: string;
  url: string | null;
  restarts_json: string;
  default_restart: string | null;
  raised_at: number;
  outcome: string;
  reraised: number;
  detail_json: string | null;
  ref: string | null;
  unranked_json: string | null;
}

/** An entry of the Needs-you list and the conditions route. */
export interface ConditionEntry {
  condition_id: number;
  ticket_id: string | null;
  leg: string | null;
  run_id: string | null;
  type: string;
  disposition: string;
  severity: string;
  raised_at: number;
  url: string | null;
  session_link?: boolean;
  restarts: Record<string, string> | null;
  default: string | null;
  detail?: { unsupported?: string; client_version?: string | null; reraised?: number; count?: number; ids?: string[]; codes?: { code: string; count: number }[]; reason?: string; station?: string; leg?: string; claims?: number[]; target?: string; course?: string; version?: number; capability?: string; depth?: number; max_queue?: number; claim?: number; index?: number; text?: string; pin?: string; spec?: string; reads?: string; min?: string; recommended?: string; gate?: boolean };
  unblocks?: string[];
  runner_id?: number;
}

function conditionDiagnosis(r: Pick<ConditionRow, 'type' | 'ref' | 'detail_json' | 'reraised' | 'unranked_json' | 'outcome' | 'repository_id'>, explain: ReturnType<typeof protocolBlockMessages>) {
  const diagnosticNotice = ['baton.course-refused', 'baton.course-changed', CAPABILITY_MISSING, 'baton.queue-over', 'baton.deadlock', UNCONFIRMED, DEPENDENCY_UNCONSENTED, DIBBER_NOTICE].includes(r.type);
  const served = diagnosticNotice || r.type === NO_PROGRESS || r.type === DEPENDENCY || r.type === PERSON_NEED || r.type === UNSUPPORTED || r.type === FOLLOW_UP_PROPOSED || r.type === OLD_FORM || (CORE_SUSPENDS as readonly string[]).includes(r.type) || r.type === 'baton.runner-faulting' || r.type === 'baton.fleet-faulting';
  const detail: NonNullable<ConditionEntry['detail']> = { ...(r.type === DEPENDENCY && r.ref ? { target: r.ref } : {}), ...(served && r.detail_json ? JSON.parse(r.detail_json) as ConditionEntry['detail'] : {}),
    ...(r.unranked_json != null ? JSON.parse(r.unranked_json) as { count: number; ids: string[] } : {}),
    ...(r.reraised ? { reraised: r.reraised } : {}) };
  if (r.type === NO_PROGRESS && !detail.reason && detail.station && detail.leg) {
    detail.reason = detail.claims
      ? `${detail.station}: ${detail.leg} made no progress in suspensions of claims ${detail.claims.join(' and ')}.`
      : `${detail.station}: ${detail.leg} has no runs left.`;
  }
  if (r.type === DEPENDENCY && detail.target) {
    detail.reason = `Dependency on ${detail.target}${detail.reason ? `: ${detail.reason}` : '.'}`;
  }
  if (r.type === CAPABILITY_MISSING && r.outcome === 'open' && r.ref != null) {
    const reason = explain(r.repository_id, r.ref);
    if (reason) detail.reason = reason;
  }
  return { ...(Object.keys(detail).length ? { detail } : {}),
    ...(r.type === UNSUPPORTED && r.ref != null ? { runner_id: Number(r.ref) } : {}) };
}

export function isInteraction(type: string): boolean {
  return type === 'interact' || type.startsWith('interact.');
}

/** Non-interaction links are ordinary pointers; interaction links are capabilities. */
export function conditionLink(type: string, url: string | null, disclose: boolean): Pick<ConditionEntry, 'url' | 'session_link'> {
  return isInteraction(type) ? { url: disclose ? url : null, session_link: url !== null } : { url };
}

export class Conditions {
  constructor(private readonly c: Ctx) {}

  private rows<T>(q: string, ...p: unknown[]): T[] {
    return this.c.store.exec<T>(q, ...p).toArray();
  }
  private exec(q: string, ...p: unknown[]) {
    return this.c.store.exec(q, ...p);
  }

  /** Compute from current placement and counts, including for notices raised before this upgrade. */
  missingNextChoices(ticket: string) {
    const pos = this.rows<{ course_id: string; station: string; path: string }>(
      `SELECT t.course_id, s.station, s.path FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
       WHERE t.id = ? AND s.next_leg IS NULL
         AND NOT EXISTS (SELECT 1 FROM closed_tickets c WHERE c.ticket_id = t.id)
         AND NOT EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = t.id AND c.status = 'active')`, ticket)[0];
    if (!pos) return null;
    const graph = this.c.graph(repositoryOf(ticket), pos.course_id);
    const station = graph && resolveStation(graph, pos.station);
    if (!graph || !station || graph.ends.has(station)) return null;
    const path = JSON.parse(pos.path) as Step[];
    const restarts: Record<string, string> = {};
    for (const [leg, def] of graph.legs) {
      // Reconcile legs require outside-work evidence and a displaced queue (R-BTN-203).
      if (!def.from.includes(station) || def.arrives || def.reconciles) continue;
      if (def.maxRuns != null && atRunLimit(graph, leg, countedRuns(this.c.store, graph, ticket, leg, path), this.c.grantedRuns(ticket, leg))) continue;
      restarts[`queue:${leg}`] = `Queue ${leg}`;
    }
    restarts.park = 'Hold the ticket';
    return { graph, station: pos.station, restarts };
  }

  /** Both condition reads use the same restart menu as the write. */
  restartOptions(r: Pick<ConditionRow, 'type' | 'ticket_id' | 'restarts_json'>, open: boolean): Record<string, string> | null {
    if (r.type === MISSING_NEXT) return open && r.ticket_id ? this.missingNextChoices(r.ticket_id)?.restarts ?? null : null;
    try {
      const parsed = JSON.parse(r.restarts_json) as Record<string, string>;
      return Object.keys(parsed).length ? parsed : null;
    } catch { return null; }
  }

  /** R-BTN-74: reconcile one advisory notice from the accepted markdown snapshot. */
  unranked(repo: string, ids: string[], at: number): void {
    const open = this.rows<{ id: number }>(`SELECT id FROM conditions WHERE repository_id = ? AND type = ? AND outcome = 'open'`, repo, UNRANKED)[0];
    if (!ids.length) {
      if (open) this.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended' WHERE id = ?`, at, open.id);
      return;
    }
    const detail = { count: ids.length, ids: ids.sort().slice(0, 50) };
    const data = JSON.stringify(detail);
    if (open) {
      this.exec(`UPDATE conditions SET unranked_json = ? WHERE id = ? AND unranked_json IS NOT ?`, data, open.id, data);
    } else {
      const recent = this.rows<{ id: number }>(
        `SELECT id FROM conditions WHERE repository_id = ? AND type = ? AND outcome = 'closed' AND closed_at >= ?
         ORDER BY closed_at DESC, id DESC LIMIT 1`, repo, UNRANKED, at - HOUR)[0];
      if (recent) this.exec(`UPDATE conditions SET outcome = 'open', raised_at = ?, closed_at = NULL, closed_how = NULL,
         reraised = reraised + 1, unranked_json = ? WHERE id = ?`, at, data, recent.id);
      else this.exec(`INSERT INTO conditions (repository_id, type, disposition, raised_at, unranked_json) VALUES (?, ?, 'notify', ?, ?)`, repo, UNRANKED, at, data);
      logEvent(this.c.store, at, 'condition', 'baton', { type: UNRANKED, disposition: 'notify', ...detail }, null, null, repo);
    }
  }

  /** R-BTN-83/R-BTN-163: settle the repository's missing-next notices in the snapshot transaction. */
  missingNext(repo: string, missing: ReadonlySet<string>, at: number): void {
    const open = new Set<string>();
    for (const row of this.rows<{ id: number; ticket_id: string }>(
      `SELECT id, ticket_id FROM conditions WHERE repository_id = ? AND type IN (?, ?) AND outcome = 'open'`, repo, MISSING_NEXT, SELECTION_ATTENTION)) {
      if (missing.has(row.ticket_id)) open.add(row.ticket_id);
      else this.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended' WHERE id = ?`, at, row.id);
    }
    for (const ticket of missing) {
      if (open.has(ticket)) continue;
      this.arrivalNeedsNext(ticket, at, false);
    }
  }

  /** R-BTN-83: a holder left an arrival without a usable continuation. */
  arrivalNeedsNext(ticket: string, at: number, attention: boolean): void {
    if (this.rows('SELECT 1 FROM external_tickets WHERE ticket_id = ?', ticket).length) return;
    const repo = repositoryOf(ticket);
    const type = attention ? SELECTION_ATTENTION : MISSING_NEXT;
    if (this.rows(`SELECT 1 FROM conditions WHERE ticket_id = ? AND type = ? AND outcome = 'open'`, ticket, type).length) return;
    const recent = this.rows<{ id: number }>(
      `SELECT id FROM conditions WHERE ticket_id = ? AND type = ? AND outcome = 'closed' AND closed_at >= ?
       ORDER BY closed_at DESC, id DESC LIMIT 1`, ticket, type, at - HOUR)[0];
    if (recent) {
      this.exec(`UPDATE conditions SET outcome = 'open', raised_at = ?, closed_at = NULL, closed_how = NULL, reraised = reraised + 1 WHERE id = ?`, at, recent.id);
    } else {
      this.exec(`INSERT INTO conditions (repository_id, ticket_id, type, disposition, raised_at) VALUES (?, ?, ?, 'notify', ?)`, repo, ticket, type, at);
    }
    logEvent(this.c.store, at, 'condition', 'baton', { ticket, type, disposition: 'notify' }, ticket, null, repo);
    this.c.history.record(ticket, { kind: 'condition', detail: { type, disposition: 'notify' } });
  }

  /** R-BTN-82 (S-BTN-48): reconcile core notify conditions with the queued legs' waits. */
  contractWaits(repo: string, at: number, ticket?: string): void {
    const scope = ticket == null ? 't.repository_id = ?' : 't.id = ?';
    const key = (r: { ticket_id: string; leg: string; type: string }) => JSON.stringify([r.ticket_id, r.leg, r.type]);
    const waits = this.rows<{ ticket_id: string; leg: string; type: string }>(
      `SELECT n.ticket_id, n.leg, 'baton.' || n.waiting_on AS type FROM ticket_next_legs n
       JOIN tickets t ON t.id = n.ticket_id WHERE ${scope} AND n.state = 'waiting'
       AND NOT EXISTS (SELECT 1 FROM external_tickets e WHERE e.ticket_id = t.id)
       AND n.waiting_on IN ('input-missing', 'input-version')`, ticket ?? repo);
    const pending = new Map(waits.map((r) => [key(r), r]));
    for (const row of this.rows<{ id: number; ticket_id: string; leg: string; type: string }>(
      `SELECT id, ticket_id, leg, type FROM conditions
       WHERE repository_id = ? AND type IN ('baton.input-missing', 'baton.input-version') AND outcome = 'open'
       ${ticket == null ? '' : 'AND ticket_id = ?'}`, repo, ...(ticket == null ? [] : [ticket]))) {
      if (!pending.delete(key(row))) this.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended' WHERE id = ?`, at, row.id);
    }
    for (const row of pending.values()) {
      this.exec(`INSERT INTO conditions (repository_id, ticket_id, leg, type, disposition, raised_at) VALUES (?, ?, ?, ?, 'notify', ?)`,
        repo, row.ticket_id, row.leg, row.type, at);
      const detail = { type: row.type, disposition: 'notify' };
      logEvent(this.c.store, at, 'condition', 'baton', { ...detail, leg: row.leg }, row.ticket_id, null, repo);
      this.c.history.record(row.ticket_id, { kind: 'condition', leg: row.leg, detail });
    }
  }

  /** R-BTN-163 (S-BTN-312): close only this ticket's missing-next notice when its cause ends. */
  closeMissingNext(ticket: string, at: number): void {
    this.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended'
               WHERE ticket_id = ? AND type IN (?, ?) AND outcome = 'open'`, at, ticket, MISSING_NEXT, SELECTION_ATTENTION);
  }

  /**
   * `POST /v1/runner/claims/{id}/conditions` (R-BTN-160): the report a runner sends once its
   * channel check passed, holding filter fields only — never the subject or body, which stay
   * with the runner (R-BTN-33). The disposition is Baton's own, from the standard table and the
   * course's declarations, never the report's word; a `handler` is not read (none is filed,
   * no condition having a handler course, R-BTN-161). An `interact` (R-BTN-195) takes its `url` from the run's stored
   * session link and refuses the raise when none is stored; the open `interact` of the same run
   * closes `superseded` in this transaction, one open per run.
   */
  report(holder: number | { person: string }, claimId: number, body: unknown): { ok: true; condition_id: number; disposition: string } {
    // R-BTN-372: a session claim raises as its person — the move a runner's raise is.
    const runnerId = typeof holder === 'number' ? holder : null;
    const b: ConditionReport = checkConditionReport(body);
    const now = this.c.now();
    const c = this.rows<{ ticket_id: string; status: string; runner_id: number | null; person: string | null; course_id: string | null }>(
      'SELECT ticket_id, status, runner_id, person, course_id FROM claims WHERE id = ?', claimId)[0];
    if (!c || (runnerId != null ? c.runner_id !== runnerId : c.person !== (holder as { person: string }).person)) throw new BatonError('claim-ended', 'no such claim of this holder');
    if (c.status !== 'active') throw new BatonError('claim-ended', `the claim already ended (${c.status})`);
    const repo = repositoryOf(c.ticket_id);
    // The raising run: the claim's running leg row, whose run id and session link the condition
    // hangs from. A raise with no run (before the first advance) has nothing to hang from.
    const run = this.rows<{ seq: number; run_id: string | null; leg: string; session_url: string | null }>(
      'SELECT seq, run_id, leg, session_url FROM claim_legs WHERE claim_id = ? AND finished_at IS NULL AND abandoned_at IS NULL ORDER BY seq DESC LIMIT 1', claimId)[0];
    if (!run?.run_id) throw new BatonError('invalid-params', 'the claim is running no leg: a condition is raised from a run');
    // R-BTN-160: Baton's own vocabulary decides the disposition — the standard table, else the
    // course's declaration at the registry's file; core reads no course meaning (R-BTN-50).
    const g = c.course_id ? this.c.graph(repo, c.course_id) : null;
    const declared: Map<string, ConditionDeclaration> = g?.conditionTypes ?? new Map();
    const disposition = dispositionOf(b.type, declared);
    if (disposition == null) throw new BatonError('invalid-params', `${b.type} is neither a standard type nor one the course declares (R-BTN-160)`);
    // R-BTN-160's two quotas, refused as one `quota`.
    const open = this.rows<{ n: number }>('SELECT COUNT(*) AS n FROM conditions WHERE claim_id = ? AND outcome = \'open\'', claimId)[0].n;
    if (open >= OPEN_CONDITIONS_MAX) throw new BatonError('quota', `the claim already holds ${open} open conditions (at most ${OPEN_CONDITIONS_MAX}, R-BTN-160)`);
    const today = this.rows<{ n: number }>('SELECT COUNT(*) AS n FROM conditions WHERE ticket_id = ? AND raised_at > ?', c.ticket_id, now - 86_400_000)[0].n;
    if (today >= DAILY_CONDITIONS_MAX) throw new BatonError('quota', `${c.ticket_id} raised ${today} conditions in the last day (at most ${DAILY_CONDITIONS_MAX}, R-BTN-160)`);
    // The url, by disposition: an `interact`'s is Baton's own — the session link the run
    // reported on a heartbeat and Baton kept (R-BTN-113, R-BTN-195), never the report's — and
    // the raise is refused without one; a `suspend`'s is where git holds the question, kept only
    // under R-BTN-92's link bases. Nothing else carries one.
    let url: string | null = null;
    if (isInteraction(b.type)) {
      if (run.session_url == null) throw new BatonError('invalid-params', 'the run holds no session link: Baton cannot address an interaction request (R-BTN-113, R-BTN-195)');
      url = run.session_url;
      // One open `interact` per run: the raise that supersedes closes the open one here, in the
      // transaction that records the new one (R-BTN-195). The dots form the hierarchy
      // (R-BTN-160): an `interact.<subtype>` raise is an `interact`, so the predicate takes the
      // subtypes on both sides — a subtype raise supersedes the open one, and is superseded.
      this.exec(`UPDATE conditions SET outcome = 'superseded', closed_at = ?, closed_how = 'superseded'
                 WHERE run_id = ? AND (type = 'interact' OR type LIKE 'interact.%') AND outcome = 'open'`, now, run.run_id);
    } else if (disposition === 'suspend' && b.url != null) {
      url = this.c.linkBases(c.ticket_id).some((base) => b.url!.startsWith(base)) ? b.url : null;
    }
    const restarts = b.restarts ?? {};
    // R-BTN-160's closing table, this slice's rows: an unbound leg-raised `notify` (warning and
    // the like — no handler is filed, R-BTN-161) is only recorded, closing as it is
    // raised; so is an `interrupt` ("closes when it is raised") — its record is the history's,
    // and the retry policy routes what follows. An `interact` stays open — its run's end or a
    // new raise of the same run closes it — and a `suspend` records open, the debugger's floor,
    // and never waits (B-564 retires it).
    const closesAtRaise = (disposition === 'notify' || disposition === 'interrupt') && !isInteraction(b.type);
    // The id before the insert: the caller wraps this in one transaction, so SQLite's
    // serialized writes make the read-then-insert atomic.
    const id = this.rows<{ n: number }>('SELECT COALESCE(MAX(id), 0) + 1 AS n FROM conditions')[0].n;
    this.exec(`INSERT INTO conditions (id, repository_id, ticket_id, claim_id, run_id, leg, type, disposition, severity, url, restarts_json, default_restart, raised_at, outcome, closed_at, closed_how)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, repo, c.ticket_id, claimId, run.run_id, run.leg, b.type, disposition, b.severity, url, JSON.stringify(restarts), b.default ?? null, now,
      closesAtRaise ? 'recorded' : 'open', closesAtRaise ? now : null, closesAtRaise ? 'raised' : null);
    const detail = { condition_id: id, type: b.type, disposition, ...(b.severity !== 'normal' ? { severity: b.severity } : {}) };
    // '/' is outside the client activity-id grammar, so a runner cannot preempt this row. A
    // session claim has no runner's activity log to write it in.
    if (runnerId != null) {
      this.exec(`INSERT INTO activities (runner_id, id, claim_id, run_id, kind, label, source, started_at, ended_at, outcome, received_at, detail_json)
                 VALUES (?, ?, ?, ?, 'condition', ?, 'baton', ?, ?, 'succeeded', ?, ?)`,
        runnerId, `condition/${id}`, claimId, run.run_id, b.type, now, now, now, JSON.stringify(detail));
    }
    const recorded = { ...detail, ...(url && !isInteraction(b.type) ? { url } : {}) };
    logEvent(this.c.store, now, 'condition', runnerId != null ? `runner:${runnerId}` : `session:${(holder as { person: string }).person}`,
      { ...recorded, ticket: c.ticket_id, leg: run.leg, run_id: run.run_id }, c.ticket_id, claimId, repo);
    this.c.history.record(c.ticket_id, { kind: 'condition', claim_id: claimId, leg: run.leg, run_id: run.run_id, detail: recorded });
    return { ok: true, condition_id: id, disposition };
  }

  /**
   * R-BTN-160's closing table, the one row of it this slice owns: an open `interact` closes
   * when its run ends — finished or given up, the claim's end included — called from the
   * transactions that end a run (the advance that finishes it, the claim's end). Nothing waits
   * on it, so nothing else must; the person's conversation in the session is the harness's own.
   */
  runEnded(claimId: number, runId: string): void {
    const now = this.c.now();
    const open = this.rows<{ id: number; ticket_id: string; repository_id: string }>(
      `SELECT id, ticket_id, repository_id FROM conditions WHERE claim_id = ? AND run_id = ? AND (type = 'interact' OR type LIKE 'interact.%') AND outcome = 'open'`, claimId, runId);
    if (!open.length) return;
    this.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'run-ended'
               WHERE claim_id = ? AND run_id = ? AND (type = 'interact' OR type LIKE 'interact.%') AND outcome = 'open'`, now, claimId, runId);
    for (const o of open) {
      logEvent(this.c.store, now, 'condition', 'baton', { ticket: o.ticket_id, condition: o.id, type: 'interact', closed: 'run-ended' }, o.ticket_id, claimId, o.repository_id);
    }
  }

  /** Every condition of one run that is still open — the hook's answer, for the caller's log. */
  openOfRun(runId: string): number {
    return this.rows<{ n: number }>(`SELECT COUNT(*) AS n FROM conditions WHERE run_id = ? AND outcome = 'open'`, runId)[0].n;
  }

  /**
   * R-BTN-47 (B-173): a retired repository's still-open conditions close with it — the last
   * thing that could close them. The retirement's reaps have ended its claims first, so their
   * open `interact`s are closed already (`runEnded`); what is still open is a `suspend` above
   * all, which no run's end closes and which never waits (B-564 retires it), and would
   * otherwise sit on the Needs-you list forever. Called from the retiring transaction, after
   * the reaps.
   */
  retired(repository: string): void {
    const now = this.c.now();
    const open = this.rows<{ id: number; ticket_id: string | null; claim_id: number | null; type: string }>(
      `SELECT id, ticket_id, claim_id, type FROM conditions WHERE repository_id = ? AND outcome = 'open'`, repository);
    if (!open.length) return;
    this.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'retired'
               WHERE repository_id = ? AND outcome = 'open'`, now, repository);
    const blocked = new Set<string>();
    for (const o of open) {
      logEvent(this.c.store, now, 'condition', 'baton', { ticket: o.ticket_id, condition: o.id, type: o.type, closed: 'retired' }, o.ticket_id, o.claim_id, repository);
      if (o.ticket_id && (o.type === NO_PROGRESS || o.type === DEPENDENCY)) blocked.add(o.ticket_id);
    }
    for (const ticket of blocked) this.c.conditionBlocks?.(ticket);
  }

  /** R-BTN-10: one notification for an end whose evidence is still missing. */
  unconfirmed(ticket: string, claim: number, at: number): void {
    if (this.rows('SELECT 1 FROM conditions WHERE claim_id = ? AND type = ?', claim, UNCONFIRMED).length) return;
    const repo = repositoryOf(ticket);
    this.exec(`INSERT INTO conditions (repository_id, ticket_id, claim_id, type, disposition, raised_at, ref, detail_json)
               VALUES (?, ?, ?, ?, 'notify', ?, ?, ?)`, repo, ticket, claim, UNCONFIRMED, at, String(claim), JSON.stringify({ claim }));
    const detail = { type: UNCONFIRMED, disposition: 'notify' };
    logEvent(this.c.store, at, 'condition', 'baton', detail, ticket, claim, repo);
    this.c.history.record(ticket, { kind: 'condition', claim_id: claim, detail });
  }

  closeUnconfirmed(claim: number): void {
    this.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended'
               WHERE claim_id = ? AND type = ? AND outcome = 'open'`, this.c.now(), claim, UNCONFIRMED);
  }

  /** S-BTN-378: a notice, not a blocking decision; the retry policy owns the hold. */
  unsupported(ticket: string, claim: number, run: { run_id: string | null; leg: string } | null, entry: string): void {
    const repo = repositoryOf(ticket);
    const at = this.c.now();
    const runner = this.rows<{ id: number; client_version: string | null }>(`SELECT r.id, r.client_version
      FROM claims c JOIN runners r ON r.id = c.runner_id WHERE c.id = ?`, claim)[0];
    const detail = { unsupported: entry, client_version: runner.client_version };
    this.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'superseded'
      WHERE ticket_id = ? AND type = ? AND outcome = 'open'`, at, ticket, UNSUPPORTED);
    this.exec(`INSERT INTO conditions (repository_id, ticket_id, claim_id, run_id, leg, type, ref, disposition, raised_at, detail_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'notify', ?, ?)`, repo, ticket, claim, run?.run_id ?? null, run?.leg ?? null,
    UNSUPPORTED, String(runner.id), at, JSON.stringify(detail));
    const shown = { type: UNSUPPORTED, disposition: 'notify', runner_id: runner.id, ...detail };
    logEvent(this.c.store, at, 'condition', 'baton', shown, ticket, claim, repo);
    this.c.history.record(ticket, { kind: 'condition', claim_id: claim, detail: shown });
  }

  notifyCore(repo: string, type: string, ref: string | null, detail: Record<string, unknown>, options?: { log?: boolean }) {
    notifyCore(this.c.store, this.c.now(), { repo, type, ref, detail }, options);
  }

  /** S-BTN-508: keep a proposal until a person answers it, independently of the ticket's position. */
  followUpProposed(ticket: string, claim: number, run: { run_id: string | null; leg: string } | null, url: string): void {
    const repo = repositoryOf(ticket);
    const pr = url.split('#', 1)[0];
    const rowRepos = this.rows<{ repos: string }>('SELECT repos FROM tickets WHERE id = ?', ticket)[0];
    const reachable = ticketRepositories(this.c.store, repo, JSON.parse(rowRepos?.repos ?? '[]'), { enforceReach: true });
    if (!reachable.some(({ forge, webBase }) => isPullRequestUrl(forge, pr, webBase))) return;
    if (this.rows('SELECT 1 FROM conditions WHERE ticket_id = ? AND type = ? AND url = ?', ticket, FOLLOW_UP_PROPOSED, url).length) return;
    const at = this.c.now();
    const restarts = { filed: 'Filed the follow-up', decline: 'Decline the follow-up' };
    const row = this.rows<{ id: number }>(`INSERT INTO conditions (repository_id, ticket_id, claim_id, run_id, leg, type, disposition, raised_at, url, detail_json, restarts_json)
      VALUES (?, ?, ?, ?, ?, ?, 'notify', ?, ?, ?, ?) RETURNING id`, repo, ticket, claim, run?.run_id ?? null, run?.leg ?? null,
    FOLLOW_UP_PROPOSED, at, url, JSON.stringify({ url }), JSON.stringify(restarts))[0];
    const detail = { condition_id: row.id, type: FOLLOW_UP_PROPOSED, disposition: 'notify' };
    logEvent(this.c.store, at, 'condition', 'baton', detail, ticket, claim, repo);
    this.c.history.record(ticket, { kind: 'condition', claim_id: claim, detail }, at);
    this.c.conditionBlocks?.(ticket);
  }

  closeCore(repo: string, type: string, ref: string | null, ticket: string | null = null) {
    this.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended'
      WHERE repository_id = ? AND type = ? AND COALESCE(ticket_id, '') = ? AND COALESCE(ref, '') = ? AND outcome = 'open'`, this.c.now(), repo, type, ticket ?? '', ref ?? '');
  }

  personNeed(ticket: string, claim: number, run: { leg: string; run_id: string | null }, index: number, text: string) {
    const repo = repositoryOf(ticket);
    const at = this.c.now();
    const row = this.rows<{ id: number }>(`INSERT INTO conditions (repository_id, ticket_id, claim_id, run_id, leg, type, ref, disposition, raised_at, detail_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'notify', ?, ?) RETURNING id`, repo, ticket, claim, run.run_id, run.leg, PERSON_NEED, String(index), at, JSON.stringify({ index, text }))[0];
    const detail = { condition_id: row.id, type: PERSON_NEED, disposition: 'notify', index };
    logEvent(this.c.store, at, 'condition', 'baton', detail, ticket, claim, repo);
    this.c.history.record(ticket, { kind: 'condition', claim_id: claim, detail }, at);
  }

  closePersonNeeds(ticket: string) {
    this.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended'
      WHERE repository_id = ? AND ticket_id = ? AND type = ? AND outcome = 'open'`, this.c.now(), repositoryOf(ticket), ticket, PERSON_NEED);
  }

  /** R-BTN-83: reconcile the aggregate after a snapshot has written its waiting legs. */
  courseChanged(repo: string) {
    const type = 'baton.course-changed';
    const waits = this.rows<{ course: string; leg: string }>('SELECT course, leg FROM course_changed_waits WHERE repository_id = ?', repo);
    const open = new Set(this.rows<{ ref: string }>(`SELECT ref FROM conditions WHERE repository_id = ? AND type = ? AND outcome = 'open'`, repo, type).map((r) => r.ref));
    for (const { course, leg } of waits) {
      const ref = `${course}:${leg}`;
      if (!open.delete(ref)) this.notifyCore(repo, type, ref, { course, leg });
    }
    for (const ref of open) this.closeCore(repo, type, ref);
  }

  /** A ticket moved off this queue outside a snapshot (for example an owner's route). */
  closeCourseChanged(repo: string, course: string, leg: string) {
    const type = 'baton.course-changed';
    const ref = `${course}:${leg}`;
    if (!this.rows(`SELECT 1 FROM conditions WHERE repository_id = ? AND type = ? AND ref = ? AND outcome = 'open'`, repo, type, ref).length) return;
    if (!this.rows(`SELECT 1 FROM course_changed_waits WHERE repository_id = ? AND course = ? AND leg = ?`, repo, course, leg).length) {
      this.closeCore(repo, type, ref);
    }
  }

  /** S-BTN-394: a whole-ticket suspend and its block share the caller's transaction. */
  raiseBlocking(type: BlockingSuspend, ticket: string, restarts: Record<string, string>, detail: NonNullable<ConditionEntry['detail']>, ref: string | null = null) {
    const repo = repositoryOf(ticket);
    const at = this.c.now();
    const row = this.rows<{ id: number }>(`INSERT INTO conditions (repository_id, ticket_id, type, ref,
      disposition, raised_at, detail_json, restarts_json) VALUES (?, ?, ?, ?, 'suspend', ?, ?, ?)
      ON CONFLICT DO NOTHING RETURNING id`, repo, ticket, type, ref, at, JSON.stringify(detail), JSON.stringify(restarts))[0];
    if (!row) return false;
    const event = { condition_id: row.id, type, disposition: 'suspend', ref };
    logEvent(this.c.store, at, 'condition', 'baton', event, ticket, null, repo);
    this.c.history.record(ticket, { kind: 'condition', detail: event }, at);
    this.c.conditionBlocks?.(ticket);
    return true;
  }

  closeBlocking(ticket: string, type: BlockingSuspend, id?: number) {
    const rows = this.rows<{ id: number }>(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended'
      WHERE ticket_id = ? AND type = ? AND outcome = 'open' AND (? IS NULL OR id = ?) RETURNING id`, this.c.now(), ticket, type, id ?? null, id ?? null);
    for (const row of rows) this.c.history.record(ticket, { kind: 'condition', detail: { condition_id: row.id, type, reason: 'cause-ended' } });
    if (rows.length) this.c.conditionBlocks?.(ticket);
  }

  /** R-BTN-163: a `grant` question blocks its ticket only while its own leg is queued. */
  refreshBlocks(ticket: string) {
    this.c.conditionBlocks?.(ticket);
  }

  dependencyEnded(ticket: string): boolean {
    if (this.rows('SELECT 1 FROM closed_tickets WHERE ticket_id = ?', ticket).length) return true;
    const t = this.rows<{ course_id: string; station: string | null; status: string }>(`SELECT t.course_id, t.status, s.station FROM tickets t
      LEFT JOIN ticket_stations s ON s.ticket_id = t.id WHERE t.id = ?`, ticket)[0];
    if (!t) return false;
    if (['done', 'withdrawn', 'superseded'].includes(t.status)) return true;
    const graph = t.station && this.c.graph(repositoryOf(ticket), t.course_id);
    return !!(graph && graph.ends.has(resolveStation(graph, t.station!) ?? t.station!));
  }

  settleDependencies(repo: string, changed?: string) {
    for (const row of this.rows<{ id: number; ticket_id: string; ref: string }>(`SELECT id, ticket_id, ref FROM conditions
      WHERE repository_id = ? AND type = ? AND outcome = 'open' AND (? IS NULL OR ref = ? OR ticket_id = ?)`,
    repo, DEPENDENCY, changed ?? null, changed ?? null, changed ?? null)) {
      if (this.dependencyEnded(row.ref) || this.dependencyEnded(row.ticket_id)) this.closeBlocking(row.ticket_id, DEPENDENCY, row.id);
    }
  }

  /** S-BTN-131: core suspends sit on the ticket, but do not gate it. */
  raiseCore(type: CoreSuspend, { ticket, ref = null, reason, at = this.c.now() }: { ticket: string; ref?: string | null; reason?: string; at?: number }) {
    const repo = repositoryOf(ticket);
    const restarts = type === 'baton.stalled'
      ? { retry: 'Restart the stall clock', park: 'Hold the ticket' }
      : { retry: 'Lift the hold and clear backoff', park: 'Keep the hold' };
    const row = this.rows<{ id: number }>(`INSERT INTO conditions (repository_id, ticket_id, type, ref,
      disposition, severity, raised_at, detail_json, restarts_json) VALUES (?, ?, ?, ?, 'suspend', ?, ?, ?, ?)
      ON CONFLICT DO NOTHING RETURNING id`, repo, ticket, type, ref, type === 'baton.contract' ? 'high' : 'normal',
    at, reason ? JSON.stringify({ reason }) : null, JSON.stringify(restarts))[0];
    if (!row) return;
    const detail = { condition_id: row.id, type, disposition: 'suspend' };
    logEvent(this.c.store, at, 'condition', 'baton', detail, ticket, null, repo);
    this.c.history.record(ticket, { kind: 'condition', detail }, at);
  }

  /** S-BTN-10: keep the current wait scan until selection owns its timer. */
  raiseStalled(now: number) {
    const stalled = this.rows<{ ticket_id: string }>(
      `SELECT s.ticket_id FROM ticket_stations s JOIN ticket_next_legs n ON n.ticket_id = s.ticket_id AND n.leg = s.next_leg
       WHERE n.state = 'waiting' AND n.waiting_since <= ? AND COALESCE(n.waiting_on, '') NOT IN (SELECT value FROM json_each(?))
         AND NOT EXISTS (SELECT 1 FROM ticket_overrides o WHERE o.ticket_id = s.ticket_id AND o.hold = 1)
         AND NOT EXISTS (SELECT 1 FROM external_tickets e WHERE e.ticket_id = s.ticket_id)
         AND NOT EXISTS (SELECT 1 FROM conditions d WHERE d.ticket_id = s.ticket_id AND d.type = 'baton.stalled' AND d.outcome = 'open')
       ORDER BY s.ticket_id`, now - STALLED_AFTER_MS, JSON.stringify(BATON_WAITS));
    for (const { ticket_id } of stalled) this.raiseCore('baton.stalled', { ticket: ticket_id });
  }

  settleStalled(repo: string) {
    this.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended'
      WHERE repository_id = ? AND type = 'baton.stalled' AND outcome = 'open'
        AND NOT EXISTS (SELECT 1 FROM ticket_stations s JOIN ticket_next_legs n ON n.ticket_id = s.ticket_id AND n.leg = s.next_leg
                        WHERE s.ticket_id = conditions.ticket_id AND n.state = 'waiting')`, this.c.now(), repo);
  }

  /** Resolve exactly one open condition that takes a restart, checking its choices before any write. */
  resolve(ticket: string | null, id: number | undefined, restart: string, actor: string, batch?: number) {
    const rows = this.rows<{ id: number; ticket_id: string; type: string; repository_id: string; restarts_json: string; ref: string | null; detail_json: string | null }>(
      `SELECT id, ticket_id, type, repository_id, restarts_json, ref, detail_json FROM conditions
       WHERE (disposition = 'suspend' OR type IN ('baton.dependents-on-hold', '${MISSING_NEXT}', '${FOLLOW_UP_PROPOSED}')) AND outcome = 'open' AND ticket_id IS NOT NULL
         AND (? IS NULL OR ticket_id = ?) AND (? IS NULL OR id = ?)
         AND (? IS NOT NULL OR restarts_json <> '{}' OR type = '${MISSING_NEXT}') LIMIT 2`, ticket, ticket, id ?? null, id ?? null, id ?? null);
    if (rows.length > 1) throw new BatonError('invalid-params', 'condition_id is required when more than one condition offers a restart');
    const row = rows[0];
    if (!row) throw new BatonError('not-found', 'no open condition taking a restart');
    const missingNext = row.type === MISSING_NEXT ? this.missingNextChoices(row.ticket_id) : null;
    const offered = row.type === MISSING_NEXT ? missingNext?.restarts : this.restartOptions(row, true);
    if (!offered || !Object.hasOwn(offered, restart)) throw new BatonError('invalid-params', 'the condition does not offer that restart');
    if (row.type === DEPENDENCY && restart === 'depend') {
      const deps = this.rows<{ depends_on: string }>('SELECT depends_on FROM tickets WHERE id = ?', row.ticket_id)[0]?.depends_on;
      if (!(JSON.parse(deps ?? '[]') as string[]).some((id) => id === row.ref || (!id.includes(':') && row.ref === `${row.repository_id}:${id}`))) {
        throw new BatonError('conflict', `land and sync ${localOf(row.ref!)} in depends_on before answering depend`);
      }
    }
    this.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'resolved', restart = ?, answered_by = ? WHERE id = ?`,
      this.c.now(), restart, actor, row.id);
    const boundary = row.type === NO_PROGRESS && restart === 'grant' ? this.rows<{ path_len: number; last_claim: number }>(`SELECT
      COALESCE((SELECT path_len FROM ticket_stations WHERE ticket_id = ?), 0) AS path_len,
      COALESCE((SELECT MAX(id) FROM claims WHERE ticket_id = ?), 0) AS last_claim`, row.ticket_id, row.ticket_id)[0] : {};
    // S-BTN-289. A claim and a renewed hold can follow in the same clock tick.
    // Store only this ticket's boundaries. Older answers fall back to timestamps.
    const retry = row.type === 'baton.retries' ? this.rows<{ last_claim: number; last_hold: number;
      queue_course: string | null; queue_leg: string | null; hold_reason: string | null }>(`SELECT
      COALESCE((SELECT MAX(id) FROM claims WHERE ticket_id = ?), 0) AS last_claim,
      COALESCE((SELECT MAX(seq) FROM events WHERE ticket_id = ? AND kind = 'held'), 0) AS last_hold,
      m.course_id AS queue_course, m.leg AS queue_leg, o.hold_reason
      FROM (SELECT ? AS ticket_id) t LEFT JOIN leg_queue_members m USING (ticket_id)
      LEFT JOIN ticket_overrides o USING (ticket_id)`,
      row.ticket_id, row.ticket_id, row.ticket_id)[0] : {};
    this.c.history.record(row.ticket_id, { kind: 'condition', detail: { condition_id: row.id, type: row.type, restart, reason: 'resolved', answered_by: actor, batch, ...boundary, ...retry } });
    return { ...row, missingNext };
  }

  // ── the reads (R-BTN-163: Needs you, and the list a delivery runner polls) ───────────────

  /** One projection per read, shared by list, detail, Needs you and admin state. */
  diagnosis() {
    const explain = protocolBlockMessages(this.c.store, this.c.now());
    return (r: Parameters<typeof conditionDiagnosis>[0]) => conditionDiagnosis(r, explain);
  }

  private entry(r: ConditionRow, disclose: boolean, diagnose: ReturnType<Conditions['diagnosis']>): ConditionEntry {
    const restarts = this.restartOptions(r, r.outcome === 'open');
    return {
      condition_id: r.id, ticket_id: r.ticket_id, leg: r.leg, run_id: r.run_id, type: r.type,
      disposition: r.disposition, severity: r.severity, raised_at: r.raised_at, ...conditionLink(r.type, r.url, disclose),
      restarts, default: r.default_restart,
      ...diagnose(r),
    };
  }

  /**
   * §14 Needs you (R-BTN-163): every open condition with no handler ticket — here, every open
   * condition, none being bound (R-BTN-161) — ordered by severity, then by age.
   *  Used by the admin state export, which never carries interaction links (R-BTN-113).
   */
  openEntries(): ConditionEntry[] {
    const diagnose = this.diagnosis();
    return this.rows<ConditionRow>(
      `SELECT id, repository_id, ticket_id, run_id, leg, type, disposition, severity, url, restarts_json, default_restart, raised_at, outcome, reraised, detail_json, ref, unranked_json
       FROM conditions WHERE outcome = 'open' AND (handler IS NULL OR ${PERSON_FLOOR})
       ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, raised_at, id`,
    ).map((r) => this.entry(r, false, diagnose));
  }

  /**
   * `GET /v1/repositories/{repository}/conditions` (R-BTN-163): every condition of the
   * repository, filtered by `open` (an open condition is one whose outcome is `open`), by
   * `type` prefix and by `ticket`, 100 per page with a cursor — the read a delivery runner
   * polls with `type=interact` (R-BTN-195), serving each entry once by its own record.
   */
  list(repo: string, q: { open?: boolean; person?: boolean; type?: string; ticket?: string; cursor?: string }, disclose = false): { conditions: ConditionEntry[]; cursor: string | null } {
    const type = q.type ?? null;
    if (type !== null && !/^[a-z][a-z0-9.-]*$/.test(type)) throw new BatonError('invalid-params', 'type: a condition type prefix');
    const ticket = q.ticket == null ? null : repositoryOf(q.ticket) === repo ? q.ticket : `${repo}:${q.ticket}`;
    let after = 0;
    if (q.cursor != null) {
      const n = Number(q.cursor);
      if (!Number.isInteger(n) || n < 0) throw new BatonError('invalid-params', 'cursor: the previous page\'s');
      after = n;
    }
    const rows = this.rows<ConditionRow & { id: number }>(
      `SELECT id, repository_id, ticket_id, run_id, leg, type, disposition, severity, url, restarts_json, default_restart, raised_at, outcome, reraised, detail_json, ref, unranked_json
       FROM conditions WHERE repository_id = ? AND id > ?
         AND (? = 0 OR outcome = 'open') AND (? = 0 OR ${PERSON_FLOOR})
         AND (? IS NULL OR type = ? OR type LIKE ?) AND (? IS NULL OR ticket_id = ?)
       ORDER BY id LIMIT ?`, repo, after, q.open || q.person ? 1 : 0, q.person ? 1 : 0,
      type, type, type === null ? null : `${type}.%`, ticket, ticket, CONDITIONS_PAGE_MAX + 1);
    const diagnose = this.diagnosis();
    const page = rows.slice(0, CONDITIONS_PAGE_MAX).map((r) => this.entry(r, disclose, diagnose));
    return { conditions: page, cursor: rows.length > CONDITIONS_PAGE_MAX ? String(page[page.length - 1].condition_id) : null };
  }
}
