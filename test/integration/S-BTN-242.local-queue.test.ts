// S-BTN-242 a runner's local queue (BATON_SPEC §15 S-BTN-242, §8.3 R-BTN-202; B-248). Must hold:
import { runnerApi, testRunner, until } from '../lib/runnerRig';
import { GitRepo } from '../lib/gitRepo';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Runner, type RunnerOptions } from '../../src/runner/runner';
import { LocalQueue, queueMain, queuePath } from '../../src/runner/queue';
import { checkAdvance, checkEnd } from '../../src/core/validate';
import { call as hostCall } from '#host';
import { course, cutover, placed, rows, seedPosition, setClock, syncCall, ticket } from '../helpers';
import relay from '../fixtures/courses/relay/course.json';

const T0 = Date.parse('2026-11-19T12:00:00Z');

/** A leg script whose run is the body given; `close` commits a record (the evidence) — reading
 *  `ctx.claim?.nonce`, null when the leg ran under a local order. */
function legFile(run: string): string {
  return `import { appendFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const at = (ctx, name) => [ctx.checkout, '.baton', name].join('/');
const ev = (ctx, line) => appendFileSync(at(ctx, 'evidence.jsonl'), line + '\\n');
const git = (ctx, ...a) => execFileSync('git', ['-C', ctx.checkout, ...a], { encoding: 'utf8' }).trim();
export async function run(ctx) {
  if (ctx.local_order) writeFileSync(at(ctx, 'offline-context.json'), JSON.stringify({ ...ctx, signal: ctx.signal instanceof AbortSignal, raise: typeof ctx.raise === 'function' }));
  ev(ctx, 'run ' + ctx.leg + ' station=' + (ctx.claim?.station ?? '?') + ' claim=' + (ctx.claim?.nonce ?? 'none') + ' order=' + (ctx.local_order?.by ?? 'none'));
${run}
}
export async function close(ctx, result) {
  appendFileSync(at(ctx, 'closes.jsonl'), JSON.stringify({ leg: ctx.leg, claim: ctx.claim?.nonce ?? null }) + '\\n');
  git(ctx, 'add', '.baton/closes.jsonl');
  git(ctx, '-c', 'user.name=Baton fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '--no-gpg-sign', '-q', '-m', 'baton:close ' + ctx.leg);
  ev(ctx, 'close ' + ctx.leg);
  return git(ctx, 'rev-parse', 'HEAD');
}
export async function handoff(ctx) {
  ev(ctx, 'handoff ' + ctx.leg);
  return 'https://example.test/handoff/' + ctx.leg;
}
`;
}

class QueuedRelay extends GitRepo {
  head: string | null = null;
  constructor() {
    super('baton-242-');
    this.write('.baton/courses/relay/course.json', `${JSON.stringify(relay, null, 2)}\n`);
    this.write('.baton/baton.json', `${JSON.stringify({ course: 'relay', skills_version: 3 }, null, 2)}\n`);
  }

  leg(name: string, run: string): void {
    this.write(`.baton/courses/relay/legs/${name}.mjs`, legFile(run));
  }

  commit(): string {
    return super.commit('legs', ['.baton']);
  }
  async post(stations: Record<string, unknown>, tickets: unknown[] = [ticket('T-1', { course_id: 'relay' })]): Promise<void> {
    const sha = this.sha();
    this.git('update-ref', 'refs/baton/docs/default', sha);
    const res = await syncCall('/v1/sync/board', {
      registry: [course(3, 3, { id: 'relay', course: relay as unknown as Record<string, unknown> })],
      sha, parent_sha: this.head, tickets, closed: [], stations,
    });
    if (res.status !== 200) throw new Error(`board post: ${res.status} ${await res.text()}`);
    this.head = sha;
  }
  evidence(): string[] {
    const f = join(this.dir, '.baton', 'evidence.jsonl');
    return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : [];
  }
}

let home: QueuedRelay;
let scratch: string;
let queue: LocalQueue;
let n = 0;
/** Whether this test's Baton answers: while down, every call is answered 500 — the 2026-11-19
 *  outage's shape (a Durable Object over its daily write quota). */
let down = false;
let backingOff = false;
const lines: string[] = [];
const runners: Runner[] = [];

function makeRunner(bounds?: { legs: string[] }, options?: Partial<RunnerOptions>): Runner {
  const api = runnerApi({ transport: (req) => down
      ? Promise.resolve(new Response(JSON.stringify({ code: 'internal', message: 'internal error' }), { status: 500, headers: { 'Content-Type': 'application/json' } }))
      : backingOff && new URL(req.url).pathname === '/v1/runner/claim'
        ? Promise.resolve(Response.json({ code: 'runner-backing-off', message: 'runner admission paused', until: T0 + 300_000 }, { status: 409 }))
        : hostCall(req) });
  const runner = testRunner({
    api, home: home.dir, session: `runner-242-${++n}`, courses: [{ course: 'relay', version: 3 }],
    stateFile: join(scratch, `state-${n}.json`), beatEvery: 40,
    // The runner's own wall clock: its idle wait counts beats on it.
    now: () => Date.now(), log: (l) => lines.push(l), queue, bounds, ...options,
  });
  runners.push(runner);
  return runner;
}

const legs = () => {
  home.leg('build', `return { reached: 'built', next: 'check' };`);
  home.leg('check', `return { reached: 'checked', next: 'merge' };`);
  home.leg('merge', `return { reached: 'merged' };`);
  home.commit();
};

beforeEach(async () => {
  await setClock(T0);
  home = new QueuedRelay();
  scratch = mkdtempSync(join(tmpdir(), 'baton-242-'));
  queue = new LocalQueue(queuePath(scratch, home.dir));
  down = false;
  backingOff = false;
  lines.length = 0;
  await cutover();
});

afterEach(async () => {
  for (const r of runners.splice(0)) r.stop();
  home.dispose();
  rmSync(scratch, { recursive: true, force: true });
});

describe('S-BTN-242 a runner\'s local queue', () => {
  it('S-BTN-423: a failed restart beat leaves a saved home checkout reserved from offline work', async () => {
    legs();
    queue.setControlRequired(false);
    queue.add('docs:T-2', 'build', 'tester@host', T0);
    const stateFile = join(scratch, 'restart.json');
    const session = 'restart-242';
    const first = makeRunner(undefined, { stateFile, session });
    await first.tick();
    first.stop();
    const state = JSON.parse(readFileSync(stateFile, 'utf8'));
    const saved = { id: 1, ticket_id: 'docs:T-1', nonce: 'saved', checkout: home.dir, handle: { session_id: 'saved-session' } };
    writeFileSync(stateFile, JSON.stringify({ ...state, claims: [saved] }));

    down = true;
    const restarted = makeRunner(undefined, { stateFile, session });
    const working = restarted.work();
    try {
      await until(() => lines.filter((line) => line.includes('the loop failed')).length >= 2);
      expect(home.evidence()).toEqual([]);
      expect(queue.read().orders).toMatchObject([{ ticket_id: 'docs:T-2' }]);
      expect(JSON.parse(readFileSync(stateFile, 'utf8')).claims).toEqual([saved]);
    } finally {
      restarted.stop();
      await working;
    }
  });

  it.each([false, true])('keeps a queued entry through runner backoff (offline result: %s)', async (worked) => {
    legs();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    if (worked) queue.update((q) => { q.worked = [{ ticket_id: 'docs:T-1', leg: 'build', at: 'filed', result: { reached: 'built', next: 'check' }, closed: null, by: 'tester@host', ran_at: '2026-11-19T11:00:00.000Z' }]; });
    else queue.add('docs:T-1', null, 'tester@host', T0);
    const queued = queue.read();
    backingOff = true;
    expect(await makeRunner().runOnce()).toBeNull();
    expect(queue.read()).toEqual(queued);
    expect(home.evidence()).toEqual([]);
    backingOff = false;
    expect(await makeRunner().runOnce()).toMatchObject({ ticket: 'docs:T-1', end_reason: 'done' });
    expect(queue.read()).toMatchObject({ orders: [], worked: [] });
    expect(home.evidence().some((l) => l.startsWith('run build '))).toBe(!worked);
  }, 60_000);

  it('Baton offers another leg on recovery: that leg runs, and nothing of the offline one is reported', async () => {
    legs();
    // Meanwhile another runner took the ticket on to built: Baton offers check, not build.
    const atCheck = placed('built', [['build', 'built']], [['check', 'ready']]);
    await home.post({ 'T-1': atCheck });
    await seedPosition('docs:T-1', atCheck);
    queue.update((q) => { q.worked = [{ ticket_id: 'docs:T-1', leg: 'build', at: 'filed', result: { reached: 'built', next: 'check' }, closed: null, by: 'tester@host', ran_at: '2026-11-19T11:00:00.000Z' }]; });
    const out = await makeRunner().runOnce();
    expect(out).toMatchObject({ ticket: 'docs:T-1', end_reason: 'done', reached: 'merged' });
    expect(lines.some((l) => l.includes('the offline result is not reported'))).toBe(true);
    expect(home.evidence().filter((l) => l.startsWith('run '))).toEqual([
      expect.stringMatching(/^run check station=built claim=\S+ order=none$/),
      expect.stringMatching(/^run merge /),
    ]);
    expect(await rows(`SELECT COUNT(*) AS n FROM events WHERE detail_json LIKE '%local_order%'`)).toEqual([{ n: 0 }]);
  }, 60_000);

  it('Baton up: an order goes first, through the ordinary claim; a refused one is dropped and runs nothing', async () => {
    legs();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]), 'T-2': placed('filed', [], [['build', 'ready']]) },
      [ticket('T-1', { course_id: 'relay' }), ticket('T-2', { course_id: 'relay' })]);
    // An order for a ticket the board does not hold: Baton refuses the claim, the order goes.
    queue.add('docs:T-9', null, 'tester@host', T0);
    expect(await makeRunner().runOnce()).toBeNull();
    expect(lines.some((l) => l.includes('Baton refused the claim on ordered docs:T-9') && l.includes('dropped'))).toBe(true);
    expect(queue.read().orders).toEqual([]);
    expect(home.evidence()).toEqual([]);
    // An order for T-2: claimed by name, ahead of whatever Baton would choose first.
    queue.add('docs:T-2', null, 'tester@host', T0);
    expect(await makeRunner().runOnce()).toMatchObject({ ticket: 'docs:T-2', end_reason: 'done' });
    expect(lines.some((l) => l.includes('claimed docs:T-2 under tester@host\'s order'))).toBe(true);
    expect(queue.read().orders).toEqual([]);
    // No local order ran offline, so none is recorded as one.
    expect(await rows(`SELECT COUNT(*) AS n FROM events WHERE detail_json LIKE '%local_order%'`)).toEqual([{ n: 0 }]);
  }, 60_000);

  it('S-BTN-456: a named order waits through an outage even with a legacy allow flag, then runs under a claim', async () => {
    legs();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    down = true;
    queue.add('docs:T-1', 'build', 'tester@host', T0);
    const runner = makeRunner();
    const working = runner.work();
    queue.setControlRequired(false);
    await until(() => lines.filter((l) => l.includes('the loop failed')).length >= 3);
    runner.stop();
    await working;
    expect(home.evidence()).toEqual([]);
    expect(queue.read().orders).toHaveLength(1);
    down = false;
    expect(await makeRunner().runOnce()).toMatchObject({ ticket: 'docs:T-1', end_reason: 'done' });
    expect(home.evidence().filter((l) => l.startsWith('run build'))).toHaveLength(1);
    expect(home.evidence()[0]).not.toContain('claim=none');
    expect(queue.read().orders).toEqual([]);
  }, 60_000);

  it('offline, an order naming no leg waits too', async () => {
    legs();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    queue.setControlRequired(false);
    down = true;
    queue.add('docs:T-1', null, 'tester@host', T0);
    const runner = makeRunner();
    const working = runner.work();
    await until(() => lines.filter((l) => l.includes('the loop failed')).length >= 3);
    runner.stop();
    await working;
    expect(home.evidence()).toEqual([]);
    expect(queue.read().orders).toHaveLength(1);
  }, 60_000);
});

describe('S-BTN-242 the queue command and the provenance\'s shape', () => {
  it('baton queue add, list and remove work on the home\'s queue file, refusing an unqualified id', () => {
    const out: string[] = [];
    const say = (l: string) => out.push(l);
    expect(queueMain(['add', 'docs:T-1@build', '--home', home.dir], scratch, (h) => h, say)).toBe(0);
    expect(queue.read().orders).toMatchObject([{ ticket_id: 'docs:T-1', leg: 'build' }]);
    expect(queueMain(['list', '--home', home.dir], scratch, (h) => h, say)).toBe(0);
    expect(out.some((l) => /^order\s+docs:T-1@build {2}by \S+@\S+ at /.test(l))).toBe(true);
    expect(queueMain(['add', 'T-1', '--home', home.dir], scratch, (h) => h, say)).toBe(1);
    expect(queueMain(['remove', 'docs:T-1', '--home', home.dir], scratch, (h) => h, say)).toBe(0);
    expect(queue.read().orders).toEqual([]);
  });

  it('an advance or end carries local_order as {by, ran_at} or not at all', () => {
    const ok = { by: 'neumark@bering', ran_at: '2026-11-19T18:30:00.000Z' };
    expect(checkAdvance({ leg: 'check', reached: 'built', local_order: ok }).local_order).toEqual(ok);
    expect(checkEnd({ end_reason: 'done', reached: 'merged', local_order: ok }).local_order).toEqual(ok);
    expect(checkAdvance({ leg: 'check' }).local_order).toBeNull();
    expect(() => checkAdvance({ leg: 'check', local_order: { by: 'a b', ran_at: ok.ran_at } })).toThrow(/local_order\.by/);
    expect(() => checkAdvance({ leg: 'check', local_order: { by: ok.by, ran_at: 'yesterday' } })).toThrow(/local_order\.ran_at/);
    expect(() => checkEnd({ end_reason: 'done', local_order: 'me' })).toThrow(/local_order/);
  });
});
