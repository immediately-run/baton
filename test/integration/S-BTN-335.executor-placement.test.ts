import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtinExecutor, bundleDigest, loadExecutor, LEG_PROCESS, type Executor, type Handle, type PlacementHealth, type SessionKind } from '../../src/runner/executor';
import { isPlacementFailure, Placement } from '../../src/runner/placement';
import type { Runner } from '../../src/runner/runner';
import { GitRepo } from '../lib/gitRepo';
import { runnerClock, testRunner, until } from '../lib/runnerRig';
import { call, course, cutover, grantRunnerConcurrency, HOST, placed, rows, runnerId, seedPosition, syncCall, ticket, TOKENS } from '../helpers';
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

const WORKING_SOURCE = "export const versions = 'pinned'; export const read = () => ({ ticket: { id: 'T-1' } });\n";

async function seedHome(source: boolean | string): Promise<string> {
  const home = new GitRepo('baton-placement-home-', { dir: join(dir, 'home') });
  home.git('remote', 'add', 'origin', home.dir);
  home.write('.baton/baton.json', JSON.stringify({ course: 'relay', skills_version: 3 }));
  home.write('.baton/courses/relay/course.json', JSON.stringify(relay));
  home.write('.baton/courses/relay/legs/check.mjs', "export const run = () => ({ suspend: true, reached: 'checked' }); export const close = () => null;\n");
  if (source) home.write('.baton/tickets.mjs', typeof source === 'string' ? source : WORKING_SOURCE);
  const sha = home.commit('placement fixture');
  await postBoard(sha, null, Boolean(source));
  return sha;
}

async function postBoard(sha: string, parent_sha: string | null, source: boolean): Promise<void> {
  const ids = ['T-1', 'T-2', 'T-3'];
  const atCheck = placed('built', [['build', 'built']], [['check', 'ready']]);
  const res = await syncCall('/v1/sync/board', {
    registry: [course(3, 3, { id: 'relay', course: relay as unknown as Record<string, unknown> })],
    sha, parent_sha, tickets: ids.map((id) => ticket(id, { course_id: 'relay', ...(source ? { version: sha } : {}) })), closed: [],
    ...(source ? { source: { kind: 'custom', versions: 'pinned', cli: '0.0.0-test' } } : {}),
    stations: Object.fromEntries(ids.map((id) => [id, atCheck])),
  });
  expect(res.status, await res.text()).toBe(200);
  if (parent_sha == null) for (const id of ids) await seedPosition(`docs:${id}`, atCheck);
}

async function setup(executor: Executor, log: (line: string) => void, source: boolean | string = false): Promise<Runner> {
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
    const courseCommit = await seedHome(true);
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
      '--workflow-commit', courseCommit,
      '--url', `http://127.0.0.1:${address.port}`, '--repository', 'docs', '--hostname', 'vm-a', '--session', 'placement-cli',
      '--executor', `pinned:${bundle}@sha256:${bundleDigest(bundle)}`, '--beat-every-ms', '100',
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
    let refusals = 0;
    const r = await setup({ ...builtin, source: 'pinned', async start(o) {
      if (o.brief.session_id.includes('-probe-')) probes++;
      if (check === 'start' && down) throw new Error('test executor start failure');
      return builtin.start(o);
    }, exec(h, argv, o) {
      if (down && check === 'authentication' && argv[2] === 'run') {
        return { result: Promise.resolve({ status: null, stdout: '', stderr: '', authStatus: refusals++ % 2 === 0 ? 401 : 403 }), kill() {}, write() {} };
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

  it.each([true, false])('requires an auth probe after a structured start refusal (hook: %s)', async (hook) => {
    const builtin = builtinExecutor();
    let down = true;
    let refusals = 0;
    let idleStarts = 0;
    let authProbes = 0;
    const r = await setup({ ...builtin, source: 'pinned', async start(o) {
      if (o.brief.kind === 'leg') {
        // Only a claimed leg start reaches the authenticated request.
        if (o.brief.session_id.includes('-probe-')) idleStarts++;
        else if (down) throw Object.assign(new Error('authentication refused'), { status: refusals++ === 0 ? 401 : 403 });
      }
      return builtin.start(o);
    }, ...(hook ? { async authenticationHealth() { authProbes++; return !down; } } : {}) }, () => {});

    expect(await r.runOnce()).toMatchObject({ end_reason: 'released:host-check' });
    expect(await r.runOnce()).toMatchObject({ end_reason: 'released:host-check' });
    expect(await r.runOnce()).toBeNull();
    await clock.set(T0 + 5_000);
    expect(await r.runOnce()).toBeNull();
    expect(await concurrency()).toBe(0);
    expect(await claims()).toEqual(Array(2).fill({ end_reason: 'released:host-check', failed_attempt: 0, station: 'built' }));
    expect(idleStarts).toBe(0);
    expect(authProbes).toBe(hook ? 1 : 0);

    down = false;
    await clock.set(T0 + 15_000);
    if (hook) {
      expect(await r.runOnce()).toMatchObject({ end_reason: 'suspended:checked' });
      expect(await concurrency()).toBe(2);
      expect(authProbes).toBe(2);
    } else {
      expect(await r.runOnce()).toBeNull();
      expect(await concurrency()).toBe(0);
    }
    expect(idleStarts).toBe(0);
  });

  it('probes a source start with its snapshot and a fresh scratch path, under home scope', async () => {
    const builtin = builtinExecutor();
    const starts: Parameters<Executor['start']>[0][] = [];
    let down = true;
    const r = await setup({ ...builtin, source: 'pinned', async start(o) {
      if (o.brief.kind === 'source') {
        starts.push(o);
        if (down || !o.brief.snapshot_sha || !o.brief.paths.some(existsSync) || !Array.isArray(o.brief.scope)) throw new Error('source start refused');
      }
      return builtin.start(o);
    } }, () => {}, true);
    expect(await r.runOnce()).toMatchObject({ end_reason: 'released:host-check' });
    expect(await r.runOnce()).toMatchObject({ end_reason: 'released:host-check' });
    expect(await r.runOnce()).toBeNull();
    down = false;
    await clock.set(T0 + 5_000);
    expect(await r.runOnce()).toMatchObject({ end_reason: 'suspended:checked' });
    expect(starts).toHaveLength(4);
    expect(starts[2]).toEqual({ brief: expect.objectContaining({ snapshot_sha: starts[1].brief.snapshot_sha, env: {}, scope: expect.any(Array), session_id: expect.stringContaining('-probe-') }) });
    expect(starts[2].brief.paths).not.toEqual(starts[1].brief.paths);
    expect(existsSync(starts[2].brief.paths[0])).toBe(false);
  });

  it('executes a source probe in the claim-time source environment only after the fixed snapshot is posted', async () => {
    const r = await setup(builtinExecutor(), () => {}, "throw new Error('broken source');\n");
    expect(await r.runOnce()).toMatchObject({ end_reason: 'released:host-check' });
    expect(await r.runOnce()).toMatchObject({ end_reason: 'released:host-check' });
    expect(await r.runOnce()).toBeNull();
    const home = new GitRepo('unused', { dir: join(dir, 'home') });
    const parent = home.sha();
    home.write('.baton/tickets.mjs', `
      if (!process.env.BATON_PARENT || !process.env.BATON_STATE || process.env.BATON_SOCKET) {
        throw new Error('source session needs the leg environment, without a claim channel');
      }
      ${WORKING_SOURCE}
    `);
    const fixed = home.commit('fix source');
    await clock.set(T0 + 5_000);
    expect(await r.runOnce()).toBeNull();
    expect(await claims()).toHaveLength(2);
    await postBoard(fixed, parent, true);
    await clock.set(T0 + 15_000);
    expect(await r.runOnce()).toMatchObject({ end_reason: 'suspended:checked' });
  });

  it('retries a rejected wrapper probe stop before allocating or resuming', async () => {
    const builtin = builtinExecutor();
    const events: string[] = [];
    let wrapperDown = true;
    let stopDown = true;
    const r = await setup({ ...builtin, source: 'pinned', async start(o) {
      if (o.brief.session_id.includes('-probe-')) events.push(`start ${o.brief.session_id}`);
      return builtin.start(o);
    }, exec(h, argv, o) {
      if (wrapperDown && ['run', 'health'].includes(argv[2])) return { result: Promise.resolve({ status: 1, stdout: '', stderr: '' }), kill() {}, write() {} };
      return builtin.exec(h, argv, o);
    }, async stop(h, reason) {
      if (h.session_id.includes('-probe-')) {
        events.push(`stop ${h.session_id}`);
        if (stopDown) throw new Error('stop unavailable');
      }
      return builtin.stop(h, reason);
    } }, () => {});
    expect(await r.runOnce()).toMatchObject({ end_reason: 'released:host-check' });
    expect(await r.runOnce()).toMatchObject({ end_reason: 'released:host-check' });
    expect(await r.runOnce()).toBeNull();
    wrapperDown = false;
    await clock.set(T0 + 5_000);
    expect(await r.runOnce()).toBeNull();
    await clock.set(T0 + 15_000);
    expect(await r.runOnce()).toBeNull();
    expect(await claims()).toHaveLength(2);
    stopDown = false;
    await clock.set(T0 + 35_000);
    expect(await r.runOnce()).toMatchObject({ end_reason: 'suspended:checked' });
    const first = events[0].slice('start '.length);
    expect(events).toHaveLength(6);
    expect(events.slice(1, 4)).toEqual(Array(3).fill(`stop ${first}`));
    expect(events[4]).not.toBe(events[0]);
  });

  it('runs two legs on one pinned executor across local gateway key rotation', async () => {
    const keyFile = join(dir, 'gateway.key');
    const bundle = join(dir, 'bundle');
    mkdirSync(bundle);
    writeFileSync(keyFile, 'fixture-first-key');
    let rotated = false;
    const statuses: number[] = [];
    const gateway = createServer((req, res) => {
      const current = rotated ? 'fixture-second-key' : 'fixture-first-key';
      const status = req.headers.authorization === `Bearer ${current}` ? 204 : 401;
      if (status === 401) writeFileSync(keyFile, current);
      statuses.push(status);
      res.writeHead(status).end();
    });
    gateway.listen(0, '127.0.0.1');
    try {
      await once(gateway, 'listening');
      const address = gateway.address();
      if (!address || typeof address === 'string') throw new Error('missing fixture gateway address');
      writeFileSync(join(bundle, 'executor.mjs'), `export function createExecutor(host) {
        return { api: 1, async start({ brief }) {
          if (brief.kind === 'leg') await host.withKeyFile(${JSON.stringify(keyFile)}, (key) =>
            fetch('http://127.0.0.1:${address.port}', { headers: { authorization: 'Bearer ' + key } }));
          return { session_id: brief.session_id };
        }, exec() { throw new Error('fixture delegates wrapper execution'); },
        async stop() {}, async end() { return { status: 'ended', result: null }; } };
      }`);
      // The fixture uses the runner's regular wrapper calls, after gateway authentication at start.
      const builtin = builtinExecutor();
      const lines: string[] = [];
      const ex = await loadExecutor(`pinned:${bundle}@sha256:${bundleDigest(bundle)}`, { wrapper: LEG_PROCESS, node: process.execPath, log: (line) => lines.push(line) });
      const r = await setup({ ...ex, async start(o) {
        await ex.start(o);
        return builtin.start(o);
      }, exec: builtin.exec, stop: builtin.stop }, (line) => lines.push(line));
      expect(await r.runOnce()).toMatchObject({ end_reason: 'suspended:checked' });
      rotated = true;
      expect(await r.runOnce()).toMatchObject({ end_reason: 'suspended:checked' });
      expect(statuses).toEqual([204, 401, 204]);
      expect(lines.filter((line) => line.includes('re-reading'))).toHaveLength(1);
      expect(lines.join('\n')).not.toMatch(/fixture-(first|second)-key/);
    } finally { await new Promise<void>((resolve) => gateway.close(() => resolve())); }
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
