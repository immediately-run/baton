import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtinExecutor, bundleDigest, type Executor, type Handle, type PlacementHealth, type SessionKind } from '../../src/runner/executor';
import { isPlacementFailure, Placement } from '../../src/runner/placement';
import type { Runner } from '../../src/runner/runner';
import { GitRepo } from '../lib/gitRepo';
import { runnerClock, testRunner, until } from '../lib/runnerRig';
import { call, course, cutover, grantRunnerConcurrency, HOST, placed, rows, runnerId, syncCall, ticket, TOKENS } from '../helpers';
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

async function seedHome(source: boolean): Promise<void> {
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
}

async function setup(executor: Executor, log: (line: string) => void, source = false): Promise<Runner> {
  await seedHome(source);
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

  it('ends a source startup failure without spending a retry or pausing on the first failure', async () => {
    const r = await setup({ ...builtinExecutor(), source: 'pinned', async start() {
      throw new Error('executor configuration unavailable');
    } }, () => {}, true);
    expect(await r.runOnce()).toMatchObject({ end_reason: 'released:host-check' });
    expect(await claims()).toEqual([
      { end_reason: 'released:host-check', failed_attempt: 0, station: 'built' },
    ]);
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
    expect(isPlacementFailure({ status: 429, message: 'No available nodes for placement (503 nodes busy)' })).toBe(false);
    expect(isPlacementFailure(new Error('503: Failed to place sandbox: this node cannot map 4096 MiB of guest memory'))).toBe(true);
  });

  it.skipIf(HOST !== 'local')('stops a probe that resolves after SIGTERM before the CLI exits', async () => {
    await seedHome(true);
    const bundle = join(dir, 'executor');
    mkdirSync(bundle);
    writeFileSync(join(bundle, 'executor.mjs'), `export function createExecutor({ log }) {
      return {
        api: 1,
        async start({ brief }) {
          if (!brief.session_id.includes('-probe-')) throw { code: 'HOST_PLACEMENT' };
          return new Promise((resolve) => {
            process.once('SIGTERM', () => setTimeout(() => resolve({ session_id: brief.session_id }), 300));
            log('probe waiting for SIGTERM');
          });
        },
        exec() { throw new Error('probe must not execute'); },
        end() { throw new Error('probe must only stop'); },
        async stop(handle, reason) { log('stopped ' + handle.session_id + ': ' + reason); },
      };
    }`);
    // The subprocess uses the same isolated Baton fixture via a loopback HTTP bridge.
    const server = createServer(async (req, res) => {
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const response = await call(req.url!, {
          method: req.method, headers: new Headers(Object.entries(req.headers).filter((entry): entry is [string, string] => typeof entry[1] === 'string')),
          ...(chunks.length && { body: Buffer.concat(chunks).toString() }),
        });
        response.headers.forEach((value, name) => res.setHeader(name, value));
        res.writeHead(response.status);
        res.end(await response.text());
      } catch (error) { res.writeHead(500).end(String(error)); }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (address == null || typeof address === 'string') throw new Error('expected a loopback port');
    const child = spawn(process.execPath, ['cli/baton.mjs', 'run', '--home', join(dir, 'home'),
      '--url', `http://127.0.0.1:${address.port}`, '--repository', 'docs', '--hostname', 'vm-a', '--session', 'placement-cli',
      '--executor', `pinned:${bundle}@sha256:${bundleDigest(bundle)}`, '--beat-every', '100',
    ], { env: { PATH: process.env.PATH, HOME: dir, BATON_TOKEN: TOKENS['vm-a'] } });
    const closed = once(child, 'close');
    let output = '';
    child.stdout.on('data', (data) => { output += data; });
    child.stderr.on('data', (data) => { output += data; });
    const timeout = setTimeout(() => child.kill('SIGKILL'), 28_000);
    try {
      const probing = until(() => output, (text) => text.includes('probe waiting for SIGTERM') || child.exitCode != null || child.signalCode != null, 'CLI probe');
      expect(await probing).toContain('probe waiting for SIGTERM');
      expect(child.kill('SIGTERM')).toBe(true);
      expect(await closed, output).toEqual([0, null]);
      expect(output).toMatch(/stopped source-probe-\w+: placement-probe/);
    } finally {
      clearTimeout(timeout);
      child.kill('SIGKILL');
      await closed;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 35_000);
});

describe('S-BTN-373 repeated host checks', () => {
  it.each(['source', 'wrapper', 'start', 'authentication'] as const)('releases two %s failures without retries, then probes until recovery', async (check) => {
    const builtin = builtinExecutor();
    const lines: string[] = [];
    let down = true;
    let probes = 0;
    const r = await setup({ ...builtin, source: 'pinned', async start(o) {
      if (o.brief.session_id.includes('-probe-')) probes++;
      if (check === 'start' && down) throw new Error('test executor start failure');
      return builtin.start(o);
    }, exec(h, argv, o) {
      if (down && check === 'authentication' && argv[2] === 'run') {
        return { result: Promise.resolve({ status: null, stdout: '', stderr: '', authStatus: 403 }), kill() {}, write() {} };
      }
      if (down && (check === 'source' ? argv[2] === 'describe' : check === 'wrapper' && ['run', 'health'].includes(argv[2]))) {
        return { result: Promise.resolve({ status: 1, stdout: '', stderr: '' }), kill() {}, write() {} };
      }
      return builtin.exec(h, argv, o);
    }, async authenticationHealth() { probes++; return !down; } }, (line) => lines.push(line), check === 'source');

    expect(await r.runOnce()).toMatchObject({ end_reason: 'released:host-check' });
    expect(await r.runOnce()).toMatchObject({ end_reason: 'released:host-check' });
    expect(await r.runOnce()).toBeNull();
    expect(await concurrency()).toBe(0);
    expect(probes).toBe(0);
    expect(await claims()).toEqual(Array(2).fill({ end_reason: 'released:host-check', failed_attempt: 0, station: 'built' }));
    await clock.set(T0 + 5_000);
    expect(await r.runOnce()).toBeNull();
    expect(probes).toBe(1);
    down = false;
    await clock.set(T0 + 14_999);
    expect(await r.runOnce()).toBeNull();
    expect(probes).toBe(1);
    await clock.set(T0 + 15_000);
    expect(await r.runOnce()).toMatchObject({ end_reason: 'suspended:checked' });
    expect(await concurrency()).toBe(2);
    expect(probes).toBe(2);
    expect(lines.filter((l) => l.includes('not taking claims'))).toHaveLength(1);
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
    const startProbe = vi.fn(async ({ brief }) => step === 'start' ? start.promise : { session_id: brief.session_id });
    let now = 0;
    const check = new Placement({
      placementHealth: async () => step === 'health' ? health.promise : { ready: true },
      start: startProbe,
      stop: stopProbe,
    }, () => now, () => {});
    if (step !== 'health') {
      check.unavailable('leg failed', 'leg');
      now = check.nextProbe;
    }
    const { signal } = new AbortController();
    const ready = check.canClaim('/home', [], signal);
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(ready).resolves.toBe(false);
    expect(check.paused).toBe(true);
    expect(check.nextProbe).toBeGreaterThan(now);
    if (step !== 'health') {
      for (let attempt = 0; attempt < 3; attempt++) {
        now = check.nextProbe;
        expect(await check.canClaim('/home', [], signal)).toBe(false);
        expect(check.nextProbe).toBeGreaterThan(now);
      }
      expect(startProbe).toHaveBeenCalledTimes(1);
      const shutdown = check.finishProbeCleanup(10_000);
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(shutdown).resolves.toBe(false);
    }
    if (step === 'start') {
      const handle = { session_id: 'late' };
      start.resolve(handle);
      await vi.advanceTimersByTimeAsync(0);
      expect(stopProbe).toHaveBeenCalledExactlyOnceWith(handle, 'placement-probe');
    }
    health.resolve({ ready: true });
    stop.resolve();
    if (step !== 'health') {
      await expect(check.finishProbeCleanup(10_000)).resolves.toBe(true);
    }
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

  it('retries a rejected stop on the same handle before allocating again', async () => {
    const handles = [{ session_id: 'first' }, { session_id: 'second' }];
    const events: string[] = [];
    let now = 0;
    let failStop = true;
    const placement = new Placement({
      async start() {
        const handle = handles.shift()!;
        events.push(`start ${handle.session_id}`);
        return handle;
      },
      async stop(handle) {
        events.push(`stop ${handle.session_id}`);
        if (failStop) throw new Error('stop unavailable');
      },
    }, () => now, () => {});
    const { signal } = new AbortController();
    placement.unavailable('leg failed', 'leg');
    now = placement.nextProbe;
    expect(await placement.canClaim('/home', [], signal)).toBe(false);
    now = placement.nextProbe;
    expect(await placement.canClaim('/home', [], signal)).toBe(false);
    failStop = false;
    now = placement.nextProbe;
    expect(await placement.canClaim('/home', [], signal)).toBe(true);
    expect(events).toEqual(['start first', 'stop first', 'stop first', 'stop first', 'start second', 'stop second']);
  });
});
