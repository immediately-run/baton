import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtinExecutor, type Executor, type Handle, type PlacementHealth, type SessionKind } from '../../src/runner/executor';
import { isPlacementFailure, Placement } from '../../src/runner/placement';
import type { Runner } from '../../src/runner/runner';
import { GitRepo } from '../lib/gitRepo';
import { runnerClock, testRunner, until } from '../lib/runnerRig';
import { course, cutover, grantRunnerConcurrency, placed, rows, runnerId, syncCall, ticket } from '../helpers';
import relay from '../fixtures/courses/relay/course.json';

const T0 = Date.parse('2026-11-25T12:00:00Z');
const clock = runnerClock(T0);
let dir: string;
let runner: Runner | undefined;
let work: Promise<number> | undefined;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'baton-placement-'));
  await clock.set(T0);
  await cutover();
});

afterEach(async () => {
  runner?.stop();
  try { await work; } finally {
    runner = undefined;
    work = undefined;
    rmSync(dir, { recursive: true, force: true });
  }
});

async function setup(executor: Executor, log: (line: string) => void, source = false): Promise<Runner> {
  const home = new GitRepo('baton-placement-home-', { dir: join(dir, 'home') });
  home.write('.baton/baton.json', JSON.stringify({ course: 'relay', skills_version: 3 }));
  home.write('.baton/courses/relay/course.json', JSON.stringify(relay));
  home.write('.baton/courses/relay/legs/check.mjs', "export const run = () => ({ suspend: true, reached: 'checked' }); export const close = () => null;\n");
  if (source) home.write('.baton/tickets.mjs', "export const versions = 'pinned'; export const read = () => ({ ticket: { id: 'T-1' } });\n");
  const sha = home.commit('placement fixture');
  const ids = ['T-1', 'T-2', 'T-3'];
  const res = await syncCall('/v1/sync/board', {
    registry: [course(3, 3, { id: 'relay', course: relay as unknown as Record<string, unknown> })],
    sha, parent_sha: null, tickets: ids.map((id) => ticket(id, { course_id: 'relay', ...(source ? { version: sha } : {}) })), closed: [],
    ...(source ? { source: { kind: 'custom', versions: 'pinned', cli: '0.0.0-test' } } : {}),
    stations: Object.fromEntries(ids.map((id) => [id, placed('built', [['build', 'built']], [['check', 'ready']])])),
  });
  expect(res.status, await res.text()).toBe(200);
  runner = testRunner({
    home: join(dir, 'home'), session: 'placement', courses: [{ course: 'relay', version: 3 }],
    stateFile: join(dir, 'state.json'), clonesDir: join(dir, 'clones'), concurrency: 2, executor, log,
    beatEvery: 60_000, now: clock.now,
  });
  await runner.tick();
  await grantRunnerConcurrency(await runnerId(), 2);
  await runner.tick();
  return runner;
}

const concurrency = async () => (await rows<{ concurrency: number }>('SELECT concurrency FROM runners'))[0]?.concurrency;
const claims = () => rows<{ end_reason: string | null; failed_attempt: number; station: string }>('SELECT end_reason, failed_attempt, station FROM claims ORDER BY id');

describe('S-BTN-335 executor placement', () => {
  it.each([
    ['leg', Object.assign(new Error('No available nodes for placement'), { status: 503 })],
    ['source', { status: 503, message: 'placement failed' }],
  ] as const)('pauses after a structured %s placement failure and recovers only when that kind can place', async (kind, error) => {
    const builtin = builtinExecutor();
    let down = true;
    let failedStarts = 0;
    let probes = 0;
    let stoppedProbes = 0;
    const lines: string[] = [];
    const r = await setup({ ...builtin, source: 'pinned', async start(o) {
      const probe = o.brief.session_id.includes('-probe-');
      if (probe) {
        probes++;
        expect(o).toEqual({ brief: { kind, paths: [], env: {}, checkout: expect.any(String),
          session_id: expect.stringMatching(`^${kind}-probe-`), scope: expect.any(Array), wrapper: expect.any(String) } });
      }
      if (down && o.brief.kind === kind) {
        if (!probe) failedStarts++;
        throw error;
      }
      return builtin.start(o);
    }, exec(h, argv, o) {
      expect(h.session_id).not.toContain('-probe-');
      return builtin.exec(h, argv, o);
    }, async stop(h, reason) {
      if (reason === 'placement-probe') stoppedProbes++;
      await builtin.stop(h, reason);
    } }, (line) => lines.push(line), kind === 'source');

    work = r.work();
    await until(concurrency, (n) => n === 0, 'zero concurrency heartbeat');
    expect(await until(claims, (c) => c[0]?.end_reason != null)).toEqual([
      { end_reason: 'released:host-placement', failed_attempt: 0, station: 'built' },
    ]);
    expect(failedStarts).toBe(1);
    expect(probes).toBe(0);
    await clock.set(T0 + 5_000);
    await until(() => probes, (n) => n === 1, 'first probe');
    expect(await concurrency()).toBe(0);
    expect(await claims()).toHaveLength(1);
    expect(lines.filter((l) => l.includes('not taking claims'))).toHaveLength(1);
    down = false;
    await clock.set(T0 + 14_999);
    expect(await r.tick()).toBeUndefined();
    expect(probes).toBe(1);
    await clock.set(T0 + 15_000);
    await until(claims, (c) => c.some((claim) => claim.end_reason === 'suspended:checked'), 'automatic recovery');
    expect(stoppedProbes).toBe(1);
    expect(await concurrency()).toBe(2);
    expect(failedStarts).toBe(1);
  }, 35_000);

  it('uses executor capacity before taking even the first claim', async () => {
    let freeSlots = 0;
    const lines: string[] = [];
    const r = await setup({ ...builtinExecutor(), source: 'pinned',
      async placementHealth() { return { ready: true, freeSlots }; },
    }, (line) => lines.push(line));
    expect(await r.runOnce()).toBeNull();
    expect(await concurrency()).toBe(0);
    expect(await claims()).toEqual([]);
    freeSlots = 1;
    await clock.set(T0 + 5_000);
    const outcome = await r.runOnce();
    expect(outcome, lines.join('\n')).toMatchObject({ end_reason: 'suspended:checked' });
    expect(await concurrency()).toBe(2);
  });

  it('stop releases work waiting on a hung health hook', async () => {
    const entered = deferred<void>();
    const health = deferred<PlacementHealth>();
    const r = await setup({ ...builtinExecutor(), source: 'pinned', placementHealth() {
      entered.resolve();
      return health.promise;
    } }, () => {});
    work = r.work();
    await entered.promise;
    r.stop();
    try {
      await expectWorkStopped(work);
      expect(await claims()).toEqual([]);
    } finally { health.resolve({ ready: true }); }
  });

  it.each(['stop', 'drain', 'stopNow'] as const)('%s releases work waiting on a hung probe start and stops its late handle', async (shutdown) => {
    const builtin = builtinExecutor();
    const entered = deferred<Handle>();
    const start = deferred<Handle>();
    const stopped = deferred<Handle>();
    const r = await setup({ ...builtin, source: 'pinned', async start({ brief }) {
      if (brief.session_id.includes('-probe-')) {
        entered.resolve({ session_id: brief.session_id });
        return start.promise;
      }
      throw { code: 'HOST_PLACEMENT' };
    }, async stop(h, reason) {
      if (reason === 'placement-probe') stopped.resolve(h);
    } }, () => {});
    expect(await r.runOnce()).toMatchObject({ end_reason: 'released:host-placement' });
    await clock.set(T0 + 5_000);
    work = r.work();
    const handle = await Promise.race([entered.promise, work.then(() => { throw new Error('runner left before probing'); })]);
    if (shutdown === 'drain') r.drain('SIGTERM');
    else r[shutdown]();
    try {
      await expectWorkStopped(work);
    } finally { start.resolve(handle); }
    await until(() => Promise.race([stopped.promise, Promise.resolve(null)]), (h) => h === handle, 'late probe stopped');
    expect(await claims()).toHaveLength(1);
  });

  it('distinguishes placement failures from unrelated sandbox API errors', () => {
    expect(isPlacementFailure({ code: 'HOST_PLACEMENT' })).toBe(true);
    expect(isPlacementFailure(new Error('503: placement failed'))).toBe(true);
    expect(isPlacementFailure(new Error('500: Cannot verify the API key'))).toBe(false);
    expect(isPlacementFailure({ status: 429, message: 'No available nodes for placement' })).toBe(false);
    expect(isPlacementFailure(new Error('503: Failed to place sandbox: this node cannot map 4096 MiB of guest memory'))).toBe(true);
  });
});

async function expectWorkStopped(running: Promise<number>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('shutdown still waiting on placement')), 1_000); });
    await expect(Promise.race([running, timeout])).resolves.toBe(0);
  } finally { clearTimeout(timer); }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('S-BTN-335 placement recovery', () => {
  afterEach(() => vi.useRealTimers());
  it('requires both failed kinds to place even when the health hook reports capacity', async () => {
    let now = 0;
    let legsReady = false;
    const kinds: SessionKind[] = [];
    const stop = vi.fn(async () => {});
    const placement = new Placement({
      async placementHealth() { return { ready: true }; },
      async start({ brief }) {
        kinds.push(brief.kind);
        if (brief.kind === 'leg' && !legsReady) throw new Error('placement refused');
        return { session_id: brief.session_id };
      },
      stop,
    }, () => now, () => {});
    const { signal } = new AbortController();
    placement.unavailable('source failed', 'source');
    placement.unavailable('leg failed', 'leg');
    now = placement.nextProbe;
    expect(await placement.canClaim('/home', [], signal)).toBe(false);
    expect(placement.paused).toBe(true);
    expect(kinds).toEqual(['source', 'leg']);
    expect(stop).toHaveBeenCalledTimes(1);

    legsReady = true;
    now = placement.nextProbe;
    expect(await placement.canClaim('/home', [], signal)).toBe(true);
    expect(placement.paused).toBe(false);
    expect(kinds).toEqual(['source', 'leg', 'source', 'leg']);
    expect(stop).toHaveBeenCalledTimes(3);
  });

  it.each(['health', 'start', 'stop'] as const)('bounds a hung %s and stays paused', async (step) => {
    vi.useFakeTimers();
    const health = deferred<PlacementHealth>();
    const start = deferred<Handle>();
    const stop = deferred<void>();
    const stopProbe = vi.fn(() => step === 'stop' ? stop.promise : Promise.resolve());
    let now = 0;
    const check = new Placement({
      placementHealth: async () => step === 'health' ? health.promise : { ready: true },
      start: async ({ brief }) => step === 'start' ? start.promise : { session_id: brief.session_id },
      stop: stopProbe,
    }, () => now, () => {});
    if (step !== 'health') {
      check.unavailable('leg failed', 'leg');
      now = check.nextProbe;
    }
    const ready = check.canClaim('/home', [], new AbortController().signal);
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(ready).resolves.toBe(false);
    expect(check.paused).toBe(true);
    expect(check.nextProbe).toBeGreaterThan(now);
    if (step === 'start') {
      const handle = { session_id: 'late' };
      start.resolve(handle);
      await vi.advanceTimersByTimeAsync(0);
      expect(stopProbe).toHaveBeenCalledExactlyOnceWith(handle, 'placement-probe');
    }
    health.resolve({ ready: true });
    stop.resolve();
  });

  it('aborts the wait for stop without issuing a second stop', async () => {
    const stop = deferred<void>();
    const stopping = deferred<void>();
    const stopProbe = vi.fn(() => { stopping.resolve(); return stop.promise; });
    let now = 0;
    const placement = new Placement({
      async start({ brief }) { return { session_id: brief.session_id }; },
      stop: stopProbe,
    }, () => now, () => {});
    placement.unavailable('leg failed', 'leg');
    now = placement.nextProbe;
    const controller = new AbortController();
    const ready = placement.canClaim('/home', [], controller.signal);
    await stopping.promise;
    controller.abort();
    try { await expect(ready).resolves.toBe(false); } finally { stop.resolve(); }
    expect(stopProbe).toHaveBeenCalledTimes(1);
  });
});
