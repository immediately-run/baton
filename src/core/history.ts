// history.ts — each ticket's history and Baton's disagreements with git (BATON_SPEC §2h R-BTN-81,
// R-BTN-85; R3-1257). The one writer of `ticket_history`: every transaction that changes what it
// records — a leg started, finished or given up, git moving a ticket no claim moved,
// a block, a decision opened or answered, a discrepancy — writes history inside itself. It is a
// running record for people and for replay, never an event-sourced log: nothing is rebuilt from
// it, and git stays the truth. Rows hold names, ids, versions and pointers, never content (R-BTN-33).
import { logEvent } from './db';
import { lineageOf } from './attempts';
import { adjustCounts } from './capacity';
import { repositoryOf } from './validate';
import type { Store } from './ports';

/** R-BTN-81: the kinds of row, as §4 lists them. `inputs`, `outputs`, `position-confirmed`,
 *  `re-routed` is written by B-39; `spawned` by R3-1258;
 *  `fact-arrival`, `arrival-unapplied` and the person leg's question rows by B-7 (R-BTN-39,
 *  R-BTN-116). */
export const HISTORY_KINDS = ['leg-started', 'leg-finished', 'leg-abandoned', 'position-confirmed', 'git-moved',
  're-routed', 'blocked', 'unblocked', 'decision-opened', 'decision-answered', 'inputs', 'outputs', 'discrepancy', 'spawned',
  'fact-arrival', 'arrival-unapplied', 'question-posted', 'question-answered', 'question-expired', 'condition', 'claimed', 'reconcile-queued'] as const;
export type HistoryKind = (typeof HISTORY_KINDS)[number];

export const DISCREPANCY_SUBS = ['off-graph', 'bars-mismatch', 'closed-under-claim',
  'spawned-unposted'] as const;
export type DiscrepancySub = (typeof DISCREPANCY_SUBS)[number];

/** R-BTN-81: a row's `detail_json` is at most 2 KB; a larger one is replaced by a note saying so,
 *  never refused — the record must not stop the transaction it rides on. */
export const DETAIL_MAX_BYTES = 2048;
/** R-BTN-81: kept while the ticket is live and 90 days after it closes; the alarm deletes in batches. */
export const KEEP_AFTER_CLOSE_MS = 90 * 86_400_000;
export const PURGE_BATCH = 100;
/** §11: `GET …/history` pages at most 200 rows. */
export const HISTORY_PAGE_MAX = 200;
/** §14: the dashboard's Discrepancies list, the last 7 days, at most this many rows. */
export const DISCREPANCY_WINDOW_MS = 7 * 86_400_000;
const DISCREPANCY_LIST_MAX = 200;

export interface HistoryRow {
  kind: HistoryKind;
  claim_id?: number | null;
  runner_id?: number | null;
  leg?: string | null;
  reached?: string | null;
  next_leg?: string | null;
  run?: number | null;
  /** R-BTN-63 (B-185): the run's id, on a leg row. */
  run_id?: string | null;
  snapshot_sha?: string | null;
  head_sha?: string | null;
  course_version?: number | null;
  leg_version?: number | null;
  detail?: Record<string, unknown> | null;
  rationale_json?: string | null;
}

/** A row's detail as stored: JSON of at most 2 KB, else a note naming the cut. */
export function detailJson(detail: Record<string, unknown> | null | undefined): string | null {
  if (!detail) return null;
  const text = JSON.stringify(detail);
  return new TextEncoder().encode(text).length <= DETAIL_MAX_BYTES ? text : JSON.stringify({ omitted: `detail over ${DETAIL_MAX_BYTES} bytes` });
}

export class History {
  constructor(private readonly c: { store: Store; now: () => number }) {}

  private rows<T>(q: string, ...p: unknown[]): T[] {
    return this.c.store.exec<T>(q, ...p).toArray();
  }

  /** Append one row to `ticket`'s history, in the caller's transaction. R3-1258: the row moves
   *  the maintained history count (R-BTN-87's figure — a scan of a growing table is B-236's
   *  to refuse, so the count is kept, not counted). */
  record(ticket: string, r: HistoryRow, at = this.c.now()) {
    // A default import carries restart boundaries even when the older history is omitted.
    this.c.store.exec(`INSERT INTO ticket_history (id, repository_id, ticket_id, at, kind, claim_id, runner_id, leg, reached, next_leg, run, run_id, snapshot_sha,
                         head_sha, course_version, leg_version, detail_json, rationale_json)
      VALUES (1 + COALESCE((SELECT MAX(boundary) FROM (SELECT MAX(id) AS boundary FROM ticket_history
        UNION ALL SELECT MAX(history_id) FROM run_restarts) AS boundaries), 0),
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      repositoryOf(ticket), ticket, at, r.kind, r.claim_id ?? null, r.runner_id ?? null, r.leg ?? null, r.reached ?? null, r.next_leg ?? null,
      r.run ?? null, r.run_id ?? null, r.snapshot_sha ?? null, r.head_sha ?? null, r.course_version ?? null, r.leg_version ?? null, detailJson(r.detail), r.rationale_json ?? null);
    adjustCounts(this.c.store, { history: 1 });
  }

  /** §9.4: a completed end after a finishing advance adds detail to the last run's arrival. */
  recordEndDetail(ticket: string, claimId: number, detail: string) {
    const row = this.rows<{ id: number; detail_json: string | null }>(
      `SELECT id, detail_json FROM ticket_history
       WHERE ticket_id = ? AND claim_id = ? AND kind = 'leg-finished' AND run_id = (
         SELECT run_id FROM claim_legs WHERE claim_id = ? ORDER BY seq DESC LIMIT 1
       ) ORDER BY id DESC LIMIT 1`, ticket, claimId, claimId)[0];
    if (!row) return;
    this.c.store.exec('UPDATE ticket_history SET detail_json = ? WHERE id = ?',
      detailJson({ ...JSON.parse(row.detail_json ?? '{}'), end_detail: detail }), row.id);
  }

  /**
   * R-BTN-85: an accepted snapshot overrides something Baton holds. Logged — an event and a
   * history row, each `{sub, baton, git, observation}` — in the transaction that adopts git's
   * value, before it does; it never delays or refuses the adoption.
   */
  discrepancy(ticket: string, sub: DiscrepancySub, baton: unknown, git: unknown, observation: number | null, claimId: number | null = null) {
    const detail = { sub, baton, git, observation };
    logEvent(this.c.store, this.c.now(), 'discrepancy', 'sync', detail, ticket, claimId);
    this.record(ticket, { kind: 'discrepancy', claim_id: claimId, detail });
  }

  /** `GET …/tickets/{ticket}/history?before=&limit=&kind=` (§11): newest first, paged by id. A
   *  run given up shows its claim's end detail (S-BTN-478), read from the claim because rows
   *  written before that scenario hold only the end's reason. A claim whose end was since
   *  rewritten holds another end's detail, so the reasons must match. */
  list(ticket: string, before: number | null, limit: number, kinds: readonly HistoryKind[] | null = null) {
    const rows = this.rows<{ id: number; at: number; kind: string; claim_id: number | null; runner_id: number | null; leg: string | null; reached: string | null;
      next_leg: string | null; run: number | null; run_id: string | null; ready_at: number | null; snapshot_sha: string | null; head_sha: string | null; course_version: number | null; leg_version: number | null; detail_json: string | null; end_detail: string | null; rationale_json: string | null }>(
      `SELECT id, at, kind, claim_id, runner_id, leg, reached, next_leg, run, run_id, snapshot_sha, head_sha, course_version, leg_version, detail_json, rationale_json,
         (SELECT l.ready_at FROM claim_legs l WHERE l.run_id = h.run_id) AS ready_at,
         CASE WHEN kind = 'leg-abandoned' THEN (SELECT c.end_detail FROM claims c WHERE c.id = h.claim_id AND c.end_reason = h.detail_json->>'end_reason') END AS end_detail
       FROM ticket_history h WHERE ticket_id = ? AND id < ?
         AND (? IS NULL OR kind IN (SELECT value FROM json_each(?))) ORDER BY id DESC LIMIT ?`,
      ticket, before ?? Number.MAX_SAFE_INTEGER, kinds && JSON.stringify(kinds), kinds && JSON.stringify(kinds), limit + 1);
    const page = rows.slice(0, limit).map(({ detail_json, end_detail, rationale_json, ...r }) => ({
      id: r.id, ...Object.fromEntries(Object.entries(r).filter(([, v]) => v != null)),
      detail: detail_json || end_detail ? { ...(end_detail ? { end_detail } : {}), ...(detail_json ? JSON.parse(detail_json) : {}) } : null,
      ...(rationale_json == null ? {} : { rationale: JSON.parse(rationale_json) }),
    }));
    return { rows: page, ...(rows.length > limit ? { next_before: page[page.length - 1].id } : {}) };
  }

  /** Operator and automatic overrides live in the event log, not in course history. Keep
   *  their sequence and cursor separate from the history's row ids. */
  overrides(ticket: string, before: number | null, limit: number) {
    type Override = { id: number; at: number; kind: string; actor: string; claim_id: number | null; detail_json: string | null };
    const rows: Override[] = [];
    for (const { id, from, to } of lineageOf(this.c.store, ticket).reverse()) {
      if (before != null && before <= from) continue;
      rows.push(...this.rows<Override>(
        `SELECT seq AS id, at, kind, actor, claim_id, detail_json FROM events
         WHERE ticket_id = ? AND kind = 'override' AND seq > ? AND seq <= ? AND seq < ? ORDER BY seq DESC LIMIT ?`,
        id, from, to, before ?? Number.MAX_SAFE_INTEGER, limit + 1 - rows.length));
      if (rows.length > limit) break;
    }
    const page = rows.slice(0, limit).map(({ detail_json, ...row }) => ({ ...row, detail: detail_json ? JSON.parse(detail_json) : null }));
    return { rows: page, ...(rows.length > limit ? { next_before: page[page.length - 1].id } : {}) };
  }

  /** The alarm (R-BTN-81): the history of tickets closed more than 90 days ago, a batch at a
   *  time through `closed_unpurged`; each such closure is marked purged so it is never scanned again.
   *  A ticket that came back is not closed (its `closed_tickets` row is deleted when it returns). */
  purge() {
    const cutoff = this.c.now() - KEEP_AFTER_CLOSE_MS;
    const due = this.rows<{ ticket_id: string }>(`SELECT ticket_id FROM closed_tickets WHERE purged_at IS NULL AND closed_at <= ? ORDER BY closed_at LIMIT ?`, cutoff, PURGE_BATCH);
    let purgedRows = 0;
    for (const t of due) {
      // R3-1258: each delete's own count (the cursor's `rowsWritten`) leaves the maintained
      // history figure (R-BTN-87) — a purge's rows are as many as the ticket held.
      purgedRows += this.c.store.exec('DELETE FROM ticket_history WHERE ticket_id = ?', t.ticket_id).rowsWritten ?? 1;
      this.c.store.exec('DELETE FROM leg_outputs WHERE ticket_id = ?', t.ticket_id);
      // B-238 (R-BTN-149): the ticket's claims are due to go next (`Retention`).
      this.c.store.exec('UPDATE closed_tickets SET purged_at = ?, claims_due_at = ? WHERE ticket_id = ?', this.c.now(), this.c.now(), t.ticket_id);
    }
    if (purgedRows) adjustCounts(this.c.store, { history: -purgedRows });
    return due.length;
  }

  /** §14 Discrepancies: the last 7 days', newest first, with a count per kind.
   *  Newest is `at`, then `seq` (B-235): the order `events_by_kind_at` reads in, so the window
   *  costs its own rows, not the whole log; events are written at the core's clock, so it is
   *  the log's order. */
  view(now: number) {
    const rows = this.rows<{ ticket_id: string; claim_id: number | null; at: number; detail_json: string }>(
      `SELECT ticket_id, claim_id, at, detail_json FROM events WHERE kind = 'discrepancy' AND at > ? ORDER BY at DESC, seq DESC LIMIT ?`, now - DISCREPANCY_WINDOW_MS, DISCREPANCY_LIST_MAX)
      .map((r) => ({ ticket_id: r.ticket_id, claim_id: r.claim_id, at: r.at, ...(JSON.parse(r.detail_json) as { sub: string } & Record<string, unknown>) }));
    // Counted over the whole window, not the capped list.
    const by = Object.fromEntries(this.rows<{ sub: string; n: number }>(
      `SELECT json_extract(detail_json, '$.sub') AS sub, COUNT(*) AS n FROM events WHERE kind = 'discrepancy' AND at > ? GROUP BY sub ORDER BY sub`,
      now - DISCREPANCY_WINDOW_MS).map((r) => [r.sub, r.n]));
    return { by_kind: by, rows };
  }
}
