// S-BTN-472 a runner leaves when nothing is claimable (BATON_SPEC §8.3 R-BTN-72; B-718).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseRunArgs } from '../../src/runner/main';
import { BatonRefusal, type BatonApi } from '../../src/runner/api';
import type { Runner, RunnerOptions } from '../../src/runner/runner';
import { builtinExecutor } from '../../src/runner/executor';
import { LocalQueue } from '../../src/runner/queue';
import { GitRepo } from '../lib/gitRepo';
import { runnerClock, testRunner, until } from '../lib/runnerRig';
import { course, cutover, placed, rows, setClock, syncCall, ticket } from '../helpers';
import relay from '../fixtures/courses/relay/course.json';

const T0 = Date.parse('2026-12-27T12:00:00Z');
const S = 1000;
let dir: string;
let lines: string[];
const runners: Runner[] = [];
const works: Promise<number>[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'baton-472-'));
  lines = [];
});
afterEach(async () => {
  for (const r of runners.splice(0)) r.stop();
  await Promise.allSettled(works.splice(0));
  rmSync(dir, { recursive: true, force: true });
});

const refused = (code = 'no-eligible-ticket') => new BatonRefusal(code, undefined, 'none', 409);
const left = () => lines.filter((l) => l.includes('draining (nothing to claim'));

/** A runner against a scripted Baton, on a clock the test moves. */
function idleRunner(answer: (n: number) => unknown, options: Partial<RunnerOptions> = {},
  prepare: (runner: Runner) => void = () => {}) {
  const clock = { at: T0 };
  const seen = { claims: 0, at: [] as number[] };
  const api = {
    setSecret: () => {},
    heartbeat: async () => ({ runner_id: 1, incarnation: 1, messages: [] }),
    claim: async () => {
      seen.at.push(clock.at - T0);
      return answer(++seen.claims);
    },
  } as unknown as BatonApi;
  const runner = testRunner({ api, home: dir, session: 'idle', courses: [{ course: 'create-pr', version: 1 }],
    stateFile: join(dir, 's.json'), beatEvery: 120 * S, exitWhenIdleSeconds: 60, now: () => clock.at, log: (l) => lines.push(l), ...options });
  runners.push(runner);
  prepare(runner);
  const work = runner.work();
  works.push(work);
  let code: number | undefined;
  void work.then((c) => { code = c; }, () => {});
  return { runner, clock, seen, work, code: () => code, asked: (n: number) => until(() => seen.claims, (c) => c >= n, `claim request ${n}`) };
}

/** Long enough for the idle wait's own 50 ms poll to act on the clock it now reads. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

describe('S-BTN-472 a runner leaves when nothing is claimable', () => {
  it('stays until the limit, asks once more, then exits 0 and says for how long it was idle', async () => {
    const t = idleRunner(() => { throw refused(); });
    await t.asked(1);
    t.clock.at = T0 + 59 * S;
    await settle();
    expect(t.seen.claims).toBe(1);
    expect(t.code()).toBeUndefined();
    t.clock.at = T0 + 60 * S; // half a beat: the limit, not the beat, ends the wait
    expect(await t.work).toBe(0);
    expect(t.seen.at).toEqual([0, 60 * S]);
    expect(left()).toEqual([expect.stringContaining('nothing to claim for 60s, the limit is 60s')]);
  });

  it.each(['not-eligible', 'no-eligible-ticket', 'runner-backing-off', 'frozen', 'not-cut-over'])('0 leaves at the first answer that nothing is claimable (%s)', async (code) => {
    const t = idleRunner(() => { throw refused(code); }, { exitWhenIdleSeconds: 0 });
    expect(await t.work).toBe(0);
    expect(t.seen.claims).toBe(1);
  });

  it('without the flag it keeps asking', async () => {
    const t = idleRunner(() => { throw refused(); }, { exitWhenIdleSeconds: undefined });
    for (let n = 1; n <= 3; n++) {
      await t.asked(n);
      t.clock.at += 86_400 * S;
    }
    await t.asked(4);
    expect(t.code()).toBeUndefined();
  });

  it.each([
    ['an unreachable Baton', () => { throw new Error('fetch failed'); }],
    ['a Baton that cannot serve', () => { throw new BatonRefusal('unavailable', undefined, 'down', 503); }],
  ])('%s is not idleness, and starts the time again', async (_name, fail) => {
    const t = idleRunner((n) => { if (n === 2) return fail(); throw refused(); });
    await t.asked(1);
    t.clock.at = T0 + 60 * S;
    await t.asked(2); // the last question goes unanswered
    await until(() => lines.some((l) => l.includes('the loop failed')));
    t.clock.at = T0 + 180 * S;
    await t.asked(3);
    await settle();
    expect(t.code()).toBeUndefined();
    t.clock.at = T0 + 240 * S;
    expect(await t.work).toBe(0);
    expect(t.seen.at).toEqual([0, 60 * S, 180 * S, 240 * S]);
  });

  it('never leaves on failed requests alone', async () => {
    const t = idleRunner(() => { throw new Error('fetch failed'); }, { exitWhenIdleSeconds: 0 });
    for (let n = 1; n <= 3; n++) {
      await t.asked(n);
      t.clock.at += 120 * S;
    }
    await t.asked(4);
    expect(t.code()).toBeUndefined();
  });

  it('paused placement asks nothing, and starts the time again', async () => {
    let ready = true;
    const executor = { ...builtinExecutor(), placementHealth: async () => ({ ready, freeSlots: ready ? 1 : 0 }) };
    const t = idleRunner(() => { throw refused(); }, { executor });
    await t.asked(1);
    ready = false;
    t.clock.at = T0 + 60 * S;
    await until(() => lines.some((l) => l.includes('not taking claims')));
    await settle();
    expect(t.seen.claims).toBe(1);
    expect(t.code()).toBeUndefined();
    ready = true;
    t.clock.at = T0 + 1000 * S;
    await t.asked(2);
    await settle();
    expect(t.code()).toBeUndefined(); // the time runs from this answer, not the first
    t.clock.at = T0 + 1060 * S;
    expect(await t.work).toBe(0);
  });

  it('stays while Baton has not acknowledged a claim\'s end', async () => {
    const t = idleRunner(() => { throw refused(); }, { exitWhenIdleSeconds: 0, beatEvery: 1 * S });
    const { pendingEnds } = (t.runner as unknown as { sidecar: { pendingEnds: Map<number, unknown> } }).sidecar;
    pendingEnds.set(7, {});
    for (let n = 1; n <= 3; n++) {
      await t.asked(n);
      t.clock.at += 1 * S;
    }
    expect(t.code()).toBeUndefined();
    pendingEnds.delete(7);
    t.clock.at += 1 * S;
    expect(await t.work).toBe(0);
  });

  it('a local order waiting out a runner backoff keeps the runner, and a dropped one is not an answer that nothing is claimable', async () => {
    const queue = new LocalQueue(join(dir, 'queue.json'));
    queue.add('docs:T-9', null, 'tester@host', T0);
    const t = idleRunner((n) => { throw refused(n === 1 ? 'runner-backing-off' : 'no-eligible-ticket'); }, { exitWhenIdleSeconds: 0, queue });
    await t.asked(1);
    await settle();
    expect(queue.read().orders).toHaveLength(1);
    expect(t.code()).toBeUndefined();
    t.clock.at += 120 * S;
    await t.asked(2);
    await settle();
    expect(queue.read().orders).toEqual([]);
    expect(t.code()).toBeUndefined();
    t.clock.at += 120 * S;
    expect(await t.work).toBe(0);
    expect(t.seen.claims).toBe(3);
  });

  it('an answer to a request made while a claim was running does not end the run after it', async () => {
    let answerLate!: () => void;
    const late = new Promise<void>((resolve) => { answerLate = resolve; });
    let endClaim!: () => void;
    const t = idleRunner((n) => {
      if (n === 1) return { claim_id: 1, ticket_id: 'docs:T-1', nonce: 'n' };
      if (n === 2) return late.then(() => { throw refused(); });
      throw refused();
    }, { exitWhenIdleSeconds: 0, concurrency: 2 }, (runner) => {
      const inner = runner as unknown as { slots: Set<unknown>; runInSlot(claim: unknown, slot: unknown): Promise<unknown> };
      inner.runInSlot = (_claim, slot) => new Promise((resolve) => {
        endClaim = () => { inner.slots.delete(slot); resolve({}); };
      });
    });
    await t.asked(2); // asked for a second claim while the first runs
    endClaim();
    await settle();
    answerLate(); // the refusal arrives with nothing held any more
    await settle();
    t.clock.at += 120 * S;
    expect(await t.work).toBe(0);
    expect(t.seen.claims).toBe(3);
  });

  it('--until still applies, whichever comes first', async () => {
    const t = idleRunner(() => { throw refused(); }, { bounds: { until: T0 + 30 * S } });
    await t.asked(1);
    t.clock.at = T0 + 30 * S;
    expect(await t.work).toBe(0);
    expect(t.seen.claims).toBe(1);
    expect(left()).toEqual([]);
  });

  it('reads the flag as whole seconds from 0 to 86400', () => {
    expect(parseRunArgs([], {}).exitWhenIdleSeconds).toBeUndefined();
    for (const n of ['0', '600', '86400']) expect(parseRunArgs(['--exit-when-idle-s', n], {}).exitWhenIdleSeconds).toBe(Number(n));
    for (const n of ['', '-1', '1.5', '86401', '1e3', 'ten']) {
      expect(() => parseRunArgs(['--exit-when-idle-s', n], {})).toThrow('--exit-when-idle-s: an integer from 0 to 86400');
    }
  });
});

describe('S-BTN-472 against Baton', () => {
  const leg = (run: string) => `import { existsSync, writeFileSync } from 'node:fs';
export async function run() {
${run}
}
export async function close() { return null; }
export async function handoff() { return null; }
`;

  it.each([1, 2])('works what a request inside the limit grants, stays while it runs, then leaves (concurrency %i)', async (concurrency) => {
    await setClock(T0);
    await cutover();
    const home = new GitRepo('baton-472-home-');
    const started = join(dir, 'started');
    const finish = join(dir, 'finish');
    try {
      home.write('.baton/courses/relay/course.json', `${JSON.stringify(relay)}\n`);
      home.write('.baton/baton.json', JSON.stringify({ course: 'relay', skills_version: 3 }));
      home.write('.baton/courses/relay/legs/build.mjs', leg(`  writeFileSync(${JSON.stringify(started)}, '');
  while (!existsSync(${JSON.stringify(finish)})) await new Promise((r) => setTimeout(r, 20));
  return { reached: 'built', next: 'check' };`));
      home.write('.baton/courses/relay/legs/check.mjs', leg(`  return { reached: 'checked', next: 'merge' };`));
      home.write('.baton/courses/relay/legs/merge.mjs', leg(`  return { reached: 'merged' };`));
      let parent: string | null = null;
      const post = async (ready: boolean) => {
        const sha = home.commit();
        home.git('update-ref', 'refs/baton/docs/default', sha);
        const res = await syncCall('/v1/sync/board', {
          registry: [course(3, 3, { id: 'relay', course: relay as unknown as Record<string, unknown> })], sha, parent_sha: parent, closed: [],
          tickets: ready ? [ticket('T-1', { course_id: 'relay' })] : [], stations: ready ? { 'T-1': placed('filed', [], [['build', 'ready']]) } : {},
        });
        if (res.status !== 200) throw new Error(`board post: ${res.status} ${await res.text()}`);
        parent = sha;
      };
      await post(false);

      const clock = runnerClock(T0);
      const runner = testRunner({ home: home.dir, session: 'idle-472', courses: [{ course: 'relay', version: 3 }],
        stateFile: join(dir, 'state.json'), clonesDir: join(dir, 'clones'), beatEvery: 40 * S, concurrency, exitWhenIdleSeconds: 60,
        now: clock.now, log: (l) => lines.push(l) });
      runners.push(runner);
      const work = runner.work();
      works.push(work);
      let ended = false;
      void work.finally(() => { ended = true; });

      await until(() => lines.some((l) => l.includes('baton: idle — ')), Boolean, 'the first refusal');
      await post(true);
      await clock.set(T0 + 40 * S);
      await until(() => existsSync(started), Boolean, 'the build leg');
      await clock.set(T0 + 300 * S); // far past the limit, with the claim in flight
      await settle();
      expect(ended).toBe(false);
      expect(left()).toEqual([]);

      writeFileSync(finish, '');
      await until(() => rows<{ end_reason: string | null }>('SELECT end_reason FROM claims'), (r) => r[0]?.end_reason != null, 'the claim to end');
      await settle();
      expect(ended).toBe(false); // the period starts after the claim
      for (let at = T0 + 340 * S; !ended && at <= T0 + 600 * S; at += 20 * S) {
        await clock.set(at);
        await settle();
      }
      expect(ended).toBe(true);
      expect(await work).toBe(0);
      expect(await rows('SELECT end_reason FROM claims')).toEqual([{ end_reason: 'done' }]);
      expect(left()).toHaveLength(1);
    } finally {
      writeFileSync(finish, '');
      for (const r of runners.splice(0)) r.stop();
      await Promise.allSettled(works.splice(0));
      home.dispose();
    }
  });
});
