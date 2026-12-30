// reads/repository.ts — the repository and owner reads that existed for keys before B-192, now
// one entry each in src/core/actions.ts with a session beside the keys: the board, the blocks,
// the history, a ticket and its children, a leg's runs, the policy, the stats, the conditions,
// and the owner's grants and policy log. The dispatcher supplies one principal, one
// authorization, the ETag and the R-BTN-113 projection for session capabilities (./index.ts).
import { HISTORY_KINDS, HISTORY_PAGE_MAX, type HistoryKind } from '../history';
import { checkBlockedOn, repositoryOf, TICKET_ID } from '../validate';
import { ticketOf } from '../routes/kit';
import { repositoryRead } from '../routes/public';
import { BatonError, json } from '../http';
import { STATS_WINDOW_MS } from '../stats';
import { soakWindow } from '../soak';
import { withCredentials } from './credentials';
import { conditionsList } from './conditions';
import { cursorOf, nextCursorOf, pageOf, queryOf, type ReadRoute } from './kit';
import { windowOf } from './window';

/** The eight reads `BatonCore.repositoryRead` serves, by the path. */
const legacy = (action: string, over: Partial<ReadRoute> = {}): ReadRoute => ({
  action,
  clock: true,
  run: async (cx, call) => (await repositoryRead(cx.core, call.req, call.url, call.repository!, call.principal, call.sessionLink, call.runnerId, call.offerView))
    ?? (() => { throw new BatonError('not-found', `no route GET ${call.url.pathname}`); })(),
  ...over,
});

export const REPOSITORY_READS: ReadRoute[] = [
  // The board shows the holders' lease ends, and the policy read its own instant: the clock's.
  legacy('repo.board', { offers: true }),
  legacy('repo.policy'),
  {
    action: 'repo.blocked',
    clock: true,
    signedCursor: ({ url }) => !url.searchParams.has('on') || url.searchParams.has('cursor'),
    run(cx, call) {
      const q = queryOf(call);
      const repo = call.repository!;
      if (q.on !== undefined) {
        if (q.transitive !== undefined && q.transitive !== '1' && q.transitive !== '0') {
          throw new BatonError('invalid-params', 'transitive: must be 1 or 0');
        }
        if (q.cursor === undefined) return cx.core.blocks.blockedOn(repo, checkBlockedOn(q.on), q.transitive === '1');
        const after = q.cursor === '' ? null : cursorOf<string>(cx, call);
        const { tickets } = cx.core.blocks.blockedOn(repo, checkBlockedOn(q.on), q.transitive === '1');
        const ordered = tickets.filter((t) => after === null || t.ticket_id > after).sort((a, b) => a.ticket_id < b.ticket_id ? -1 : 1);
        const page = pageOf(cx, call, ordered, (t) => t.ticket_id);
        return { tickets: page.items, next_cursor: page.next_cursor };
      }
      const raw = q.cursor;
      const after = raw === undefined ? null : TICKET_ID.test(raw) ? raw : cursorOf<string>(cx, call);
      if (after !== null && (!TICKET_ID.test(after) || repositoryOf(after) !== repo)) {
        throw new BatonError('invalid-params', 'cursor: must be the next_cursor a page gave');
      }
      const { next_cursor, ...result } = cx.core.blocks.blockedAll(repo, after);
      return { ...result, ...(next_cursor ? { next_cursor: nextCursorOf(cx, call, next_cursor) } : {}) };
    },
  },
  // `ticket.show` is served by ./tickets.ts (B-218): B-126's answer, extended.
  legacy('ticket.children', { clock: false }),
  {
    action: 'ticket.history',
    signedCursor: true,
    run(cx, call) {
      const q = queryOf(call);
      if (q.cursor !== undefined && q.before !== undefined) throw new BatonError('invalid-params', 'send cursor or before, not both');
      if (q.stream !== undefined && q.stream !== 'overrides') throw new BatonError('invalid-params', 'stream: must be overrides or omitted');
      const id = ticketOf(call.repository!, encodeURIComponent(call.params.ticket));
      const before = q.before === undefined ? cursorOf<number>(cx, call) : Number(q.before);
      const n = q.limit === undefined ? 50 : Number(q.limit);
      if (before != null && !(Number.isSafeInteger(before) && before > 0)) throw new BatonError('invalid-params', 'before: must be the next_before a page gave');
      if (!(Number.isInteger(n) && n >= 1 && n <= HISTORY_PAGE_MAX)) throw new BatonError('invalid-params', `limit: must be an integer from 1 to ${HISTORY_PAGE_MAX}`);
      const kinds = q.kind === undefined ? null : q.kind.split(',') as HistoryKind[];
      if (kinds && q.stream !== undefined) throw new BatonError('invalid-params', 'kind: filters course history, not a stream');
      const unknown = kinds?.find((k) => !HISTORY_KINDS.includes(k));
      if (unknown !== undefined) throw new BatonError('invalid-params', `kind: must name kinds of history row, comma-separated: ${HISTORY_KINDS.join(', ')}`);
      const result = q.stream === 'overrides' ? cx.core.history.overrides(id, before, n) : cx.core.history.list(id, before, n, kinds);
      return { ...result, resume: cx.core.claims.resumeOf(id),
        ...(result.next_before === undefined ? {} : { next_cursor: nextCursorOf(cx, call, result.next_before) }) };
    },
  },
  legacy('leg.runs'),
  legacy('leg.why', { etag: false }),
  {
    action: 'report.soak',
    etag: false,
    run: (cx, call) => ({ ok: true, ...cx.core.soak.of(call.repository!, soakWindow(call.url.searchParams, cx.now())) }),
  },
  // `?runner=me` is a runner session's own answer, decided by its secret after authorization:
  // never conditional, so a `304` is never answered where the secret would have been refused.
  legacy('ticket.blocks', { etag: (call) => !call.url.searchParams.has('runner') && !call.url.searchParams.has('worker') }),
  {
    // §5, §14: a course's record — aggregates and ids only (G-BTN-64), over a window the clock ends.
    action: 'repo.stats',
    clock: true,
    run(cx, call) {
      const q = queryOf(call);
      const now = cx.now();
      const { since, until } = windowOf(q.since, q.until, now, { lookback: STATS_WINDOW_MS, legacySince: Date.parse });
      return { ok: true, ...cx.core.stats.of(call.repository!, since, now, until) };
    },
  },
  {
    // R-BTN-163 (B-234): the conditions list — what a delivery runner polls
    // (`?open=1&type=interact`, R-BTN-195) and the Conditions screen draws. Its own `?cursor=`
    // stays (B-205: existing reads keep their paging).
    action: 'condition.list',
    clock: true,
    signedCursor: true,
    // B-195: each entry also carries its `outcome`, `closed_at` and `resolve_url` (./conditions.ts).
    run: (cx, call) => conditionsList(cx, call),
  },
  {
    // R-BTN-146 (B-90): the repository's owner keys, grants, settings and bars — its owners'
    // read, and a session's. `server_time` rides in the body, so the clock is the ETag's.
    action: 'owner.grant.list',
    clock: true,
    // B-199: the credential and governance screens' fields ride beside them (./credentials.ts).
    run: (cx, call) => json(withCredentials(cx, call.repository!, cx.core.grantsView(call.repository!))),
  },
  {
    // R-BTN-188: the policy's versions.
    action: 'owner.policy.log',
    run(cx, call) {
      const after = Number(call.url.searchParams.get('after') ?? 0);
      if (!Number.isInteger(after) || after < 0) throw new BatonError('invalid-params', 'after: must be a version number');
      return { versions: cx.core.policies.log(call.repository!, after) };
    },
  },
];
