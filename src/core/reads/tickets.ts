// reads/tickets.ts — the tickets list and the ticket's own read (B-194, B-218; BATON_SPEC §11.4,
// §14): `GET …/tickets` (`repo.tickets`), every live ticket under its one state word with the
// state's detail, in Baton's order, filtered and paged; and `GET …/tickets/{ticket}`
// (`ticket.show`), the read B-126 built — every field it served kept as it was (R-BTN-179: the
// CLI reads them) — extended with the ticket's list row and what its page draws. The rows are
// src/core/tickets.ts's; this module is the query, the page and the caller's `allowed`.
import { offerCapacity } from '../courseMetrics';
import { BatonError } from '../http';
import { MISSING_NEXT, NO_LEG_QUEUED } from '../conditions';
import { pointerAllowed } from '../contractPointers';
import { pointerReach } from '../contracts';
import { qualify, repositoryOf, TICKET_ID } from '../validate';
import type { PostedDependency } from '../ticketRequirement';
import { sessionCaller, ACTIONS } from '../actions';
import { countStates, statesOf, ticketDetail, ticketRows, withEligible, CLOSED_LISTED_MS, TICKET_STATES, TICKET_TABS, type TicketRow } from '../tickets';
import { openDecisions } from './conditions';
import { cursorOf, pageOf, queryOf, PAGE_DEFAULT, type ReadCall, type ReadCtx, type ReadPrincipal, type ReadRoute } from './kit';

/** `?q=` is matched, never interpreted: a bounded substring of an id or a title. */
const Q_MAX = 200;
const OUTPUT_LINK_LIMIT = 16;

/** Enrich only the returned rows, not every stranded ticket on the board. */
function withRestarts(cx: ReadCtx, rows: TicketRow[]): TicketRow[] {
  const missing = rows.filter((r) => r.state === 'suspended' && r.detail.reason === NO_LEG_QUEUED);
  if (!missing.length) return rows;
  const open = new Set(cx.sql<{ ticket_id: string }>(`SELECT ticket_id FROM conditions
    WHERE type = ? AND outcome = 'open' AND ticket_id IN (SELECT value FROM json_each(?))`,
  MISSING_NEXT, JSON.stringify(missing.map((r) => r.ticket_id))).map((r) => r.ticket_id));
  for (const row of missing) if (open.has(row.ticket_id)) {
    row.detail.restarts = cx.core.conditions.missingNextChoices(row.ticket_id)?.restarts ?? null;
  }
  return rows;
}

/** `GET …/tickets`' answer. */
export type TicketsAnswer = {
  tickets: TicketRow[];
  next_cursor?: string;
  /** Per state word and `total`, over the whole repository — the filters do not move them. */
  counts: Record<string, number>;
  /** The rows the filters leave, across every page. */
  matched: number;
  server_time: number;
  offer_view?: ReadCall['offerView'];
};

function ticketsAnswer(cx: ReadCtx, call: ReadCall): TicketsAnswer {
  const repo = call.repository!;
  const q = queryOf(call);
  const states = q.state == null ? null : statesOf(q.state);
  if (q.state != null && !states) throw new BatonError('invalid-params', `state: one of ${[...TICKET_STATES, ...Object.keys(TICKET_TABS).filter((t) => !(TICKET_STATES as readonly string[]).includes(t))].join(', ')}`);
  if (q.q != null && (q.q.length === 0 || q.q.length > Q_MAX)) throw new BatonError('invalid-params', `q: 1 to ${Q_MAX} characters`);
  const after = cursorOf<{ id: string; n: number }>(cx, call);
  if (after != null && !(typeof after === 'object' && typeof after.id === 'string' && Number.isInteger(after.n))) throw new BatonError('invalid-params', 'cursor: not a cursor of this read');

  const all = ticketRows(cx, repo, call.sessionLink);
  const runner = call.runnerId;
  if (runner != null) {
    const offered = cx.core.claims.offerOrder(runner, call.offerView === 'repository' ? repo : undefined);
    for (const row of all) if (row.state === 'ready') {
      const order = offered.get(row.ticket_id);
      row.ready_position = order?.position ?? null;
      if (order) row.offer_order = order;
    }
    // Ready rows already precede the rest; sort by the verified runner's actual place.
    all.sort((a, b) => (a.ready_position ?? Infinity) - (b.ready_position ?? Infinity));
  }
  const needle = q.q?.toLowerCase() ?? null;
  const closedSince = cx.now() - CLOSED_LISTED_MS;
  const matched = all.filter((r) =>
    (!states || states.includes(r.state))
    && (q.state !== 'closed-today' || typeof r.detail.at !== 'number' || r.detail.at > closedSince)
    && (needle == null || r.ticket_id.toLowerCase().includes(needle) || (r.title ?? '').toLowerCase().includes(needle)));
  // The page after the cursor's row — by its id where it still stands, else by its ordinal, so
  // a list that moved between two pages neither repeats a page nor ends early.
  let from = 0;
  if (after) {
    const at = matched.findIndex((r) => r.ticket_id === after.id);
    from = at >= 0 ? at + 1 : Math.min(after.n, matched.length);
  }
  const window = matched.slice(from, from + PAGE_DEFAULT + 1).map((r, i) => ({ r, n: from + i + 1 }));
  const p = pageOf(cx, call, window, (last) => ({ id: last.r.ticket_id, n: last.n }));
  return {
    tickets: withRestarts(cx, withEligible(cx, p.items.map((x) => x.r))),
    ...(p.next_cursor ? { next_cursor: p.next_cursor } : {}),
    counts: countStates(all),
    matched: matched.length,
    server_time: cx.now(),
    ...(call.offerView ? { offer_view: call.offerView } : {}),
  };
}

/** B-218's `allowed`: the target-dependent actions the caller may take on this ticket — today
 *  `ticket.unhold` on a held one. An administrator's session lifts any hold (the route it calls
 *  admits it); an owner's session does where its key is an approver on `approvers.policy`
 *  (R-BTN-186) or set the hold itself; a key has no dashboard route, so nothing is listed for
 *  one. A drawing hint: the call is authorized again when it is made. */
export function allowedOn(cx: ReadCtx, principal: ReadPrincipal, repo: string, hold: { set_by: string | null } | null): string[] {
  if (!hold || principal.kind !== 'session') return [];
  const unhold = ACTIONS.find((a) => a.id === 'ticket.unhold');
  if (!unhold || !sessionCaller(unhold, principal.role)) return [];
  if (principal.role === 'administrator') return ['ticket.unhold'];
  if (hold.set_by === `owner:${principal.id}`) return ['ticket.unhold'];
  const policy = cx.core.policies.current(repo)?.policy;
  if (!policy) return [];
  return cx.core.policies.entryMatches(policy.approvers.policy, principal.id, cx.core.policies.facts(repo), policy.human_key) ? ['ticket.unhold'] : [];
}

function ticketAnswer(cx: ReadCtx, call: ReadCall) {
  const repo = call.repository!;
  queryOf(call);
  const raw = call.params.ticket;
  const id = raw.includes(':') ? raw : qualify(repo, raw);
  if (!TICKET_ID.test(id) || repositoryOf(id) !== repo) throw new BatonError('invalid-params', `ticket: must be a ticket of ${repo}`);
  // B-126's answer, as it was: a ticket not on the board is `not-found`, the same as none.
  const shown = cx.core.claims.ticketView(id);
  if (!shown) throw new BatonError('not-found', `${id} is not on the board`);
  const row = withEligible(cx, ticketRows(cx, repo).filter((r) => r.ticket_id === id))[0];
  // S-BTN-12: only the reporting claim's last run can name the report. Do not
  // substitute an offer or an earlier finished run when the last one did not finish.
  const report = row?.state === 'unconfirmed' ? cx.sql<{ leg: string; finished_at: number | null }>(
    'SELECT leg, finished_at FROM claim_legs WHERE claim_id = ? ORDER BY seq DESC LIMIT 1', row.detail.claim_id)[0] : null;
  const reported = report?.finished_at != null ? report.leg : null;
  const detail = ticketDetail(cx, repo, id, typeof shown.path === 'string' ? shown.path : null, call.sessionLink);
  const station = cx.sql<{ next_source: string; implied_station: string | null }>('SELECT next_source, implied_station FROM ticket_stations WHERE ticket_id = ?', id)[0];
  const deps = cx.sql<{ depends_at: string; course_json: string | null }>(
    `SELECT t.depends_at, c.course_json FROM tickets t LEFT JOIN courses c
       ON c.repository_id = t.repository_id AND c.id = t.course_id WHERE t.id = ?`, id)[0];
  // Current course captions for the summary only. Keep the exact station and leg ids
  // authoritative, including when a custom course supplies no label or has changed.
  const file = deps?.course_json ? JSON.parse(deps.course_json) : null;
  const labels = (kind: 'stations' | 'legs', ids: unknown[]) => Object.fromEntries(ids.flatMap(key => {
    const label = typeof key === 'string' ? file?.[kind]?.[key]?.label : null;
    return typeof label === 'string' && label.trim() ? [[key, label]] : [];
  }));
  const waits = (JSON.parse(deps?.depends_at ?? '[]') as PostedDependency[])
    .filter((d) => !d.leg && 'done' in d && d.done).map((d) => d.ticket);
  const needs = cx.core.blocks.outsideNeeds(id);
  // S-BTN-465: the summary reads recorded pointers, not history prose or output values.
  // Recheck current ticket reach: it may have changed since the output was recorded.
  const outputs = cx.sql<{ uri: string }>(`SELECT uri FROM leg_outputs
    WHERE ticket_id = ? AND uri GLOB 'https://*'
    ORDER BY recorded_at DESC, leg, run DESC, name LIMIT ?`, id, OUTPUT_LINK_LIMIT);
  const reach = outputs.length ? pointerReach(cx.core.store, repo, id) : null;
  const output_links = reach ? [...new Set(outputs.map(o => o.uri).filter(uri => pointerAllowed(uri, reach)))] : [];
  return {
    ...shown,
    ...(needs.length ? { outside_needs: needs } : {}),
    ...(waits.length ? { waits_for: waits } : {}),
    implied_station: station?.implied_station ?? null,
    ...(row ? {
      course: row.course, tags: row.tags, order: row.order, requires_unmet: row.requires_unmet,
      // R-BTN-83: the position with where its queued leg came from.
      position: row.position ? { ...row.position, next_source: station?.next_source ?? null } : null,
      state: row.state, closed: row.closed, reasons: row.reasons,
      detail: reported ? { ...row.detail, reported_leg: reported } : row.detail,
      // ticketRows has the repository order before filtering or any runner-specific offer view.
      ...(row.ready_position != null ? { ready_position: row.ready_position } : {}),
      labels: {
        stations: labels('stations', [row.position?.station]),
        legs: labels('legs', [row.position?.next_leg, detail.claim?.leg, reported]),
      },
      // R-BTN-370: a dependency target's inherited urgency, beside its own.
      ...(row.inherited ? { inherited: row.inherited } : {}),
      ...(row.eligible_runners ? { eligible_runners: row.eligible_runners, failed_rule: row.failed_rule ?? null } : {}),
      ...(row.course && row.state === 'ready' && row.eligible_runners?.length === 0
        ? { capacity: offerCapacity(cx, repo, row.course, [id], cx.now()) } : {}),
      ...(row.protocol_refusals ? { protocol_refusals: row.protocol_refusals } : {}),
    } : {}),
    ...detail,
    ...(output_links.length ? { output_links } : {}),
    evidence: cx.sql('SELECT ref, kind FROM ticket_evidence WHERE ticket_id = ? AND weighed_at IS NULL ORDER BY found_at, ref', id),
    decisions: openDecisions(cx, call.principal, repo, id),
    allowed: allowedOn(cx, call.principal, repo, detail.overrides.hold),
    server_time: cx.now(),
  };
}

export const TICKET_READS: ReadRoute[] = [
  // Stalled, the lease ends, a backoff's end and the 24-hour window are the clock's.
  // The list is built from the tickets, their positions, claims, holds and conditions; the one
  // activity read behind it — a backing-off row's failed attempts — moves only as a claim ends.
  { action: 'repo.tickets', clock: true, quiet: true, offers: true, signedCursor: true, run: ticketsAnswer },
  { action: 'ticket.show', clock: true, run: ticketAnswer },
];
