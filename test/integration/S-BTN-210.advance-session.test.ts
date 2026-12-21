// S-BTN-210, the session across an advance (BATON_SPEC §15; R-BTN-107, R-BTN-133, R-BTN-44):
// a finished leg's session is kept until its hand-off has run when the successor does not start at
// once, and the
// hand-off never runs in, or with the run id of, the successor.
import { describe, it, expect, beforeEach, inject, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { keyCall, payload, course, rows, seedMessage, setAdminKeys, setClock, syncCall, cutover, ORIGIN, TOKENS } from '../helpers';
import { makeKey } from '../lib/sshKeys';
import { Runner } from '../../src/runner/runner';
import { BatonApi } from '../../src/runner/api';
import { builtinExecutor, type Executor, type StartOptions } from '../../src/runner/executor';
import { StateFile, type PersistedClaim } from '../../src/runner/state';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import { call as hostCall } from '#host';

const board = inject('board');
const T0 = Date.parse('2026-11-09T12:00:00Z');

beforeEach(async () => {
  await setClock(T0);
  const admin = await makeKey('ssh-ed25519', 'admin');
  const owner = await makeKey('ssh-ed25519', 'docs-owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  await cutover(T0);
});

/** `builtin`, with every start, exec and stop recorded. */
function recording() {
  const inner = builtinExecutor();
  const log: { op: string; session: string; kind?: string; argv?: string[] }[] = [];
  const live = new Set<string>();
  const observers = new Map<string, StartOptions['onEvent']>();
  const executor: Executor = {
    ...inner,
    api: 2, source: 'pinned', digest: 'test',
    async start(o) {
      log.push({ op: 'start', session: o.brief.session_id, kind: o.brief.kind });
      live.add(o.brief.session_id);
      observers.set(o.brief.session_id, o.onEvent);
      o.onEvent?.({ kind: 'ready', at: T0 });
      return await inner.start(o);
    },
    exec(h, argv, o) {
      expect(live.has(h.session_id)).toBe(true);
      log.push({ op: 'exec', session: h.session_id, argv });
      return inner.exec(h, argv, o);
    },
    async stop(h, reason) {
      live.delete(h.session_id);
      observers.delete(h.session_id);
      log.push({ op: 'stop', session: h.session_id, kind: reason });
      await inner.stop(h, reason);
    },
    async reattach(saved, observe) {
      const session = String(saved.session_id);
      log.push({ op: 'reattach', session });
      if (!live.has(session)) return null;
      observers.set(session, observe);
      return { session_id: session };
    },
  };
  const lose = async (session_id: string) => {
    observers.get(session_id)?.({ kind: 'lost', at: T0, reason: 'sandbox exited' });
    observers.delete(session_id);
    live.delete(session_id);
    await inner.stop({ session_id }, 'sandbox exited');
  };
  return { executor, log, live, lose };
}

describe('S-BTN-210: repository code runs only through the executor (R-BTN-107)', () => {
  it.each(['run', 'wait', 'loss', 'reattach', 'reattach-missing', 'reattach-running-loss', 'drain', 'signal',
    'drain-retry', 'drain-stalled-retry', 'restart-cleanup', 'restart-before-end', 'restart-stalled-lookup', 'restart-parked-end', 'restart-timeout-end'] as const)('routes run, close and handoff through the right session (successor: %s)', async (successor) => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-210-'));
    const stateFile = join(dir, '.baton-runner.json');
    try {
      const g = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
      g('init', '-q', '-b', 'main');
      g('remote', 'add', 'origin', dir);
      const write = (path: string, text: string) => {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), text);
      };
      write('.baton/courses/roadmap-pr/course.json', `${JSON.stringify(roadmapPr, null, 2)}\n`);
      write('.baton/baton.json', `${JSON.stringify({ courses: [{ id: 'roadmap-pr', version: 3 }] }, null, 2)}\n`);
      // Every call notes its pid and what it was handed.
      const leg = (name: string, result: string) => write(`.baton/courses/roadmap-pr/legs/${name}.mjs`, `import { appendFileSync } from 'node:fs';
const note = (ctx, call) => appendFileSync([ctx.checkout, '.baton', 'calls.jsonl'].join('/'), JSON.stringify({ leg: ${JSON.stringify(name)}, call, pid: process.pid, run_id: ctx.run_id ?? null }) + '\\n');
export async function run(ctx) { note(ctx, 'run'); return ${result}; }
export async function close(ctx, result) { note(ctx, 'close'); return 'https://example.test/close/' + ${JSON.stringify(name)} + '/' + (result && result.reached); }
export async function handoff(ctx) { note(ctx, 'handoff'); return 'https://example.test/handoff'; }
`);
      leg('implement', `{ reached: 'pr-open', next: 'review' }`);
      leg('review', `{ end: 'done', reached: 'reviewed' }`);
      g('add', '-A');
      g('-c', 'user.email=b184@test', '-c', 'user.name=b184 test', 'commit', '--no-gpg-sign', '-qm', 'courses');
      const sha = g('rev-parse', 'HEAD').trim();
      const base = structuredClone((board.states.A.state.items as Record<string, unknown>[]).find((i) => i.id === 'R3-9001')) as Record<string, unknown>;
      expect((await syncCall('/v1/sync/board', payload(sha, null, board.states.A, {
        registry: [course(3, 3)], state: { items: [{ ...base, id: 'R3-9910', requires: ['none'] }] }, ready: ['R3-9910'],
      }))).status).toBe(200);

      let simulatingCrash = false;
      let endOffline = false;
      let rejectedStops = 0;
      let stopFailures = 0;
      const stalled = successor === 'drain-stalled-retry';
      const timeoutEnd = successor === 'restart-timeout-end';
      const stalledLookup = successor === 'restart-stalled-lookup';
      const restartSettlement = successor === 'restart-cleanup' || successor === 'restart-before-end' || successor === 'restart-parked-end' || stalled || timeoutEnd || stalledLookup;
      const earlierCleanup = { claim_id: 999, handle: { session_id: 'earlier-kept-session' } };
      let unblockLookup: (() => void) | undefined;
      let stallStop = false;
      let unblockStop: (() => void) | undefined;
      let timeoutAttempts = 0;
      let stateAtTimeoutEnd: ReturnType<StateFile['get']> | undefined;
      let stateAtEnd: ReturnType<StateFile['get']> | undefined;
      let finishReattachedRun: (() => void) | undefined;
      let running: PersistedClaim | undefined;
      const api = () => new BatonApi({
        url: ORIGIN,
        transport: async (req) => {
          const path = new URL(req.url).pathname;
          if (path.endsWith('/end')) {
            if (simulatingCrash) return Response.json({ ok: true });
            if (restartSettlement) stateAtEnd ??= new StateFile(stateFile).get();
            if (endOffline) throw new Error('test: end request never reached Baton');
            if (timeoutEnd && (await req.clone().json()).end_reason === 'released:leg-timeout' && ++timeoutAttempts === 1) {
              // The replacement must be durable even if its own delivery fails.
              stateAtTimeoutEnd = new StateFile(stateFile).get();
              throw new Error('test: timeout end never reached Baton');
            }
          }
          const res = await hostCall(req);
          if (!res.ok) return res;
          if (successor === 'run' || !path.endsWith('/advance')) return res;
          const answer = await res.json() as Record<string, unknown>;
          if (answer.station === 'pr-open') running = new StateFile(stateFile).get().claims?.[0];
          return Response.json(answer.station === 'pr-open'
            ? { ...answer, next: [{ leg: 'review', state: 'waiting', waiting_on: successor === 'wait' ? 'findings' : 'ci' }] }
            : answer);
        },
        auth: (_m, _u, _b, secret) => ({ Authorization: `Bearer ${TOKENS['vm-a']}`, ...(secret ? { 'X-Runner-Secret': secret } : {}) }),
      });
      const { executor, log, live, lose } = recording();
      const lines: string[] = [];
      const makeRunner = () => new Runner({
        api: api(), home: dir, repository: 'docs', hostname: 'vm-a', harness: 'opencode', capabilities: ['key:zai'],
        executor: {
          ...executor,
          async reattach(saved, observe) {
            if (stalledLookup && saved.session_id === earlierCleanup.handle.session_id && !unblockLookup) {
              return new Promise((resolve) => { unblockLookup = () => resolve(earlierCleanup.handle); });
            }
            return executor.reattach!(saved, observe);
          },
          exec(h, argv, o) {
            if (successor !== 'reattach-running-loss' || argv[2] !== 'run') return executor.exec(h, argv, o);
            // Hold the original run open until the simulated death of its runner.
            let kill = () => {};
            const result = new Promise<{ status: null; stdout: string; stderr: string }>((resolve) => {
              kill = () => resolve({ status: null, stdout: '', stderr: '' });
            });
            return { result, kill, write() {} };
          },
          end(h) {
            if (successor !== 'reattach-running-loss') return executor.end(h);
            return new Promise((resolve) => {
              finishReattachedRun = () => resolve({ status: 'done', result: { reached: 'pr-open', next: 'review' } });
            });
          },
          async stop(h, why) {
            if (simulatingCrash) throw new Error('test: stop interrupted');
            if (stopFailures > 0) {
              stopFailures--;
              rejectedStops++;
              throw new Error('test: stop rejected');
            }
            if (stallStop) return new Promise<void>((resolve) => { unblockStop = resolve; });
            await executor.stop(h, why);
          },
        },
        session: 'b184-exec', courses: [{ course: 'roadmap-pr', version: 3 }], stateFile, beatEvery: 60_000, log: (l) => lines.push(l),
      });
      let runner = makeRunner();
      let task = runner.runOnce();
      if (successor !== 'run' && successor !== 'wait') {
        try {
          if (successor === 'reattach-running-loss') {
            await vi.waitFor(() => expect(new StateFile(stateFile).get().claims?.[0]?.handle).toBeTruthy(), 15_000);
            const saved = new StateFile(stateFile).get();
            expect(saved.claims?.[0]?.kept).toBeUndefined();
            simulatingCrash = true;
            runner.stop();
            await task;
            simulatingCrash = false;
            new StateFile(stateFile).set({ ...saved, kept_sessions_to_stop: saved.kept_sessions_to_stop ?? [] });
            runner = makeRunner();
            task = runner.runOnce();
            await vi.waitFor(() => expect(finishReattachedRun).toBeTypeOf('function'), 15_000);
            finishReattachedRun!();
          }
          await vi.waitFor(() => expect(new StateFile(stateFile).get().claims?.[0]?.kept?.leg).toBe('review'), 15_000);
          const saved = new StateFile(stateFile).get();
          const claim = saved.claims![0];
          const session = `${claim.run_id}.r0`;
          expect(claim.handle).toEqual({ session_id: session });
          expect(claim.ctx).toMatchObject({ leg: 'implement', run_id: claim.run_id });
          const { kept: _kept, ...unchanged } = claim;
          expect(unchanged).toEqual(running);
          expect(readFileSync(`${stateFile}.view`, 'utf8')).not.toContain(session);
          if (successor === 'loss' || successor === 'reattach-running-loss') await lose(session);
          if (successor === 'drain') runner.drain('test drain');
          if (successor === 'drain-retry') {
            stopFailures = 1;
            runner.drain('test drain with a rejected stop');
          }
          if (successor === 'signal') runner.stopNow(); // The SIGINT handler's immediate path.
          if (successor === 'reattach' || successor === 'reattach-missing') {
            // Simulate process loss: preserve its last state and guest, but send no end to Baton.
            const script = claim.kept!.script;
            const text = readFileSync(script, 'utf8');
            simulatingCrash = true;
            runner.stop();
            await task;
            simulatingCrash = false;
            mkdirSync(dirname(script), { recursive: true });
            writeFileSync(script, text); // The dead process would not have removed its mounted script.
            new StateFile(stateFile).set({ ...saved, kept_sessions_to_stop: saved.kept_sessions_to_stop ?? [] });
            if (successor === 'reattach-missing') await lose(session);
            runner = makeRunner();
            task = runner.runOnce();
            if (successor === 'reattach') {
              await vi.waitFor(() => expect(lines.some((l) => l.includes('reattached to claim'))).toBe(true), 15_000);
              runner.drain('test drain after restart');
            }
            await task;
            rmSync(script);
          }
          if (restartSettlement) {
            const delivered = successor === 'restart-cleanup' || stalled;
            const needsStop = successor !== 'restart-parked-end' && !timeoutEnd;
            endOffline = !delivered;
            if (needsStop) stopFailures = stalled ? 1 : Number.POSITIVE_INFINITY;
            stallStop = stalled;
            runner.drain('test drain with interrupted settlement');
            if (stalled) {
              await vi.waitFor(() => expect(unblockStop).toBeTypeOf('function'), 5_000);
              let drained = false;
              void task.then(() => { drained = true; }, () => {});
              await vi.waitFor(() => expect(drained).toBe(true), 15_000);
              expect(lines).toContainEqual(expect.stringContaining('kept session stop timed out) — saved for the next restart'));
            }
            await task;
            expect(await rows('SELECT end_reason FROM claims')).toEqual([{ end_reason: delivered ? 'released:requested' : null }]);
            const retired = new StateFile(stateFile).get();
            const end = { end_reason: 'released:requested', reached: 'pr-open', next: 'review' };
            const cleanup = { claim_id: claim.id, handle: { session_id: session } };
            expect(stateAtEnd?.kept_claim_ends).toMatchObject({ [claim.id]: end });
            expect(stateAtEnd?.kept_sessions_to_stop).toEqual([cleanup]);
            expect(retired.claims).toEqual([]);
            expect(retired.kept_sessions_to_stop).toEqual(needsStop ? [cleanup] : []);
            expect(retired.kept_claim_ends).toEqual(delivered ? {} : { [claim.id]: end });
            expect(live.has(session)).toBe(needsStop);
            expect(rejectedStops).toBe(stalled ? 1 : needsStop ? 2 : 0);
            // Before delivery, restore precisely the state a process crash would have left.
            // The parked-end case instead keeps the later state, after the sandbox already stopped.
            if (successor === 'restart-before-end') new StateFile(stateFile).set(stateAtEnd!);
            if (stalledLookup) {
              new StateFile(stateFile).set({ ...stateAtEnd!, kept_sessions_to_stop: [earlierCleanup, cleanup] });
            }
            const view = JSON.parse(readFileSync(`${stateFile}.view`, 'utf8'));
            expect(view).not.toHaveProperty('kept_claim_ends');
            expect(view).not.toHaveProperty('kept_sessions_to_stop');
            endOffline = false;
            stopFailures = 0;
            stallStop = false;
            unblockStop?.();
            if (timeoutEnd) {
              // Seed the pending alarm at the race boundary. The startup heartbeat really
              // delivers it, and real core rejects the older saved end on replay.
              await seedMessage({ kind: 'release', from_principal: 'server', to_runner_id: retired.runner_id!,
                sent_at: T0, status: 'pending',
                payload_json: JSON.stringify({ ticket_id: claim.ticket_id, reason: 'leg-timeout', deadline_at: T0 }) });
            }
            runner = makeRunner();
            await runner.tick(); // A beat must not mistake a parked end for an orphaned claim.
            task = runner.runOnce();
            if (stalledLookup) {
              let settled = false;
              void task.then(() => { settled = true; }, () => {});
              await vi.waitFor(() => expect(unblockLookup).toBeTypeOf('function'), 5_000);
              await vi.waitFor(() => expect(settled).toBe(true), 15_000);
              expect(lines).toContainEqual(expect.stringContaining('kept session stop timed out) — saved for the next restart'));
              expect(await rows('SELECT end_reason FROM claims')).toEqual([{ end_reason: 'released:requested' }]);
              const after = new StateFile(stateFile).get();
              expect(after.claims).toEqual([]);
              expect(after.kept_claim_ends).toEqual({});
              expect(after.kept_sessions_to_stop).toEqual([earlierCleanup]);
              expect(readFileSync(`${stateFile}.view`, 'utf8')).not.toContain(earlierCleanup.handle.session_id);
              unblockLookup!(); // A lookup that answers after the deadline must not initiate a stop.
              runner = makeRunner();
              task = runner.runOnce(); // This time reattach reports the earlier session missing.
            }
            if (timeoutEnd) {
              await task;
              expect(timeoutAttempts).toBe(1);
              expect(stateAtTimeoutEnd?.kept_claim_ends).toEqual({ [claim.id]: { end_reason: 'released:leg-timeout' } });
              expect(await rows('SELECT end_reason FROM claims')).toEqual([{ end_reason: null }]);
              await runner.tick();
              expect(timeoutAttempts).toBe(2);
            }
          }
          await task;
        } catch (e) {
          stallStop = false;
          unblockStop?.();
          unblockLookup?.();
          runner.stop();
          await task.catch(() => {});
          await runner.hardStop();
          throw e;
        }
      }
      const outcome = await task;
      runner.stop();
      expect(live.size).toBe(0);
      if (successor !== 'run' && successor !== 'wait') {
        const missing = successor === 'loss' || successor === 'reattach-missing' || successor === 'reattach-running-loss';
        const end = missing ? 'released:cannot-finish:transient' : timeoutEnd ? 'released:leg-timeout' : 'released:requested';
        expect(await rows('SELECT end_reason FROM claims')).toEqual([{ end_reason: end }]);
        const session = log.find((l) => l.op === 'start')!.session;
        expect(log.filter((l) => l.op === 'start').map((l) => l.session)).toEqual([session]);
        expect(log.filter((l) => l.op === 'exec' && l.argv?.[2] === 'handoff').map((l) => l.session)).toEqual(missing ? [] : [session]);
        if (stalledLookup) expect(log.filter((l) => l.op === 'stop').map((l) => l.session)).toEqual([session]);
        if (missing) expect(lines.some((l) => l.includes(session) && /was lost|cannot be reattached/.test(l))).toBe(true);
        if (successor.startsWith('reattach') || restartSettlement) {
          const expected = successor === 'restart-parked-end' || timeoutEnd ? [] : [session];
          if (stalledLookup) expected.push(earlierCleanup.handle.session_id);
          expect(log.filter((l) => l.op === 'reattach').map((l) => l.session)).toEqual(expected);
        }
        if (successor === 'drain-retry') expect(rejectedStops).toBe(1);
        const settled = new StateFile(stateFile).get();
        expect(settled.claims).toEqual([]);
        expect(settled.kept_sessions_to_stop ?? []).toEqual([]);
        expect(settled.kept_claim_ends ?? {}).toEqual({});
        return;
      }
      expect(outcome).not.toBeNull();

      const runIds = (await rows<{ leg: string; run_id: string }>('SELECT leg, run_id FROM claim_legs ORDER BY id'));
      expect(runIds.map((r) => r.leg)).toEqual(['implement', 'review']);
      if (successor === 'wait') {
        expect(outcome).toMatchObject({ end_reason: 'suspended:pr-open', handoff: 'https://example.test/handoff' });
        const first = `${runIds[0].run_id}.r0`;
        // An isolated executor would lose guest-only state on stop. The original handle
        // must still be live for handoff, and no replacement or review session may start.
        expect(log).toEqual([
          { op: 'start', session: first, kind: 'leg' },
          ...['run', 'close', 'handoff'].map((call) => ({ op: 'exec', session: first,
            argv: [expect.any(String), expect.any(String), call, expect.stringMatching(/implement\.mjs$/)],
          })),
          { op: 'stop', session: first, kind: 'claim-ended' },
        ]);
        const calls = readFileSync(join(dir, '.baton', 'calls.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
        expect(calls.map(({ call, run_id }) => [call, run_id])).toEqual(
          ['run', 'close', 'handoff'].map((call) => [call, runIds[0].run_id]),
        );
        return;
      }
      // Each leg's session starts keyed by its run id's first session, of kind `leg`…
      const starts = log.filter((e) => e.op === 'start');
      expect(starts).toEqual(runIds.map((r) => ({ op: 'start', session: `${r.run_id}.r0`, kind: 'leg' })));
      // …and its run and close are wrapper calls in that session: `node <wrapper> <call> <script>`.
      for (const r of runIds) {
        const calls = log.filter((e) => e.op === 'exec' && e.session === `${r.run_id}.r0` && e.argv?.[0] === 'node').map((e) => [e.argv![2], e.argv![3].split('/').at(-1)]);
        expect(calls).toEqual([['run', `${r.leg}.mjs`], ['close', `${r.leg}.mjs`]]);
      }
      // Every session the runner started, it stopped.
      expect(new Set(log.filter((e) => e.op === 'stop').map((e) => e.session))).toEqual(new Set(starts.map((e) => e.session)));
      // The calls ran in their own processes, never the runner's; `close` got its ctx and result.
      const calls = readFileSync(join(dir, '.baton', 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { leg: string; call: string; pid: number; run_id: string });
      expect(calls.map((c) => `${c.leg}:${c.call}`)).toEqual(['implement:run', 'implement:close', 'review:run', 'review:close']);
      for (const c of calls) expect(c.pid).not.toBe(process.pid);
      expect(calls.map((c) => c.run_id)).toEqual([runIds[0].run_id, runIds[0].run_id, runIds[1].run_id, runIds[1].run_id]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateFile, { force: true });
      rmSync(`${stateFile}.spool.jsonl`, { force: true });
    }
  });
}, 120_000);
