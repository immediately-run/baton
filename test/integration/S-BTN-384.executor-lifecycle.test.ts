// S-BTN-384 (R-BTN-107, R-BTN-122): real runner and API 2 fake executor.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtinExecutor, type Executor, type StartOptions } from '../../src/runner/executor';
import { callChannel } from '../../src/runner/channel';
import type { Runner } from '../../src/runner/runner';
import { GitRepo } from '../lib/gitRepo';
import { runnerClock, testRunner } from '../lib/runnerRig';
import { signed } from '../lib/fleet';
import { makeKey, type TestKey } from '../lib/sshKeys';
import { course, cutover, keyCall, placed, rows, setAdminKeys, seedPosition, syncCall, ticket } from '../helpers';
import relay from '../fixtures/courses/relay/course.json';

const T0 = Date.parse('2026-11-25T12:00:00Z');
const clock = runnerClock(T0);
let dir: string;
let owner: TestKey;
let runner: Runner | undefined;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'baton-lifecycle-'));
  await clock.set(T0);
  const admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'docs-owner');
  await setAdminKeys(admin);
  await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] });
  await cutover();
});

afterEach(() => {
  runner?.stop();
  runner = undefined;
  rmSync(dir, { recursive: true, force: true });
});

const claims = () => rows<{ end_reason: string; failed_attempt: number }>('SELECT end_reason, failed_attempt FROM claims ORDER BY id');
const read = async (tail: string) => (await signed(owner, `/v1/repositories/docs/tickets/T-1/${tail}`, { method: 'GET' })).json;

async function setup(executor: Executor) {
  const home = new GitRepo('baton-lifecycle-home-', { dir: join(dir, 'home') });
  home.git('remote', 'add', 'origin', home.dir);
  home.write('.baton/baton.json', JSON.stringify({ course: 'relay', skills_version: 3 }));
  home.write('.baton/courses/relay/course.json', JSON.stringify(relay));
  home.write('.baton/courses/relay/legs/check.mjs', "export const run = () => ({ suspend: true, reached: 'checked' }); export const close = () => null;\n");
  const sha = home.commit('lifecycle fixture');
  await postBoard(sha);
  await seedPosition('docs:T-1', placed('built', [['build', 'built']], [['check', 'ready']]));
  runner = testRunner({ home: join(dir, 'home'), session: 'lifecycle', courses: [{ course: 'relay', version: 3 }],
    stateFile: join(dir, 'state.json'), executor, beatEvery: 60_000, now: clock.now });
  return { runner, sha };
}

async function postBoard(sha: string) {
  const res = await syncCall('/v1/sync/board', {
    registry: [course(3, 3, { id: 'relay', course: relay as unknown as Record<string, unknown> })],
    sha, parent_sha: null, tickets: [ticket('T-1', { course_id: 'relay' })], closed: [],
    stations: { 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) },
  });
  expect(res.status, await res.text()).toBe(200);
}

function placedEvent(o: StartOptions) {
  expect(o.onEvent).toBeTypeOf('function');
  o.onEvent?.({ kind: 'placing', at: clock.now() });
  o.onEvent?.({ kind: 'placed', at: clock.now(), step: 'gateway' });
}

describe('S-BTN-384 executor lifecycle', () => {
  it('pauses at a pre-ready failure until a code-free ready probe; charges the second end on the same leg', async () => {
    const local = builtinExecutor();
    let probes = 0;
    let stopped = 0;
    const { runner: r, sha } = await setup({ ...local, api: 2, source: 'pinned',
      async placementHealth() { return { ready: true }; },
      async start(o) {
        placedEvent(o);
        if (o.brief.session_id.includes('-probe-')) {
          expect(o.brief.env).toEqual({});
          probes++;
          if (probes === 2) o.onEvent?.({ kind: 'ready', at: clock.now() });
          return local.start(o);
        }
        throw new Error('placement failed'); // The text must not override `placed`.
      },
      exec() { throw new Error('must not exec in a probe or before ready'); },
      async stop(h, reason) {
        if (h.session_id.includes('-probe-')) stopped++;
        await local.stop(h, reason);
      },
    });
    expect(await r.runOnce()).toMatchObject({ end_reason: 'released:host-setup' });
    expect(await claims()).toEqual([{ end_reason: 'released:host-setup', failed_attempt: 0 }]);
    expect(await read('history')).toMatchObject({ rows: expect.arrayContaining([
      expect.objectContaining({ kind: 'leg-abandoned', detail: { end_reason: 'released:host-setup', end_detail: 'placed (gateway)' } }),
    ]) });
    expect(await r.runOnce()).toBeNull();
    await clock.set(T0 + 5_000);
    expect(await r.runOnce()).toBeNull();
    expect(await claims()).toHaveLength(1);
    expect(probes).toBe(1);
    expect(stopped).toBe(1);
    await postBoard(sha);
    await clock.set(T0 + 15_000);
    expect(await r.runOnce()).toMatchObject({ end_reason: 'released:cannot-finish:transient' });
    expect((await claims())[1]).toEqual({ end_reason: 'released:cannot-finish:transient', failed_attempt: 1 });
    expect(probes).toBe(2);
    expect(stopped).toBe(2);
  });

  it.each([true, false])('recovers a pre-placement failure with placementHealth=%s', async (hasHook) => {
    const local = builtinExecutor();
    let healthy = true;
    let refused = false;
    let probes = 0;
    let stopped = 0;
    let starts = 0;
    const { runner: r, sha } = await setup({ ...local, api: 2, source: 'pinned',
      ...(hasHook ? { async placementHealth() { return { ready: healthy }; } } : {}),
      async start(o) {
        o.onEvent?.({ kind: 'placing', at: clock.now(), step: 'capacity' });
        if (o.brief.session_id.includes('-probe-')) {
          probes++;
          expect(o.brief.env).toEqual({});
          if (!healthy) throw new Error('probe still unavailable');
        } else {
          starts++;
          if (!refused) {
            refused = true;
            healthy = false;
            throw new Error('unavailable'); // No legacy placement error text.
          }
        }
        o.onEvent?.({ kind: 'placed', at: clock.now() });
        o.onEvent?.({ kind: 'ready', at: clock.now() });
        return local.start(o);
      },
      async stop(h, reason) {
        if (h.session_id.includes('-probe-')) stopped++;
        await local.stop(h, reason);
      },
    });
    expect(await r.runOnce()).toMatchObject({ end_reason: 'released:host-placement' });
    expect(await claims()).toEqual([{ end_reason: 'released:host-placement', failed_attempt: 0 }]);
    await clock.set(T0 + 5_000);
    expect(await r.runOnce()).toBeNull();
    expect(starts).toBe(1);
    expect(probes).toBe(hasHook ? 0 : 1);
    healthy = true;
    await postBoard(sha);
    await clock.set(T0 + 15_000);
    expect(await r.runOnce()).toMatchObject({ end_reason: 'suspended:checked' });
    expect(starts).toBe(2);
    expect(probes).toBe(hasHook ? 0 : 2);
    expect(stopped).toBe(hasHook ? 0 : 1);
  });

  it.each(['end-lost', 'close-start', 'close-start-lost', 'close-lost'] as const)('reports host setup failure at %s after a posted result', async (failure) => {
    const local = builtinExecutor();
    let observe: StartOptions['onEvent'];
    let channel: string | null | undefined;
    let starts = 0;
    let ends = 0;
    let killed = 0;
    const stopped: string[] = [];
    let replacement: string | undefined;
    let returnReplacement!: () => void;
    const replacementGate = new Promise<void>((resolve) => { returnReplacement = resolve; });
    const loseSession = () => observe?.({ kind: 'lost', at: clock.now(), step: 'transport', reason: 'node disappeared' });
    const { runner: r } = await setup({ ...local, api: 2, source: 'pinned',
      async start(o) {
        starts++;
        placedEvent(o);
        observe = o.onEvent;
        channel = o.channel;
        if (starts > 1 && failure === 'close-start') throw new Error('replacement unavailable');
        observe?.({ kind: 'ready', at: clock.now() });
        if (starts > 1 && failure === 'close-start-lost') {
          replacement = o.brief.session_id;
          await Promise.resolve();
          loseSession();
          await replacementGate;
        }
        return local.start(o);
      },
      exec(_handle, argv) {
        if (argv[2] === 'close') {
          expect(failure).toBe('close-lost');
          loseSession();
          return { result: new Promise(() => {}), kill() { killed++; }, write() {} };
        }
        expect(argv[2]).toBe('run');
        const result = callChannel(channel!, { op: 'done', result: { suspend: true, reached: 'checked' } }).then((reply) => {
          expect(reply.ok).toBe(true);
          return new Promise<never>(() => {});
        });
        return { result, kill() { killed++; }, write() {} };
      },
      async end(handle) {
        ends++;
        if (failure === 'end-lost') {
          // The loss arrives while end is still outstanding, not as its rejection.
          await Promise.resolve();
          loseSession();
          return new Promise(() => {});
        }
        return local.end(handle);
      },
      async stop(h, reason) {
        await local.stop(h, reason);
        stopped.push(h.session_id);
      },
    });
    let concluded = false;
    const outcome = r.runOnce().finally(() => { concluded = true; });
    try {
      if (failure === 'close-start-lost') await vi.waitFor(() => expect(concluded).toBe(true), { timeout: 10_000 });
      expect(await outcome).toMatchObject({ end_reason: 'released:host-setup' });
      expect(ends).toBe(1);
      expect(starts).toBe(failure === 'end-lost' ? 1 : 2);
      expect(killed).toBe(failure === 'end-lost' || failure === 'close-lost' ? 1 : 0);
      expect(stopped).toHaveLength(failure === 'close-lost' ? 2 : 1);
    } finally {
      returnReplacement();
      await outcome;
    }
    // The claim is already released. A handle arriving now must never run close.
    if (failure === 'close-start-lost') await vi.waitFor(() => expect(stopped.slice(1)).toEqual([replacement]));
    expect(await claims()).toEqual([{ end_reason: 'released:host-setup', failed_attempt: 0 }]);
    expect(await read('history')).toMatchObject({ rows: expect.arrayContaining([
      expect.objectContaining({ kind: 'leg-abandoned', ready_at: T0, detail: expect.objectContaining({
        end_detail: failure === 'close-start' ? 'placed (gateway)' : 'lost (transport): node disappeared',
      }) }),
    ]) });
  });

  it.each(['start', 'exec', 'lost', 'close-lost'] as const)('uses ready for a %s failure and exposes its timestamp in both reads', async (failure) => {
    let observe: StartOptions['onEvent'];
    const local = builtinExecutor();
    const ready_at = T0 + 123;
    const { runner: r } = await setup({ ...local, api: 2, source: 'pinned',
      async start(o) {
        placedEvent(o);
        observe = o.onEvent;
        await clock.set(ready_at);
        observe?.({ kind: 'ready', at: ready_at });
        observe?.({ kind: 'placing', at: ready_at }); // Cannot regress after readiness.
        if (failure === 'start') throw new Error('placement failed');
        return local.start(o);
      },
      exec(handle, argv, o) {
        if (failure === 'exec') return { result: Promise.reject(new Error('wrapper failed')), kill() {}, write() {} };
        if (failure === 'close-lost' && argv[2] !== 'close') return local.exec(handle, argv, o);
        observe?.({ kind: 'lost', at: clock.now(), step: 'transport', reason: 'node disappeared' });
        return { result: new Promise(() => {}), kill() {}, write() {} };
      },
    });
    const lost = failure === 'lost' || failure === 'close-lost';
    const end_reason = lost ? 'released:host-setup' : 'released:cannot-finish:transient';
    expect(await r.runOnce()).toMatchObject({ end_reason });
    expect(await claims()).toEqual([{ end_reason, failed_attempt: lost ? 0 : 1 }]);
    expect(await read('history')).toMatchObject({ rows: expect.arrayContaining([
      expect.objectContaining({ kind: 'leg-abandoned', ready_at, detail: expect.objectContaining({ end_reason,
        ...(lost ? { end_detail: 'lost (transport): node disappeared' } : {}),
      }) }),
    ]) });
    expect(await read('legs/check/runs')).toMatchObject({ runs: [{ ready_at, end: end_reason }] });
  });
});
