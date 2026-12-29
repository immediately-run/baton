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
import { ORIGIN, advance, claimItem, course, endClaim, keyCall, placed, tick, register, rows, setClock, setMigrationAppliedAt, setRunnerLastSeen, runnerCall, seedTicketOverride, sessionCall, withCore } from '../helpers';
import { makeKey, signedRequest } from '../lib/sshKeys';
import { courseFixture, FILE, type CourseFixture } from '../lib/courseFixture';
import { call as hostCall, HOST } from '#host';
import { postSession } from '../lib/needsYouFixture';
import { project } from '../../scripts/watch/signals.mjs';
import { drainEstimate } from '../../src/core/courseMetrics';
import { settleStationWaits, STATION_WAITS_MIGRATION } from '../../src/core/stationWaits';
import { capacitySignals, movementSignals } from '../../src/core/recoverySignals';
import { recoveryObserver } from '../../src/shell/recoveryObserver';
import { incident, queueEvidence, Recovery, stalledRuns } from '../../src/core/recovery';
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
  it('separates person time and excludes pre-installation arrivals from completed waits', async () => {
    f.git.registry = [course(5, 3, { course: { ...FILE, legs: { ...FILE.legs,
      decide: { kind: 'person', asks: 'owner', from: ['reviewed'], to: 'merged' },
    } } })];
    f.git.add('P', { question: { id: 'q-1', severity: 'high', options: [{ id: 'ship', reached: 'merged' }] } },
      placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['decide', 'ready']]));
    expect((await f.git.postWithHistory(['P'])).status).toBe(200);
    await setMigrationAppliedAt(STATION_WAITS_MIGRATION, T0);
    await withCore(({ store }) => store.transaction(() => {
      store.exec('DELETE FROM station_waits');
      store.exec('INSERT INTO station_wait_changes SELECT ticket_id FROM leg_queue_members');
      settleStationWaits(store, T0, true);
    }));
    await setClock(T0 + 60_000);
    expect((await f.git.close('A1', 'withdrawn').post()).status).toBe(200);
    const report = (await get('roadmap-pr')).json.station_waits;
    expect(report.routes.find((r: Json) => r.leg === 'decide')).toMatchObject({
      queued: { person: 1, ready: 0 }, arrivals: 0, ticket_ms: { person: 60_000, ready: 0 },
    });
    expect(report.routes.find((r: Json) => r.leg === 'implement')).toMatchObject({
      arrivals: 0, departures: 1, median_ms: null, p90_ms: null, oldest_ms: 60_000,
    });
  });

  it('counts queue time once across pages, overlapping gates, clock expiry and unfinished runs', async () => {
    const h = 3_600_000;
    await setMigrationAppliedAt(STATION_WAITS_MIGRATION, T0 - 4 * h);
    await seedTicketOverride({ ticket_id: 'docs:A1', set_by: 'owner', set_at: T0, retry_after: T0 + h });
    await setClock(T0 + h / 2);
    await seedTicketOverride({ ticket_id: 'docs:A2', set_by: 'owner', set_at: T0 + h / 2, hold: 1 });
    await setClock(T0 + 2 * h);
    const page = (await get('roadmap-pr?since=2h')).json;
    const report = page.station_waits;
    expect(report.observed_since).toBe(T0);
    expect(JSON.stringify(report)).not.toContain('docs:');
    // postWithHistory files B1 and C1 before moving them at the same clock instant.
    expect(report.routes[0]).toMatchObject({
      station: 'filed', leg: 'implement', arrivals: 109, departures: 3,
      completed_waits: 3, median_ms: 0, p90_ms: 3 * h, oldest_ms: 2 * h, peak_age_ms: 3 * h,
      queued: { ready: 106, held: 1, blocked: 0, backing_off: 0 },
      ticket_ms: { ready: 211 * h, held: 1.5 * h, blocked: h / 2, backing_off: h },
      ready_halves_ms: [105 * h, 106 * h], starts: 1, running: 1, run_ms: 2 * h,
    });
    expect(report.routes).toContainEqual(expect.objectContaining({
      station: 'reviewed', leg: 'fix', ticket_ms: expect.objectContaining({ waiting: 2 * h }),
    }));
    expect((await get('roadmap-pr?summary=1')).json.station_waits).toBeUndefined();
    expect((await get('roadmap-pr?cursor=' + encodeURIComponent(page.next_cursor))).json.station_waits).toBeUndefined();
    const earlier = (await get(`roadmap-pr?until=${new Date(T0 + h / 4).toISOString()}`)).json.station_waits;
    expect(earlier.observed_since).toBe(T0 - 4 * h);
    expect(earlier.routes[0]).toMatchObject({ queued: { blocked: 1, backing_off: 1, ready: 105, held: 0 },
      starts: 2, run_ms: h / 4, completed_waits: 4, median_ms: 0, p90_ms: 3 * h });
    expect((await get(`roadmap-pr?until=${new Date(T0 - 5 * h).toISOString()}`)).json.station_waits).toEqual({
      observed_since: null, deliveries: 0, routes: [],
    });
  });

  it('projects only leg and course counts to the private supervisor', async () => {
    const scope = { tenant: 'demo', instance: 'local', repository: 'docs', course: 'roadmap-pr', version: 3, leg: 'implement', host: 'west' };
    const envelope = { tenant: 'demo', instance: 'local', repository: 'docs' };
    const body = (await get('roadmap-pr')).json;
    const packet = project(scope, { ...envelope, body });
    expect(packet).toMatchObject({ time: T0, depth: body.legs[0].queue.depth, ready: body.legs[0].state.ready,
      running: 1, admission: { intake: body.intake, stations: Array.isArray(body.entries) }, fleet: { live: body.metrics.capacity.live } });
    expect(JSON.stringify(packet)).not.toMatch(/docs:|hostname|session_name|ticket_id|runner_id|credential|handoff/);
    const summary = (await get('roadmap-pr?summary=1')).json;
    expect(() => project(scope, { ...envelope, body: summary })).toThrow();
  });

  it('explains a mixed fleet without taking a claim or calling a full runner compatible on declaration alone', async () => {
    const paused = await register('vm-b', { session_name: 'paused', concurrency: 0 });
    const old = await register('vm-b', { session_name: 'old', courses: [{ repository: 'docs', course: 'roadmap-pr', version: 2 }] });
    const protocol = await register('mac', { protocol: { leg_kinds: [], output_schemas: [] } });
    const before = await rows('SELECT id FROM claims ORDER BY id');
    const page = (await get('roadmap-pr')).json;
    const capacity = page.metrics.capacity;
    const group = capacity.groups.find((g: Json) => g.tickets.includes('docs:B1'));
    expect(group.sessions).toEqual(expect.arrayContaining([
      expect.objectContaining({ runner_id: f.running.runner, code: 'max-claims', full: true }),
      expect.objectContaining({ runner_id: paused.id, code: 'paused', full: false }),
      expect.objectContaining({ runner_id: old.id, code: 'stale-skills', version: 2 }),
      expect.objectContaining({ runner_id: protocol.id, code: 'runner-protocol', missing: ['leg kind runner'] }),
    ]));
    expect(JSON.stringify(capacity)).not.toContain('credential');
    const ticket = await sessionCall(f.cookie, '/v1/repositories/docs/tickets/B1');
    expect(await ticket.json()).toMatchObject({ eligible_runners: [], capacity: { groups: [{ sessions: group.sessions }] } });
    const newcomer = await register('vm-b', { session_name: 'available' });
    const changed = (await get('roadmap-pr')).json.metrics.capacity.groups.find((g: Json) => g.tickets.includes('docs:B1'));
    expect(changed.sessions).toContainEqual(expect.objectContaining({ runner_id: newcomer.id, code: 'available' }));
    const [lease] = await rows<{ lease_timeout_ms: number }>('SELECT lease_timeout_ms FROM runners WHERE id = ?', newcomer.id);
    await setRunnerLastSeen(newcomer.id, T0 - lease.lease_timeout_ms);
    const expired = (await get('roadmap-pr')).json.metrics.capacity;
    expect(expired.live).toBe(capacity.live);
    expect(expired.groups.flatMap((g: Json) => g.sessions)).not.toContainEqual(expect.objectContaining({ runner_id: newcomer.id }));
    expect((await get('roadmap-pr?summary=1')).json.metrics).toBeUndefined();
    expect((await get('roadmap-pr?until=2026-11-20T11:00:00Z')).json.metrics).toBeUndefined();
    expect((await get('roadmap-pr?cursor=' + encodeURIComponent(page.next_cursor))).json.metrics).toBeUndefined();
    expect(await rows('SELECT id FROM claims ORDER BY id')).toEqual(before);
  });

  it('explains mixed permission, protocol and execution gaps without changing the claim gate', async () => {
    const runner = await register('vm-b', { session_name: 'mixed', capabilities: ['human-operator'] });
    // Another session covers every requirement, keeping the ticket ready.
    await register('mac', { capabilities: ['human-operator', 'llm-call', 'runner:leg-trees'] });
    f.git.tickets.get('B1')!.requires = ['human-operator', 'llm-call', 'runner:leg-trees'];
    expect((await f.git.post()).status).toBe(200);
    const page = (await get('roadmap-pr')).json;
    const checks = page.metrics.capacity.groups.find((g: Json) => g.tickets.includes('docs:B1')).sessions;
    expect(checks.find((s: Json) => s.runner_id === runner.id)).toMatchObject({
      code: 'missing-multiple', gaps: ['permission', 'execution', 'protocol'],
      missing: ['human-operator', 'llm-call', 'runner:leg-trees'],
    });
    const result = await claimItem('vm-b', runner.secret, { ticket_id: 'docs:B1' });
    expect(result.json).toMatchObject({ code: 'not-eligible', rule: 4, rule_code: 'missing-capability', reason: 'capability-not-granted' });
  });

  it('keeps stall evidence across cursors and explicit windows even below the limit', async () => {
    const now = T0 + 3 * 3_600_000;
    await setClock(now);
    await setRunnerLastSeen(f.running.runner, now);
    const implement = { ...FILE.legs.implement, max_queue: 500 };
    f.git.registry = [course(5, 3, { course: { ...FILE, legs: { ...FILE.legs, implement } } })];
    expect((await f.git.post()).status).toBe(200);
    const page = (await get('roadmap-pr')).json;
    expect(page.legs[0].queue).toMatchObject({ max_queue: 500, over: false });
    expect(page.metrics.stalled).toBe(1);
    const packets: Incident[] = [];
    const recovery = new Recovery({ repository: 'docs', diagnose: async p => { packets.push(p); return null; } });
    await withCore(c => recovery.observe(c, now));
    expect(packets).toMatchObject([{ watch: true, leg: 'implement', trigger: 'stalled', stalled: 1, occurrence: 0 }]);
    await withCore(c => {
      const stalls = stalledRuns(c.store, 'docs', 'roadmap-pr', now);
      const other = queueEvidence(c.store, 'docs', 'roadmap-pr', 'review', now);
      expect(stalls).toHaveLength(1);
      expect(incident('roadmap-pr', 'review', 2, 1, other, stalls)).toMatchObject({ stalled: 0, stalled_hosts: 0 });
    });
    const manual = new Recovery({ repository: 'docs', diagnose: async (p, focus) => {
      expect(p).toEqual(packets[0]);
      expect(focus).toBe('priority');
      return { created: now, hypothesis: 'Stalled', check: 'Check activity', uncertainty: 'Unconfirmed', sources: ['queue'] };
    } });
    const ask = (reraised: number) => withCore(c => manual.investigate(c, 'docs',
      { course: 'roadmap-pr', leg: 'implement', notice: 0, reraised, focus: 'priority' }, now));
    await expect(ask(packets[0].raised!)).resolves.toEqual({ created: now });
    await expect(ask(packets[0].raised! + 1)).rejects.toThrow(/warning changed/);
    const cursor = (await get('roadmap-pr?cursor=' + encodeURIComponent(page.next_cursor))).json;
    const window = (await get('roadmap-pr?until=2026-11-20T14:00:00Z')).json;
    for (const result of [page, cursor, window]) {
      expect(result.legs[0].runs.find((r: Json) => r.claim === f.running.claim_id).stalled).toBe(true);
    }
  });

  it.each(['success', 'negotiation failure', 'snapshot failure'])('preserves a concurrent manual answer on alarm %s', async outcome => {
    const advice = { created: T0, hypothesis: 'Capacity', check: 'Check waits', uncertainty: 'Unknown', sources: ['queue'] };
    const now = T0 + 3 * 3_600_000;
    await setClock(now);
    await withCore(async c => {
      let manual!: Incident;
      let probes = 0;
      let start!: () => void, finish!: () => void;
      const started = new Promise<void>(resolve => { start = resolve; });
      const resume = new Promise<void>(resolve => { finish = resolve; });
      const concurrent = new Recovery({
        repository: 'docs',
        supportsSignals: async () => {
          if (++probes === 1 && outcome === 'negotiation failure') {
            start();
            await resume;
            throw new Error('negotiation failed');
          }
          return true;
        },
        snapshot: async () => {
          start();
          await resume;
          if (outcome === 'snapshot failure') throw new Error('delivery failed');
        },
        diagnose: async (p, focus) => {
          if (focus) manual = p;
          return focus ? { ...advice, focus } : advice;
        },
      });
      const notice = queueEvidence(c.store, 'docs', 'roadmap-pr', 'implement', now).notice!;
      const alarm = concurrent.observe(c, now);
      await started;
      try {
        await concurrent.investigate(c, 'docs', { course: 'roadmap-pr', leg: 'implement',
          notice: notice.id, reraised: notice.reraised, focus: 'priority' }, now);
      } finally {
        finish();
        await alarm;
      }
      const { signals, ...packet } = manual;
      expect(signals).toMatchObject({ unavailable: 4 });
      expect(concurrent.lookup(c, 'docs', packet, now)).toEqual({ ...advice, focus: 'priority' });
    });
  });

  it('separates queue changes from finished legs and omits unknown hours and speculative estimates', async () => {
    const { metrics } = (await get('roadmap-pr')).json;
    const flow = metrics.flows[0];
    expect(flow.leg).toBe('implement');
    expect(flow.points).toHaveLength(24);
    expect(flow.routes).toContainEqual({ leg: 'review', runs: 1 });
    expect(flow.points.at(-1)).toMatchObject({ arrivals: 109, departures: 3, finished: 0 });
    expect(flow.points.at(-4)).toMatchObject({ arrivals: null, finished: 1, moved: 1 });
    expect(flow.points.at(-5).depth).toBeNull();
    expect(flow.estimate_ms).toBeNull();
  });

  it('estimates only from sustained net departures with finishes and no rebound', () => {
    const hour = 3_600_000;
    const points = [18, 16, 14, 14].map((depth, i) =>
      ({ hour: T0 + i * hour, depth, arrivals: 2, departures: 4, returns: 1, finished: 1, moved: 1 }));
    expect(drainEstimate(points, 11, 11)).toBe(1.5 * hour);
    expect(drainEstimate(points, 11, 12)).toBeNull();
    expect(drainEstimate(points.slice(1), 11, 0)).toBeNull();
    expect(drainEstimate([{ ...points[0], finished: 0, moved: 0 }, ...points.slice(1)], 11, 0)).toBeNull();
    expect(drainEstimate([{ ...points[0], arrivals: null }, ...points.slice(1)], 11, 0)).toBeNull();
    expect(drainEstimate([...points.slice(0, 3), { ...points[3], depth: 15 }], 11, 0)).toBeNull();
  });

  it('investigates a renewed failure after an approved retry, even at the same timestamp', async () => {
    const ticket = 'docs:A1';
    const runner = await register('vm-b', { session_name: 'recur' });
    await seedTicketOverride({ ticket_id: ticket, hold: 1, hold_reason: 'non-retryable:blocked', set_by: 'test', set_at: T0 });
    await withCore(c => {
      c.conditions.raiseCore('baton.retries', { ticket, reason: 'non-retryable:blocked' });
      c.claims.resolveCondition('owner', ticket, { restart: 'retry' });
    });
    const claim = await claimItem('vm-b', runner.secret, { ticket_id: ticket });
    expect(claim.status).toBe(200);
    expect((await advance('vm-b', runner.secret, claim.json.claim_id, { leg: 'implement' })).status).toBe(200);
    expect((await endClaim('vm-b', runner.secret, claim.json.claim_id,
      { end_reason: 'released:cannot-finish:blocked', detail: 'runner environment failure' })).status).toBe(200);
    await f.git.refresh();
    const page = (await get('roadmap-pr')).json;
    expect(page.metrics.interventions[0].tickets[0].held_again).toBe(true);
    expect(page.legs[0].queue.recovery.findings).toMatchObject([{ remedy: 'recurred', reheld: 1,
      history: { retries: 1, held: 1, finished: 0 } }]);
    const packets: Incident[] = [];
    await withCore(c => new Recovery({ repository: 'docs', diagnose: async p => { packets.push(p); return null; } }).observe(c, T0));
    expect(packets).toMatchObject([{ trigger: 'retry' }]);
    expect(JSON.stringify(packets)).not.toContain('runner environment failure');
    await withCore(c => {
      // A later intervention on a different leg owns the subsequent finish.
      c.history.record(ticket, { kind: 'condition', detail: { type: 'baton.retries', reason: 'resolved',
        restart: 'retry', queue_course: 'roadmap-pr', queue_leg: 'review' } });
      c.history.record(ticket, { kind: 'leg-finished', leg: 'review' });
      expect(queueEvidence(c.store, 'docs', 'roadmap-pr', 'implement', T0).findings[0].history)
        .toEqual({ retries: 1, held: 1, finished: 0 });
    });
  });

  it('orders a claim, start, transition and renewed hold at the retry timestamp', async () => {
    const ticket = 'docs:A1';
    const reason = 'non-retryable:blocked';
    const runner = await register('vm-b', { session_name: 'retry' });
    await withCore(c => {
      c.claims.setOverride('owner', ticket, { hold: true });
      c.claims.setOverride('owner', ticket, { hold: false });
      c.conditions.raiseCore('baton.retries', { ticket, reason });
      c.claims.resolveCondition('owner', ticket, { restart: 'retry' });
    });
    const latest = async () => (await get('roadmap-pr')).json.metrics.interventions[0];
    expect((await latest()).tickets[0]).toMatchObject({ held_again: false, claimed: false });
    const claim = await claimItem('vm-b', runner.secret, { ticket_id: ticket });
    expect(claim.status).toBe(200);
    expect((await latest()).tickets[0]).toMatchObject({ claimed: true, started: false });
    expect((await advance('vm-b', runner.secret, claim.json.claim_id, { leg: 'implement' })).status).toBe(200);
    expect((await advance('vm-b', runner.secret, claim.json.claim_id, { reached: 'pr-open', leg: 'review' })).status).toBe(200);
    await withCore(c => c.claims.setOverride('owner', ticket, { hold: true }));
    await setClock(T0 + 65_000);
    const result = await latest();
    expect(result.tickets[0]).toMatchObject({ claimed: true, started: true, moved: true, held_again: true });
    expect(result.comparison).toEqual({ duration: 65_000, before: 0, after: 1 });
  });

  it.each([true, false])('orders same-tick activity on an automatic retry claim (start after decision: %s)', async (after) => {
    const ticket_id = 'docs:A1';
    const runner = await register('vm-b', { session_name: 'automatic' });
    expect((await keyCall(f.owner, '/v1/owner/docs/settings', {
      retry: { backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed: 1 }, exhausted_retry_s: 120,
    }, 'PUT')).status).toBe(200);
    const first = await claimItem('vm-b', runner.secret, { ticket_id });
    expect(first.status).toBe(200);
    expect((await advance('vm-b', runner.secret, first.json.claim_id, { leg: 'implement' })).status).toBe(200);
    expect((await endClaim('vm-b', runner.secret, first.json.claim_id, { end_reason: 'released:cannot-finish:transient' })).status).toBe(200);
    expect((await f.git.refresh()).status).toBe(200);
    await setClock(T0 + 120_000);
    await tick();
    const automatic = await claimItem('vm-b', runner.secret, { ticket_id });
    expect(automatic.status).toBe(200);
    await setClock(T0 + 121_000);
    const resolve = () => withCore(c => c.claims.resolveCondition('owner', ticket_id, { restart: 'retry' }));
    if (after) await resolve();
    expect((await advance('vm-b', runner.secret, automatic.json.claim_id, { leg: 'implement' })).status).toBe(200);
    if (!after) await resolve();
    const current = (await get('roadmap-pr')).json.metrics.interventions[0];
    expect(current.tickets[0]).toMatchObject({ claimed: false, started: after, moved: false });
    expect((await advance('vm-b', runner.secret, automatic.json.claim_id, { reached: 'pr-open', leg: 'review' })).status).toBe(200);
    await setClock(T0 + 186_000);
    const result = (await get('roadmap-pr')).json.metrics.interventions[0];
    expect(result.tickets[0]).toMatchObject({ claimed: false, started: true, moved: true });
    expect(result.comparison).toEqual({ duration: 65_000, before: 0, after: 1 });
  });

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
    await setClock(T0 + 65_000);
    const { interventions } = (await get('roadmap-pr')).json.metrics;
    expect(interventions.map((b: Json) => [b.answer, b.tickets.length])).toEqual([['park', 1], ['retry', 2]]);
    expect(interventions[1].tickets[0]).toMatchObject({ state: 'ready', claimed: false, moved: false });
    expect(interventions[1].comparison).toEqual({ duration: 65_000, before: 0, after: 0 });
    const pending = async () => {
      const packets: Incident[] = [];
      const recovery = new Recovery({ repository: 'docs', diagnose: async p => { packets.push(p); return null; } });
      await withCore(c => recovery.observe(c, T0 + 3_600_000));
      return packets[0]?.signals?.retry_waiting;
    };
    expect(await pending()).toBe(2); // park and a ticket queued on another leg do not count
    const runner = await register('vm-b', { session_name: 'follow-up' });
    const claim = await claimItem('vm-b', runner.secret, { ticket_id: 'docs:A1' });
    expect(claim.status).toBe(200);
    const retried = async () => (await get('roadmap-pr')).json.metrics.interventions[1];
    expect((await retried()).tickets.find((t: Json) => t.ticket_id === 'docs:A1'))
      .toMatchObject({ claimed: true, started: false, moved: false });
    expect((await advance('vm-b', runner.secret, claim.json.claim_id, { leg: 'implement' })).status).toBe(200);
    expect((await advance('vm-b', runner.secret, claim.json.claim_id, { reached: 'pr-open', leg: 'review' })).status).toBe(200);
    const later = await retried();
    expect(later.tickets.find((t: Json) => t.ticket_id === 'docs:A1'))
      .toMatchObject({ claimed: true, started: true, moved: true, leg: 'review', state: 'running' });
    expect(later.comparison.after).toBe(1);
    expect(await pending()).toBeUndefined();
    expect((await get('roadmap-pr')).json.legs[0].queue.recovery.findings[0].history)
      .toEqual({ retries: 2, held: 0, finished: 1 });
    expect(await withCore(c => c.claims.retryDecisions('docs').map(t => t.ticket_id))).toEqual(['docs:B1']);
  });

  it('investigates persistent pressure with no holds, and rechecks the offer evidence on a read', async () => {
    const packets: Incident[] = [];
    const advice = { hypothesis: 'Check offers', check: 'Read checks', uncertainty: 'Sample', sources: ['queue'], created: T0 };
    const recovery = new Recovery({ repository: 'docs', diagnose: async p => { packets.push(p); return advice; } });
    const hour = 3_600_000;
    const now = T0 + 3 * hour;
    await setClock(now);
    await withCore(c => recovery.observe(c, now));
    expect(packets).toHaveLength(1);
    const { signals, ...base } = packets[0];
    expect(base.groups).toEqual([]);
    expect(signals).toEqual({ no_drain: true, unavailable: 4, saturated: 0 });
    expect(JSON.stringify(packets)).not.toMatch(/docs:|vm-a|hostname|ticket_id|runner_id|credential|handoff/);
    expect(await withCore(c => recovery.lookup(c, 'docs', base, now))).toEqual(advice);
    await register('vm-b', { session_name: 'back' });
    expect(await withCore(c => recovery.lookup(c, 'docs', base, now))).toBeNull();
    await withCore(c => recovery.observe(c, now + 60_000));
    expect(packets[1].signals).toMatchObject({ unavailable: 4, intake: 4, saturated: 0 });
    await seedTicketOverride({ ticket_id: 'docs:A1', expedite: 1, set_by: 'test', set_at: now });
    expect(await withCore(c => recovery.lookup(c, 'docs', base, now + 60_000))).toBeNull();
  });

  it('keeps sending compatible snapshots across independent upgrades and rollback', async () => {
    const snapshots: Incident[][] = [];
    const diagnoses: Incident[] = [];
    const reason = 'attempts-exhausted';
    for (const ticket of ['docs:A1', 'docs:T-001']) {
      await seedTicketOverride({ ticket_id: ticket, hold: 1, hold_reason: reason, set_by: 'test', set_at: T0 });
      await withCore(c => c.conditions.raiseCore('baton.retries', { ticket, reason }));
    }
    let updated = false;
    const connect = () => new Recovery(recoveryObserver('docs', async body => {
      const { packets, incident, capabilities } = JSON.parse(body);
      if (capabilities) return updated
        ? new Response(null, { status: 204, headers: { 'Baton-Recovery-Signals': '1' } })
        : new Response(null, { status: 422 });
      if (!packets) {
        diagnoses.push(incident);
        return new Response(null, { status: 422 });
      }
      snapshots.push(packets);
      if (!updated && packets.some((p: Incident) => p.signals)) return new Response(null, { status: 422 });
      return new Response(null, { status: 204 });
    }));
    const warm = connect();
    for (const [i, version] of [false, true, true, false, true].entries()) {
      updated = version;
      const recovery = i % 2 ? connect() : warm;
      const now = T0 + 3 * 3_600_000 + i * 60_000;
      await setClock(now);
      await withCore(c => recovery.observe(c, now));
    }
    expect(snapshots.map(p => !!p[0].signals)).toEqual([false, true, true, false, true]);
    expect(diagnoses).toEqual(snapshots.map(p => p[0]));
  });

  it.runIf(HOST === 'local')('releases the local queue during cold manual investigation and retains the matching answer', async () => {
    const now = T0 + 3 * 3_600_000;
    await setClock(now);
    const notice = (await get('roadmap-pr')).json.legs[0].queue.recovery.notice;
    let start!: () => void, finish!: () => void;
    const started = new Promise<void>(resolve => { start = resolve; });
    const delayed = new Promise<void>(resolve => { finish = resolve; });
    const sent: Incident[] = [];
    const recovery = new Recovery(recoveryObserver('docs', async body => {
      const { capabilities, packets, repository, incident, focus } = JSON.parse(body);
      if (capabilities) return new Response(null, { status: 204, headers: { 'Baton-Recovery-Signals': '1' } });
      if (packets) return new Response(null, { status: 204 });
      sent.push(incident);
      if (focus) { start(); await delayed; }
      return Response.json({ repository, incident, created: now, sources: ['queue'], hypothesis: 'Check', uncertainty: 'Sample',
        check: focus ? 'Manual' : 'Alarm', ...(focus && { focus, trigger: 'manual' }) });
    }));
    const ask = withCore(c => recovery.investigate(c, 'docs', { course: 'roadmap-pr', leg: 'implement',
      focus: 'priority', notice: notice.id, reraised: notice.reraised }, now));
    try {
      await started;
      await register('vm-b', { session_name: 'back' });
      await withCore(c => recovery.observe(c, now));
    } finally {
      finish();
      await ask;
    }
    expect(sent[0].signals).toMatchObject({ unavailable: 4, saturated: 0 });
    const { signals, ...base } = sent[1];
    expect(signals).toMatchObject({ intake: 4 });
    expect(await withCore(c => recovery.lookup(c, 'docs', base, now))).toMatchObject({ check: 'Alarm' });
  });

  it('distinguishes full sessions from missing protocols and suppresses incomplete fleet conclusions', () => {
    const session = { version: 7, busy_elsewhere: false, full: true, key_full: false };
    const fleet = { live: 2, sampled: 2, groups: [{ leg: 'review', tickets: ['docs:A1', 'docs:A2'], sessions: [
      { ...session, runner_id: 1, code: 'max-claims' }, { ...session, runner_id: 2, code: 'runner-protocol' },
    ] }] };
    expect(capacitySignals(fleet)).toEqual({ unavailable: 2, saturated: 2 });
    expect(capacitySignals({ ...fleet, live: 3 })).toEqual({});
    fleet.groups[0].sessions[0].code = 'paused';
    expect(capacitySignals(fleet)).toEqual({ unavailable: 2, saturated: 0 });
    fleet.groups[0].sessions[0].code = 'available';
    expect(capacitySignals(fleet)).toEqual({});
  });

  it('compares complete hours only and leaves unmeasured or recovering pressure alone', () => {
    const points = [4, 1, 0].map((finished, i) => ({ hour: T0 + i * 3_600_000, depth: 25,
      arrivals: 1, departures: 1, returns: 1, finished, moved: 0 }));
    expect(movementSignals(points, T0)).toEqual({ no_drain: true, returns: 2, finishes_before: 4, finishes_after: 1 });
    expect(movementSignals(points, T0 + 1)).toEqual({});
    expect(movementSignals([{ ...points[0], returns: null }, ...points.slice(1)], T0)).toEqual({});
    points[2].departures++;
    points[1].finished = 3;
    points[0].returns = 0;
    expect(movementSignals(points, T0)).toEqual({});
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
      expect(full.json.legs[0].queue.recovery.investigation).toBeNull();
      expect(full.json.legs[0].queue.recovery.findings[0]).toMatchObject({ count: 2, decisions: 2 });
      const { id, reraised } = full.json.legs[0].queue.recovery.notice;
      const ask = (extra = {}) => postSession(f.cookie, '/v1/ui/repositories/docs/courses/roadmap-pr/investigate',
        { leg: 'implement', notice: id, reraised, focus: 'priority', ...extra });
      expect((await ask({ reraised: reraised + 1 })).status).toBe(400);
      expect((await ask({ command: 'retry' })).status).toBe(400);
      const success = observer.diagnose;
      for (const [reason, status] of [['cooldown', 429], ['daily', 429], ['provider', 503], ['private', 503]] as const) {
        const remote = recoveryObserver('docs', async () => new Response('sensitive', {
          status,
          headers: { 'Baton-Recovery-Reason': reason, 'Retry-After': '17', 'Baton-Recovery-Remaining': '1' },
        }))!;
        observer.diagnose = remote.diagnose;
        const failure = await ask();
        expect(failure.status).toBe(status);
        expect(failure.json.code).toBe(reason === 'daily' ? 'quota' : reason === 'cooldown' ? 'rate-limited' : 'unavailable');
        if (reason === 'cooldown') expect(failure.json.retry_after_s).toBe(17);
        if (reason === 'daily') expect(failure.json.message).toContain('00:00 UTC');
        expect(failure.json.reason).toBe(reason === 'private' ? 'unknown' : reason);
        expect(JSON.stringify(failure.json)).not.toContain('sensitive');
      }
      observer.diagnose = async () => { throw new Error('sensitive'); };
      expect((await ask()).status).toBe(503);
      observer.diagnose = success;
      expect((await ask()).json).toEqual({ created: T0 });
      const updated = (await get('roadmap-pr')).json.legs[0].queue.recovery;
      expect(updated.investigation).toEqual(advice);
      expect(updated.held).toBe(2);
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
    const observe = (now: number) => withCore(c => recovery.observe(c, now));
    await observe(T0);
    expect(packets).toHaveLength(0);
    for (const ticket_id of ['docs:A1', 'docs:T-001']) {
      await seedTicketOverride({ ticket_id, hold: 1, hold_reason: 'non-retryable:blocked', set_by: 'private', set_at: T0 });
      await withCore(c => c.conditions.raiseCore('baton.retries', { ticket: ticket_id, reason: 'non-retryable:blocked' }));
    }
    await observe(T0 + 60_000);
    expect(packets).toHaveLength(0);
    const triggered = T0 + 30 * 60_000;
    await observe(triggered);
    await observe(triggered + 1);
    expect(packets).toHaveLength(1);
    const [packet] = packets;
    expect(packet.groups[0].count).toBe(2);
    expect(JSON.stringify(packet)).not.toMatch(/A1|T-001|private/);
    const lookup = (repo: string, p: Incident, now: number) => withCore(c => recovery.lookup(c, repo, p, now));
    expect(packet.trigger).toBe('progress');
    expect(await lookup('docs', packet, triggered + 1)).toEqual(advice);
    expect(await lookup('ops', packet, triggered + 1)).toBeUndefined();
    expect(await lookup('docs', { ...packet, depth: 99 }, triggered + 1)).toBeNull();
    expect(await lookup('docs', packet, triggered + 190_000)).toBeNull();
    await observe(triggered + 60_000);
    expect(await lookup('docs', packet, triggered + 60_001)).toBeNull();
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
