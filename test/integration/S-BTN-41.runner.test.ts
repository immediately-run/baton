// S-BTN-41 the runner (BATON_SPEC §15 S-BTN-41, §8.3 R-BTN-72; R3-1245): `baton run` on a VM
// with a home repository's `.baton/` — stub leg scripts that push evidence into git, `close`
// writing the closing marker as a commit — claims a ticket and follows its results. Must hold:
// the runner holds the claim through a `ci` wait and goes on; it takes the leg each result names
// — the merge advance carrying the adjudicate result's `bars` — never inferring a single edge;
// the `max-runs` refusal suspends, writing the hand-off; a backward placement is not a stop;
// `close` and `handoff` run before the suspension and it ends
// `suspended:<station>`; on a lost lease it aborts the leg and kills its process group before
// any fence report, with no hand-off; the second claim runs new scripts with no restart; a bad
// `next` suspends at its station; a release aborts the leg at its next safe point, writes the
// hand-off and ends `released:requested` naming whether the leg reached its `to`; a leg
// session's claim is refused, since it carries BATON_PARENT, and leg sessions register no
// runner of their own; an `unblocked` message is acknowledged. Node only: it spawns the legs'
// child processes and runs git.
import { runnerApi, testRunner, until } from '../lib/runnerRig';
import { GitRepo } from '../lib/gitRepo';
import { PROTOCOL, runnerProtocolCapabilities, unsupportedProtocol } from '../../src/shared/protocol.mjs';
import { validate } from '../../src/shared/schema.mjs';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { build } from 'esbuild';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { BatonApi, BatonRefusal } from '../../src/runner/api';
import { Runner, legActivity, newestWrite } from '../../src/runner/runner';
import { runMain } from '../../src/runner/main';
import { StateFile } from '../../src/runner/state';
import { bundleDigest } from '../../src/runner/executor';
import { HARNESS_ADAPTERS, type HarnessAdapter } from '../../src/runner/harness';
import { stubSource } from '../../src/defaults/stubs';
import { builtIn } from '../../src/defaults/courses';
import { legNeeds, readHead } from '../../src/runner/home';
import { capabilitiesOf } from '../../src/shared/vocabulary.mjs';
import { call as hostCall } from '#host';
import {
  course, cutover, evidenceFound, grantRunnerConcurrency, observe, ORIGIN, ownerCall, placed, rows, setClock, syncCall, tick, ticket, TOKENS, clearRunnerCapabilities,
  setAllRunnersReaped, seedClaim, seedMessage, seedRunnerCapability, seedPosition, withCore,
} from '../helpers';
import relay from '../fixtures/courses/relay/course.json';

const T0 = Date.parse('2026-10-16T12:00:00Z');

function gitStarts(trace: string): string[][] {
  return readFileSync(trace, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    .filter((record) => record.event === 'start').map((record) => record.argv);
}

/** One leg script: `run` is the body given; `close` commits its closing record and returns the
 * commit (the position is in git before it is reported, R-BTN-83); `handoff` records its call.
 * Every line the test asserts on lands in `<home>/.baton/evidence.jsonl`. */
function legFile(run: string | null, defaultExport = false): string {
  return `import { appendFileSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const at = (ctx, name) => [ctx.checkout, '.baton', name].join('/');
const ev = (ctx, line) => appendFileSync(at(ctx, 'evidence.jsonl'), line + '\\n');
const out = (ctx, o) => { const f = at(ctx, 'evidence.jsonl'); const was = existsSync(f) ? readFileSync(f, 'utf8') : ''; writeFileSync(f, was + JSON.stringify(o) + '\\n'); };
const git = (ctx, ...a) => execFileSync('git', ['-C', ctx.checkout, ...a], { encoding: 'utf8' }).trim();
${run === null ? '' : `${defaultExport ? 'export default' : 'export'} async function run(ctx) {
${run}
}`}
export async function close(ctx, result) {
  appendFileSync(at(ctx, 'closes.jsonl'), JSON.stringify({ leg: ctx.leg, ...(result && result.reached ? { reached: result.reached } : {}), claim: ctx.claim.nonce }) + '\\n');
  git(ctx, 'add', '.baton/closes.jsonl');
  git(ctx, 'commit', '--allow-empty', '--no-gpg-sign', '-m', 'baton:close ' + ctx.leg);
  ev(ctx, 'close ' + ctx.leg);
  return git(ctx, 'rev-parse', 'HEAD');
}
export async function handoff(ctx) {
  if (ctx.bug !== undefined) writeFileSync(at(ctx, 'bug-handoff.json'), JSON.stringify({ leg: ctx.leg, bug: ctx.bug }));
  ev(ctx, 'handoff ' + ctx.leg + (ctx.bug ? ' bug=' + ctx.bug : ''));
  return 'https://example.test/handoff/' + ctx.leg;
}
`;
}

/** The home repository: a real git checkout whose `.baton/` the runner reads at the claim's
 * snapshot, and whose board posts carry the real head sha (R-BTN-34's fetch never fires). */
class RelayCourse extends GitRepo {
  head: string | null = null;
  constructor() {
    super('baton-41-');
    this.git('remote', 'add', 'origin', this.dir);
    this.write('.baton/courses/relay/course.json', `${JSON.stringify(relay, null, 2)}\n`);
    this.write('.baton/baton.json', `${JSON.stringify({ course: 'relay', skills_version: 3 }, null, 2)}\n`);
  }

  leg(name: string, run: string, defaultExport = false, stamp = ''): void {
    this.write(`.baton/courses/relay/legs/${name}.mjs`, stamp + legFile(run, defaultExport));
  }

  commit(): string {
    return super.commit('legs', ['.baton']);
  }
  async post(stations: Record<string, unknown>, tickets: unknown[] = [ticket('T-1', { course_id: 'relay' })], registryOver: Record<string, unknown> = {}): Promise<void> {
    const sha = this.sha();
    // A sync run (§4.3): the observation first, then the post under its number, attesting each
    // listed end's evidence found (R-BTN-10) — the commits this home's closes made are in git.
    const { json: o } = await observe();
    const listed = (o as { unconfirmed?: { ticket: string; claim: number; evidence: string }[] }).unconfirmed ?? [];
    const attestations = listed.flatMap((u) => evidenceFound(u.claim, u.evidence, u.ticket).attestations);
    const res = await syncCall('/v1/sync/board', {
      registry: [course(3, 3, { id: 'relay', course: relay as unknown as Record<string, unknown>, ...registryOver })],
      sha, parent_sha: this.head, tickets, closed: [], stations, observation: o.observation, ...(attestations.length ? { attestations } : {}),
    });
    if (res.status !== 200) throw new Error(`board post: ${res.status} ${await res.text()}`);
    this.head = sha;
  }
  async postWithHistory(stations: Record<string, ReturnType<typeof placed>>, tickets?: unknown[], registryOver?: Record<string, unknown>): Promise<void> {
    await this.post(stations, tickets, registryOver);
    for (const [id, position] of Object.entries(stations)) await seedPosition(`docs:${id}`, position);
  }
  evidence(): string[] {
    const f = join(this.dir, '.baton', 'evidence.jsonl');
    return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : [];
  }
  closes(): { leg: string; reached?: string; claim: string }[] {
    const f = join(this.dir, '.baton', 'closes.jsonl');
    return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { leg: string; reached?: string; claim: string }) : [];
  }
}

let home: RelayCourse;
let n = 0;
const clock = { now: T0 };
const runners: Runner[] = [];
const stateFiles = new Map<Runner, string>();

/** A runner against this test's Baton (the local host), heartbeating as credential vm-a. */
function makeRunner(over: Record<string, unknown> = {}, transport: (req: Request) => Promise<Response> = hostCall): Runner {
  const stateFile = join(tmpdir(), `baton-runner-${process.pid}-${++n}.json`);
  const api = runnerApi({ transport });
  const runner = testRunner({
    api, home: home.dir, session: `runner-${n}`, courses: [{ course: 'relay', version: 3 }],
    stateFile, beatEvery: 40, now: () => clock.now,     ...over,
  });
  runners.push(runner);
  stateFiles.set(runner, stateFile);
  return runner;
}

/** Sync after Baton's advance to built, before delivering the runner's view of that arrival. */
async function advanceIntoCi(req: Request): Promise<Response> {
  const leg = new URL(req.url).pathname.endsWith('/advance') ? (await req.clone().json()).leg : null;
  const reply = await hostCall(req);
  if (leg !== 'check' || !reply.ok) return reply;
  const advance = await reply.json();
  expect(advance.station).toBe('built');
  await home.post({ 'T-1': placed('built', [['build', 'built']], [['check', 'waiting', 'ci']]) });
  const next = await rows("SELECT leg, state, waiting_on FROM ticket_next_legs WHERE ticket_id = 'docs:T-1'");
  return Response.json({ ...advance, next });
}

/** Move the runner's clock to `t` and wait for a beat at `t` to land: its state file's `last_ok`,
 *  which the runner's own lease check reads (R-BTN-26), reaches `t`. */
async function beatAt(runner: Runner, t: number): Promise<void> {
  clock.now = t;
  const file = stateFiles.get(runner)!;
  await until(() => existsSync(file) && (JSON.parse(readFileSync(file, 'utf8')).last_ok ?? 0) >= t, Boolean, `a beat at ${t}`);
}

/** Wait until `pid` is gone — a killed process group's proof. */
async function untilDead(pid: number): Promise<boolean> {
  for (let i = 0; i < 400; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await new Promise((r2) => setTimeout(r2, 10));
  }
  return false;
}

const ABORTABLE = `await new Promise((resolve) => {
  const t = setInterval(() => { if (ctx.signal.aborted) { clearInterval(t); resolve(); } }, 10);
  setTimeout(() => { clearInterval(t); resolve(); }, 30000);
});`;

beforeEach(async () => {
  clock.now = T0;
  await setClock(T0);
  home = new RelayCourse();
  await cutover();
});

afterEach(async () => {
  for (const r of runners.splice(0)) r.stop();
  home.dispose();
});

describe('S-BTN-41 the runner', () => {
  it.each([['runner', 'start'], ['run']].map((command) => ({ command })))('S-BTN-449: checkout CLI $command strips credentials before starting esbuild', ({ command }) => {
    const bearer = `bak_${'a'.repeat(16)}_${'b'.repeat(64)}`;
    const keyFile = join(home.root, 'checkout-key');
    writeFileSync(keyFile, bearer, { mode: 0o600 });
    home.commit();
    const preload = join(home.root, 'checkout-probe.cjs');
    writeFileSync(preload, `
      const child = require('node:child_process');
      const { spawn } = child;
      child.spawn = (file, args, options) => {
        if (args.some((arg) => arg.startsWith('--service=')) && args.includes('--ping')) {
          const names = ['BATON_KEY', 'BATON_KEY_FILE', 'BATON_TOKEN'];
          const present = names.filter((name) => Object.hasOwn(options?.env ?? process.env, name));
          console.log('esbuild credentials=' + JSON.stringify(present));
        }
        return spawn(file, args, options);
      };
      globalThis.fetch = async (request) => {
        if (new URL(request.url).pathname === '/v1/runner/heartbeat') {
          console.log('heartbeat authenticated=' + (request.headers.get('Authorization') === ${JSON.stringify(`Bearer ${bearer}`)}));
        }
        // Stop without taking a claim. This is a synthetic reply, not a live Baton.
        return Response.json({ code: 'client-too-old', message: 'end of checkout probe' }, { status: 426 });
      };
    `);
    const result = spawnSync(process.execPath, ['--require', preload, resolve('cli/baton.mjs'), ...command,
      '--home', home.dir, '--url', 'http://127.0.0.1:1', '--follow-course-branch', '--test-harness'], {
      env: { PATH: process.env.PATH, HOME: home.dir, BATON_KEY: 'synthetic-inline-key', BATON_KEY_FILE: keyFile, BATON_TOKEN: 'synthetic-token' },
      encoding: 'utf8', timeout: 20_000, killSignal: 'SIGKILL',
    });
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(1);
    expect(new Set(result.stdout.match(/^esbuild credentials=.*$/gm))).toEqual(new Set(['esbuild credentials=[]']));
    expect(result.stdout).toContain('heartbeat authenticated=true');
  }, 30_000);

  it.each(['fresh', 'c-prefixed'])('S-BTN-449: keeps Baton auth out of children and masks the key file and runner secret (%s)', async (mode) => {
    const bearer = `bak_${'a'.repeat(16)}_${'b'.repeat(64)}`;
    const material = `  ${bearer}  `; // The prefix masker alone would leave the spaces.
    const inline = 'synthetic-inline-first\nsynthetic-inline-second';
    const keyBlock = '-----BEGIN OPENSSH PRIVATE KEY-----\nsynthetic-key-body\n-----END OPENSSH PRIVATE KEY-----';
    const keyFile = join(home.root, 'key');
    writeFileSync(keyFile, material, { mode: 0o600 });
    const state = join(home.dir, '.cache', 'immediately-run', 'baton', 'credentials-test.json');
    const names = ['BATON_KEY', 'BATON_KEY_FILE', 'BATON_TOKEN'];
    const config = join(home.root, 'runner.json');
    const hostProbe = join(home.root, 'host-probe.json');
    const envCheck = `JSON.stringify(${JSON.stringify(names)}.filter((name) => Object.hasOwn(process.env, name)))`;
    writeFileSync(config, JSON.stringify({ capabilities: [{ name: 'agent-venue', check: [process.execPath, '-e',
      `require('node:fs').writeFileSync(${JSON.stringify(hostProbe)}, ${envCheck})`] }] }));
    home.write('.baton/courses/relay/legs/build.mjs', legFile(`
      console.error('leg-env=' + ${envCheck});
      console.error('file=[' + readFileSync(${JSON.stringify(keyFile)}, 'utf8') + ']');
      console.error('secret=[' + JSON.parse(readFileSync(${JSON.stringify(state)}, 'utf8')).secret + ']');
      return { suspend: true, reached: 'built' };
    `).replace('export async function close(ctx, result) {', `export async function close(ctx, result) {
      console.error(${JSON.stringify(keyBlock)});
      console.error('close diagnostic!');`
    ).replace('export async function handoff(ctx) {', `export async function handoff(ctx) {
      console.error('inline=[' + ${JSON.stringify(inline)} + ']');
      console.error('handoff diagnostic!');`));
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    vi.stubEnv('BATON_PARENT', undefined);
    vi.stubEnv('BATON_KEY', inline);
    vi.stubEnv('BATON_KEY_FILE', keyFile);
    vi.stubEnv('BATON_TOKEN', 'unused-test-token');
    vi.stubEnv('HOME', home.dir);
    // At EOF the masker hides a possible secret prefix. The "!" keeps the final "c" unambiguous.
    const seeded = 'c' + '9'.repeat(63);
    if (mode === 'c-prefixed') new StateFile(state).set({ secret: seeded });
    const requests: { path: string; secret: string | null }[] = [];
    const logs: string[] = [];
    const handlers = new Set(process.listeners('SIGTERM'));
    const drain = () => process.listeners('SIGTERM').find((handler) => !handlers.has(handler));
    const running = runMain([
      '--home', home.dir, '--hostname', 'vm-a', '--session', 'credentials-test', '--url', ORIGIN,
      '--repository', 'docs', '--follow-course-branch', '--config', config, '--beat-every-ms', '50', '--verbose',
    ], { log: (line) => logs.push(line), transport: async (req) => {
      if (req.headers.get('Authorization') !== `Bearer ${bearer}`) return new Response(null, { status: 401 });
      requests.push({ path: new URL(req.url).pathname, secret: req.headers.get('X-Runner-Secret') });
      const headers = new Headers(req.headers);
      headers.set('Authorization', `Bearer ${TOKENS['vm-a']}`);
      return hostCall(new Request(req, { headers }));
    } }).then((code) => ({ code }), (error: unknown) => ({ error }));
    try {
      await vi.waitFor(() => expect(drain()).toBeDefined());
      await until(() => rows('SELECT end_reason FROM claims WHERE end_reason IS NOT NULL'), (values) => values.length > 0);
      expect(await rows('SELECT end_reason FROM claims')).toEqual([{ end_reason: 'suspended:built' }]);
      const secret = JSON.parse(readFileSync(state, 'utf8')).secret;
      if (mode === 'c-prefixed') expect(secret).toBe(seeded);
      expect(requests).toContainEqual({ path: '/v1/runner/heartbeat', secret });
      expect(requests).toContainEqual(expect.objectContaining({ path: expect.stringMatching(/\/end$/), secret }));
      expect(readFileSync(hostProbe, 'utf8')).toBe('[]');
      const output = logs.join('\n');
      expect(output).toContain('leg-env=[]');
      expect(output).toContain('file=[***]');
      expect(output).toContain('secret=[***]');
      expect(output).not.toContain(bearer);
      expect(output).not.toContain(secret);
      expect(output).toContain('baton: close: ***');
      expect(output).toContain('baton: close: close diagnostic!');
      expect(output).toContain('baton: handoff: inline=[');
      expect(output).toContain('baton: handoff: ***]');
      expect(output).toContain('baton: handoff: handoff diagnostic!');
      expect(output).not.toContain('synthetic-key-body');
      for (const fragment of inline.split('\n')) expect(output).not.toContain(fragment);
    } finally {
      drain()?.('SIGTERM');
      try { expect(await running).toEqual({ code: 0 }); } finally { vi.unstubAllEnvs(); }
    }
  });

  it('S-BTN-390 settles a runner suspension without next before another sync', async () => {
    const graph = { ...relay, legs: { ...relay.legs,
      decide: { kind: 'person', from: ['checked'], to: ['adjudicated'], asks: 'owner' },
    } };
    home.write('.baton/courses/relay/course.json', JSON.stringify(graph));
    home.leg('check', `return { reached: 'checked', next: null, suspend: true, detail: 'checks passed in the relay' };`);
    home.commit();
    await home.postWithHistory({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) }, undefined, { course: graph });

    expect(await makeRunner().runOnce()).toMatchObject({ ticket: 'docs:T-1', end_reason: 'suspended:checked' });
    expect(await rows('SELECT station, path_len, next_leg, next_source FROM ticket_stations WHERE ticket_id = ?', 'docs:T-1')).toEqual([
      { station: 'checked', path_len: 2, next_leg: 'decide', next_source: 'baton' },
    ]);
    expect(await withCore((core) => core.questions.queuedQuestions('docs'))).toEqual([
      expect.objectContaining({ ticket_id: 'docs:T-1', leg: 'decide', text: { question: 'what next?' } }),
    ]);
    expect(await rows('SELECT leg, to_station, evidence FROM claim_legs')).toEqual([
      { leg: 'check', to_station: 'checked', evidence: home.sha() },
    ]);
    const history = await withCore((core) => core.history.list('docs:T-1', null, 50).rows);
    expect(history.filter((row) => 'kind' in row && row.kind === 'leg-finished')).toEqual([
      expect.objectContaining({ leg: 'check', reached: 'checked', detail: {
        evidence: home.sha(), end_detail: 'checks passed in the relay',
      } }),
    ]);
  });

  it.each([
    ['builtin', 'declarative'],
    ['pinned', 'declarative'],
    ['builtin', 'callback'],
  ])('runs a differently quoted third harness on %s with %s store paths (B-390)', async (executorKind, pathKind) => {
    const store = 'third harness.store';
    const runnerData = join(home.dir, 'runner-data');
    const executorData = executorKind === 'builtin' ? runnerData : join(home.dir, 'executor-data');
    mkdirSync(executorData);
    home.write('.baton/baton.json', JSON.stringify({ course: 'relay', skills_version: 3, agent_command: 'node  ".baton/third-agent.mjs"' }));
    home.write('.baton/third-agent.mjs', `import { appendFileSync } from 'node:fs';
      import { join } from 'node:path';
      for (let i = 0; i < 24; i++) {
        appendFileSync(join(process.env.THIRD_HARNESS_DATA, ${JSON.stringify(store)}), 'active\\n');
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      console.log('built');`);
    const standard = stubSource({
      ...builtIn('draft-ticket')!, id: 'relay',
      legs: { build: { ask: { name: 'outcome', values: ['built'] }, positions: { built: { suspend: true, reached: 'built', next: 'check' } } } },
    }, 'build');
    // B-281: the stub is compiled from the typed runtime; this copy shortens its idle bound.
    const idle = 'const AGENT_IDLE_MS = 900_000;';
    const bundle = await build({
      stdin: { contents: standard, resolveDir: process.cwd() },
      bundle: true, platform: 'node', format: 'esm', write: false,
      plugins: [{
        name: 'short-idle',
        setup(b) {
          b.onLoad({ filter: /stub-runtime\.ts$/ }, (args) => {
            const text = readFileSync(args.path, 'utf8');
            expect(text).toContain(idle);
            // Hold B-407's CPU signal quiet so only store writes can keep the agent alive.
            expect(text).toContain('treeCpuMs(child.pid)');
            return { contents: text.replace(idle, 'const AGENT_IDLE_MS = 1000;').replaceAll('treeCpuMs(child.pid)', 'null'), loader: 'ts' };
          });
        },
      }],
    });
    home.write('.baton/courses/relay/legs/standard.mjs', bundle.outputFiles[0].text);
    home.write('.baton/courses/relay/legs/build.mjs', `${legFile(null)}\nexport { run } from './standard.mjs';\n`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    let executor = 'builtin';
    if (executorKind === 'pinned') {
      const dir = join(home.dir, 'executor');
      await build({
        stdin: { resolveDir: process.cwd(), contents: `
          import { builtinExecutor } from './src/runner/executor';
          export function createExecutor() {
            const inner = builtinExecutor();
            return { ...inner, exec(handle, argv, options) {
              return inner.exec(handle, argv, { ...options, env: { ...options.env, THIRD_HARNESS_DATA: ${JSON.stringify(executorData)} } });
            } };
          }` },
        bundle: true, platform: 'node', format: 'esm', outfile: join(dir, 'executor.mjs'),
      });
      executor = `pinned:${dir}@sha256:${bundleDigest(dir)}`;
    }
    const third: HarnessAdapter = {
      name: 'third-agent', agentCommand: 'node .baton/third-agent.mjs',
      activityPaths: pathKind === 'callback'
        ? (_checkout, { env }) => env.THIRD_HARNESS_DATA ? [join(env.THIRD_HARNESS_DATA, store)] : []
        : [{ env: 'THIRD_HARNESS_DATA', path: store }],
      usage: () => ({ records: [], children: [] }),
    };
    vi.stubEnv('BATON_PARENT', undefined);
    vi.stubEnv('BATON_TOKEN', TOKENS['vm-a']);
    vi.stubEnv('BATON_KEY', undefined);
    vi.stubEnv('BATON_KEY_FILE', undefined);
    vi.stubEnv('HOME', home.dir);
    vi.stubEnv('THIRD_HARNESS_DATA', runnerData);
    vi.stubEnv('BATON_AGENT_WRAPPER', undefined);
    const handlers = new Set(process.listeners('SIGTERM'));
    let finished = false;
    const running = runMain([
      '--harness', third.name, '--home', home.dir, '--hostname', 'vm-a', '--session', 'third-harness',
      '--url', ORIGIN, '--repository', 'docs', '--executor', executor, '--beat-every-ms', '50', '--follow-course-branch',
    ], { harnesses: [...HARNESS_ADAPTERS, third], transport: hostCall, fetch: () => {}, log: () => {} })
      .then((code) => ({ code }), (error: unknown) => ({ error }))
      .finally(() => { finished = true; });
    const drain = () => process.listeners('SIGTERM').find((handler) => !handlers.has(handler));
    try {
      await vi.waitFor(() => expect(drain()).toBeDefined());
      await until(async () => {
        if (finished) throw new Error('runner stopped before completing its leg');
        return rows('SELECT end_reason FROM claims WHERE end_reason IS NOT NULL');
      }, (values) => values.length > 0, 'the leg to end');
      expect(await rows('SELECT end_reason FROM claims')).toEqual([{ end_reason: 'suspended:built' }]);
      expect(await rows('SELECT harness FROM runners WHERE session_name = ?', 'third-harness')).toEqual([{ harness: third.name }]);
      expect(readFileSync(join(executorData, store), 'utf8')).toBe('active\n'.repeat(24));
      if (executorKind === 'pinned') expect(existsSync(join(runnerData, store))).toBe(false);
    } finally {
      if (!finished) drain()?.('SIGTERM');
      try { expect(await running).toEqual({ code: 0 }); } finally { vi.unstubAllEnvs(); }
    }
  }, 30_000);

  it('claims and finishes without adoption, taking only the legs each result names', async () => {
    home.leg('build', `out(ctx, { leg: 'build', parent: process.env.BATON_PARENT ?? null, hasState: !!process.env.BATON_STATE, hasOldMarkers: !!(process.env.IR_BATON_PARENT || process.env.IR_BATON_STATE), session: ctx.session ?? null, run: ctx.run });
  return { reached: 'built', next: 'check', session: 's-1' };`);
    home.leg('check', `out(ctx, { leg: 'check', session: ctx.session ?? null, run: ctx.run });
  return { reached: 'checked', next: 'merge', bars: ['family:anthropic'] };`);
    home.leg('merge', `out(ctx, { leg: 'merge', run: ctx.run });
  return { reached: 'merged' };`, true);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    const adoptionCalls: string[] = [];
    const out = await makeRunner({}, async (req) => {
      const { pathname } = new URL(req.url);
      if (pathname === '/v1/runner/mode' || pathname === '/v1/runner/shadow-report') {
        adoptionCalls.push(`${req.method} ${pathname}`);
        return new Response(null, { status: 404 });
      }
      const res = await hostCall(req);
      if (pathname !== '/v1/runner/heartbeat' || !res.ok) return res;
      const { mode: _mode, ...answer } = await res.json() as Record<string, unknown>;
      return Response.json(answer);
    }).runOnce();
    expect(adoptionCalls).toEqual([]);
    expect(out).toMatchObject({ ticket: 'docs:T-1', end_reason: 'done', reached: 'merged' });
    expect(await rows('SELECT status, end_reason FROM claims')).toEqual([{ status: 'completed', end_reason: 'done' }]);
    // The merge advance carried the check result's bars on the edge (R-BTN-63).
    expect(await rows('SELECT leg, to_station, bars FROM claim_legs ORDER BY seq')).toEqual([
      { leg: 'build', to_station: 'built', bars: '[]' },
      { leg: 'check', to_station: 'checked', bars: '[]' },
      { leg: 'merge', to_station: 'merged', bars: '["family:anthropic"]' },
    ]);
    // The leg session's env named its parent and the runner's state file (it registers no runner
    // of its own); the session token travelled from build's result into check's ctx. Each leg's
    // run number is 1 on its first run — the path gains a leg only when it finishes.
    const lines = home.evidence();
    // B-97: the leg's env carries BATON_PARENT and BATON_STATE only — the transition's IR_ names
    // are no longer set beside them.
    expect(JSON.parse(lines[0])).toMatchObject({ leg: 'build', parent: expect.stringMatching(/^\d+$/), hasState: true, run: 1 });
    // B-97: the runner inherits its own environment, so only a run that starts without the old
    // names can say they were not set beside the new ones — true of a runner, not of this test's
    // own shell when it is itself a leg.
    if (!process.env.IR_BATON_PARENT && !process.env.IR_BATON_STATE) expect(JSON.parse(lines[0]).hasOldMarkers).toBe(false);
    expect(JSON.parse(lines[2])).toMatchObject({ leg: 'check', session: 's-1', run: 1 });
    // close ran for every leg (git before the report, R-BTN-83); a done end writes no hand-off.
    expect(lines.filter((l) => l.startsWith('close '))).toEqual(['close build', 'close check', 'close merge']);
    expect(lines.some((l) => l.startsWith('handoff'))).toBe(false);
    expect(home.closes()).toHaveLength(3);
  }, 30_000);

  // R-BTN-109 (B-3, baton#69 round 2): a result's outputs travel on the advance and the done end;
  // an arrival without its station's entry outputs is given up contract-output.
  const ENTRY = { ...relay, stations: { ...relay.stations, built: { ...relay.stations.built, entry: [{ output: 'artifact', schema: 'std:url@1' }] } } };
  const ARTIFACT = `[{ name: 'artifact', schema: 'std:url@1', value: { url: 'https://example.test/a' } }]`;

  it('a result\'s outputs reach Baton and meet the station\'s entry', async () => {
    home.write('.baton/courses/relay/course.json', `${JSON.stringify(ENTRY, null, 2)}\n`);
    home.leg('build', `return { reached: 'built', next: 'check', outputs: ${ARTIFACT} };`);
    home.leg('check', `return { reached: 'checked', next: 'merge' };`);
    home.leg('merge', `return { reached: 'merged' };`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) }, undefined, { course: ENTRY });
    expect(await makeRunner().runOnce()).toMatchObject({ ticket: 'docs:T-1', end_reason: 'done', reached: 'merged' });
  }, 30_000);

  it('an arrival without its entry outputs is given up: released cannot-finish:contract-output', async () => {
    home.write('.baton/courses/relay/course.json', `${JSON.stringify(ENTRY, null, 2)}\n`);
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) }, undefined, { course: ENTRY });
    expect(await makeRunner().runOnce()).toMatchObject({ ticket: 'docs:T-1', end_reason: 'released:cannot-finish:contract-output' });
    expect(await rows('SELECT status, end_reason FROM claims')).toEqual([{ status: 'released', end_reason: 'released:cannot-finish:contract-output' }]);
  }, 30_000);

  it('S-BTN-72: the second leg posts an outside need without outputs, a close, or an intervening sync', async () => {
    const config = { ...ENTRY, legs: { ...ENTRY.legs, check: { ...ENTRY.legs.check,
      outputs: { decision: { schema: 'std:decision@1' } },
    } } };
    const start = { 'T-1': placed('filed', [], [['build', 'ready']]) };
    home.write('.baton/courses/relay/course.json', `${JSON.stringify(config, null, 2)}\n`);
    home.leg('build', `return { reached: 'built', next: 'check', outputs: ${ARTIFACT} };`);
    const needs = [{ kind: 'person', text: 'Confirm the build on the owner host' }];
    home.leg('check', `return { reached: 'built', next: 'check', suspend: true, needs: ${JSON.stringify(needs)} };`);
    home.commit();
    await home.post(start, undefined, { course: config });
    const ends: unknown[] = [];
    const transport = async (req: Request) => {
      if (new URL(req.url).pathname.endsWith('/end')) ends.push(await req.clone().json());
      return hostCall(req);
    };
    expect(await makeRunner({}, transport).runOnce()).toMatchObject({ end_reason: 'suspended:built', reached: 'built' });
    expect(ends).toMatchObject([{ end_reason: 'suspended:built', next: 'check', needs }]);
    expect(ends[0]).not.toHaveProperty('ended_at_sha');
    expect(home.evidence()).toEqual(['close build', 'handoff check']);
    // Even a later sync still reporting the old path cannot rewind this requeue.
    await home.post(start, undefined, { course: config });
    expect(await rows("SELECT station, path, next_leg FROM ticket_stations WHERE ticket_id = 'docs:T-1'")).toEqual([
      { station: 'built', path: JSON.stringify([{ leg: 'build', reached: 'built' }]), next_leg: 'check' },
    ]);
  }, 30_000);

  it.each([
    { accepted: true },
    { accepted: false },
  ])('S-BTN-508: an advance refused for another reason settles with outputs (3-r3-2) and checks proposal reach (accepted: $accepted)', async ({ accepted }) => {
    // check may not be taken by the key that built: the runner's advance into it is refused,
    // rule chain, and it suspends at built — an arrival carrying build's outputs.
    const CHAINED = { ...ENTRY, legs: { ...ENTRY.legs, check: { ...ENTRY.legs.check, no_chain_from: ['build'] } } };
    home.write('.baton/courses/relay/course.json', `${JSON.stringify(CHAINED, null, 2)}\n`);
    const [{ github }] = await rows<{ github: string }>("SELECT github FROM repositories WHERE id = 'docs'");
    const url = `https://${accepted ? `GITHUB.COM/${github}` : 'github.com/other/code'}/pull/7#issuecomment-42`;
    home.leg('build', `return { reached: 'built', next: 'check', outputs: ${ARTIFACT}, follow_up: ${JSON.stringify(url)} };`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) }, [ticket('T-1', { course_id: 'relay', repos: ['other/code'] })], { course: CHAINED });
    expect(await makeRunner().runOnce()).toMatchObject({ ticket: 'docs:T-1', end_reason: 'suspended:built', reached: 'built' });
    expect(await rows('SELECT status, end_reason FROM claims')).toEqual([{ status: 'completed', end_reason: 'suspended:built' }]);
    expect(await rows("SELECT url FROM conditions WHERE type = 'baton.follow-up-proposed'")).toEqual(accepted ? [{ url }] : []);
  }, 30_000);

  it('S-BTN-72: a whole-ticket wait posted during build refuses check and suspends at built', async () => {
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.leg('check', `return { reached: 'checked', next: 'merge' };`);
    home.commit();
    const stations = { 'T-1': placed('filed', [], [['build', 'ready']]), 'T-2': placed('filed', [], [['build', 'ready']]) };
    const target = ticket('T-2', { course_id: 'relay' });
    await home.post(stations, [ticket('T-1', { course_id: 'relay' }), target]);
    let refused: unknown;
    const runner = makeRunner({}, async (req) => {
      if (!new URL(req.url).pathname.endsWith('/advance') || (await req.clone().json()).leg !== 'check') return hostCall(req);
      await home.post(stations, [ticket('T-1', { course_id: 'relay', depends_at: [{ ticket: 'T-2', done: true }] }), target]);
      const response = await hostCall(req);
      refused = await response.clone().json();
      return response;
    });
    expect(await runner.runOnce()).toMatchObject({ ticket: 'docs:T-1', end_reason: 'suspended:built', reached: 'built' });
    expect(refused).toMatchObject({ code: 'blocked' });
    expect(await rows('SELECT leg, to_station FROM claim_legs ORDER BY seq')).toEqual([{ leg: 'build', to_station: 'built' }]);
  }, 30_000);

  it('S-BTN-63: a refused advance preserves the evidence of a finished self-loop', async () => {
    const CHAINED = { ...relay, legs: {
      ...relay.legs,
      check: { from: ['built'], to: ['built', 'checked'], max_runs: 2 },
      merge: { ...relay.legs.merge, from: ['built', 'checked'], no_chain_from: ['build'] },
    } };
    home.write('.baton/courses/relay/course.json', `${JSON.stringify(CHAINED, null, 2)}\n`);
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.leg('check', `return { reached: 'built', next: 'merge' };`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) }, undefined, { course: CHAINED });
    expect(await makeRunner().runOnce()).toMatchObject({ end_reason: 'suspended:built', reached: 'built' });
    expect(await rows('SELECT leg, to_station, evidence, abandoned_at FROM claim_legs ORDER BY seq')).toMatchObject([
      { leg: 'build', to_station: 'built' },
      { leg: 'check', to_station: 'built', evidence: home.sha(), abandoned_at: null },
    ]);
  }, 30_000);

  it.each(['built', 'filed', 'removed'])('S-BTN-37: removing a self-loop with check at %s frees the claim and slot', async (from) => {
    const loop = { ...relay, legs: { ...relay.legs,
      check: { from: ['built'], to: ['built', 'checked'], max_runs: 2 },
      merge: { ...relay.legs.merge, from: ['built', 'checked'] },
    } };
    home.write('.baton/courses/relay/course.json', `${JSON.stringify(loop, null, 2)}\n`);
    home.leg('check', `return { reached: 'built', next: 'merge' };`);
    home.leg('build', `return { reached: 'built', next: 'merge' };`);
    home.commit();
    const atCheck = placed('built', [['build', 'built']], [['check', 'ready']]);
    await home.postWithHistory({ 'T-1': atCheck }, undefined, { course: loop });
    const removed = from === 'removed';
    const runner = makeRunner({ bounds: { maxLegs: 1 }, courses: [{ course: 'relay', version: 4 }] }, async (req) => {
      if (new URL(req.url).pathname.endsWith('/end') && (await req.clone().json()).finished_self_loop) {
        // The closing commit exists before the snapshot changes or removes check.
        expect(home.git('log', '-1', '--format=%s')).toBe('baton:close check');
        const { check, ...others } = loop.legs;
        const changed = { ...loop, legs: { ...others, [removed ? 'verify' : 'check']: { ...check, from: [removed ? 'built' : from], to: ['checked'] } } };
        await home.post({ 'T-1': atCheck, 'T-2': placed('filed', [], [['build', 'ready']]) },
          [ticket('T-1', { course_id: 'relay' }), ticket('T-2', { course_id: 'relay' })],
          { version: 4, min_runner_version: removed ? 4 : 3, course: changed });
      }
      return hostCall(req);
    });
    const end_reason = removed ? 'released:course-changed' : 'suspended:built';
    expect(await runner.runOnce()).toMatchObject({ ticket: 'docs:T-1', end_reason, handoff: 'https://example.test/handoff/check' });
    expect(await rows('SELECT version FROM courses WHERE id = ?', 'relay')).toEqual([{ version: 4 }]);
    expect(await rows('SELECT status, end_reason, failed_attempt FROM claims')).toEqual([
      { status: removed ? 'released' : 'completed', end_reason, failed_attempt: 0 },
    ]);
    expect(await runner.runOnce()).toMatchObject({ ticket: 'docs:T-2', end_reason: 'suspended:built' });
  });

  it('a done end whose outputs fail its arrival is given up the same way', async () => {
    const END = { ...relay, stations: { ...relay.stations, merged: { ...relay.stations.merged, entry: [{ output: 'artifact', schema: 'std:url@1' }] } } };
    home.write('.baton/courses/relay/course.json', `${JSON.stringify(END, null, 2)}\n`);
    home.leg('merge', `return { reached: 'merged', outputs: [{ name: 'artifact', schema: 'std:url@1', value: { url: 'not a url' } }] };`);
    home.commit();
    await home.postWithHistory({ 'T-1': placed('checked', [['build', 'built'], ['check', 'checked']], [['merge', 'ready']]) }, undefined, { course: END });
    expect(await makeRunner().runOnce()).toMatchObject({ ticket: 'docs:T-1', end_reason: 'released:cannot-finish:contract-output' });
  }, 30_000);

  it('S-BTN-52: a delivered timeout refusing the successor ends the current run with a hand-off', async () => {
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.leg('check', `ev(ctx, 'run check'); return { reached: 'checked' };`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    const runner = makeRunner({}, async (req) => {
      if (new URL(req.url).pathname.endsWith('/advance') && (await req.clone().json()).leg === 'check') {
        // Delivery can race the close; the runner may learn of it first from this refusal.
        return Response.json({ code: 'not-eligible', rule_code: 'leg-timeout', message: 'the current run has a delivered leg-timeout release' }, { status: 409 });
      }
      return hostCall(req);
    });
    expect(await runner.runOnce()).toMatchObject({ end_reason: 'released:leg-timeout', handoff: 'https://example.test/handoff/build' });
    expect(home.evidence()).toEqual(['close build', 'handoff build']);
    expect(await rows('SELECT status, end_reason FROM claims')).toEqual([{ status: 'released', end_reason: 'released:leg-timeout' }]);
    expect(await rows('SELECT leg FROM claim_legs')).toEqual([{ leg: 'build' }]);
  }, 30_000);

  it.each(['during terminal close', 'after the terminal end is parked'])('S-BTN-52: a timeout delivered %s refuses done and writes a hand-off', async (when) => {
    const parkEnd = when === 'after the terminal end is parked';
    const timed = { ...relay, legs: { ...relay.legs, merge: { ...relay.legs.merge, max_duration: 60 } } };
    const outsidePush = (name: string) => `git(ctx, 'update-ref', '-m', 'update by push', 'refs/remotes/outside/${name}', git(ctx, 'rev-parse', 'HEAD'));`;
    home.write('.baton/courses/relay/course.json', JSON.stringify(timed));
    if (parkEnd) home.leg('build', `
      ev(ctx, 'run build');
      while (!existsSync(${JSON.stringify(join(home.dir, '.baton/resume-build'))})) await new Promise(resolve => setTimeout(resolve, 10));
      return { reached: 'built' };
    `);
    home.write('.baton/courses/relay/legs/merge.mjs', legFile(`return { reached: 'merged' };`).replace(
      "  return git(ctx, 'rev-parse', 'HEAD');",
      `  git(ctx, 'remote', 'add', 'outside', 'https://example.test/other/outside.git');
  ${outsidePush('close')}
  while (!existsSync(at(ctx, 'resume-close'))) await new Promise(resolve => setTimeout(resolve, 10));
  return git(ctx, 'rev-parse', 'HEAD');`,
    ).replace("  return 'https://example.test/handoff/' + ctx.leg;", `
  ${parkEnd ? "while (!existsSync(at(ctx, 'resume-handoff'))) await new Promise(resolve => setTimeout(resolve, 10));" : ''}
  ${outsidePush('handoff')}
  return 'https://example.test/handoff/' + ctx.leg;`));
    home.commit();
    const first = { 'T-1': placed('checked', [['build', 'built'], ['check', 'checked']], [['merge', 'ready']]) };
    await home.postWithHistory(first, undefined, { course: timed });
    const ends: string[] = [];
    const audits: unknown[] = [];
    let otherClaimBeats = 0;
    let timeoutRefusals = 0;
    let sendBeat: (() => Promise<Response>) | undefined;
    const clonesDir = join(home.dir, 'clones');
    const runner = makeRunner({ beatEvery: 60_000, clonesDir }, async (req) => {
      const path = new URL(req.url).pathname;
      if (path.endsWith('/end') && path.split('/').at(-2) === String(claimId)) {
        const { end_reason, scope_exceeded } = await req.clone().json();
        const first = !ends.includes(end_reason);
        ends.push(end_reason);
        if (end_reason === 'released:leg-timeout') audits.push(scope_exceeded);
        // Drop the original done and the first attempt at sending its replacement.
        if (parkEnd && first) throw new Error('dropped end request');
        const response = await hostCall(req);
        if ((await response.clone().json()).rule_code === 'leg-timeout') timeoutRefusals++;
        return response;
      }
      if (path === '/v1/runner/heartbeat') {
        const body = await req.clone().json();
        if (body.legs_finished?.length) {
          delete body.legs_finished;
          delete body.leg_finished;
          sendBeat = () => hostCall(new Request(req.url, { method: 'POST', headers: req.headers, body: JSON.stringify(body) }));
        }
        const response = await hostCall(req);
        if ((await response.clone().json()).claims?.some((claim: { ticket_id: string }) => claim.ticket_id === 'docs:T-2')) otherClaimBeats++;
        return response;
      }
      return hostCall(req);
    });
    let claimId: number;
    let second: ReturnType<Runner['runOnce']> | undefined;
    let secondOutcome: Awaited<ReturnType<Runner['runOnce']>> | undefined;
    const result = runner.runOnce();
    try {
      await until(() => home.evidence().filter(line => line === 'close merge'), (values) => values.length > 0);
      const [{ id, deadline_at }] = await rows<{ id: number; deadline_at: number }>('SELECT id, deadline_at FROM claims');
      claimId = id;
      expect(sendBeat).toBeDefined();
      if (parkEnd) {
        await home.post({ ...first, 'T-2': placed('filed', [], [['build', 'ready']]) }, [ticket('T-1', { course_id: 'relay' }), ticket('T-2', { course_id: 'relay' })], { course: timed });
        const [{ id: runnerId }] = await rows<{ id: number }>('SELECT id FROM runners');
        await grantRunnerConcurrency(runnerId, 2);
        runner.localConcurrency(2);
        await runner.tick();
        second = runner.runOnce().then((outcome) => secondOutcome = outcome);
        await until(() => {
          if (secondOutcome !== undefined) throw new Error(`The other claim did not stay running: ${JSON.stringify(secondOutcome)}`);
          return existsSync(join(clonesDir, '1/.baton/evidence.jsonl'));
        });
        home.write('.baton/resume-close', '');
        await until(() => ends.length, (n) => n === 1);
      }
      expect(deadline_at).toBe(T0 + 40 * 60_000);
      // Move in steps shorter than the lease while the close is blocked.
      for (let now = T0 + 10 * 60_000; now <= deadline_at; now += 10 * 60_000) {
        await setClock(now);
        const response = await sendBeat!();
        expect(response.status, await response.text()).toBe(200);
      }
      await tick();
      const delivery = await (await sendBeat!()).json();
      // Leave the heartbeat reply outside the runner: the end refusal is how it learns of delivery.
      expect(delivery.messages).toEqual([expect.objectContaining({ payload: expect.objectContaining({ reason: 'leg-timeout' }) })]);
      if (parkEnd) {
        const firstBeat = runner.tick(); // refuses the parked done and enters the blocked hand-off
        let nextBeat: Promise<void> | undefined;
        try {
          await until(() => home.evidence().includes('handoff merge'));
          let anotherBeat = false;
          nextBeat = firstBeat.then(async () => {
            const before = otherClaimBeats;
            await runner.tick();
            anotherBeat = otherClaimBeats > before;
          });
          await until(() => anotherBeat, Boolean, 'a beat carrying the other claim while the hand-off is blocked');
          expect(timeoutRefusals).toBe(1);
          expect(ends).toEqual(['done', 'done']);
        } finally {
          home.write('.baton/resume-handoff', '');
          await firstBeat;
          await nextBeat;
        }
        await result; // first timeout end was dropped; the hand-off is complete and the replacement stands
        expect(await rows("SELECT status FROM messages WHERE kind = 'release'")).toEqual([{ status: 'delivered' }]);
        await runner.tick(); // retries the replacement, not the refused done
        await until(() => rows(`SELECT status FROM claims WHERE id = ${claimId}`), (rows) => rows[0]?.status === 'released');
        expect(ends).toEqual(['done', 'done', 'released:leg-timeout', 'released:leg-timeout']);
      }
    } finally {
      home.write('.baton/resume-close', '');
      home.write('.baton/resume-handoff', '');
      home.write('.baton/resume-build', '');
      if (parkEnd) runner.stop();
      await result;
      if (second) await second;
    }
    expect(await result).toMatchObject({ end_reason: 'released:leg-timeout', handoff: 'https://example.test/handoff/merge' });
    expect(home.evidence()).toEqual(['close merge', 'handoff merge']);
    const report = { actions: ['close', 'handoff'].map((ref) => ({ kind: 'push', target: 'other/outside', ref: `refs/heads/${ref}` })), dropped: 0 };
    expect(audits).toEqual(parkEnd ? [report, report] : [report]);
    expect(await rows(`SELECT status, end_reason, failed_attempt FROM claims WHERE id = ${claimId!}`))
      .toEqual([{ status: 'released', end_reason: 'released:leg-timeout', failed_attempt: 1 }]);
  }, 45_000);

  it('holds the claim through a short ci wait and goes on when it clears', async () => {
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.leg('check', `return { reached: 'checked', next: 'merge' };`);
    home.leg('merge', `return { reached: 'merged' };`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    // The heartbeat is the only thing that moves a claim's sky while the runner waits. It starts
    // before the claim, as `work()` starts it (round 5, finding 2: `tick` awaits the beat in
    // flight, so the boot beat registers and settles before the claim goes out).
    const runner = makeRunner({}, advanceIntoCi);
    runner.start();
    const done = runner.runOnce();
    await until(() => rows(`SELECT 1 FROM claim_legs WHERE leg = 'build'`), (values) => values.length > 0);
    // The test transport posts CI readiness after the real advance to built.
    await until(() => rows(`SELECT 1 FROM claim_legs WHERE leg = 'check'`), (values) => values.length > 0);
    // The claim is held through the wait — check started only when the wait cleared? No: the
    // advance started check, the wait governs running it. The claim stays active meanwhile.
    expect(await rows('SELECT status FROM claims')).toEqual([{ status: 'active' }]);
    expect(await rows('SELECT leg, started_at FROM claim_legs')).toHaveLength(2);
    await until(() => rows(`SELECT 1 FROM ticket_next_legs WHERE ticket_id = 'docs:T-1' AND waiting_on = 'ci'`), (values) => values.length > 0);
    // The wait clears (R-BTN-40's re-read at each heartbeat) and the leg runs to the end.
    await home.post({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) });
    expect(await done).toMatchObject({ end_reason: 'done', reached: 'merged' });
    expect(await rows('SELECT leg FROM claim_legs ORDER BY seq')).toEqual([{ leg: 'build' }, { leg: 'check' }, { leg: 'merge' }]);
  }, 30_000);

  it('a short wait that never clears suspends after 30 minutes', async () => {
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    // The heartbeat starts before the claim (see the short-wait test above).
    const runner = makeRunner({}, advanceIntoCi);
    runner.start();
    const done = runner.runOnce();
    await until(() => rows(`SELECT 1 FROM claim_legs WHERE leg = 'build'`), (values) => values.length > 0);
    await until(() => rows(`SELECT 1 FROM claim_legs WHERE leg = 'check'`), (values) => values.length > 0);
    await new Promise((r) => setTimeout(r, 120));
    expect(await rows('SELECT status FROM claims')).toEqual([{ status: 'active' }]); // still waiting
    // The budget is spent (R-BTN-40). Time passes as on a host, in steps the lease outlives,
    // each renewed by a beat: one 31-minute jump raced the runner's own lease check (R-BTN-26)
    // against the budget, and could end `released:lease-lost`.
    for (let m = 5; m <= 25; m += 5) await beatAt(runner, T0 + m * 60_000);
    clock.now = T0 + 31 * 60_000;
    expect(await done).toMatchObject({ end_reason: 'suspended:built', reached: 'built' });
    expect(await rows('SELECT end_reason, status FROM claims')).toEqual([{ end_reason: 'suspended:built', status: 'completed' }]);
    // The waiting leg was started then given up at its from; the end names it queued again.
    expect(await rows('SELECT leg, to_station, abandoned_at IS NOT NULL AS gone FROM claim_legs')).toEqual([
      { leg: 'build', to_station: 'built', gone: 0 },
      { leg: 'check', to_station: null, gone: 1 },
    ]);
    expect(home.evidence().at(-1)).toMatch(/^handoff build/);
  }, 30_000);

  it('a release that lands during the short wait is honoured, not dropped', async () => {
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.leg('check', `return { reached: 'checked', next: 'merge' };`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    const runner = makeRunner({}, advanceIntoCi);
    runner.start();
    const done = runner.runOnce();
    await until(() => rows('SELECT 1 FROM claims'), (values) => values.length > 0);
    await until(() => rows(`SELECT 1 FROM claim_legs WHERE leg = 'check'`), (values) => values.length > 0); // the wait holds
    const runnerId = (await rows<{ id: number }>('SELECT id FROM runners ORDER BY id DESC LIMIT 1'))[0].id;
    const send = await ownerCall('/v1/ui/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ kind: 'release', confirm: true, to_runner_id: runnerId, payload: { ticket_id: 'docs:T-1', reason: 'requested' } }) });
    expect(send.status).toBe(200);
    // No leg was running when the release landed — the claim still ends released, never
    // suspended, and the message is acked because it was acted on.
    expect(await done).toMatchObject({ end_reason: 'released:requested', reached: 'built' });
    expect(await rows('SELECT end_reason FROM claims')).toEqual([{ end_reason: 'released:requested' }]);
    await until(() => rows(`SELECT 1 FROM messages WHERE status = 'acknowledged'`), (values) => values.length > 0);
    expect(home.evidence().at(-1)).toMatch(/^handoff build/); // the leg that ran writes it
  }, 30_000);

  it('a home with no .baton/baton.json serves its single course directory (docs today)', async () => {
    home.leg('check', `return { suspend: true, reached: 'checked' };`);
    rmSync(join(home.dir, '.baton', 'baton.json'));
    home.commit();
    await home.postWithHistory({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) });
    const out = await makeRunner().runOnce();
    expect(out).toMatchObject({ end_reason: 'suspended:checked' }); // ran, not stale-board
    expect(await rows('SELECT end_reason FROM claims')).toEqual([{ end_reason: 'suspended:checked' }]);
  }, 30_000);

  it('a lease lost during the short wait stops it at once, no hand-off', async () => {
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    // The heartbeat starts before the claim (see the short-wait test above).
    const runner = makeRunner({}, advanceIntoCi);
    runner.start();
    const done = runner.runOnce();
    await until(() => rows(`SELECT 1 FROM claim_legs WHERE leg = 'build'`), (values) => values.length > 0);
    await until(() => rows(`SELECT 1 FROM claim_legs WHERE leg = 'check'`), (values) => values.length > 0);
    // The lease goes while the wait holds it: no waiting out the 30 minutes, no hand-off.
    const claim = (await rows<{ id: number }>('SELECT id FROM claims'))[0].id;
    const reap = await ownerCall(`/v1/ui/claims/${claim}/reap`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ confirm: true }) });
    expect(reap.status).toBe(200);
    expect(await done).toMatchObject({ end_reason: 'released:lease-lost', reached: 'built' });
    expect(home.evidence().some((l) => l.startsWith('handoff'))).toBe(false);
  }, 30_000);

  it('S-BTN-118: a snapshot that arrives on the registered branch after one fetch runs', async () => {
    // The runner's home is a clone of the course-only root: the legs commit the claim is
    // decided on does not exist in it yet, so the one bounded fetch must bring it.
    home.commit(); // the course-only root, before any legs
    const clone = mkdtempSync(join(tmpdir(), 'baton-clone-'));
    execFileSync('git', ['clone', '-q', home.dir, clone], { stdio: 'ignore' });
    // A fresh clone carries no identity of its own (CI has no global one), and the stub's
    // close commits from the leg's checkout.
    execFileSync('git', ['-C', clone, 'config', 'user.email', 'relay@test']);
    execFileSync('git', ['-C', clone, 'config', 'user.name', 'relay test']);
    const trace = join(home.root, 'git-trace.jsonl');
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.leg('check', `return { suspend: true, reached: 'checked' };`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    vi.stubEnv('GIT_TRACE2_EVENT', trace);
    try {
      expect(await makeRunner({ home: clone }).runOnce()).toMatchObject({ ticket: 'docs:T-1', end_reason: 'suspended:checked' });
      expect(gitStarts(trace).filter((args) => args.includes('fetch') && args.includes('+refs/heads/main:refs/baton/docs/default'))).toHaveLength(1);
      expect(await rows('SELECT end_reason FROM claims')).toEqual([{ end_reason: 'suspended:checked' }]);
    } finally {
      vi.unstubAllEnvs();
      rmSync(clone, { recursive: true, force: true });
    }
  }, 30_000);

  it('S-BTN-118: refuses a locally present off-branch snapshot before reading it, without charging an attempt', async () => {
    home.commit();
    home.git('switch', '-qc', 'feature');
    home.write('.baton/baton.json', 'not even JSON');
    const sha = home.commit();
    home.git('update-ref', 'refs/remotes/origin/main', sha); // Not the runner's trusted ref.
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    const trace = join(home.root, 'git-trace.jsonl');
    vi.stubEnv('GIT_TRACE2_EVENT', trace);
    try {
      expect(await makeRunner().runOnce()).toMatchObject({ end_reason: 'released:off-branch', reached: 'filed' });
      expect(await rows('SELECT end_reason, failed_attempt FROM claims')).toEqual([{ end_reason: 'released:off-branch', failed_attempt: 0 }]);
      expect(await rows('SELECT leg FROM claim_legs')).toEqual([]);
      const commands = gitStarts(trace);
      expect(commands.filter((args) => args.includes('fetch'))).toHaveLength(1);
      expect(commands.filter((args) => args.some((arg) => arg.includes(sha))).map((args) => args.slice(-4))).toEqual([
        ['merge-base', '--is-ancestor', sha, 'refs/baton/docs/default'],
        ['merge-base', '--is-ancestor', sha, 'refs/baton/docs/default'],
      ]);
    } finally { vi.unstubAllEnvs(); }
  });

  it('a script’s own suspension rests at its outcome, close before handoff', async () => {
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.leg('check', `return { suspend: true, reached: 'checked', next: 'merge' };`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    const out = await makeRunner().runOnce();
    expect(out).toMatchObject({ end_reason: 'suspended:checked', reached: 'checked', handoff: 'https://example.test/handoff/check' });
    expect(await rows('SELECT end_reason, status FROM claims')).toEqual([{ end_reason: 'suspended:checked', status: 'completed' }]);
    const lines = home.evidence();
    expect(lines.indexOf('close check')).toBeLessThan(lines.indexOf('handoff check')); // §6.13's order
    expect(home.closes().at(-1)).toMatchObject({ leg: 'check', reached: 'checked' });
  }, 30_000);

  it('a refused first advance logs its masked rule and message on the suspension line (S-BTN-371)', async () => {
    home.leg('build', `return { reached: 'built' };`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    const lines: string[] = [];
    const secret = 'fixture-secret-for-refused-advance';
    const old = process.env.BATON_FIXTURE_SECRET;
    process.env.BATON_FIXTURE_SECRET = secret;
    try {
      const out = await makeRunner({ log: (line: string) => lines.push(line) }, (req) =>
        new URL(req.url).pathname.endsWith('/advance')
          ? Promise.resolve(Response.json({ code: 'not-eligible', rule_code: 'max-runs', message: `no runs left: ${secret}` }, { status: 409 }))
          : hostCall(req)).runOnce();
      expect(out).toMatchObject({ end_reason: 'suspended:filed', reached: 'filed' });
    } finally {
      if (old === undefined) delete process.env.BATON_FIXTURE_SECRET;
      else process.env.BATON_FIXTURE_SECRET = old;
    }
    expect(lines).toEqual(expect.arrayContaining([expect.stringMatching(/suspended:filed.*max-runs.*no runs left/)]));
    expect(lines.join('\n')).not.toContain(secret);
    expect(await rows('SELECT end_reason, status FROM claims')).toEqual([{ end_reason: 'suspended:filed', status: 'completed' }]);
    expect(await rows('SELECT leg FROM claim_legs')).toEqual([]); // the refused leg never started
  }, 30_000);

  it('a bad next suspends the leg given up at its from, reporting nothing it said', async () => {
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.leg('check', `return { reached: 'checked', next: 'not-a-leg' };`, false, '// baton-protocol: ctx:bug@1\n');
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    const out = await makeRunner().runOnce();
    expect(out).toMatchObject({ end_reason: 'suspended:built', reached: 'built' });
    // No closing marker for the buggy leg (a bad pair never reaches git, R-BTN-83)…
    expect(home.closes().some((m) => m.leg === 'check')).toBe(false);
    // …and the hand-off names the fault for the next claimant.
    expect(home.evidence().at(-1)).toMatch(/^handoff check bug=/);
    const handoff = JSON.parse(readFileSync(join(home.dir, '.baton', 'bug-handoff.json'), 'utf8'));
    expect(handoff).toEqual({ leg: 'check', bug: expect.any(String) });
    expect(handoff.bug).toContain('not-a-leg');
    const entry = PROTOCOL['ctx:bug@1'];
    expect(entry).toMatchObject({ since: 'baseline', paths: ['claim'], conditional: true });
    expect(validate(handoff.bug, entry.id, (id) => PROTOCOL[id]?.schema ?? null)).toEqual([]);
    expect(unsupportedProtocol([entry.id], 'offline')).toBe(entry.id);
    expect(await rows('SELECT end_reason FROM claims')).toEqual([{ end_reason: 'suspended:built' }]);
  }, 30_000);

  it('a backward placement does not abort the running leg', async () => {
    const proceed = join(home.dir, 'proceed');
    home.leg('check', `
    const { existsSync } = await import('node:fs');
    while (!existsSync(${JSON.stringify(proceed)})) {
      if (ctx.signal.aborted) throw new Error('unexpected abort: ' + ctx.signal.reason);
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    return { reached: 'checked', next: 'merge' };`);
    home.commit();
    await home.postWithHistory({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) });
    const runner = makeRunner();
    runner.start();
    const done = runner.runOnce();
    try {
      await until(() => rows(`SELECT 1 FROM claim_legs WHERE leg = 'check'`), (values) => values.length > 0);
      await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
      await beatAt(runner, clock.now + 1);
      expect(await rows('SELECT station, status FROM claims')).toEqual([{ station: 'built', status: 'active' }]);
    } finally {
      writeFileSync(proceed, '');
      await done;
    }
    expect(home.closes()).toContainEqual(expect.objectContaining({ leg: 'check', reached: 'checked' }));
  }, 30_000);

  it('a release message aborts the leg at its next safe point and ends released:requested', async () => {
    home.leg('check', `${ABORTABLE}
    ev(ctx, 'check aborted:' + ctx.signal.reason);
    return { reached: 'checked', next: 'merge' }; // it finished its work as it stopped`);
    home.commit();
    await home.postWithHistory({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) });
    const runner = makeRunner();
    runner.start();
    const done = runner.runOnce();
    await until(() => rows(`SELECT 1 FROM claim_legs WHERE leg = 'check'`), (values) => values.length > 0);
    const runnerId = (await rows<{ id: number }>('SELECT id FROM runners ORDER BY id DESC LIMIT 1'))[0].id;
    const send = await ownerCall('/v1/ui/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ kind: 'release', confirm: true, to_runner_id: runnerId, payload: { ticket_id: 'docs:T-1', reason: 'requested' } }) });
    expect(send.status).toBe(200);
    // It names that the leg reached its to — validated and closed like any result (R-BTN-83),
    // the marker before the hand-off — and releases naming a leg leaving where it rests.
    expect(await done).toMatchObject({ end_reason: 'released:requested', reached: 'checked' });
    expect(home.evidence().some((l) => l.includes('aborted:release'))).toBe(true);
    const lines = home.evidence();
    expect(lines.indexOf('close check')).toBeLessThan(lines.indexOf('handoff check'));
    expect(home.closes().at(-1)).toMatchObject({ leg: 'check', reached: 'checked' });
    expect(await rows('SELECT end_reason, status FROM claims')).toEqual([{ end_reason: 'released:requested', status: 'released' }]);
    expect((await rows<{ resume_json: string }>('SELECT resume_json FROM claims'))[0].resume_json).toMatch(/"next":"merge"/); // the script's own word (R-BTN-83)
    // The message is acknowledged once acted on (§9).
    await until(() => rows(`SELECT 1 FROM messages WHERE status = 'acknowledged'`), (values) => values.length > 0);
  }, 30_000);

  it('a wind-down message drains the runner through the same flag as the signal: the leg completes, the claim ends at its boundary, the message acknowledged — twice a no-op (B-109)', async () => {
    home.leg('check', `await new Promise((r) => setTimeout(r, 700));
    ev(ctx, 'check done');
    return { reached: 'checked', next: 'merge' };`);
    home.commit();
    await home.postWithHistory({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) });
    const runner = makeRunner();
    runner.start();
    const done = runner.runOnce();
    await until(() => rows(`SELECT 1 FROM claim_legs WHERE leg = 'check'`), (values) => values.length > 0);
    const runnerId = (await rows<{ id: number }>('SELECT id FROM runners ORDER BY id DESC LIMIT 1'))[0].id;
    // Two wind-downs, the owner's ask: the first sets the drain flag, the second changes nothing.
    for (let i = 0; i < 2; i++) {
      const send = await ownerCall('/v1/ui/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ kind: 'wind-down', to_runner_id: runnerId }) });
      expect(send.status).toBe(200);
    }
    // The leg ran to its end — a drain abandons nothing — and the claim ends at the boundary
    // with its close and its hand-off, exactly as a SIGTERM drain does.
    expect(await done).toMatchObject({ end_reason: 'released:requested', reached: 'checked' });
    expect(home.evidence().some((l) => l === 'check done')).toBe(true);
    const lines = home.evidence();
    expect(lines.indexOf('close check')).toBeLessThan(lines.indexOf('handoff check'));
    expect(home.closes().at(-1)).toMatchObject({ leg: 'check', reached: 'checked' });
    await until(() => rows(`SELECT COUNT(*) = 2 AS ok FROM messages WHERE status = 'acknowledged'`), (values) => values.length > 0);
    expect(runner.isDraining()).toBe(true);
  }, 30_000);

  it("the immediate stop (stopNow, the signal handler's call) releases the leg at its next safe point with its hand-off — a safe point, not an abandonment (B-109)", async () => {
    home.leg('check', `ev(ctx, 'check started');
    ${ABORTABLE}
    ev(ctx, 'check aborted:' + ctx.signal.reason);
    return { reached: 'checked', next: 'merge' };`);
    home.commit();
    await home.postWithHistory({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) });
    const runner = makeRunner();
    runner.start();
    const done = runner.runOnce();
    // The leg is running (not merely recorded): a stop before it starts releases at `built`.
    await until(() => home.evidence().filter((l) => l === 'check started'), (values) => values.length > 0);
    runner.stopNow();
    expect(await done).toMatchObject({ end_reason: 'released:requested', reached: 'checked' });
    const lines = home.evidence();
    expect(lines.indexOf('close check')).toBeLessThan(lines.indexOf('handoff check'));
    expect(await rows('SELECT end_reason FROM claims')).toEqual([{ end_reason: 'released:requested' }]);
    // The loop does not claim again.
    expect(await runner.runOnce()).toBeNull();
  }, 30_000);

  it('the immediate stop kills a leg that will not take its release: its whole group dies with the runner (B-109)', async () => {
    home.leg('check', `const { spawn } = await import('node:child_process');
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    ev(ctx, 'grandchild ' + child.pid);
    // It never reads ctx.signal: the release goes nowhere, and only the kill reaches it.
    await new Promise(() => {});`);
    home.commit();
    await home.postWithHistory({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) });
    const runner = makeRunner();
    runner.start();
    const done = runner.runOnce();
    await until(() => rows(`SELECT 1 FROM claim_legs WHERE leg = 'check'`), (values) => values.length > 0);
    let pid = 0;
    for (let i = 0; i < 400 && !(pid > 0); i++) {
      pid = Number((home.evidence().find((l) => l.startsWith('grandchild ')) ?? '').split(' ')[1]);
      if (!(pid > 0)) await new Promise((r) => setTimeout(r, 10));
    }
    expect(pid).toBeGreaterThan(0);
    // The immediate stop's last resort: the release is ignored, so the group is killed.
    runner.stopNow();
    runner.killInflight();
    expect(await untilDead(pid)).toBe(true);
    // The child died with its group; the release the stop signalled is honoured in its place —
    // the claim ends released with its hand-off, never an orphan against a reaped claim.
    expect(await done).toMatchObject({ end_reason: 'released:requested', handoff: 'https://example.test/handoff/check' });
  }, 30_000);

  it('a lost lease kills the leg’s whole process group with no hand-off', async () => {
    home.leg('check', `const { spawn } = await import('node:child_process');
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    ev(ctx, 'grandchild ' + child.pid);
    ${ABORTABLE}
    ev(ctx, 'check aborted:' + ctx.signal.reason);
    throw new Error('aborted');`);
    home.commit();
    await home.postWithHistory({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) });
    const runner = makeRunner();
    runner.start();
    const done = runner.runOnce();
    await until(() => (home.evidence().some((l) => l.startsWith('grandchild')) ? [1] : []), (values) => values.length > 0);
    const pid = Number(/grandchild (\d+)/.exec(home.evidence().find((l) => l.startsWith('grandchild')) ?? '')?.[1]);
    expect(pid).toBeTruthy();
    // The lease goes: the owner reaps the claim (§6.6), so the heartbeat no longer lists it.
    const claim = (await rows<{ id: number }>('SELECT id FROM claims'))[0].id;
    const reap = await ownerCall(`/v1/ui/claims/${claim}/reap`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ confirm: true }) });
    expect(reap.status).toBe(200);
    expect(await done).toMatchObject({ end_reason: 'released:lease-lost' });
    // The grandchild died with the group, and no hand-off was written (R-BTN-24 covers it).
    expect(await untilDead(pid)).toBe(true);
    expect(home.evidence().some((l) => l.startsWith('handoff'))).toBe(false);
    // R-BTN-19: the next heartbeat reports the fence it cleared, so the ticket is re-issued
    // instead of waiting for the runner to go silent…
    await until(() => rows('SELECT 1 FROM claims WHERE fence_pending = 0'), (values) => values.length > 0);
    // The owner's reap ended the claim first; the runner's own end was answered claim-ended and
    // the outcome stands — the ticket is re-issued, not fence-pending.
    expect((await rows<{ end_reason: string }>('SELECT end_reason FROM claims'))[0].end_reason).toBe('reaped:owner');
    // …and the lost lease belonged to that claim: the next one runs on a fresh lease.
    home.leg('check', `return { suspend: true, reached: 'checked' };`);
    home.commit();
    await home.post({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) });
    expect(await runner.runOnce()).toMatchObject({ end_reason: 'suspended:checked' });
    expect((await rows<{ end_reason: string }>('SELECT end_reason FROM claims ORDER BY id DESC'))[0].end_reason).toBe('suspended:checked');
  }, 60_000);

  it('a course change between two claims runs the new scripts with no restart', async () => {
    home.leg('adjudicate', `out(ctx, { leg: 'adjudicate', flavour: 'v1', run: ctx.run });
    return { suspend: true, reached: 'adjudicated', next: 'rework' };`);
    home.leg('rework', `out(ctx, { leg: 'rework', run: ctx.run });
    return { reached: 'checked', next: 'adjudicate' };`);
    home.commit();
    const TO_CHECKED: [string, string][] = [['build', 'built'], ['check', 'checked']];
    await home.postWithHistory({ 'T-1': placed('checked', TO_CHECKED, [['adjudicate', 'ready']]) });
    const runner = makeRunner();
    expect(await runner.runOnce()).toMatchObject({ end_reason: 'suspended:adjudicated' });
    expect((JSON.parse(home.evidence().find((l) => l.includes('flavour')) ?? '{}') as Record<string, unknown>).flavour).toBe('v1');
    // The course changes: adjudicate's script behaves differently, on a new head; the same
    // runner (no restart) loads the new bytes with its next claim, through rework's edge.
    home.leg('adjudicate', `out(ctx, { leg: 'adjudicate', flavour: 'v2', run: ctx.run });
    return { suspend: true, reached: 'adjudicated' };`);
    home.commit();
    await home.post({ 'T-1': placed('adjudicated', [...TO_CHECKED, ['adjudicate', 'adjudicated']], [['rework', 'ready']]) });
    expect(await runner.runOnce()).toMatchObject({ end_reason: 'suspended:adjudicated' });
    const second = JSON.parse([...home.evidence()].reverse().find((l) => l.includes('flavour')) ?? '{}') as Record<string, unknown>;
    expect(second.flavour).toBe('v2');
    // The second claim's rework ran once (run 1) and adjudicate again — run 2, the earlier
    // claim's leg counted from git (R-BTN-63).
    expect(second.run).toBe(2);
    const rework = [...home.evidence()].reverse().find((l) => l.startsWith('{') && l.includes('rework')) ?? '{}';
    expect((JSON.parse(rework) as Record<string, unknown>).run).toBe(1);
  }, 30_000);

  it('an off-graph refusal ends released:course-changed', async () => {
    home.leg('build', `await new Promise((r) => setTimeout(r, 200));
    return { reached: 'built', next: 'check' };`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    const runner = makeRunner();
    const done = runner.runOnce();
    await until(() => rows('SELECT 1 FROM claims'), (values) => values.length > 0);
    // The course changes under the claim: check is gone (no renamed_from — R-BTN-64's other
    // half), on a new head — the runner's claim still carries the old snapshot.
    const CHANGED = { ...relay, legs: { ...(relay.legs as Record<string, unknown>), audit: { from: ['built'], to: 'checked' } } } as Record<string, unknown>;
    delete (CHANGED.legs as Record<string, unknown>).check;
    home.write('.baton/courses/relay/course.json', `${JSON.stringify(CHANGED, null, 2)}\n`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) }, undefined, { course: CHANGED });
    expect(await done).toMatchObject({ end_reason: 'released:course-changed', reached: 'built' });
    expect(await rows('SELECT end_reason, status FROM claims')).toEqual([{ end_reason: 'released:course-changed', status: 'released' }]);
  }, 30_000);

  it('a heartbeat showing station unknown ends released:course-changed at the leg’s safe point', async () => {
    home.leg('check', `${ABORTABLE}
    ev(ctx, 'check aborted:' + ctx.signal.reason);
    throw new Error('aborted');`);
    home.commit();
    await home.postWithHistory({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) });
    const runner = makeRunner();
    runner.start();
    const done = runner.runOnce();
    await until(() => rows(`SELECT 1 FROM claim_legs WHERE leg = 'check'`), (values) => values.length > 0);
    // A file that drops the claim's station: the heartbeat says unknown (R-BTN-64), on a new head.
    const CHANGED = {
      ...relay,
      stations: { ...(relay.stations as Record<string, unknown>), assembled: { label: 'Assembled' } },
      legs: Object.fromEntries(Object.entries(relay.legs as Record<string, { from: string[]; to: string | string[] }>).map(([k, l]) => [k, { ...l, from: l.from.map((s) => (s === 'built' ? 'assembled' : s)), to: l.to === 'built' ? 'assembled' : l.to }])),
    } as Record<string, unknown>;
    delete (CHANGED.stations as Record<string, unknown>).built;
    home.write('.baton/courses/relay/course.json', `${JSON.stringify(CHANGED, null, 2)}\n`);
    home.commit();
    await home.post({ 'T-1': placed('assembled', [], [['check', 'ready']]) }, undefined, { course: CHANGED });
    expect(await done).toMatchObject({ end_reason: 'released:course-changed' });
    expect(home.evidence().some((l) => l.includes('aborted:release'))).toBe(true); // §6.13's closed signal set
    expect(home.evidence().at(-1)).toMatch(/^handoff check/);
  }, 30_000);

  it('a script’s own release ends the claim, no evidence pointer on a released end', async () => {
    home.leg('check', `return { release: 'cannot-finish:capability', reached: 'checked', next: 'merge' };`);
    home.commit();
    await home.postWithHistory({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) });
    const out = await makeRunner().runOnce();
    expect(out).toMatchObject({ end_reason: 'released:cannot-finish:capability', reached: 'checked' });
    expect(await rows('SELECT end_reason, status, ended_at_sha FROM claims')).toEqual([
      { end_reason: 'released:cannot-finish:capability', status: 'released', ended_at_sha: null },
    ]);
    // close still wrote the marker (the position is in git) before handoff; the end carries no sha.
    const lines = home.evidence();
    expect(lines.indexOf('close check')).toBeLessThan(lines.indexOf('handoff check'));
  }, 30_000);

  it('the spool: transcript pointers ride the beat, activity rows post under their own call, and a dropped request loses nothing', async () => {
    home.leg('check', `return { suspend: true, reached: 'checked' };`);
    home.commit();
    await home.postWithHistory({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) });
    const runner = makeRunner();
    await runner.tick(); // registers the runner
    const stateFile = join(tmpdir(), `baton-runner-${process.pid}-spool.json`);
    rmSync(stateFile, { force: true });
    const spooling = makeRunner({ stateFile, session: 'spool' } as Record<string, unknown>);
    await spooling.tick();
    // A leg session's records: two transcript pointers and an activity row (§6.8, §6.9).
    writeFileSync(`${stateFile}.spool.jsonl`, [
      JSON.stringify({ repo: 'immediately-run/claude-sessions', path: 'claude-code/2026-10-16-x.jsonl', role: 'subagent' }),
      JSON.stringify({ id: 'act-1', kind: 'orient', label: 'a session orienting', source: 'skill', started_at: clock.now }),
      JSON.stringify({ repo: 'immediately-run-worker/session-transcripts', path: 'host1/s.md', role: 'session' }),
      'not json at all',
    ].join('\n') + '\n');
    await spooling.tick();
    // No claim is held, so the pointers wait in pending_transcripts (§6.8) for the next claim.
    expect(await rows(`SELECT repo, path FROM pending_transcripts ORDER BY rowid`)).toEqual([
      { repo: 'immediately-run/claude-sessions', path: 'claude-code/2026-10-16-x.jsonl' },
      { repo: 'immediately-run-worker/session-transcripts', path: 'host1/s.md' },
    ]);
    expect(await rows(`SELECT kind, label FROM activities`)).toEqual([{ kind: 'orient', label: 'a session orienting' }]);
    expect(existsSync(`${stateFile}.spool.jsonl.taken`)).toBe(false); // sent: the taken file is gone
    // A dropped request: the pointers come back to the spool for the next beat.
    const api = (spooling as unknown as { o: { api: { broken: boolean } } }).o.api as unknown as { broken?: boolean } & { heartbeat: (b: unknown) => Promise<unknown> };
    const realHeartbeat = api.heartbeat.bind(api);
    let drop = true;
    (api as unknown as { heartbeat: (b: unknown) => Promise<unknown> }).heartbeat = async (b: unknown) => {
      if (drop) throw new Error('network down');
      return realHeartbeat(b);
    };
    writeFileSync(`${stateFile}.spool.jsonl`, `${JSON.stringify({ repo: 'immediately-run/claude-sessions', path: 'claude-code/2026-10-16-y.jsonl', role: 'session' })}\n`);
    await expect(spooling.tick()).rejects.toThrow(/network down/);
    expect(existsSync(`${stateFile}.spool.jsonl.taken`)).toBe(false); // nothing truncated away
    drop = false;
    await spooling.tick();
    expect(await rows(`SELECT path FROM pending_transcripts WHERE path LIKE '%y.jsonl' ORDER BY rowid`)).toEqual([{ path: 'claude-code/2026-10-16-y.jsonl' }]);
  }, 30_000);

  it('an orphaned claim is ended before the next claim, not held forever (rule 3)', async () => {
    home.leg('check', `return { suspend: true, reached: 'checked' };`);
    home.commit();
    await home.postWithHistory({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) });
    // A first runner registers the runner, then dies with a claim live — the state file and
    // the server each hold half of it, as a killed process leaves them.
    const stateFile = join(tmpdir(), `baton-runner-${process.pid}-orphan.json`);
    rmSync(stateFile, { force: true });
    const first = makeRunner({ stateFile, session: 'orphan' } as Record<string, unknown>);
    await first.tick();
    const runnerId = (await rows<{ id: number }>('SELECT id FROM runners'))[0].id;
    await seedClaim({
      ticket_id: 'docs:T-1', runner_id: runnerId, request_id: 'seed:orphan', nonce: 'orphan1', snapshot_sha: '',
      claimed_at: clock.now, status: 'active', station: 'built', start_path: '[]', course_id: 'relay',
    });
    const orphan = (await rows<{ id: number }>('SELECT id FROM claims'))[0].id;
    const state = JSON.parse(readFileSync(stateFile, 'utf8')) as Record<string, unknown>;
    state.claim = { id: orphan, ticket_id: 'docs:T-1', nonce: 'orphan1' };
    writeFileSync(stateFile, JSON.stringify(state));
    // The next process over that state file ends the orphan before claiming.
    const runner = makeRunner({ stateFile, session: 'orphan' } as Record<string, unknown>);
    // The orphan ends; the ticket becomes claimable again only after a reading follows the end
    // (§6.7) — the next idle attempt sees it, once the board refreshes.
    expect(await runner.runOnce()).toBeNull();
    // The orphan's lease-lost counts as a failed attempt (§6.10): the backoff passes, then a
    // reading makes the ticket claimable again.
    await setClock(clock.now + 2 * 60 * 60_000);
    await home.postWithHistory({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) });
    const out = await runner.runOnce();
    expect(out).toMatchObject({ end_reason: 'suspended:checked' });
    expect(await rows<{ id: number; end_reason: string }>('SELECT id, end_reason FROM claims ORDER BY id')).toEqual([
      { id: orphan, end_reason: 'released:lease-lost' },
      expect.objectContaining({ end_reason: 'suspended:checked' }),
    ]);
  }, 30_000);

  it('B-229: a start ends what its host\'s earlier sessions still hold, never a live sibling\'s', async () => {
    home.leg('check', `return { suspend: true, reached: 'checked' };`);
    home.commit();
    await home.postWithHistory({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]), 'T-2': placed('built', [['build', 'built']], [['check', 'ready']]) },
      [ticket('T-1', { course_id: 'relay' }), ticket('T-2', { course_id: 'relay' })]);
    // Two earlier sessions in one state directory, each registered and holding a claim: one went
    // silent past its lease (a restart's predecessor), one still beats (a live sibling runner).
    const dir = mkdtempSync(join(tmpdir(), 'baton-b229-'));
    const seedSessionClaim = async (session: string, ticket: string): Promise<{ file: string; claim: number }> => {
      const file = join(dir, `${session}.json`);
      const r = makeRunner({ stateFile: file, session } as Record<string, unknown>);
      await r.tick();
      const runnerId = (await rows<{ id: number }>('SELECT id FROM runners WHERE session_name = ?', session))[0].id;
      await seedClaim({
        ticket_id: `docs:${ticket}`, runner_id: runnerId, request_id: `seed:${session}`, nonce: 'n', snapshot_sha: '',
        claimed_at: clock.now, status: 'active', station: 'built', start_path: '[]', course_id: 'relay',
      });
      const claim = (await rows<{ id: number }>('SELECT id FROM claims WHERE runner_id = ?', runnerId))[0].id;
      const state = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      state.claim = { id: claim, ticket_id: `docs:${ticket}`, nonce: 'n' };
      writeFileSync(file, JSON.stringify(state));
      return { file, claim };
    };
    const earlier = await seedSessionClaim('earlier', 'T-1');
    // 12 minutes on: past the earlier session's lease by its own clock (15 min − the 4-min margin),
    // short of the server's reap; the sibling beats now, so its lease holds.
    clock.now += 12 * 60_000;
    await setClock(clock.now);
    const sibling = await seedSessionClaim('sibling', 'T-2');
    const lines: string[] = [];
    const apiFor = (secret: string) => {
      const other = runnerApi();
      other.setSecret(secret);
      return other;
    };
    const runner = makeRunner({ stateFile: join(dir, 'later.json'), session: 'later', apiFor, log: (l: string) => lines.push(l) } as Record<string, unknown>);
    await runner.runOnce();
    expect(await rows('SELECT status, end_reason FROM claims WHERE id = ?', earlier.claim)).toEqual([{ status: 'released', end_reason: 'released:lease-lost' }]);
    expect(JSON.parse(readFileSync(earlier.file, 'utf8')).claim).toBeNull();
    expect(lines.some((l) => l.includes(`ending claim ${earlier.claim} on docs:T-1, left by the earlier session earlier`))).toBe(true);
    // The live sibling's claim and file are its own.
    expect(await rows('SELECT status FROM claims WHERE id = ?', sibling.claim)).toEqual([{ status: 'active' }]);
    expect(JSON.parse(readFileSync(sibling.file, 'utf8')).claim).toMatchObject({ id: sibling.claim });
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  it('a reaped runner re-keys on its next beat and carries on (R-BTN-14)', async () => {
    home.leg('check', `return { suspend: true, reached: 'checked' };`);
    home.commit();
    await home.postWithHistory({ 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) });
    const runner = makeRunner();
    await runner.tick();
    const stateFile = (runner as unknown as { o: { stateFile: string } }).o.stateFile;
    const before = JSON.parse(readFileSync(stateFile, 'utf8')) as { secret: string };
    await setAllRunnersReaped(clock.now); // the alarm's verdict arrived
    await runner.tick(); // the beat that learns it and parks the re-key
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).lease_lost).toBe(true);
    await runner.tick(); // the beat that re-keys
    expect(await rows(`SELECT reaped_at FROM runners`)).toEqual([{ reaped_at: null }]); // a new incarnation
    const after = JSON.parse(readFileSync(stateFile, 'utf8')) as { secret: string; incarnation: number };
    expect(after.secret).not.toBe(before.secret);
    expect(after.incarnation).toBe(2);
    expect(await runner.runOnce()).toMatchObject({ end_reason: 'suspended:checked' }); // serving again
  }, 30_000);

  it('a leg session never claims: the runner refuses to nest under BATON_PARENT', async () => {
    // Through the real CLI entry (the bundle `baton run` runs), as a leg session would.
    const r = spawnSync(process.execPath, [resolve('cli/baton.mjs'), 'run'], {
      cwd: resolve('.'),
      env: { ...process.env, BATON_PARENT: '7' },
      encoding: 'utf8',
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/BATON_PARENT=7: a leg session never claims/);
    // B-97: the transition's spelling is not read — a hermetic HOME keeps it from parsing a real
    // settings file, and with no credential it stops there instead of refusing to nest.
    const legacy = spawnSync(process.execPath, [resolve('cli/baton.mjs'), 'run'], {
      cwd: resolve('.'),
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('BATON_'))), HOME: mkdtempSync(join(tmpdir(), 'baton-legacy-')), IR_BATON_PARENT: '7' },
      encoding: 'utf8',
    });
    expect(legacy.stderr).not.toMatch(/a leg session never claims/);
    expect(legacy.stderr).toMatch(/no credential: BATON_KEY_FILE, BATON_KEY or BATON_TOKEN/);
  }, 60_000);

  it('the state file carries the runner across a restart: the same runner, not a second one', async () => {
    home.leg('build', `return { suspend: true, reached: 'built' };`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    const stateFile = join(tmpdir(), `baton-runner-${process.pid}-restart.json`);
    rmSync(stateFile, { force: true });
    const first = makeRunner({ stateFile, session: 'restart' } as Record<string, unknown>);
    expect(await first.runOnce()).toMatchObject({ end_reason: 'suspended:built' });
    first.stop();
    // A second runner over the same state file: its heartbeat authenticates as the runner the
    // first registered — the secret and the runner id are what survived (§6.4).
    const second = makeRunner({ stateFile, session: 'restart' } as Record<string, unknown>);
    await second.tick();
    expect(await rows('SELECT count(*) AS n FROM runners')).toEqual([{ n: 1 }]);
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).runner_id).toBe(1);
  }, 30_000);

  it('nothing to claim: one idle attempt, no claim row', async () => {
    home.commit();
    await home.post({}, []);
    expect(await makeRunner().runOnce()).toBeNull();
    expect(await rows('SELECT * FROM claims')).toEqual([]);
  }, 30_000);

  // B-86: the heartbeat's declaration defaults to the grant's — `--capabilities` narrows, never
  // enables — so a granted machine serves what its grant already says. This scenario's Baton
  // grants nothing (its fleet beats under bearer tokens, whose reach is their own), so these
  // tests answer the beat as the granted server would — `grant` and nothing else. The route from
  // a grant to that answer is the core's (a unit test of `RunnerApi`); what is exercised here is
  // the runner's — declare, then claim — end to end. The needs are real ones: the course file's
  // (`legNeeds`, over the home checkout `runMain` wires it to) and the ticket's `Requires:` clause
  // (`requires: ['create-pr']`, the ticket-clause input of gates.ts's rule 4).
  const GRANTED = ['agent-venue', 'create-pr', 'drivable-browser', 'llm-call'];
  function asGranted(runner: Runner): Runner {
    const api = (runner as unknown as { o: { api: BatonApi } }).o.api;
    const beat = api.heartbeat;
    api.heartbeat = async (body: Record<string, unknown>) => {
      // Every answer is the granted Baton's: the grant its courses' repositories give it.
      return { ...await beat.call(api, body), grant: { capabilities: GRANTED } };
    };
    return runner;
  }
  /** What a granted Baton's runner does: declare the server-side rows of each beat it sends, then
   *  claim. The writes mirror `rewriteSettings`, so a claim's rule 4 reads the declaration the
   *  server last recorded — the runner's real path, not the test's convenience. */
  function recording(runner: Runner): { beats: string[][] } {
    const seen = { beats: [] as string[][] };
    const api = (runner as unknown as { o: { api: BatonApi } }).o.api;
    const beat = api.heartbeat;
    api.heartbeat = async (body: Record<string, unknown>) => {
      const answer = await beat.call(api, body);
      const declaring = (body.capabilities ?? []) as string[];
      // These assertions track the grant only; runner protocol declarations are independent.
      seen.beats.push(declaring.filter((cap) => !cap.startsWith('runner:')));
      if (typeof answer.runner_id === 'number') {
        await clearRunnerCapabilities(answer.runner_id);
        const stored = new Set<string>();
        for (const name of declaring) {
          for (const cap of capabilitiesOf([name])) if (!stored.has(cap)) { stored.add(cap); await seedRunnerCapability({ runner_id: answer.runner_id, capability: cap, declared: name }); }
          if (name === 'human-operator' && !stored.has(name)) { stored.add(name); await seedRunnerCapability({ runner_id: answer.runner_id, capability: name, declared: name }); }
        }
      }
      return answer;
    };
    return seen;
  }

  it('a granted runner with no --capabilities declares the grant and claims a create-pr leg (exit criterion 1)', async () => {
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.commit();
    // The ticket's clause: relay's build leg requires create-pr (rule 4's ticket-clause input,
    // gates.ts:129-133) — the declaration must carry it or the claim is refused.
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) }, [ticket('T-1', { course_id: 'relay', requires: ['create-pr'] })]);
    const lines: string[] = [];
    const needs = legNeeds(home.dir, readHead(home.dir), 'relay');
    expect(needs).toEqual(['create-pr']); // the course file the core accepts carries the leg's need
    const runner = asGranted(makeRunner({ log: (l: string) => lines.push(l), legNeeds: () => needs }));
    const seen = recording(runner);
    expect(await runner.runOnce()).toMatchObject({ ticket: 'docs:T-1' });
    // The claim went out on the settled declaration, never on the registration's `[]` (finding 2):
    // the last beat before it carried what the server then had.
    // Finding 1 (round 4): the answer's names are declared exactly — the granted key's answer is
    // its expanded capabilities, so that is the list, verbatim.
    expect(seen.beats.at(-1)).toEqual(['agent-venue', 'create-pr', 'drivable-browser', 'llm-call']);
    const [runnerRow] = await rows<{ id: number }>('SELECT id FROM runners');
    expect((await rows<{ declared: string }>('SELECT DISTINCT declared FROM runner_capabilities WHERE runner_id = ? AND capability NOT LIKE \'runner:%\' ORDER BY declared', runnerRow.id)).map((r) => r.declared)).toEqual(['agent-venue']);
    // Through the role the server stores as its capabilities (§4): `authentication` and the rest.
    expect((await rows<{ capability: string }>('SELECT capability FROM runner_capabilities WHERE runner_id = ? AND capability NOT LIKE \'runner:%\' ORDER BY capability', runnerRow.id)).map((r) => r.capability)).toEqual(['authentication', 'create-pr', 'drivable-browser', 'llm-call']);
    // The declaration is the grant's role, said once, and the leg requiring create-pr runs:
    // before the fix `--capabilities` defaulted to agent-venue, which happened to pass this
    // clause — the narrowing tests below are where the default's absence matters.
    expect(await rows(`SELECT leg FROM claim_legs WHERE leg = 'build'`)).toHaveLength(1);
    const said = lines.join('\n');
    expect(said).toContain("baton: declaring agent-venue, create-pr, drivable-browser, llm-call — the grant's capabilities, no --capabilities given");
    expect(said).not.toContain('can never claim');
    const stateFile = (runner as unknown as { o: { stateFile: string } }).o.stateFile;
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).declared).toEqual(['agent-venue', 'create-pr', 'drivable-browser', 'llm-call']);
    expect(lines.filter((l) => l.includes('baton: declaring'))).toHaveLength(1);
  }, 30_000);

  it('work() starts the heartbeat before it claims: the first claim\'s beats carried the settled declaration (round 5, finding 2)', async () => {
    home.leg('build', `return { suspend: true, reached: 'built' };`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) }, [ticket('T-1', { course_id: 'relay', requires: ['create-pr'] })]);
    const needs = legNeeds(home.dir, readHead(home.dir), 'relay');
    const runner = asGranted(makeRunner({ legNeeds: () => needs }));
    const seen = recording(runner);
    // The server's own record at the moment of the claim, read by the gate: `rewriteSettings`
    // writes `runner_capabilities` per answered beat, so this is what rule 4 saw — never the
    // client's word about what it sent.
    let atClaim: { declared: string; capabilities: string }[] | null = null;
    const api = (runner as unknown as { o: { api: BatonApi } }).o.api;
    const claim = api.claim;
    api.claim = async (body: { request_id: string; ticket_id?: string }) => {
      const runner = (await rows<{ id: number }>('SELECT id FROM runners ORDER BY id DESC LIMIT 1'))[0];
      atClaim = runner
        ? await rows<{ declared: string; capabilities: string }>(`SELECT DISTINCT declared, (SELECT group_concat(capability) FROM (SELECT capability FROM runner_capabilities c WHERE c.runner_id = runner_capabilities.runner_id AND c.capability NOT LIKE 'runner:%' ORDER BY capability)) AS capabilities
                                                                   FROM runner_capabilities WHERE runner_id = ? AND capability NOT LIKE 'runner:%'`, runner.id)
        : [];
      return claim.call(api, body);
    };
    // `work()` is the production path: it starts the sidecar and claims at once. Before round
    // five's fix the boot beat was still in flight, `tick` returned on its guard, and the first
    // claims went out while the server recorded `null` and then `[]`.
    const running = runner.work();
    await until(() => rows(`SELECT 1 FROM claim_legs WHERE leg = 'build'`), (values) => values.length > 0);
    runner.stop();
    await running;
    // The boot beat asks with nothing (the grant is unknown: `runner.ts`'s `declaring`), the next
    // carries the grant — and the claim went out only after that one had landed, so the server
    // held the grant's list when rule 4 judged it. Before the fix the claim went out on the boot
    // beat's `[]` (and, on a restart from a pre-B-86 state file, on `null`).
    expect(seen.beats.at(-1)).toEqual(['agent-venue', 'create-pr', 'drivable-browser', 'llm-call']);
    // The claim never went out on the unsettled starts: no beat before the last was all this
    // runner could claim on (`[]` or `null`), and exactly one settled beat precedes the claim.
    expect(seen.beats.filter((b) => !b.length)).toHaveLength(1);
    expect(atClaim).toEqual([{ declared: 'agent-venue', capabilities: 'authentication,create-pr,drivable-browser,llm-call' }]);
    expect(await rows(`SELECT leg FROM claim_legs WHERE leg = 'build'`)).toHaveLength(1);
  }, 30_000);

  it('an answer carrying a bare role declares it verbatim — the answer is the grant (round 4, finding 1)', async () => {
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.commit();
    // A bearer or seed key's answer is its literal allow-list (`credentialAllowed`), which may
    // name a role as the role — `testCourse.ts`'s `allowed_capabilities: ['agent-venue']`. The
    // heartbeat admits such a name by that name. The ticket's clause names a capability of the
    // role, so rule 4 must find it through the role the runner declares.
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) }, [ticket('T-1', { course_id: 'relay', requires: ['llm-call'] })]);
    const runner = asGranted(makeRunner());
    const api = (runner as unknown as { o: { api: BatonApi } }).o.api;
    const beat = api.heartbeat;
    api.heartbeat = async (body: Record<string, unknown>) => ({ ...await beat.call(api, body), grant: { capabilities: ['agent-venue', 'llm-call'] } });
    const seen = recording(runner);
    expect(await runner.runOnce()).toMatchObject({ ticket: 'docs:T-1' });
    // Before the fix the role was dropped for its one named capability: a declaration narrower
    // than the allow-list the key holds.
    expect(seen.beats.at(-1)).toEqual(['agent-venue', 'llm-call']);
    const [runnerRow] = await rows<{ id: number }>('SELECT id FROM runners');
    expect((await rows<{ capability: string }>('SELECT capability FROM runner_capabilities WHERE runner_id = ? AND capability NOT LIKE \'runner:%\' ORDER BY capability', runnerRow.id)).map((r) => r.capability))
      .toEqual(['authentication', 'create-pr', 'drivable-browser', 'llm-call']);
    expect(await rows(`SELECT leg FROM claim_legs WHERE leg = 'build'`)).toHaveLength(1);
  }, 30_000);

  it('a narrower --capabilities llm-call does not claim the create-pr leg and says why at startup (exit criterion 2)', async () => {
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.commit();
    // A claimable ticket sits there from the start: the attempt that cannot take it still beats
    // (the declaration settles on its first answer) and says what it lacks — the startup line.
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) }, [ticket('T-1', { course_id: 'relay', requires: ['create-pr'] })]);
    const lines: string[] = [];
    const needs = legNeeds(home.dir, readHead(home.dir), 'relay');
    const runner = asGranted(makeRunner({ capabilities: ['llm-call'], log: (l: string) => lines.push(l), legNeeds: () => needs }));
    recording(runner);
    // Rule 4 refuses the create-pr leg, so the attempt idles with no claim.
    expect(await runner.runOnce()).toBeNull();
    expect(await rows('SELECT * FROM claims')).toEqual([]);
    expect(lines.join('\n')).toContain('baton: declaring llm-call (--capabilities — it narrows what the grant allows, never enables what the grant does not)');
    expect(lines.join('\n')).toContain('baton: this runner declared llm-call, which lacks create-pr — a leg requiring it refuses rule 4 (missing-capability), so this runner can never claim one');
    // Said once, not on every beat.
    await runner.tick();
    expect(lines.filter((l) => l.includes('which lacks create-pr'))).toHaveLength(1);
    // Finding 10: a restart over the same state file and session keeps the settled declaration —
    // it is not declared again (no per-answer settle), and the startup line is said once, as a
    // startup line is, not on every beat.
    const stateFile = (runner as unknown as { o: { stateFile: string } }).o.stateFile;
    const session = (runner as unknown as { o: { session: string } }).o.session;
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).declared).toEqual(['llm-call']);
    const restarted: string[] = [];
    asGranted(makeRunner({ stateFile, session, capabilities: ['llm-call'], log: (l: string) => restarted.push(l), legNeeds: () => needs }));
    await runners.at(-1)!.tick();
    await runners.at(-1)!.tick();
    expect(restarted.join('\n')).not.toContain('baton: declaring');
    expect(restarted.filter((l) => l.includes('which lacks create-pr'))).toHaveLength(1);
  }, 30_000);

  it.each([
    { extraNeeds: [], missing: 'nothing' },
    { extraNeeds: ['create-pr'], missing: 'create-pr' },
  ])('B-634: startup eligibility counts the heartbeat protocol capabilities (missing $missing)', async ({ extraNeeds }) => {
    const protocol = runnerProtocolCapabilities();
    expect(protocol).toContain('runner:ctx:source-course-settings.1');
    const required = [...protocol, ...extraNeeds];
    const graph = { ...relay, legs: { ...relay.legs, build: { ...relay.legs.build, requires: { capabilities: required } } } };
    home.write('.baton/courses/relay/course.json', `${JSON.stringify(graph, null, 2)}\n`);
    home.commit();
    const needs = legNeeds(home.dir, readHead(home.dir), 'relay');
    expect(needs).toEqual(required);

    const lines: string[] = [];
    const runner = asGranted(makeRunner({ capabilities: ['llm-call'], log: (l: string) => lines.push(l), legNeeds: () => needs }));
    await runner.tick();
    await runner.tick();
    expect(lines.join('\n')).toContain('baton: declaring llm-call');
    expect(lines.filter((l) => l.includes('which lacks')).map((l) => l.split('which lacks ')[1]!.split(' — ')[0]))
      .toEqual(extraNeeds);
  });

  it('B-634: startup eligibility does not call a temporarily unavailable capability missing', async () => {
    home.commit();
    const needs = legNeeds(home.dir, readHead(home.dir), 'relay');
    expect(needs).toEqual(['create-pr']);
    const lines: string[] = [];
    let checkPasses = false;
    const runner = asGranted(makeRunner({
      capabilities: ['create-pr'], log: (l: string) => lines.push(l), legNeeds: () => needs,
      capabilityChecks: { passes: () => checkPasses, refresh: async () => {} },
    }));
    const seen = recording(runner);
    await runner.tick();
    expect(seen.beats.at(-1)).toEqual([]);
    expect(lines.join('\n')).toContain('baton: declaring create-pr');
    expect(lines.filter((l) => l.includes('which lacks'))).toEqual([]);

    checkPasses = true;
    await runner.tick();
    expect(seen.beats.at(-1)).toEqual(['create-pr']);
    expect(lines.filter((l) => l.includes('which lacks'))).toEqual([]);
  });

  it('the never-eligible line holds the literal human-operator when the declaration names it (review round 7, finding 1)', async () => {
    // Review round 6, finding 0: `human-operator` is never expanded — `capabilitiesOf` drops it,
    // and no role carries it. So a declaration that names it holds it by that name, exactly as
    // rule 4's gate reads it; before this the line told such a runner it lacked what it declared.
    home.leg('build', `return { suspend: true, reached: 'built' };`);
    home.commit();
    // The course's one leg requires the literal (the file is the one the core accepts).
    const literal = JSON.parse(JSON.stringify(relay)) as Record<string, any>;
    literal.legs.build.requires = { capabilities: ['human-operator'] };
    home.write('.baton/courses/relay/course.json', `${JSON.stringify(literal, null, 2)}\n`);
    home.commit();
    const needs = legNeeds(home.dir, readHead(home.dir), 'relay');
    expect(needs).toContain('human-operator');
    // An agent-venue declaration is told it lacks the literal.
    const venue: string[] = [];
    asGranted(makeRunner({ capabilities: ['agent-venue'], log: (l: string) => venue.push(l), legNeeds: () => needs }));
    await runners.at(-1)!.tick();
    expect(venue.join('\n')).toContain('baton: this runner declared agent-venue, which lacks human-operator — a leg requiring it refuses rule 4 (missing-capability), so this runner can never claim one');
    // One that declares the literal says nothing: it is not told it lacks what it holds.
    const operator: string[] = [];
    const granted = makeRunner({ capabilities: ['human-operator'], log: (l: string) => operator.push(l), legNeeds: () => needs });
    const api = (granted as unknown as { o: { api: BatonApi } }).o.api;
    const beat = api.heartbeat;
    api.heartbeat = async (body: Record<string, unknown>) => ({ ...await beat.call(api, body), grant: { capabilities: ['human-operator'] } });
    await granted.tick();
    expect(operator.join('\n')).toContain('baton: declaring human-operator');
    expect(operator.join('\n')).not.toContain('can never claim');
  }, 30_000);

  it('a ticket with no Requires clause is still claimable by a declaration that settled at nothing (finding 5)', async () => {
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.commit();
    // Relay's start leg requires create-pr (R-BTN-120): a grant of nothing never claims it, but a
    // course whose start leg requires nothing claims on an empty declaration all the same — rule
    // 4 reads the leg's own requires (round 4, finding 2), so this leg drops it.
    const open = JSON.parse(JSON.stringify(relay)) as Record<string, any>;
    delete open.legs.build.requires;
    home.write('.baton/courses/relay/course.json', `${JSON.stringify(open, null, 2)}\n`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) }, undefined, { course: open }); // requires: []
    const lines: string[] = [];
    const needs = legNeeds(home.dir, readHead(home.dir), 'relay');
    const runner = asGranted(makeRunner({ log: (l: string) => lines.push(l), ...(needs.length ? {} : { legNeeds: () => [] }) }));
    recording(runner);
    const api = (runner as unknown as { o: { api: BatonApi } }).o.api;
    const beat = api.heartbeat;
    api.heartbeat = async (body: Record<string, unknown>) => ({ ...await beat.call(api, body), grant: { capabilities: [] } });
    expect(await runner.runOnce()).toMatchObject({ ticket: 'docs:T-1' });
    expect(lines.join('\n')).toContain("declared nothing — its key's grant allows no capability");
    // Said once across idle attempts, and no never-eligible line: no leg names a capability.
    await runner.tick();
    expect(lines.filter((l) => l.includes('declared nothing —'))).toHaveLength(1);
    expect(lines.join('\n')).not.toContain('can never claim');
  }, 30_000);

  it('an answer carrying no grant settles nothing: the declaration stays, the next beat asks again (finding 6)', async () => {
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    const lines: string[] = [];
    const runner = makeRunner({ log: (l: string) => lines.push(l) });
    // The first answer is a seed key's: no `grant` at all — not a grant of nothing.
    const api = (runner as unknown as { o: { api: BatonApi } }).o.api;
    const beat = api.heartbeat;
    let first = true;
    const seen: string[][] = [];
    api.heartbeat = async (body: Record<string, unknown>) => {
      const answer = await beat.call(api, body);
      seen.push((body.capabilities ?? []) as string[]);
      if (!first) return answer;
      first = false;
      const { grant: _grant, ...rest } = answer;
      return rest;
    };
    expect(await runner.runOnce()).toMatchObject({ ticket: 'docs:T-1' });
    // Two beats before the claim: the grant-less one, then the one that carried the grant.
    expect(seen.length).toBeGreaterThanOrEqual(2);
    const said = lines.filter((l) => l.includes('answered no grant'));
    expect(said).toHaveLength(1);
    expect(lines.join('\n')).not.toContain('its key\'s grant allows no capability');
  }, 30_000);

  it('a granted key whose grant allows nothing is told so at startup rather than idling silently', async () => {
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.commit();
    // As above: the leg requires nothing, so an empty declaration claims it.
    const open = JSON.parse(JSON.stringify(relay)) as Record<string, any>;
    delete open.legs.build.requires;
    home.write('.baton/courses/relay/course.json', `${JSON.stringify(open, null, 2)}\n`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) }, undefined, { course: open });
    const lines: string[] = [];
    const runner = asGranted(makeRunner({ log: (l: string) => lines.push(l) }));
    // Registers (declaring nothing); every answer after it carries an empty grant — the key granted
    // on none of the repositories its course is in — so the declaration settles at nothing.
    const api = (runner as unknown as { o: { api: BatonApi } }).o.api;
    const beat = api.heartbeat;
    api.heartbeat = async (body: Record<string, unknown>) => ({ ...(await beat.call(api, body)), grant: { capabilities: [] } });
    // Finding 5: an empty declaration still claims — the ticket names no capability, so rule 4
    // passes anything — and the line says what the grant allows, once, not per attempt.
    expect(await runner.runOnce()).toMatchObject({ ticket: 'docs:T-1' });
    expect(lines.join('\n')).toContain("baton: this runner declared nothing — its key's grant allows no capability on the repositories its courses are in");
    await runner.tick();
    expect(lines.filter((l) => l.includes('declared nothing —'))).toHaveLength(1);
  }, 30_000);

  it('a grant narrowed under a no-flag runner: the refused beat re-asks with no declaration, and the next answer re-settles it (round 4, finding 3)', async () => {
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.commit();
    // The start leg requires nothing, so the claim turns on the declaration alone: the first
    // claim is on the grant as it stands, and after the narrowing it is on what is left.
    const open = JSON.parse(JSON.stringify(relay)) as Record<string, any>;
    delete open.legs.build.requires;
    home.write('.baton/courses/relay/course.json', `${JSON.stringify(open, null, 2)}\n`);
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) }, [ticket('T-1', { course_id: 'relay' })], { course: open });
    const lines: string[] = [];
    const runner = asGranted(makeRunner({ log: (l: string) => lines.push(l) }));
    const api = (runner as unknown as { o: { api: BatonApi } }).o.api;
    const beat = api.heartbeat;
    // The owner's grant, as the answer carries it — replaced mid-run with a narrower one
    // (`admin.ts`'s upsert replaces the list; the answer is the grant's capabilities).
    let grant = ['agent-venue', 'create-pr', 'drivable-browser', 'llm-call'];
    api.heartbeat = async (body: Record<string, unknown>) => ({ ...await beat.call(api, body), grant: { capabilities: grant } });
    const seen = recording(runner);
    // The first claim is on the grant it was answered: the declared list, served as it stood.
    expect(await runner.runOnce()).toMatchObject({ ticket: 'docs:T-1' });
    const stateFile = (runner as unknown as { o: { stateFile: string } }).o.stateFile;
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).declared).toEqual(['agent-venue', 'create-pr', 'drivable-browser', 'llm-call']);
    // The owner narrows the grant: llm-call is gone, so the stale declaration is refused.
    grant = ['agent-venue', 'create-pr', 'drivable-browser'];
    api.heartbeat = async (body: Record<string, unknown>) => {
      // The heartbeat's own check, refused exactly as the server would (runnerApi.ts).
      const declaring = (body.capabilities ?? []) as string[];
      if (declaring.some((c) => !c.startsWith('runner:') && !grant.includes(c))) throw new BatonRefusal('forbidden', undefined, `this credential may not declare ${declaring.filter((c) => !c.startsWith('runner:') && !grant.includes(c)).join(', ')}`, 403);
      return { ...await beat.call(api, body), grant: { capabilities: grant } };
    };
    await runner.tick();
    // The declaration is dropped, in memory and in the state file, and said once — with the
    // server's own message, which names the cause (round 5, finding 4: a wrong hostname, a revoked
    // key and a grant that moved are all `forbidden`, and only the message tells them apart).
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).declared).toBeNull();
    expect(lines.filter((l) => l.includes('the heartbeat was refused (forbidden)'))).toHaveLength(1);
    expect(lines.join('\n')).toContain('baton: the heartbeat was refused (forbidden): this credential may not declare llm-call — asking again with no declaration');
    // The next beat asks with no declaration (the refused beat above carried the stale list
    // from before this answer settled it) and re-settles from the narrowed grant.
    await runner.tick();
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).declared).toEqual(['agent-venue', 'create-pr', 'drivable-browser']);
    expect(lines.join('\n')).toContain("baton: declaring agent-venue, create-pr, drivable-browser — the grant's capabilities, no --capabilities given");
    // It claims what it still may: the ticket's clause is create-pr, which the narrowed grant keeps.
    // The first claim has no check script, so it ended (released, never done) and is queued at its
    // start again — a sync since that end (§6.7), then the claim.
    await setClock(clock.now + 2 * 60 * 60_000);
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    const again = await runner.runOnce();
    expect(again).toMatchObject({ ticket: 'docs:T-1' });
    // One claim: the earlier claims above are this file's other tests' (the core is shared by a
    // test file, and reset per test by the host).
    expect((await rows<{ leg: string }>(`SELECT leg FROM claim_legs WHERE leg = 'build'`)).length).toBeGreaterThanOrEqual(1);
    // And a restart never replays the stale list: the state file holds the settled one.
    const session = (runner as unknown as { o: { session: string } }).o.session;
    const restarted: string[] = [];
    asGranted(makeRunner({ stateFile, session, log: (l: string) => restarted.push(l) }));
    await runners.at(-1)!.tick();
    expect(seen.beats.length).toBeGreaterThan(0);
    expect(restarted.join('\n')).not.toContain('grant moved under this runner');
  }, 30_000);

  it('a narrowing past every capability the legs need re-settles at nothing and says it, rather than beating forever refused', async () => {
    home.leg('build', `return { reached: 'built', next: 'check' };`);
    home.commit();
    const lines: string[] = [];
    const needs = legNeeds(home.dir, readHead(home.dir), 'relay');
    expect(needs).toEqual(['create-pr']); // relay's start leg needs it, whatever the clause says
    const runner = asGranted(makeRunner({ log: (l: string) => lines.push(l), legNeeds: () => needs }));
    const api = (runner as unknown as { o: { api: BatonApi } }).o.api;
    const beat = api.heartbeat;
    // A grant of create-pr: the leg's own need is met, and a ticket naming no clause is claimed.
    let grant = ['create-pr'];
    api.heartbeat = async (body: Record<string, unknown>) => ({
      ...await beat.call(api, body),
      grant: { capabilities: ((body.capabilities as string[] | undefined) ?? []).some((cap) => !cap.startsWith('runner:')) ? grant : ['create-pr'] },
    });
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    expect(await runner.runOnce()).toMatchObject({ ticket: 'docs:T-1' });
    // The owner takes create-pr away: the declaration the runner holds is refused, it asks again
    // with none, and the answer carries nothing the leg needs — said, once, never a wedge. The
    // ticket needs no reading of its own: its leg alone rules a declaration without create-pr out.
    grant = [];
    api.heartbeat = async (body: Record<string, unknown>) => {
      const declaring = (body.capabilities ?? []) as string[];
      if (declaring.some((c) => !c.startsWith('runner:') && !grant.includes(c))) throw new BatonRefusal('forbidden', undefined, 'this credential may not declare ' + declaring.join(', '), 403);
      return { ...await beat.call(api, body), grant: { capabilities: grant } };
    };
    await runner.tick();
    const second = await runner.runOnce();
    const said = lines.join('\n');
    expect(second).toBeNull();
    // Round 5, finding 4: the line says the heartbeat was refused and names the server's reason.
    expect(said).toContain('baton: the heartbeat was refused (forbidden): this credential may not declare ');
    expect(said).toContain('which lacks create-pr');
    expect(said).toContain('declared nothing');
    expect(await rows('SELECT * FROM claims WHERE status = ?', 'active')).toEqual([]);
    // Said once across attempts, not per beat.
    await runner.tick();
    expect(lines.filter((l) => l.includes('the heartbeat was refused (forbidden)'))).toHaveLength(1);
  }, 30_000);

  it('an unblocked message is acknowledged, so it is not delivered with every beat (R-BTN-77)', async () => {
    home.leg('build', `return { reached: 'built' };`);
    home.commit();
    await home.post({});
    const runner = makeRunner();
    await runner.tick();
    const [{ id: runnerId }] = await rows<{ id: number }>('SELECT id FROM runners');
    await seedMessage({ kind: 'unblocked', payload_json: '{"tickets":[]}', from_principal: 'baton', to_runner_id: runnerId, sent_at: T0, status: 'pending' });
    await runner.tick(); // delivered, and acknowledged at once: the runner holds no claim
    expect(await rows(`SELECT status FROM messages WHERE kind = 'unblocked'`)).toEqual([{ status: 'acknowledged' }]);
  }, 30_000);

  it('an unblocked message that arrives while a leg runs is acknowledged at that beat and logged once (R-BTN-77)', async () => {
    // Found live 2026-11-18: the acknowledgement waited for the claim's end, so Baton delivered
    // the cue again with every beat of a 40-minute leg and the runner logged it each time.
    const lines: string[] = [];
    home.leg('build', `await new Promise((resolve) => setTimeout(resolve, 3000));
  out(ctx, 'build ran');
  return { reached: 'built', next: 'check' };`);
    home.leg('check', `out(ctx, 'check ran');
  return { reached: 'checked', next: 'merge' };`);
    home.leg('merge', `out(ctx, 'merge ran');
  return { reached: 'merged' };`, true);
    const runner = makeRunner({ log: (l: string) => lines.push(l), now: () => Date.now() });
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    const done = runner.work();
    await until(async () => lines.filter((l) => l.includes("docs:T-1's build has run")), (values) => values.length > 0);
    // Registration may already have unblocked build's own capability prerequisite.
    const receivedBefore = lines.filter((l) => l.includes('baton: message unblocked received')).length;
    const [{ id: runnerId }] = await rows<{ id: number }>('SELECT id FROM runners');
    await seedMessage({ kind: 'unblocked', payload_json: '{"tickets":[]}', from_principal: 'baton', to_runner_id: runnerId, sent_at: Date.now(), status: 'pending' });
    // Acknowledged while the build leg still runs — not held for the claim's end.
    await until(async () => await rows(`SELECT 1 FROM messages WHERE kind = 'unblocked' AND payload_json = '{"tickets":[]}' AND status = 'acknowledged'`), (values) => values.length > 0);
    expect(lines.join('\n')).not.toContain('build ran');
    await until(async () => lines.filter((l) => l.includes('docs:T-1 done at')), (values) => values.length > 0);
    runner.stop();
    await done;
    expect(lines.filter((l) => l.includes('baton: message unblocked received'))).toHaveLength(receivedBefore + 1);
  }, 30_000);

  // B-108 — the runner's liveness line: while a leg runs, each beat says how long and how live,
  // so a wedge forms in the log instead of silence. The stub concludes the agent; this line
  // only makes the wait visible.
  it('while a leg runs each beat logs its duration and the age of its newest activity signal since the leg began (B-108, S-BTN-337)', async () => {
    // A quiet XDG data home, so the harness-store
    // signal is exactly what the test writes there.
    const data = mkdtempSync(join(tmpdir(), 'baton-b108-xdg-'));
    const wasHome = process.env.XDG_DATA_HOME;
    process.env.XDG_DATA_HOME = data;
    const lines: string[] = [];
    try {
      home.leg('build', `await new Promise((resolve) => setTimeout(resolve, 2000));
  out(ctx, 'build ran');
  return { reached: 'built', next: 'check' };`);
      home.leg('check', `out(ctx, 'check ran');
  return { reached: 'checked', next: 'merge' };`);
      home.leg('merge', `out(ctx, 'merge ran');
  return { reached: 'merged' };`, true);
      const runner = makeRunner({ log: (l: string) => lines.push(l) });
      home.commit();
      await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
      // B-407 (S-BTN-337): a signal last written before the leg began is not its activity — a
      // day-old wrapper log must not read as "1440m ago (wrapper-log)".
      const stale = join(home.dir, '.baton', 'logs', 'docs:T-1-build.log');
      mkdirSync(dirname(stale), { recursive: true });
      writeFileSync(stale, 'an earlier leg\n');
      utimesSync(stale, new Date(T0 - 86_400_000), new Date(T0 - 86_400_000));
      // work() runs the heartbeat interval, so beats land while the leg runs — as `baton run`
      // does; runOnce alone beats only between claims. The runner is stopped only once the
      // claim has completed: a `stop()` while a leg still runs is a hard stop, which kills the
      // leg's group at once and ends the claim `released:lease-lost` (R-BTN-24's designed path,
      // no hand-off) — the merge leg's evidence line lands well before its process exits, so
      // stopping on it races the very end this test reads (a loaded machine widens the window).
      const done = runner.work();
      // Wait for the end the test asserts, not the merge leg's last evidence line: the leg
      // writes its evidence before its process exits, and stopping between the two kills it as
      // a lost lease (a loaded machine widens that window — found when B-173's scenarios joined
      // the suite).
      await until(async () => lines.filter((l) => l.includes('docs:T-1 done at')), (values) => values.length > 0);
      runner.stop();
      await done;
      const outcome = lines.join('\n');
      expect(outcome).toContain('docs:T-1 done at merged');
      const live = lines.filter((l) => l.includes("docs:T-1's build has run"));
      expect(live.length, 'a beat landed while the leg ran, and said how the leg was doing').toBeGreaterThan(0);
      for (const l of live) expect(l).toMatch(/has run \d+s; newest activity (not seen \(builtin\)|\d+s ago \((wrapper-log|harness-store|drained-line|child-output)\))$/);
      rmSync(stale, { force: true });
    } finally {
      if (wasHome == null) delete process.env.XDG_DATA_HOME;
      else process.env.XDG_DATA_HOME = wasHome;
      rmSync(data, { recursive: true, force: true });
    }
  }, 30_000);

  it("a leg whose agent a bound concluded names it where the leg's end is logged (B-108)", async () => {
    // The conclusion the stub's result carries (an agent_concluded_* shape) reaches the log's
    // advance trail; Baton is told none of it — the claim ends as every claim does.
    const lines: string[] = [];
    home.leg('build', `out(ctx, 'build ran');
  return { reached: 'built', next: 'check', conclusion: { cause: 'agent_concluded_idle', idle_ms: 900000, quiet_signals: ['stdout', 'wrapper-log'] } };`);
    home.leg('check', `out(ctx, 'check ran');
  return { reached: 'checked', next: 'merge' };`);
    home.leg('merge', `out(ctx, 'merge ran');
  return { reached: 'merged' };`, true);
    const runner = makeRunner({ log: (l: string) => lines.push(l) });
    home.commit();
    await home.post({ 'T-1': placed('filed', [], [['build', 'ready']]) });
    expect(await runner.runOnce()).toMatchObject({ ticket: 'docs:T-1', end_reason: 'done', reached: 'merged' });
    expect(lines).toContain("baton: docs:T-1's build finished: reached built, next check (run 1 of 1) — the agent agent_concluded_idle");
  }, 30_000);

  it('the liveness line’s readers: a bounded newest-write walk, the two disk signals keyed by the home and the ticket (B-108)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-b108-home-'));
    const data = mkdtempSync(join(tmpdir(), 'baton-b108-xdg-'));
    const wasHome = process.env.XDG_DATA_HOME;
    process.env.XDG_DATA_HOME = data;
    try {
      const old = new Date(Date.now() - 3_600_000);
      mkdirSync(join(dir, '.baton', 'logs'), { recursive: true });
      writeFileSync(join(dir, '.baton', 'logs', 'T-9-build.log'), 'tick\n');
      utimesSync(join(dir, '.baton', 'logs', 'T-9-build.log'), old, old);
      // A directory's newest write is the newest file under it, however deep — bounded.
      mkdirSync(join(dir, 'deep', 'a', 'b'), { recursive: true });
      writeFileSync(join(dir, 'deep', 'old'), '');
      utimesSync(join(dir, 'deep', 'old'), old, old);
      writeFileSync(join(dir, 'deep', 'a', 'b', 'new'), '');
      expect(newestWrite(join(dir, 'deep'))).toBeGreaterThan(Date.now() - 10_000);
      expect(newestWrite(join(dir, 'no-such-path'))).toBe(0); // never live, never a veto
      const signals = legActivity(dir, 'T-9', 'build');
      expect(signals.map((s) => s.name)).toEqual(['wrapper-log', 'harness-store']);
      // The stale log is read at its age; the absent store at 0 — quiet, not live. (ext4 keeps
      // nanoseconds: a millisecond Date set can read back a hair under itself on some hosts.)
      expect(signals[0].at).toBeGreaterThanOrEqual(old.getTime() - 1);
      expect(signals[0].at).toBeLessThan(old.getTime() + 1_000);
      expect(signals[1].at).toBe(0);
    } finally {
      if (wasHome == null) delete process.env.XDG_DATA_HOME;
      else process.env.XDG_DATA_HOME = wasHome;
      rmSync(dir, { recursive: true, force: true });
      rmSync(data, { recursive: true, force: true });
    }
  });
});
