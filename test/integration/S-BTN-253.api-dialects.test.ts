// S-BTN-253 (B-570): additive cursors and time windows; legacy claim retries stay unchanged.
import { beforeEach, describe, expect, it } from 'vitest';
import { logEvent } from '../../src/core/db';
import { keyCall, mirrorCall, register, runnerCall, seedCondition, setClock, setTicketBlockedSince, withCore } from '../helpers';
import { fixture, readSession, running, T0, MIN, type Fixture, type Json } from '../lib/needsYouFixture';

let f: Fixture;
const root = '/v1/repositories/docs';
const read = (path: string) => readSession(f.cookie, root + path);
const time = (ms: number) => encodeURIComponent(new Date(ms).toISOString());
const next = (cursor: string) => `?cursor=${encodeURIComponent(cursor)}`;
const mirrorAck = () => withCore((c) => c.sql<{ mirror_acked_seq: number }>(
  "SELECT mirror_acked_seq FROM repositories WHERE id = 'docs'",
)[0].mirror_acked_seq);

beforeEach(async () => { f = await fixture(); });

describe('S-BTN-253 additive API dialects', () => {
  it('pages history with cursor alone and rejects a cursor from another ticket', async () => {
    await withCore((c) => c.store.transaction(() => {
      for (let i = 0; i < 52; i++) c.history.record('docs:A', { kind: 'claimed' });
    }));
    const path = '/tickets/A/history';
    const first = (await read(path)).json;
    expect(first.rows).toHaveLength(50);
    expect(first.next_cursor).toMatch(/\.[0-9a-f]{64}$/);
    const second = (await read(path + next(first.next_cursor))).json;
    expect(second.rows.length).toBeGreaterThan(0);
    expect(second.rows[0].id).toBeLessThan(first.next_before);
    expect(second.next_cursor).toBeUndefined();
    expect((await read(`${path}?before=${first.next_before}`)).json.rows).toEqual(second.rows);
    expect((await read('/tickets/B/history' + next(first.next_cursor))).json.code).toBe('invalid-params');
  });

  it('serves signed conditions and blocked continuations alongside legacy inputs', async () => {
    const run = await running();
    for (let i = 0; i < 101; i++) {
      await seedCondition({
        repository_id: 'docs', ticket_id: 'docs:A', claim_id: run.claimId, run_id: run.runId,
        leg: 'implement', type: 'ask.owner', disposition: 'notify', severity: 'normal',
        restarts_json: '{}', raised_at: T0, outcome: 'open',
      });
    }
    const first = (await read('/conditions')).json;
    const second = (await read('/conditions' + next(first.next_cursor))).json;
    expect(first.conditions).toHaveLength(100);
    expect(second.conditions).toHaveLength(1);
    expect(second.next_cursor).toBeUndefined();
    expect((await read('/conditions' + next(first.cursor))).json.conditions).toEqual(second.conditions);
    expect((await read('/conditions' + next(first.next_cursor) + '&open=1')).json.code).toBe('invalid-params');
    for (let i = 0; i < 101; i++) f.git.add(`B-${i}`);
    expect((await f.git.post()).status).toBe(200);
    for (let i = 0; i < 101; i++) await setTicketBlockedSince(`docs:B-${i}`, T0);
    const blocked = (await read('/blocked')).json;
    expect(blocked.tickets).toHaveLength(100);
    expect(blocked.next_cursor).toMatch(/\.[0-9a-f]{64}$/);
    const rest = (await read('/blocked' + next(blocked.next_cursor))).json;
    expect(rest.tickets).toHaveLength(1);
    expect((await read('/blocked' + next(blocked.tickets.at(-1).ticket_id))).json.tickets).toEqual(rest.tickets);
  });

  it('pages mirror events with cursor alone and preserves the after protocol', async () => {
    await withCore((c) => c.store.transaction(() => {
      for (let i = 0; i < 201; i++) logEvent(c.store, T0, 'discrepancy', 'sync', {}, null, null, 'docs');
    }));
    const path = '/v1/sync/events';
    const first = await (await mirrorCall(path)).json() as Json;
    expect(first.events).toHaveLength(200);
    expect(first.next_cursor).toMatch(/\.[0-9a-f]{64}$/);
    const rest = await (await mirrorCall(path + next(first.next_cursor))).json() as Json;
    expect(rest.events[0].seq).toBeGreaterThan(first.next);
    expect(rest.next_cursor).toBeUndefined();
    expect(await (await mirrorCall(`${path}?after=${first.next}`)).json()).toEqual({
      events: rest.events, next: rest.next, cutover_at: rest.cutover_at,
    });
    const empty = await (await mirrorCall(path + next(rest.checkpoint))).json() as Json;
    expect(empty).toMatchObject({ events: [], next: rest.next, checkpoint: rest.checkpoint });
    expect(await mirrorAck()).toBe(rest.next);
    await withCore((c) => c.store.transaction(() => {
      logEvent(c.store, T0, 'discrepancy', 'sync', {}, null, null, 'docs');
    }));
    const polled = await (await mirrorCall(path + next(empty.checkpoint))).json() as Json;
    expect(polled.events.map((row: Json) => row.seq)).toEqual([rest.next + 1]);
  });

  it('uses the final mirror checkpoint to acknowledge a frozen move watermark', async () => {
    expect((await keyCall(f.admin, '/v1/admin/freeze', {})).status).toBe(200);
    const poll = async (cursor = '') => await (await mirrorCall(
      `/v1/sync/events?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    )).json() as Json;
    let start = await poll();
    while (start.next_cursor) start = await poll(start.next_cursor);
    const before = await withCore((c) => c.store.transaction(() => {
      const before = c.sql<{ seq: number }>('SELECT MAX(seq) AS seq FROM events')[0].seq;
      logEvent(c.store, T0, 'discrepancy', 'sync', {}, null, null, 'docs');
      logEvent(c.store, T0, 'discrepancy', 'sync', {}, null, null, 'ops');
      return before;
    }));
    // The last own-arena event fills exactly one page. The foreign event only moves the watermark.
    const final = await poll(start.checkpoint);
    expect(final.events.map((row: Json) => row.seq)).toEqual([before + 1]);
    expect(final.next).toBe(before + 2);
    expect(final.next_cursor).toBeUndefined();
    const ack = await poll(final.checkpoint);
    expect(ack.events).toEqual([]);
    expect(await mirrorAck()).toBe(before + 2);
  });

  it('uses the same absolute window for course, stats, sync, runner and soak', async () => {
    const run = await running();
    await withCore((c) => c.store.transaction(() => {
      logEvent(c.store, T0 - 2 * MIN, 'discrepancy', 'sync', { sub: 'inside' }, null, null, 'docs');
      logEvent(c.store, T0, 'discrepancy', 'sync', { sub: 'after' }, null, null, 'docs');
    }));
    await setClock(T0 + MIN);
    const since = T0 - 5 * MIN;
    const until = T0 - MIN;
    const query = `?since=${time(since)}&until=${time(until)}`;
    const runner = (await read('/runners')).json.runners[0].runner_id;
    const course = (await read('/courses/roadmap-pr' + query)).json;
    expect(course.window).toEqual({ since, until });
    expect(course.legs.find((l: Json) => l.leg === 'implement').runs).toEqual([]);
    expect((await read('/stats' + query)).json).toMatchObject({ since, until });
    expect((await read('/sync' + query)).json.discrepancies).toMatchObject({ since, until, by_kind: { inside: 1 } });
    expect((await read(`/runners/${runner}` + query)).json.window).toEqual({ since, until, claims: [] });
    expect((await read('/report/soak' + query)).json).toEqual((await read(`/report/soak?from=${time(since)}&to=${time(until)}`)).json);
    expect((await read('/courses/roadmap-pr?since=1h')).status).toBe(200);
    expect((await read('/stats?until=2026-11-20T11:00:00')).json.code).toBe('invalid-params');
    expect((await read('/stats?until=2026-11-31T11:00:00Z')).json.code).toBe('invalid-params');
    expect((await read(`/stats?until=${time(since)}&since=${time(until)}`)).json.code).toBe('invalid-params');
    expect(run.claimId).toBeGreaterThan(0);
  });

  it('preserves legacy claim retries without disclosing another runner\'s result', async () => {
    f.git.add('B');
    expect((await f.git.post()).status).toBe(200);
    const a = await register('vm-a');
    const b = await register('vm-b');
    const claim = async (cred: 'vm-a' | 'vm-b', secret: string, body: Record<string, unknown>) => {
      const res = await runnerCall('/v1/runner/claim', { cred, secret, body });
      return { status: res.status, json: await res.json() as Json };
    };
    const keyed = { request_id: 'shared-key', ticket_id: 'docs:A' };
    const first = await claim('vm-a', a.secret, keyed);
    expect(first.status).toBe(200);
    expect(await claim('vm-a', a.secret, keyed)).toEqual(first);
    expect((await claim('vm-b', b.secret, { ...keyed, ticket_id: 'docs:B' })).json.code).toBe('invalid-params');
    const other = await claim('vm-b', b.secret, { request_id: 'other-key', ticket_id: 'docs:B' });
    expect(other.status).toBe(200);
    expect(other.json.claim_id).not.toBe(first.json.claim_id);
    expect((await claim('vm-a', a.secret, { request_id: 'x'.repeat(129) })).json.code).toBe('invalid-params');
    expect(await withCore((c) => c.sql('SELECT id FROM claims WHERE status = ?', 'active'))).toHaveLength(2);
  });
});
