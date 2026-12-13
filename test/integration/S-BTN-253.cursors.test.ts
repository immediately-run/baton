// S-BTN-253 the list reads' cursor (B-205; BATON_SPEC §14's Requests, R-BTN-130): `?cursor=`
// in, `next_cursor` out, opaque and bound under the instance's cursor key to the caller, the
// action, the path and the other query parameters. Must hold: a cursor minted for one session,
// action and filter is `invalid-params` for another session, another action, another
// repository, or the same action with a different `?state=`; a tampered or malformed cursor is
// `invalid-params`; the same call takes it back and reads its position; the key is made once
// and moves no state version. No list read of this landing pages by it (the first are the
// tickets', conditions' and runners' lists), so the scenario drives the read kit itself, on
// both hosts' cores. The pure half is test/unit/cursor.test.ts.
import { describe, it, expect, beforeEach } from 'vitest';
import { ACTIONS } from '../../src/core/actions';
import { mintCursor } from '../../src/core/cursor';
import { cursorKey, cursorOf, pageOf, queryOf, type ReadCall, type ReadCtx, type ReadPrincipal } from '../../src/core/reads/kit';
import { sessionCall, setClock, withCore } from '../helpers';
import { fleet } from '../lib/runnerFleet';
import type { BatonCore } from '../../src/core/baton';

const T0 = Date.parse('2026-11-20T12:00:00Z');
const ORIGIN = 'https://baton.test';

const ctxOf = (c: BatonCore): ReadCtx => ({
  core: c, store: c.store, sql: (q, ...p) => c.store.exec(q, ...p).toArray() as never[], now: () => c.now(),
  config: (c as unknown as { ports: { config: ReadCtx['config'] } }).ports.config,
});
import { hiddenSessionLink } from '../../src/core/links';

const alice: ReadPrincipal = { kind: 'session', role: 'administrator', id: 'SHA256:alice', repositories: null };
const bob: ReadPrincipal = { kind: 'session', role: 'administrator', id: 'SHA256:bob', repositories: null };
const key: ReadPrincipal = { kind: 'key', role: 'owner', cred: 'SHA256:alice' };
const callOf = (principal: ReadPrincipal, action: string, path: string): ReadCall => {
  const a = ACTIONS.find((x) => x.id === action)!;
  const url = new URL(ORIGIN + path);
  return { action: a, sessionLink: hiddenSessionLink, showInteractionLinks: false, principal, caller: a.callers[0], repository: 'docs', params: {}, url, req: new Request(url) };
};
const code = (f: () => unknown): string => {
  try {
    f();
    return 'ok';
  } catch (e) {
    return (e as { code?: string }).code ?? 'threw';
  }
};

beforeEach(async () => {
  await setClock(T0);
});

describe('S-BTN-253 the list reads’ cursor (B-205)', () => {
  it('a cursor is its caller’s, its action’s and its filter’s; a tampered one is invalid-params', async () => {
    const out = await withCore((c) => {
      const ctx = ctxOf(c);
      const first = callOf(alice, 'condition.list', '/v1/repositories/docs/conditions?state=open');
      const rows = [{ id: 1 }, { id: 2 }, { id: 3 }];
      const page = pageOf(ctx, first, rows, (last) => last.id, 2);
      const cursor = page.next_cursor!;
      const next = (principal: ReadPrincipal, action: string, path: string) =>
        code(() => cursorOf(ctx, callOf(principal, action, `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}`)));
      const flipped = cursor.slice(0, -1) + (cursor.endsWith('0') ? '1' : '0');
      const [body, tag] = cursor.split('.');
      return {
        items: page.items, last: pageOf(ctx, first, rows.slice(0, 2), (l) => l.id, 2).next_cursor,
        opaque: /^[A-Za-z0-9_-]+\.[0-9a-f]{64}$/.test(cursor),
        position: cursorOf<number>(ctx, callOf(alice, 'condition.list', `/v1/repositories/docs/conditions?state=open&cursor=${encodeURIComponent(cursor)}`)),
        // The parameters' order never matters.
        reordered: cursorOf<number>(ctx, callOf(alice, 'condition.list', `/v1/repositories/docs/conditions?cursor=${encodeURIComponent(cursor)}&state=open`)),
        firstPage: cursorOf(ctx, first),
        otherSession: next(bob, 'condition.list', '/v1/repositories/docs/conditions?state=open'),
        otherPrincipal: next(key, 'condition.list', '/v1/repositories/docs/conditions?state=open'),
        otherAction: next(alice, 'repo.blocked', '/v1/repositories/docs/conditions?state=open'),
        otherRepository: next(alice, 'condition.list', '/v1/repositories/ops/conditions?state=open'),
        otherFilter: next(alice, 'condition.list', '/v1/repositories/docs/conditions?state=closed'),
        noFilter: next(alice, 'condition.list', '/v1/repositories/docs/conditions'),
        addedFilter: next(alice, 'condition.list', '/v1/repositories/docs/conditions?state=open&ticket=T-1'),
        tampered: code(() => cursorOf(ctx, callOf(alice, 'condition.list', `/v1/repositories/docs/conditions?state=open&cursor=${encodeURIComponent(flipped)}`))),
        moved: code(() => cursorOf(ctx, callOf(alice, 'condition.list', `/v1/repositories/docs/conditions?state=open&cursor=${encodeURIComponent(`${btoa('99')}.${tag}`)}`))),
        bodyOnly: code(() => cursorOf(ctx, callOf(alice, 'condition.list', `/v1/repositories/docs/conditions?state=open&cursor=${encodeURIComponent(body)}`))),
        junk: code(() => cursorOf(ctx, callOf(alice, 'condition.list', '/v1/repositories/docs/conditions?state=open&cursor=nope'))),
      };
    });
    expect(out.items).toEqual([{ id: 1 }, { id: 2 }]);
    expect(out.last).toBeUndefined(); // the last page carries no next_cursor
    expect(out.opaque).toBe(true);
    expect(out.position).toBe(2);
    expect(out.reordered).toBe(2);
    expect(out.firstPage).toBeNull();
    for (const k of ['otherSession', 'otherPrincipal', 'otherAction', 'otherRepository', 'otherFilter', 'noFilter', 'addedFilter', 'tampered', 'moved', 'bodyOnly', 'junk'] as const) {
      expect([k, out[k]]).toEqual([k, 'invalid-params']);
    }
  });

  it('the cursor key is made once, kept, and is no state a reader keys on', async () => {
    const out = await withCore((c) => {
      const ctx = ctxOf(c);
      const before = c.stateVersion();
      const a = cursorKey(ctx);
      const b = cursorKey(ctx);
      return { a, b, moved: c.stateVersion() - before, held: ctx.sql<{ value: string }>(`SELECT value FROM baton_settings WHERE key = 'cursor_key'`)[0]?.value };
    });
    expect(out.a).toMatch(/^[0-9a-f]{64}$/);
    expect(out.b).toBe(out.a);
    expect(out.held).toBe(out.a);
    expect(out.moved).toBe(0);
  });

  it('prefers a configured key without replacing the stored REST fallback', async () => {
    const out = await withCore((c) => {
      const ctx = ctxOf(c);
      const fallback = cursorKey(ctx);
      const binding = { caller: 'session:administrator:SHA256:alice', action: 'condition.list', query: { '': '/v1/repositories/docs/conditions' } };
      const key = 'ab'.repeat(32);
      const deployed = { ...ctx, config: { ...ctx.config, BATON_CURSOR_KEY: `${key}\n` } };
      const first = callOf(alice, binding.action, binding.query['']);
      const token = pageOf(deployed, first, [1, 2], (n) => n, 1).next_cursor!;
      const next = callOf(alice, binding.action, `${binding.query['']}?cursor=${token}`);
      return {
        matches: token === mintCursor(key, binding, 1),
        fallbackUnchanged: cursorKey(ctx) === fallback,
        oldKeyRefuses: code(() => cursorOf(ctx, next)),
        position: cursorOf(deployed, next),
        malformed: code(() => cursorKey({ ...ctx, config: { ...ctx.config, BATON_CURSOR_KEY: '' } })),
      };
    });
    expect(out).toEqual({ matches: true, fallbackUnchanged: true, oldKeyRefuses: 'invalid-params', position: 1, malformed: 'threw' });
  });

  it('a read takes only the parameters its entry names', async () => {
    const out = await withCore(() => ({
      known: queryOf(callOf(alice, 'ticket.history', '/v1/repositories/docs/tickets/T-1/history?limit=5&cursor=x')),
      unknown: code(() => queryOf(callOf(alice, 'ticket.history', '/v1/repositories/docs/tickets/T-1/history?nope=1'))),
      twice: code(() => queryOf(callOf(alice, 'ticket.history', '/v1/repositories/docs/tickets/T-1/history?limit=5&limit=6'))),
    }));
    expect(out.known).toEqual({ limit: '5', cursor: 'x' });
    expect(out.unknown).toBe('invalid-params');
    expect(out.twice).toBe('invalid-params');
  });

  it('revalidates a first page after the configured signing key rotates', async () => {
    const { git, cookie } = await fleet(T0);
    for (let n = 5; n <= 101; n++) git.add(`T-${n}`);
    expect((await git.refresh()).status).toBe(200);
    const path = '/v1/repositories/docs/tickets';
    const keyA = 'ab'.repeat(32);
    const keyB = 'cd'.repeat(32);
    const setKey = (key: string | undefined) => withCore((core) => { core.config.BATON_CURSOR_KEY = key; });
    await setKey(keyA);
    try {
      const first = await sessionCall(cookie, path);
      expect(first.status).toBe(200);
      const oldCursor = (await first.json() as { next_cursor: string }).next_cursor;
      expect(oldCursor).toEqual(expect.any(String));
      const etag = first.headers.get('ETag')!;
      expect(etag).toBeTruthy();
      expect(etag).not.toContain(keyA);
      const revalidate = () => sessionCall(cookie, path, { headers: { 'If-None-Match': etag } });
      expect((await revalidate()).status).toBe(304);
      await setKey(keyB);
      const updated = await revalidate();
      expect(updated.status).toBe(200);
      expect(updated.headers.get('ETag')).not.toBe(etag);
      expect(updated.headers.get('ETag')).not.toContain(keyB);
      const newCursor = (await updated.json() as { next_cursor: string }).next_cursor;
      expect(newCursor).toEqual(expect.any(String));
      expect(newCursor).not.toBe(oldCursor);
      const next = (cursor: string) => sessionCall(cookie, `${path}?cursor=${encodeURIComponent(cursor)}`);
      expect((await next(oldCursor)).status).toBe(400);
      expect((await next(newCursor)).status).toBe(200);
    } finally {
      await setKey(undefined);
    }
  });

  it('revalidates the unsigned blocked-on read independently of CursorKey', async () => {
    const { cookie } = await fleet(T0);
    const path = '/v1/repositories/docs/blocked?on=ticket%3Adocs%3AT-1';
    const setKey = (key: string | undefined) => withCore((core) => { core.config.BATON_CURSOR_KEY = key; });
    await setKey('ab'.repeat(32));
    try {
      const first = await sessionCall(cookie, path);
      expect(first.status).toBe(200);
      const body = await first.json();
      const etag = first.headers.get('ETag')!;
      expect(etag).toBeTruthy();
      const revalidate = () => sessionCall(cookie, path, { headers: { 'If-None-Match': etag } });
      expect((await revalidate()).status).toBe(304);

      await setKey('cd'.repeat(32));
      expect((await revalidate()).status).toBe(304);

      await setKey('malformed');
      const fresh = await sessionCall(cookie, path);
      expect(fresh.status).toBe(200);
      expect(fresh.headers.get('ETag')).toBe(etag);
      expect(await fresh.json()).toEqual(body);
    } finally {
      await setKey(undefined);
    }
  });
});
