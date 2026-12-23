// S-BTN-289 a course's summary, and what the course read refuses (B-197; BATON_SPEC §14):
//   1. `?summary=1` answers the course, its refusal, runners, legs without their runs, stations
//      and stats — no tickets, no runs, no cursor — with the same counts as the full read;
//   2. a course the repository's registry does not hold is `not-found`, as is a segment that is
//      no course id; a repository the caller cannot read is the one `forbidden`;
//   3. `?since=` over 7 days, a `summary` other than 1, a cursor on a summary, another read's or
//      a tampered cursor and an unknown parameter are `invalid-params`;
//   4. a bearer no grant binds is `forbidden`; a stranger is `unauthenticated`;
//   5. an unchanged poll is `304` by its ETag (B-205).
// Runs on both hosts.
import { describe, it, expect, beforeEach } from 'vitest';
import { ORIGIN, runnerCall, seedTicketOverride, sessionCall, withCore } from '../helpers';
import { makeKey, signedRequest } from '../lib/sshKeys';
import { courseFixture, type CourseFixture } from '../lib/courseFixture';
import { call as hostCall } from '#host';
import { postSession } from '../lib/needsYouFixture';
import { Recovery } from '../../src/core/recovery';
import type { Incident, Observer, Ports } from '../../src/core/ports';

const T0 = Date.parse('2026-11-20T12:00:00Z');
type Json = Record<string, any>;

let f: CourseFixture;

async function get(path: string): Promise<{ status: number; json: Json; etag: string | null }> {
  const res = await sessionCall(f.cookie, `/v1/repositories/docs/courses/${path}`);
  return { status: res.status, json: res.status === 304 ? {} : ((await res.json()) as Json), etag: res.headers.get('ETag') };
}

beforeEach(async () => {
  f = await courseFixture(T0);
});

describe('S-BTN-289 the course summary and the course read’s refusals (B-197)', () => {
  it('confirms exact decisions atomically, rejects stale selections and keeps lifted tickets in the queue', async () => {
    const reason = 'non-retryable:blocked';
    for (const ticket of ['docs:A1', 'docs:T-001', 'docs:T-002', 'docs:B1']) {
      await seedTicketOverride({ ticket_id: ticket, hold: 1, hold_reason: reason, set_by: 'test', set_at: T0 });
      await withCore(c => c.conditions.raiseCore('baton.retries', { ticket, reason }));
    }
    const before = (await get('roadmap-pr')).json.legs[0].queue;
    const { notice, groups } = before.recovery;
    const tickets = groups[0].examples.map((e: Json) => ({ ticket_id: e.ticket_id, condition_id: e.decision }));
    expect(tickets).toHaveLength(3);
    const selection = { course: 'roadmap-pr', leg: 'implement', notice: notice.id, reraised: notice.reraised, reason, tickets: tickets.slice(0, 2) };
    const path = '/v1/repositories/docs/resolve';
    const body = { decision: 'baton.retries', answer: 'retry', selection };
    const send = (change: object) => postSession(f.cookie, path, { ...body, selection: { ...selection, ...change }, confirm: true });
    expect((await postSession(f.cookie, path, body)).json.code).toBe('confirm-required');
    expect((await send({ tickets: [] })).json.code).toBe('invalid-params');
    expect((await send({ tickets: [tickets[0], tickets[0]] })).json.code).toBe('invalid-params');
    expect((await send({ reason: 'owner' })).json.code).toBe('invalid-params');
    expect((await send({ leg: 'review' })).json.code).toBe('conflict');
    expect((await send({ reraised: notice.reraised + 1 })).json.code).toBe('conflict');
    expect((await send({ tickets: [tickets[0], { ...tickets[1], condition_id: tickets[2].condition_id }] })).json.code).toBe('conflict');
    expect((await get('roadmap-pr')).json.legs[0].queue.recovery.held).toBe(3);
    expect((await send({})).json.tickets.map((t: Json) => t.ticket_id)).toEqual(['docs:A1', 'docs:T-001']);
    expect((await send({})).json.code).toBe('conflict');
    const after = (await get('roadmap-pr')).json.legs[0].queue;
    expect(after.depth).toBe(before.depth);
    expect(after.recovery.held).toBe(1);
    expect(await withCore(c => c.claims.retryDecisions('docs').map(t => t.ticket_id))).toEqual(['docs:B1', 'docs:T-002']);
    const park = await postSession(f.cookie, path, { ...body, answer: 'park', confirm: true, selection: { ...selection, tickets: [tickets[2]] } });
    expect(park.status).toBe(200);
    const parked = (await get('roadmap-pr')).json.legs[0].queue;
    expect(parked.depth).toBe(before.depth);
    expect(parked.recovery.held).toBe(1);
    expect(parked.recovery.groups[0].examples[0].decision).toBeNull();
    expect(await withCore(c => c.claims.retryDecisions('docs').map(t => t.ticket_id))).toEqual(['docs:B1']);
  });

  it('starts on the alarm before any course read and limits advice to full administrator session reads', async () => {
    const reason = 'attempts-exhausted';
    for (const ticket of ['docs:A1', 'docs:T-001']) {
      await seedTicketOverride({ ticket_id: ticket, hold: 1, hold_reason: reason, set_by: 'test', set_at: T0 });
      await withCore(c => c.conditions.raiseCore('baton.retries', { ticket, reason }));
    }
    const advice = { hypothesis: 'External wait', check: 'Check waits', uncertainty: 'Unknown', sources: ['queue'], created: T0 };
    const observed: Incident[][] = [];
    const observer: Observer = {
      repository: 'docs',
      snapshot: async packets => { observed.push(packets); },
      diagnose: async () => advice,
    };
    const restore = await withCore(async c => {
      const { ports } = c as unknown as { ports: Ports };
      const original = c.recovery;
      const previous = ports.recoveryObserver;
      const deferred: Promise<unknown>[] = [];
      const dispatch = ports.dispatch;
      ports.dispatch = { ...dispatch, defer: work => { deferred.push(work); } };
      ports.recoveryObserver = observer;
      Object.assign(c, { recovery: new Recovery(observer) });
      const reset = () => {
        ports.recoveryObserver = previous;
        Object.assign(c, { recovery: original });
      };
      try {
        await c.alarm();
        await Promise.all(deferred);
        return reset;
      } catch (error) {
        reset();
        throw error;
      } finally {
        ports.dispatch = dispatch;
      }
    });
    try {
      expect(observed).toHaveLength(1);
      expect(observed[0][0]).toMatchObject({ course: 'roadmap-pr', leg: 'implement' });
      const full = await get('roadmap-pr');
      expect(full.json.legs[0].queue.recovery.investigation).toEqual(advice);
      expect(full.etag).toBeNull();
      const summary = await get('roadmap-pr?summary=1');
      expect(summary.json.legs[0].queue.recovery).not.toHaveProperty('investigation');
      expect(summary.etag).toBeTruthy();
      const owner = await hostCall(await signedRequest(f.owner, `${ORIGIN}/v1/repositories/docs/courses/roadmap-pr`, { created: T0 / 1000 }));
      expect((await owner.json() as Json).legs[0].queue.recovery).not.toHaveProperty('investigation');
      expect(observed).toHaveLength(1);
    } finally {
      await withCore(restore);
    }
  });

  it('observes before dashboard reads, sends aggregates only and drops mismatched, expired or failed advice', async () => {
    const packets: Incident[] = [];
    const advice = { hypothesis: 'Check capacity', check: 'Compare runners', uncertainty: 'No logs', sources: ['queue'], created: T0 };
    const recovery = new Recovery({ repository: 'docs', diagnose: async p => {
      packets.push(p);
      if (packets.length > 1) throw new Error('offline');
      return advice;
    } });
    const observe = (now: number) => withCore(c => recovery.observe(c.store, now));
    await observe(T0);
    expect(packets).toHaveLength(0);
    for (const ticket_id of ['docs:A1', 'docs:T-001']) {
      await seedTicketOverride({ ticket_id, hold: 1, hold_reason: 'non-retryable:blocked', set_by: 'private', set_at: T0 });
      await withCore(c => c.conditions.raiseCore('baton.retries', { ticket: ticket_id, reason: 'non-retryable:blocked' }));
    }
    await observe(T0 + 60_000);
    await observe(T0 + 60_001);
    expect(packets).toHaveLength(1);
    const [packet] = packets;
    expect(packet.groups[0].count).toBe(2);
    expect(JSON.stringify(packet)).not.toMatch(/A1|T-001|private/);
    expect(recovery.lookup('docs', packet, T0 + 60_001)).toEqual(advice);
    expect(recovery.lookup('ops', packet, T0 + 60_001)).toBeUndefined();
    expect(recovery.lookup('docs', { ...packet, depth: 99 }, T0 + 60_001)).toBeNull();
    expect(recovery.lookup('docs', packet, T0 + 250_000)).toBeNull();
    await observe(T0 + 120_000);
    expect(recovery.lookup('docs', packet, T0 + 120_001)).toBeNull();
  });

  it('counts held queue members once across pages, keeps independent blocks and strips examples from summaries', async () => {
    for (const id of ['A1', 'A2', 'T-105']) {
      await seedTicketOverride({ ticket_id: `docs:${id}`, hold: 1, hold_reason: id === 'A2' ? 'owner' : 'non-retryable:blocked', set_by: 'test', set_at: T0 });
    }
    const full = (await get('roadmap-pr')).json;
    const summary = (await get('roadmap-pr?summary=1')).json;
    const leg = full.legs[0];
    expect(leg.state.held).toBe(3);
    expect(leg.state.at.filed.held).toBe(3);
    expect(leg.state.ready).toBe(leg.queue.depth - 3);
    expect(leg.state.blocked.some((b: Json) => b.tickets.includes('docs:A2'))).toBe(true);
    expect(leg.queue.recovery.held).toBe(3);
    expect(leg.queue.recovery.notice.id).toBeGreaterThan(0);
    expect(leg.queue.recovery.groups[0].examples.map((e: Json) => e.ticket_id)).toEqual(['docs:A1', 'docs:T-105']);
    expect(summary.legs[0].queue.recovery.groups).toEqual([
      { reason: 'non-retryable:blocked', count: 2, oldest: T0 }, { reason: 'owner', count: 1, oldest: T0 },
    ]);
    expect(summary.legs[0].queue.recovery).not.toHaveProperty('stalled_runs');
    expect(summary.legs[1].queue).not.toHaveProperty('recovery');
  });

  it('?summary=1 carries no tickets and no runs, and the full read’s counts', async () => {
    const full = await get('roadmap-pr');
    const summary = await get('roadmap-pr?summary=1');
    expect(summary.status).toBe(200);
    expect(Object.keys(summary.json).sort()).toEqual(['counts', 'course', 'intake', 'legs', 'off_graph', 'refused', 'runners', 'server_time', 'stations', 'stats', 'summary', 'window']);
    expect(summary.json.summary).toBe(true);
    for (const leg of summary.json.legs as Json[]) {
      expect('runs' in leg).toBe(false);
      for (const b of leg.state.blocked as Json[]) expect(Object.keys(b).sort()).toEqual(['count', 'found', 'kind']);
    }
    const strip = (legs: Json[]) => legs.map(({ runs: _runs, state, ...l }) => {
      const recovery = l.queue.recovery;
      if (recovery) {
        delete recovery.stalled_runs;
        for (const group of recovery.groups) delete group.examples;
      }
      return { ...l, state: { ...state, blocked: (state.blocked as Json[]).map(({ tickets: _t, ...b }) => b) } };
    });
    expect(summary.json.legs).toEqual(strip(full.json.legs));
    for (const k of ['course', 'refused', 'runners', 'stations', 'stats', 'off_graph', 'counts', 'intake']) expect([k, summary.json[k]]).toEqual([k, full.json[k]]);

    // An unchanged poll costs a 304.
    expect(summary.etag).toMatch(/^"/);
    const again = await sessionCall(f.cookie, '/v1/repositories/docs/courses/roadmap-pr?summary=1', { headers: { 'If-None-Match': summary.etag! } });
    expect(again.status).toBe(304);
  });

  it('refuses an unknown course, a bad window, a foreign cursor and an unknown parameter', async () => {
    for (const id of ['nope', 'UPPER', 'a%20b']) {
      const r = await get(id);
      expect([id, r.status, r.json.code]).toEqual([id, 404, 'not-found']);
    }
    expect((await sessionCall(f.cookie, '/v1/repositories/nowhere/courses/roadmap-pr')).status).toBe(403);
    for (const q of ['since=8d', 'since=soon', 'summary=0', 'summary=yes', 'limit=5', 'summary=1&cursor=x', 'cursor=x']) {
      const r = await get(`roadmap-pr?${q}`);
      expect([q, r.status, r.json.code]).toEqual([q, 400, 'invalid-params']);
    }
    // A cursor of this read under another window is another read's.
    const page = await get('roadmap-pr');
    expect((await get(`roadmap-pr?since=2h&cursor=${encodeURIComponent(page.json.next_cursor)}`)).json.code).toBe('invalid-params');
    // …and another caller's: the owner key's page is not the session's.
    const created = Math.floor((await withCore((c) => c.now())) / 1000);
    const foreign = await hostCall(await signedRequest(f.owner, `${ORIGIN}/v1/repositories/docs/courses/roadmap-pr?cursor=${encodeURIComponent(page.json.next_cursor)}`, { created }));
    expect(foreign.status).toBe(400);

    // A seed credential's bearer holds no grant on the repository; a stranger is no one.
    expect((await runnerCall('/v1/repositories/docs/courses/roadmap-pr?summary=1')).status).toBe(403);
    const stranger = await hostCall(await signedRequest(await makeKey('ssh-ed25519', 'stranger'), `${ORIGIN}/v1/repositories/docs/courses/roadmap-pr`, { created }));
    expect(stranger.status).toBe(401);
  });
});
