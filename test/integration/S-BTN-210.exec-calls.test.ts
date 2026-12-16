// S-BTN-210 repository code through `exec` (BATON_SPEC §15; §8.3 R-BTN-107, §8.4 R-BTN-133;
// B-184), Node only: under a recording executor — `builtin` wrapped, every call noted — a leg's
// `run` begins by `start`, keyed by its run id's first session, and it and the leg's `close` reach
// `exec` as wrapper calls in that session; the runner's own process runs none of them, and each
// call reads its arguments from stdin and returns on stdout's last line. (A ticket source's `read`
// runs the same way in a `source` session: S-BTN-207's runner scenarios exercise it under
// `builtin`.)
import { describe, it, expect, beforeEach, inject } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ORIGIN, keyCall, payload, course, rows, setAdminKeys, setClock, syncCall, cutover, SYNC_REPO_PATH, TOKENS } from '../helpers';
import { makeKey } from '../lib/sshKeys';
import { Runner } from '../../src/runner/runner';
import { BatonApi } from '../../src/runner/api';
import { builtinExecutor, bundleDigest, loadExecutor, type Brief, type Executor } from '../../src/runner/executor';
import { homeScope } from '../../src/runner/home';
import { Placement } from '../../src/runner/placement';
import { COOPERATIVE } from '../../src/core/policy';
import type { ClaimAnswer } from '../../src/shared/runner-wire';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import { call as hostCall } from '#host';

const board = inject('board');
const T0 = Date.parse('2026-11-09T12:00:00Z');
let admin: Awaited<ReturnType<typeof makeKey>>;
let owner: Awaited<ReturnType<typeof makeKey>>;

beforeEach(async () => {
  await setClock(T0);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'docs-owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  await cutover(T0);
});

/** `builtin`, with every start, exec and stop recorded. */
async function recording(dir: string) {
  const inner = builtinExecutor();
  const bundle = join(dir, 'bundle');
  const records = join(dir, 'briefs.jsonl');
  mkdirSync(bundle);
  writeFileSync(join(bundle, 'executor.mjs'), `import { appendFileSync } from 'node:fs';
export function createExecutor() {
  return { api: 1, async start({ brief }) {
    const { env, ...metadata } = brief;
    appendFileSync(${JSON.stringify(records)}, JSON.stringify(metadata) + '\\n');
    brief.scope?.push('unlisted/added-by-executor');
    brief.branches?.push('unlisted-branch');
    return { session_id: brief.session_id };
  }, exec() {}, async stop() {}, async end() {} };
}`);
  const pinned = await loadExecutor(`pinned:${bundle}@sha256:${bundleDigest(bundle)}`, { log: () => {}, wrapper: '', node: process.execPath });
  const log: { op: string; session: string; kind?: string; argv?: string[] }[] = [];
  const executor: Executor = {
    ...inner,
    source: pinned.source, digest: pinned.digest,
    async start(o) {
      log.push({ op: 'start', session: o.brief.session_id, kind: o.brief.kind });
      await pinned.start(o);
      return await inner.start(o);
    },
    exec(h, argv, o) {
      log.push({ op: 'exec', session: h.session_id, argv });
      return inner.exec(h, argv, o);
    },
    async stop(h, reason) {
      log.push({ op: 'stop', session: h.session_id, kind: reason });
      await inner.stop(h, reason);
    },
  };
  return { executor, log, briefs: () => readFileSync(records, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Brief) };
}

describe('S-BTN-210: repository code runs only through the executor (R-BTN-107)', () => {
  it.each([
    { origin: 'ssh://git@gitlab.test/group/sub/home.git', forge: 'gitlab', scope: ['group/sub/home'] },
    { origin: 'ssh://git@gitlab.test/group/sub/home.git', forge: 'git', scope: [] },
    { origin: 'git@gitlab.example.test:group/sub/home.git', scope: ['group/sub/home'] },
    { origin: 'file://localhost/srv/bare/project.git', scope: [] },
    { origin: 'proxy:org/project.git', rewrite: 'https://proxy.example.test/git/', scope: ['org/project'] },
  ])('an unclaimed pinned placement probe resolves $origin ($forge)', async ({ origin, rewrite, forge, scope }) => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-210-probe-'));
    try {
      execFileSync('git', ['-C', dir, 'init', '-q']);
      if (rewrite) execFileSync('git', ['-C', dir, 'config', `url.${rewrite}.insteadOf`, 'proxy:']);
      execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', origin]);
      let registeredPath: string | null | undefined;
      if (forge) {
        const sync = await makeKey('ssh-ed25519', 'probe-sync');
        const registered = await keyCall(admin, '/v1/admin/repositories', {
          id: 'probe', github: forge === 'gitlab' ? 'group/sub/home' : 'sub/home', forge,
          ...(forge === 'gitlab' ? { web_base: 'https://gitlab.test/group/sub/home' } : {}),
          remote: origin, default_branch: 'main', sync_keys: [{ public_key: sync.publicKey, role: 'sync' }],
          owner_keys: [owner.publicKey],
        });
        expect(registered.status, JSON.stringify(registered.json)).toBe(200);
        const api = new BatonApi({
          url: ORIGIN, transport: hostCall,
          auth: () => ({ Authorization: `Bearer ${TOKENS['vm-a']}` }),
        });
        const beat = await api.heartbeat({
          hostname: 'vm-a', session_name: 'probe', harness: 'opencode', kind: 'vm',
          capabilities: [],
          secret_hash: 'a'.repeat(64), courses: [{ repository: 'probe', course: 'roadmap-pr', version: 3 }],
        });
        expect(beat.home_paths).toEqual({ probe: scope[0] ?? null });
        registeredPath = beat.home_paths?.probe;
      }
      const { executor, briefs } = await recording(dir);
      let now = 0;
      const placement = new Placement(executor, () => now, () => {});
      placement.unavailable('test', 'source');
      now = placement.nextProbe;
      expect(await placement.canClaim(dir, homeScope(dir, registeredPath), new AbortController().signal)).toBe(true);
      const [brief] = briefs();
      expect(brief).toMatchObject({ kind: 'source', scope });
      for (const field of ['course', 'trusted', 'reads_only', 'check', 'claim_id']) expect(brief).not.toHaveProperty(field);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('collects the full output of short calls even when they exit together', async () => {
    const executor = builtinExecutor();
    const handle = await executor.start({ brief: {
      kind: 'leg', session_id: 'output', checkout: tmpdir(), paths: [],
      wrapper: join(import.meta.dirname, '../../src/runner/legProcess.mjs'), env: {},
    } });
    try {
      for (let batch = 0; batch < 8; batch++) {
        const results = await Promise.all(Array.from({ length: 16 }, () => {
          const lines: string[] = [];
          return executor.exec(handle, ['/bin/sh', '-c', 'printf "result\\n"; printf "diagnostic" >&2'], {
            cwd: tmpdir(), timeout_s: 10, onStderr: (line) => lines.push(line),
          }).result.then((result) => ({ ...result, lines }));
        }));
        for (const result of results) {
          expect(result).toEqual({ status: 0, stdout: 'result\n', stderr: 'diagnostic', lines: ['diagnostic'] });
        }
      }
    } finally {
      await executor.stop(handle, 'test');
    }
  });

  it('starts each pinned leg with authoritative brief metadata and no retired check flag (S-BTN-393)', async () => {
    const sync = await makeKey('ssh-ed25519', 'optout-sync');
    const registered = await keyCall(admin, '/v1/admin/repositories', {
      id: 'optout', github: 'immediately-run/optout', forge: 'github', web_base: 'https://github.com:443/immediately-run/optout',
      remote: 'ssh://git@github.com/immediately-run/optout', default_branch: 'main', sync_keys: [{ public_key: sync.publicKey, role: 'sync' }],
      owner_keys: [owner.publicKey],
    });
    expect(registered.status, JSON.stringify(registered.json)).toBe(200);
    expect(await rows('SELECT web_base FROM repositories WHERE id = ?', 'optout'))
      .toEqual([{ web_base: 'https://github.com:443/immediately-run/optout' }]);
    expect((await keyCall(owner, '/v1/owner/optout/policy', { base_version: 1, policy: { ...COOPERATIVE, repos: { unlisted: 'none' } } }, 'PUT')).status).toBe(200);
    const dir = mkdtempSync(join(tmpdir(), 'baton-210-'));
    const bundleHome = mkdtempSync(join(tmpdir(), 'baton-210-bundle-'));
    const stateFile = join(tmpdir(), `baton-210-${process.pid}.json`);
    try {
      const g = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
      g('init', '-q', '-b', 'main');
      g('remote', 'add', 'origin', dir);
      const write = (path: string, text: string) => {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), text);
      };
      const graph = {
        ...roadmapPr, branch_pattern: 'work/{ticket}-*', end: ['reviewed', 'merged'], short_waits: [],
        stations: { filed: {}, 'pr-open': {}, reviewed: {}, merged: {} },
        legs: { implement: { ...roadmapPr.legs.implement, trusted: true }, review: { from: ['pr-open'], to: ['reviewed', 'merged'], reads_only: true } },
      };
      write('.baton/courses/roadmap-pr/course.json', `${JSON.stringify(graph, null, 2)}\n`);
      write('.baton/baton.json', `${JSON.stringify({ courses: [{ id: 'roadmap-pr', version: 3 }] }, null, 2)}\n`);
      // Every call notes its pid and what it was handed.
      const leg = (name: string, result: string) => write(`.baton/courses/roadmap-pr/legs/${name}.mjs`, `import { appendFileSync } from 'node:fs';
export const readsOnly = ${name === 'review'};
const note = (ctx, call) => appendFileSync([ctx.checkout, '.baton', 'calls.jsonl'].join('/'), JSON.stringify({ leg: ${JSON.stringify(name)}, call, pid: process.pid, run_id: ctx.run_id ?? null }) + '\\n');
export async function run(ctx) { note(ctx, 'run'); return ${result}; }
export async function close(ctx, result) { note(ctx, 'close'); return 'https://example.test/close/' + ${JSON.stringify(name)} + '/' + (result && result.reached); }
export async function handoff(ctx) { note(ctx, 'handoff'); return 'https://example.test/handoff'; }
`);
      leg('implement', `{ reached: 'pr-open', next: 'review' }`);
      leg('review', `{ end: 'done', reached: 'reviewed' }`);
      write('tickets/R3-9910.mdx', '---\nrepos: [unlisted/from-ticket]\n---\n');
      g('add', '-A');
      g('-c', 'user.email=b184@test', '-c', 'user.name=b184 test', 'commit', '--no-gpg-sign', '-qm', 'courses');
      const sha = g('rev-parse', 'HEAD').trim();
      const base = structuredClone((board.states.A.state.items as Record<string, unknown>[]).find((i) => i.id === 'R3-9001')) as Record<string, unknown>;
      const { branch_pattern, ...postedGraph } = graph;
      const posted = await syncCall('/v1/sync/board', payload(sha, null, board.states.A, {
        registry: [course(3, 3, { course: postedGraph, branch_pattern })], state: { items: [{ ...base, id: 'R3-9910', path: 'tickets/R3-9910.mdx', repos: ['immediately-run/companion', 'optout', 'unlisted/not-in-scope'], requires: ['none'] }] }, ready: ['R3-9910'],
      }));
      expect(posted.status, await posted.text()).toBe(200);

      const claims: ClaimAnswer[] = [];
      const api = new BatonApi({
        url: ORIGIN,
        transport: async (req) => {
          const res = await hostCall(req);
          if (new URL(req.url).pathname === '/v1/runner/claim' && res.ok) claims.push(await res.clone().json() as ClaimAnswer);
          return res;
        },
        auth: (_m, _u, _b, secret) => ({ Authorization: `Bearer ${TOKENS['vm-a']}`, ...(secret ? { 'X-Runner-Secret': secret } : {}) }),
      });
      // The bundle lives outside the checkout, as it would on a runner host.
      const { executor, log, briefs } = await recording(bundleHome);
      const runner = new Runner({
        api, home: dir, repository: 'docs', hostname: 'vm-a', harness: 'opencode', capabilities: ['key:zai'], executor,
        session: 'b184-exec', courses: [{ course: 'roadmap-pr', version: 3 }], stateFile, beatEvery: 60_000, log: () => {},
      });
      expect(await runner.runOnce()).not.toBeNull();
      runner.stop();

      const runIds = (await rows<{ leg: string; run_id: string }>('SELECT leg, run_id FROM claim_legs ORDER BY id'));
      expect(runIds.map((r) => r.leg)).toEqual(['implement', 'review']);
      // Each leg's session starts keyed by its run id's first session, of kind `leg`…
      const starts = log.filter((e) => e.op === 'start');
      expect(starts).toEqual(runIds.map((r) => ({ op: 'start', session: `${r.run_id}.r0`, kind: 'leg' })));
      expect(claims).toHaveLength(1);
      const [claim] = claims;
      expect(claim).not.toHaveProperty('check');
      expect(claim).toMatchObject({ scope: ['immediately-run/companion', SYNC_REPO_PATH] });
      const received = briefs();
      expect(received).toMatchObject([
        { leg: 'implement', course: claim.course_id, scope: claim.scope, branches: ['work/R3-9910-*', 'baton-legs/R3-9910'], trusted: true, reads_only: false },
        { leg: 'review', course: claim.course_id, scope: claim.scope, branches: ['work/R3-9910-*', 'baton-legs/R3-9910'], trusted: false, reads_only: true },
      ]);
      for (const brief of received) {
        expect(brief).not.toHaveProperty('check');
        expect(brief).not.toHaveProperty('claim_id');
        expect(brief).not.toHaveProperty('nonce');
      }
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
      rmSync(bundleHome, { recursive: true, force: true });
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateFile, { force: true });
      rmSync(`${stateFile}.spool.jsonl`, { force: true });
    }
  });
}, 120_000);
