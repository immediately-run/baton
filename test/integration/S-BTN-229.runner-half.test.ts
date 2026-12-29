// S-BTN-229 several claims per runner (B-188), the runner half (BATON_SPEC §8.3 R-BTN-72, §9.1
// R-BTN-4, §9.2 R-BTN-6, §8.1's heartbeat), Node only: it spawns legs and runs git. A runner
// declaring `concurrency` 2, granted `max_claims` 2, holds two claims and runs their legs side by
// side, each in a clone of the home of its own; a claim whose leg waits holds only its own place;
// a release message for one ticket stops that claim alone; a claim Baton no longer lists (a
// force-reap) is fenced alone and reported in `fenced`; the runner's lost lease stops every claim;
// a restart within the lease ends a claim its executor cannot reattach to
// `released:cannot-finish:transient`, and reattaches through an executor that can. A runner at
// the default 1 is the rest of the runner suites, unchanged. The server half is
// S-BTN-229.several-claims.test.ts.
import { runnerApi, runnerClock, testRunner, until } from '../lib/runnerRig';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GitRepo } from '../lib/gitRepo';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { launchInstallation } from '../../src/runner/hostSupervisor.mjs';
import { holdHome } from '../../src/runner/home';
import { upgradeCommand } from '../../src/runner/upgrade.mjs';
import { credentialIdentity } from '../../src/runner/installation';
import { bundleDigest } from '../../src/runner/executor';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { callChannel, channelPath } from '../../src/runner/channel';
import { Runner } from '../../src/runner/runner';
import { builtinExecutor, type Executor, type Handle } from '../../src/runner/executor';
import { LocalQueue } from '../../src/runner/queue';
import type { RunnerState } from '../../src/runner/state';
import { openInstallation } from '../../src/runner/installation';
import { HARD_STOP_MS } from '../../src/runner/lifecycle';
import type { BatonApi } from '../../src/runner/api';
import { call as hostCall } from '#host';
import {
  course, cutover, ORIGIN, ownerCall, placed, rows, setClock, syncCall, ticket, TOKENS, claimRows,
  grantRunnerConcurrency, runnerId, seedClaim, seedClaimLeg, seedPosition,
} from '../helpers';
import relay from '../fixtures/courses/relay/course.json';

const T0 = Date.parse('2026-11-17T12:00:00Z');

/** The `check` leg: it says where it runs, then waits for its gate file (or a release), and
 *  suspends at `checked`. Its lines go to one log outside every checkout, since each claim works
 *  in a clone of its own. */
function checkLeg(log: string, gates: string, move = { suspend: true, reached: 'checked' } as Record<string, unknown>): string {
  return `import { appendFileSync, existsSync } from 'node:fs';
const note = (o) => appendFileSync(${JSON.stringify(log)}, JSON.stringify(o) + '\\n');
export async function run(ctx) {
  note({ ev: 'start', ticket: ctx.ticket.id, checkout: ctx.checkout });
  await new Promise((resolve) => {
    const t = setInterval(() => {
      if (ctx.signal.aborted || existsSync(${JSON.stringify(gates)} + '/' + ctx.ticket.id)) { clearInterval(t); resolve(); }
    }, 10);
  });
  note({ ev: 'end', ticket: ctx.ticket.id, aborted: ctx.signal.aborted });
  return ${JSON.stringify(move)};
}
export async function close(ctx) { note({ ev: 'close', ticket: ctx.ticket.id }); return null; }
export async function handoff(ctx) { note({ ev: 'handoff', ticket: ctx.ticket.id }); return 'https://example.test/handoff/' + ctx.leg; }
`;
}

let dir: string;
let homeDir: string;
let head: string | null;
let log: string;
let gates: string;
let n = 0;
const clock = runnerClock(T0);
const work: Promise<unknown>[] = [];
const runners: Runner[] = [];
/** Baton out of reach: every runner call fails, as a dropped network does. */
let down = false;
/** A beat held after Baton answered it and before the runner reads the answer: `caught` counts
 *  the beats waiting on `held`. */
let held: Promise<void> | null = null;
let caught = 0;
let releaseBeat: (() => void) | undefined;

function writeHome(): string {
  homeDir = join(dir, 'home');
  const home = new GitRepo('baton-229-home-', { dir: homeDir });
  home.git('remote', 'add', 'origin', home.dir);
  home.write('.baton/courses/relay/course.json', `${JSON.stringify(relay, null, 2)}\n`);
  home.write('.baton/baton.json', `${JSON.stringify({ course: 'relay', skills_version: 3 }, null, 2)}\n`);
  home.write('.baton/courses/relay/legs/check.mjs', checkLeg(log, gates));
  return home.commit('courses');
}

async function post(ids: string[]): Promise<void> {
  const sha = execFileSync('git', ['-C', homeDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const atCheck = placed('built', [['build', 'built']], [['check', 'ready']]);
  const res = await syncCall('/v1/sync/board', {
    registry: [course(3, 3, { id: 'relay', course: relay as unknown as Record<string, unknown> })],
    sha, parent_sha: head, tickets: ids.map((id) => ticket(id, { course_id: 'relay' })), closed: [],
    stations: Object.fromEntries(ids.map((id) => [id, atCheck])),
  });
  if (res.status !== 200) throw new Error(`board post: ${res.status} ${await res.text()}`);
  for (const id of ids) await seedPosition(`docs:${id}`, atCheck);
  head = sha;
}

function makeRunner(over: Record<string, unknown> = {}, beats?: Record<string, any>[], claims?: Record<string, unknown>[]): Runner {
  const api = runnerApi({ transport: async (req) => {
      if (down) throw new Error('the network is down');
      const beat = new URL(req.url).pathname === '/v1/runner/heartbeat';
      if (beats && beat) beats.push(await req.clone().json() as Record<string, any>);
      if (claims && new URL(req.url).pathname === '/v1/runner/claim') claims.push(await req.clone().json() as Record<string, unknown>);
      const res = await hostCall(req);
      if (beat && held) {
        caught++;
        await held;
      }
      return res;
    } });
  const r = testRunner({
    api, home: homeDir, session: `b188-${++n}`, courses: [{ course: 'relay', version: 3 }],
    stateFile: join(dir, 'state', `b188-${n}.json`), clonesDir: join(dir, 'clones'),
    beatEvery: 60_000, now: clock.now, signalGraceMs: 500,
    ...over,
  });
  runners.push(r);
  return r;
}

/** The owner's grant on docs for the runner's key, with `max_claims` (R-BTN-4): the runner's
 *  first beats register it, then the key is bound as `owner grant add --max-claims` binds it. */
async function grant(r: Runner, maxClaims: number): Promise<void> {
  await r.tick();
  await r.tick();
  await grantRunnerConcurrency(await runnerId(), maxClaims);
  await r.tick();
}

const said = (): { ev: string; ticket: string; checkout?: string; aborted?: boolean }[] =>
  (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

const owner = (path: string, body: unknown) =>
  ownerCall(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify(body) });
const gate = (id: string) => writeFileSync(join(gates, id), '');

it.runIf(process.env.BATON_E2B_CUSTODY).each(['granted', 'revoked'])('B-653: packaged CLI supervisor with %s grant', async (grantState) => {
  await post([]);
  let beats = 0;
  let claims = 0;
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const headers = new Headers(req.headers as Record<string, string>);
    headers.delete('host');
    let response = await hostCall(new Request(ORIGIN + req.url, { method: req.method, headers,
      ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }));
    if (response.ok && req.url?.endsWith('/heartbeat')) {
      beats++;
      if (grantState === 'revoked') {
        const answer = await response.json();
        delete answer.grant;
        response = Response.json(answer);
      }
    }
    if (req.url?.endsWith('/claim')) claims++;
    res.writeHead(response.status, { 'content-type': 'application/json' });
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const session = 'idle-test';
  const root = join(dir, 'baton/runners');
  const installed = openInstallation(root, 'idle', { home: homeDir, origin, hostname: 'vm-a',
    credential: credentialIdentity(undefined, undefined, TOKENS['vm-a']) }, { session, legacyPath: null, cache: dir });
  try {
    const r = makeRunner({ session, stateFile: installed.file.path, installationState: installed.file, now: Date.now });
    await grant(r, 1);
    r.stop();
  } finally { installed.close(); }
  const bundle = join(dir, 'adapter');
  mkdirSync(bundle);
  const providerConfig = join(dir, 'fake-provider.env');
  writeFileSync(providerConfig, '', { mode: 0o600 });
  writeFileSync(join(bundle, 'executor.mjs'), `export function createCustodian() { return { connect() { return {}; } }; }
    export function createExecutor() {
      if (process.env.E2B_LEG_SECRETS !== ${JSON.stringify(providerConfig)} ||
          process.env.BATON_RUN_TESTS_TIMEOUT_S !== '5400' || process.env.HOST_ONLY) throw Error('wrong controller environment');
      const refuse = () => { throw Error('unexpected command'); };
      return { api: 1, provides: [], start: refuse, exec: refuse, stop: refuse, end: refuse };
    }`);
  const target = resolve('dist/baton.mjs');
  const build = { target, sha256: createHash('sha256').update(readFileSync(target)).digest('hex'),
    tree: bundleDigest(dirname(target)), executor: `pinned:${bundle}@sha256:${bundleDigest(bundle)}`,
    cli: true, protocol: 1, schema: 2, format: 1, retained: [head],
    argv: ['--home', homeDir, '--repository', 'docs', '--hostname', 'vm-a', '--session', session,
      '--url', origin, '--workflow-commit', head!, '--beat-every-ms', '500', '--lease-timeout-s', '11400'] };
  writeFileSync(join(root, 'idle/approvals.json'), JSON.stringify({ initial: target, builds: [build] }), { mode: 0o600 });
  const env = { HOME: dir, PATH: process.env.PATH, XDG_STATE_HOME: dir, BATON_TOKEN: TOKENS['vm-a'],
    E2B_LEG_SECRETS: providerConfig, BATON_RUN_TESTS_TIMEOUT_S: '5400', HOST_ONLY: 'private' };
  const child = spawn(process.execPath, [target, 'runner', 'supervise', '--instance', 'idle'], { env, stdio: 'inherit' });
  const exited = once(child, 'exit');
  try {
    if (grantState === 'revoked') {
      expect((await exited)[0]).toBe(2); // CLI refusal
      expect(beats).toBeGreaterThan(0);
      expect(claims).toBe(0);
      return;
    }
    await until(() => beats, (n) => child.exitCode !== null || (n >= 3 && claims > 0), 'supervised heartbeat');
    expect(child.exitCode).toBeNull();
    expect(await upgradeCommand(['--instance', 'idle', '--target', target], env)).toBe('activated 0');
    child.kill('SIGTERM');
    expect((await exited)[0]).toBe(0);
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
    server.closeAllConnections();
    server.close();
  }
}, 60000);

// Explicit cross-repo drill: build the CLI and set BATON_E2B_CUSTODY to
// Fieldhouse's custody.mjs. Only the test host and disposable checkouts are used.
it.runIf(process.env.BATON_E2B_CUSTODY)('B-653: replace the packaged CLI with two executing calls', async () => {
  const script = '.baton/courses/relay/legs/check.mjs';
  writeFileSync(join(homeDir, script), checkLeg(log, gates).replace('return {"suspend"',
    `if (ctx.ticket.id === 'docs:T-3') return { reached: 'checked', next: 'gate' }; return {"suspend"`));
  writeFileSync(join(homeDir, '.baton/courses/relay/legs/gate.mjs'), checkLeg(log, gates).replace("ev: 'start'", "ev: 'gate-start'"));
  execFileSync('git', ['-C', homeDir, 'add', '.baton']);
  execFileSync('git', ['-C', homeDir, 'commit', '--no-gpg-sign', '-qm', 'kept successor']);
  await post(['T-1', 'T-2', 'T-3', 'T-4', 'T-5']);
  const originalPin = head!;
  writeFileSync(join(homeDir, script), checkLeg(log, gates).replace("ev: 'start'", "ev: 'new-start'"));
  execFileSync('git', ['-C', homeDir, 'commit', '--no-gpg-sign', '-qm', 'next pin', '--', script]);
  const nextPin = execFileSync('git', ['-C', homeDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const { custody } = await import(/* @vite-ignore */ process.env.BATON_E2B_CUSTODY!);
  let waiting = true;
  let lostEnd = false;
  const pending = [{ leg: 'gate', state: 'waiting', waiting_on: 'ci' }];
  const server = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const headers = new Headers(req.headers as Record<string, string>);
      headers.delete('host');
      let response = await hostCall(new Request(ORIGIN + req.url, { method: req.method, headers,
        ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }));
      if (response.ok && req.url?.endsWith('/advance')) {
        const answer = await response.clone().json();
        if (answer.station === 'checked' && answer.run_id) response = Response.json({ ...answer, next: pending });
      }
      if (response.ok && req.url?.endsWith('/heartbeat')) {
        const answer = await response.json();
        for (const claim of answer.claims ?? []) {
          if (claim.ticket_id === 'docs:T-3') claim.git = { next: waiting ? pending : [{ ...pending[0], waiting_on: 'findings' }] };
        }
        response = Response.json(answer);
      }
      if (!lostEnd && response.ok && req.url?.endsWith('/end')) {
        lostEnd = true; // accepted by Baton; the old controller never sees the reply
        return;
      }
      response.headers.forEach((value, key) => res.setHeader(key, value));
      res.writeHead(response.status);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch { res.writeHead(500).end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const binding = { home: homeDir, origin, hostname: 'vm-a', credential: credentialIdentity(undefined, undefined, TOKENS['vm-a']) };
  const session = 'live-replace-test';
  const installation = openInstallation(join(dir, 'baton/runners'), 'test', binding, { session, legacyPath: null, cache: dir });
  const first = makeRunner({ session, stateFile: installation.file.path, installationState: installation.file, concurrency: 4, now: Date.now });
  const base = builtinExecutor();
  // Fieldhouse copies only the allocation brief's wrapper into each sandbox.
  const wrappers = new Map<string, string>();
  const custodian = custody({ ...base, start: async (o: Parameters<Executor['start']>[0]) => {
    wrappers.set(o.brief.session_id, o.brief.wrapper);
    return { ...await base.start(o), sandbox: o.brief.session_id };
  }, exec(h: Handle, argv: string[], options: Parameters<Executor['exec']>[2]) {
    if (argv[1] !== wrappers.get(h.session_id)) throw new Error('wrapper absent from sandbox');
    return base.exec(h, argv, options);
  } });
  const env = { HOME: dir, PATH: process.env.PATH, XDG_STATE_HOME: dir };
  const bundleDir = join(dir, 'executor');
  mkdirSync(bundleDir);
  writeFileSync(join(bundleDir, 'executor.mjs'), `export function createExecutor() {
    const refuse = () => { throw Error('unmanaged execution'); };
    return { api: 1, provides: [], start: refuse, exec: refuse, stop: refuse, end: refuse };
  }`);
  const initial = resolve('dist/baton.mjs');
  const release = mkdtempSync(resolve('.drill-'));
  cpSync(resolve('dist'), join(release, 'dist'), { recursive: true });
  cpSync(resolve('package.json'), join(release, 'package.json'));
  const target = join(release, 'dist/baton.mjs');
  const broken = join(dir, 'broken.mjs');
  writeFileSync(target, `${readFileSync(initial, 'utf8')}\n// drill receiver\n`, { mode: 0o600 });
  writeFileSync(broken, 'process.exit(1);', { mode: 0o600 });
  const build = { sha256: createHash('sha256').update(readFileSync(initial)).digest('hex'),
    executor: `pinned:${bundleDir}@sha256:${bundleDigest(bundleDir)}`, cli: true, protocol: 1, schema: 2, format: 1,
    retained: [originalPin, nextPin], argv: ['--home', homeDir, '--repository', 'docs', '--hostname', 'vm-a', '--url', origin,
      '--workflow-commit', originalPin, '--concurrency', '4', '--beat-every-ms', '500'] };
  const approvals = new Map([initial, target, broken].map((path) => [path, { ...build,
    sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
    argv: build.argv.map((v) => path === target && v === originalPin ? nextPin : v) }]));
  let supervisor;
  try {
    await grant(first, 4);
    first.stop();
    supervisor = await launchInstallation({ installation, instance: 'test', binding, credentials: { BATON_TOKEN: TOKENS['vm-a'] },
      approvals, initial, custodian, holdHome, exited() {}, verifyResources: () => true, env, diagnostics: true });
    const starts = () => said().filter((e) => e.ev === 'start');
    await until(starts, (xs) => xs.length === 4, 'four original CLI calls');
    gate('docs:T-3');
    await until(() => installation.file.get().claims?.some((p) => p.kept), Boolean, 'kept successor');
    gate('docs:T-4');
    await until(() => lostEnd, Boolean, 'accepted end');
    expect(Object.keys(installation.file.get().kept_claim_ends ?? {})).toHaveLength(1);
    const active = () => installation.file.get().claims!.filter((p) => ['docs:T-1', 'docs:T-2', 'docs:T-3'].includes(p.ticket_id))
      .map((p) => [p.id, p.run_id, p.ctx?.deadline_at]);
    const before = active();
    expect(await upgradeCommand(['--instance', 'test', '--target', target], env)).toBe('activated 4');
    await until(() => said().filter((e) => e.ev === 'new-start'), (xs) => xs.length === 1, 'subsequent dispatch uses new pin');
    expect(await upgradeCommand(['--instance', 'test', '--target', broken], env)).toBe('rolled-back 4');
    expect(installation.file.get().controller).toEqual({ target, generation: 4 });
    expect(active()).toEqual(before);
    waiting = false;
    gate('docs:T-1');
    gate('docs:T-2');
    gate('docs:T-5');
    await until(claimRows, (xs) => xs.filter((x) => x.end_reason === 'suspended:checked').length === 5, 'all claims settled');
    expect([...wrappers.values()].filter((path) => path === join(release, 'dist/legProcess.mjs'))).toHaveLength(1);
    expect(said().filter((e) => e.ev === 'handoff')).toHaveLength(5);
    expect(starts()).toHaveLength(4);
    expect(said().filter((e) => e.ev === 'gate-start')).toHaveLength(0);
  } finally {
    await supervisor?.close();
    installation.close();
    server.closeAllConnections();
    server.close();
    rmSync(release, { recursive: true, force: true });
  }
}, 90000);

it.each(['receipt', 'stopped channel', 'bounded receipt'] as const)('S-BTN-454: completes a recovered %s without another leg call', async (source) => {
  await post(['T-1']);
  const session = 'receipt-test';
  const binding = { home: homeDir, origin: ORIGIN, hostname: 'vm-a', credential: 'fixture' };
  const selection = { session, legacyPath: null, cache: dir };
  const root = join(dir, 'installations');
  let installed = openInstallation(root, 'test', binding, selection);
  try {
    const first = makeRunner({ session, stateFile: installed.file.path, installationState: installed.file });
    await grant(first, 1);
    first.stop();
    const runner_id = await runnerId();
    const ticket_id = 'docs:T-1';
    const nonce = 'saved-nonce';
    const request_id = 'saved-request';
    const run_id = 'r_01ARZ3NDEKTSV4RRFFQ69G5FAV';
    const claim_id = await seedClaim({ ticket_id, runner_id, request_id, nonce, snapshot_sha: head,
      claimed_at: clock.now(), status: 'active', station: 'built', course_id: 'relay', leg: 'check' });
    await seedClaimLeg({ claim_id, seq: 1, run_id, leg: 'check', from_station: 'built', started_at: clock.now(), started_observation: 0 });
    const session_id = 'saved-session';
    const operation_id = 'a0ea1077-1565-4126-81e2-d7c91bc5564a';
    const result = source === 'bounded receipt' ? { reached: 'checked', next: 'gate' } : { suspend: true, reached: 'checked' };
    const default_branch = execFileSync('git', ['-C', homeDir, 'branch', '--show-current'], { encoding: 'utf8' }).trim();
    const reviewTicketDir = source === 'stopped channel' ? mkdtempSync(join(dir, 'review-copy-')) : undefined;
    if (reviewTicketDir) writeFileSync(join(reviewTicketDir, 'ticket.md'), 'temporary review input');
    const claimAnswer = { claim_id, nonce, ticket_id, snapshot_sha: head!, station: 'built', legs: ['check'], course_id: 'relay', default_branch };
    const claim = { id: claim_id, ticket_id, nonce };
    installed.file.set({ claim, claims: [{ ...claim, request_id, run_id, seq: 1, leg: 'check', at: 'built',
      checkout: homeDir, claim_answer: claimAnswer, handle: source === 'stopped channel' ? null : { session_id },
      review_ticket_dir: reviewTicketDir,
      ...(source === 'bounded receipt' ? { dispatch_bounds: { legs: ['check'], maxLegs: 1, until: clock.now() - 1 } } : {}),
      operation: { id: operation_id, kind: 'exec', phase: 'pending', run_id, session_id, request: {} },
      ...(source === 'stopped channel' ? { channel_result: { run_id, result } } : {}),
      ctx: { ticket: { id: ticket_id }, claim: { id: claim_id, nonce, station: 'built' }, run_id, run: 1,
        leg: 'check', checkout: homeDir, snapshot: { sha: head, path: [{ leg: 'build', reached: 'built' }], next: [] } },
    }] });
    installed.close();
    installed = openInstallation(root, 'test', binding, selection);
    const readExecutorReceipt = vi.fn(async () => JSON.stringify({ operation_id, claim_id, run_id, session_id,
      kind: 'exec', status: 'completed', result }));
    const base = builtinExecutor();
    const executor: Executor = { ...base, reattach: async () => base.start({ brief: {
      kind: 'leg', session_id, checkout: homeDir, paths: [], wrapper: '', env: {},
    } }) };
    const restarted = makeRunner({ session, stateFile: installed.file.path, installationState: installed.file, readExecutorReceipt, executor });
    await restarted.tick();
    expect(await restarted.runOnce()).toMatchObject({ end_reason: 'suspended:checked' });
    expect(said().map(({ ev }) => ev)).toEqual(['close', 'handoff']);
    expect(readExecutorReceipt).toHaveBeenCalledTimes(source === 'stopped channel' ? 0 : 1);
    expect(await rows('SELECT seq FROM claim_legs WHERE claim_id = ?', claim_id)).toEqual([{ seq: 1 }]);
    expect(installed.file.get().claims).toEqual([]);
    if (reviewTicketDir) expect(existsSync(reviewTicketDir)).toBe(false);
  } finally { installed.close(); }
});

it.each([
  ['exec journal', 'before'], ['exec journal', 'after'],
  ['channel result', 'before'], ['channel result', 'after'],
  ['close', 'before'], ['close', 'after'], ['handoff', 'before'], ['handoff', 'after'],
  ['kept advance', 'before'], ['kept advance', 'after'],
  ['arrival', 'before'], ['arrival', 'after'],
  ['arrival handoff', 'before'], ['arrival handoff', 'after'],
] as const)('S-BTN-454: interrupts the live %s %s its SQLite commit', async (boundary, when) => {
  const keptAdvance = boundary === 'kept advance';
  const arrival = boundary === 'arrival' || boundary === 'arrival handoff';
  const hook = boundary === 'arrival handoff' ? 'handoff' : boundary;
  if (boundary === 'handoff' || keptAdvance) {
    // Keep the run live until end: without an explicit interim the runner reports an
    // unqueued arrival before handing off, so the original run is no longer current.
    const file = '.baton/courses/relay/legs/check.mjs';
    writeFileSync(join(homeDir, file), checkLeg(log, gates, { ...(keptAdvance ? {} : { suspend: true }), reached: 'checked', next: 'gate' }));
    if (keptAdvance) {
      const successor = '.baton/courses/relay/legs/gate.mjs';
      writeFileSync(join(homeDir, successor), checkLeg(log, gates));
      execFileSync('git', ['-C', homeDir, 'add', '--', successor]);
      execFileSync('git', ['-C', homeDir, 'add', '--', file]);
      execFileSync('git', ['-C', homeDir, 'commit', '--no-gpg-sign', '-qm', 'successor fixture']);
    } else {
      execFileSync('git', ['-C', homeDir, 'commit', '--no-gpg-sign', '-qm', 'explicit suspension interim', '--', file]);
    }
  }
  await post(['T-1']);
  const session = 'live-receipt-test';
  const binding = { home: homeDir, origin: ORIGIN, hostname: 'vm-a', credential: 'fixture' };
  const selection = { session, legacyPath: null, cache: dir };
  const root = join(dir, 'installations');
  let installed = openInstallation(root, 'test', binding, selection);
  const base = builtinExecutor();
  const result = { suspend: true, reached: 'checked' };
  let socket: string | null | undefined;
  let dispatched: { operation_id?: string; session_id: string } | undefined;
  const completed = new Map<string, { kind: string; session_id: string; result: unknown }>();
  let killCall: (() => void) | undefined;
  let cut = false;
  let firstWork: Promise<unknown> | undefined;
  let retainedScript: string | undefined;
  const receipt = vi.fn(async (id: { operation_id: string; claim_id: number; run_id: string; session_id: string }) => {
    const hook = completed.get(id.operation_id);
    if (hook?.session_id === id.session_id) return JSON.stringify({ ...id, ...hook, status: 'completed' });
    if (!dispatched || id.operation_id !== dispatched.operation_id || id.session_id !== dispatched.session_id) return null;
    return JSON.stringify({ ...id, kind: 'exec', status: 'completed', result });
  });
  const exec = vi.fn<Executor['exec']>((handle, argv, options) => {
    if (argv[2] === hook && (hook === 'close' || hook === 'handoff') && options.operation_id) {
      const call = base.exec(handle, argv, options);
      return { ...call, result: call.result.then((answer) => {
        completed.set(options.operation_id!, { session_id: handle.session_id, kind: hook,
          result: boundary === 'close' ? null : 'https://example.test/handoff/check' });
        return answer;
      }) };
    }
    if (boundary === 'close' || boundary === 'handoff' || keptAdvance || arrival) return base.exec(handle, argv, options);
    if (argv[2] !== 'run') return base.exec(handle, argv, options);
    dispatched = { operation_id: options.operation_id, session_id: handle.session_id };
    const waiting = new Promise<Awaited<ReturnType<Executor['exec']>['result']>>((resolve) => {
      killCall = () => resolve({ status: 1, stdout: '', stderr: '' });
    });
    return { result: waiting, write: () => {}, kill: () => killCall?.() };
  });
  const executor: Executor = { ...base, exec, start: async (start) => {
    if (start.brief.kind === 'leg' && start.channel) socket = start.channel;
    return await base.start(start);
  }, reattach: async ({ session_id }) => base.start({ brief: {
    session_id: String(session_id), kind: 'leg', checkout: homeDir, paths: [], wrapper: '', env: {},
  } }) };
  const sqlExec = DatabaseSync.prototype.exec;
  const save = installed.file.set.bind(installed.file);
  const api = runnerApi({ transport: (request) => {
    if (cut) throw new Error('original runner disconnected');
    return hostCall(request);
  } });
  const first = makeRunner({ api, session, stateFile: installed.file.path, installationState: installed.file,
    readExecutorReceipt: receipt, executor, beatEvery: 50, ...(keptAdvance ? { bounds: { until: T0 + 60_000 } } : {}) });
  const inject = vi.spyOn(installed.file, 'set').mockImplementation((patch) => {
    const slot = patch.claims?.[0];
    const atBoundary = boundary === 'exec journal' ? slot?.operation?.kind === 'exec'
      : boundary === 'channel result' ? slot?.channel_result != null
        : keptAdvance ? slot?.kept != null
        : boundary === 'arrival' ? slot?.arrival != null
        : slot?.operation?.kind === hook && slot.operation.phase === 'answered';
    if (!atBoundary || cut) return save(patch);
    // Fail the real writer either side of COMMIT. Unwinding cannot write a new checkpoint.
    const commit = vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: DatabaseSync, sql) {
      if (sql !== 'COMMIT') return sqlExec.call(this, sql);
      if (when === 'after') sqlExec.call(this, sql);
      cut = true;
      throw new Error('simulated process loss');
    });
    try { save(patch); } finally { commit.mockRestore(); }
  });
  try {
    await grant(first, 1);
    if (boundary === 'close' || boundary === 'handoff' || keptAdvance || arrival) gate('docs:T-1');
    firstWork = first.runOnce().catch((error: unknown) => error);
    if (boundary === 'channel result') {
      await until(() => dispatched, Boolean, 'original exec dispatch');
      expect(installed.file.get().claims?.[0]?.operation).toMatchObject({ kind: 'exec', phase: 'pending', id: dispatched!.operation_id });
      expect(await callChannel(socket!, { op: 'suspend', reached: 'checked' })).toMatchObject({ ok: false });
      killCall?.();
    }
    expect(await firstWork).toEqual(expect.any(Error));
    expect(cut).toBe(true);
    first.stop();
    inject.mockRestore();
    installed.close();
    installed = openInstallation(root, 'test', binding, selection);
    const slot = installed.file.get().claims?.[0];
    expect(slot?.operation?.kind).toBe(keptAdvance ? when === 'before' ? 'advance' : undefined
      : boundary === 'arrival' ? 'advance' : hook === 'close' || hook === 'handoff' ? hook
      : boundary === 'exec journal' && when === 'before' ? 'start' : 'exec');
    if (keptAdvance) {
      if (when === 'after') {
        expect(slot?.kept).toMatchObject({ leg: 'gate', advance_at: T0, seq: 2 });
        // The simulated cut unwinds JavaScript; a crashed process leaves its mounted course.
        retainedScript = slot!.kept!.script;
        mkdirSync(dirname(retainedScript), { recursive: true });
        writeFileSync(retainedScript, readFileSync(join(homeDir, '.baton/courses/relay/legs/check.mjs')));
      } else {
        expect(slot?.kept).toBeUndefined();
        retainedScript = slot!.operation!.successor_script!;
        mkdirSync(dirname(retainedScript), { recursive: true });
        writeFileSync(retainedScript, readFileSync(join(homeDir, '.baton/courses/relay/legs/check.mjs')));
      }
      await clock.set(T0 + 60_001);
    }
    expect(Boolean(slot?.channel_result)).toBe(boundary === 'channel result' && when === 'after');
    const restarted = makeRunner({ session, stateFile: installed.file.path, installationState: installed.file,
      readExecutorReceipt: receipt, executor });
    await restarted.tick();
    const outcome = await restarted.runOnce();
    if (boundary === 'exec journal') expect(outcome).toBeNull();
    else expect(outcome).toMatchObject({ end_reason: 'suspended:checked' });
    expect(exec.mock.calls.filter(([, argv]) => argv[2] === 'run')).toHaveLength(boundary === 'exec journal' ? 0 : 1);
    expect(said().map(({ ev }) => ev)).toEqual(boundary === 'exec journal' ? []
      : boundary === 'channel result' ? ['close', 'handoff']
        : ['start', 'end', 'close', 'handoff']);
    expect(receipt).toHaveBeenCalledTimes(!keptAdvance && boundary !== 'arrival' && (boundary === 'exec journal' ? when === 'after' : when === 'before') ? 1 : 0);
    expect(await rows('SELECT seq FROM claim_legs WHERE claim_id = ? ORDER BY seq', slot!.id)).toEqual(keptAdvance ? [{ seq: 1 }, { seq: 2 }] : [{ seq: 1 }]);
  } finally {
    killCall?.();
    first.stop();
    await firstWork;
    inject.mockRestore();
    installed.close();
    if (retainedScript) rmSync(retainedScript, { force: true });
  }
});

it('S-BTN-454: recovers a kept wait and saved end during a cleanup timeout after a lost lease reduction', async () => {
  const session = 'mixed-recovery';
  const binding = { home: homeDir, origin: ORIGIN, hostname: 'vm-a', credential: 'fixture' };
  const selection = { session, legacyPath: null, cache: dir };
  const root = join(dir, 'installations');
  let installed = openInstallation(root, 'test', binding, selection);
  let settling: Promise<void> | undefined;
  let stopDone: (() => void) | undefined;
  let now = T0 + 300_000;
  const default_branch = execFileSync('git', ['-C', homeDir, 'branch', '--show-current'], { encoding: 'utf8' }).trim();
  const snapshot_sha = execFileSync('git', ['-C', homeDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const [omitted, cancelled, saved, waiting] = ['omitted', 'cancelled', 'saved', 'waiting'].map((name, i) =>
    ({ id: i + 1, nonce: 'nonce', ticket_id: `docs:${name}` }));
  const cleanup = { session_id: 'cleanup' };
  const kept = { session_id: 'kept' };
  const request_id = 'kept-request';
  const run_id = 'r_01ARZ3NDEKTSV4RRFFQ69G5FAV';
  const next = [{ leg: 'gate', state: 'waiting', waiting_on: 'ci' }];
  const end = vi.fn(async (_id: number, _body: unknown) => ({ ok: true }));
  const advance = vi.fn();
  const base = builtinExecutor();
  const exec = vi.spyOn(base, 'exec');
  const executor: Executor = { ...base, reattach: async ({ session_id }) => base.start({ brief: {
    session_id: String(session_id), kind: 'leg', checkout: homeDir, paths: [], wrapper: '', env: {},
  } }), stop: async (handle, reason) => {
    if (handle.session_id === cleanup.session_id) await new Promise<void>((resolve) => { stopDone = resolve; });
    await base.stop(handle, reason);
  } };
  try {
    installed.file.set({ runner_id: 7, incarnation: 1, last_ok: T0, lease_timeout_s: 1800, claim: omitted, claims: [omitted,
      cancelled, saved, { ...waiting, request_id, checkout: homeDir, run_id, seq: 1, leg: 'check', at: 'built', handle: kept,
        claim_answer: { claim_id: waiting.id, nonce: waiting.nonce, ticket_id: waiting.ticket_id, snapshot_sha, default_branch,
          station: 'built', legs: ['check'], course_id: 'relay' },
        ctx: { ticket: { id: waiting.ticket_id }, claim: { id: waiting.id, station: 'built' }, run_id, leg: 'check', checkout: homeDir },
        kept: { script: join(homeDir, '.baton/courses/relay/legs/check.mjs'), leg: 'gate', at: 'checked', next,
          runId: 'r_01ARZ3NDEKTSV4RRFFQ69G5FAW', run: 1, seq: 2, inputs: [], since: T0 - 20 * 60_000 },
        dispatch_bounds: { until: T0 + 520_000 },
      }],
    });
    installed.file.rememberKeptStop(saved.id, cleanup, { end_reason: 'done' });
    const dropped = vi.fn(async () => {
      expect(installed.file.get().lease_timeout_s).toBe(900);
      throw new Error('dropped reduction reply');
    });
    const make = (api: object, timeout: number) => makeRunner({ api: { setSecret() {}, ...api } as unknown as BatonApi,
      session, stateFile: installed.file.path, installationState: installed.file, leaseTimeoutSeconds: timeout,
      beatEvery: 50, executor, now: () => now });
    const first = make({ heartbeat: dropped }, 900);
    await expect(first.tick()).rejects.toThrow('dropped reduction reply');
    first.stop();
    installed.close();
    installed = openInstallation(root, 'test', binding, selection);
    expect(installed.file.get()).toMatchObject({ last_ok: T0, lease_timeout_s: 900 });
    now = T0 + 500_000; // still inside the shortened fence, not the original 1800-second lease
    const restarted = make({ advance, end, heartbeat: async () => ({ runner_id: 7, incarnation: 1,
      lease_timeout_s: 1800, claims: [cancelled, saved, { ...waiting, request_id }].map((c) => ({ ...c, claimed_at: T0 })),
      messages: [{ id: 8, kind: 'release', payload: { reason: 'owner-stop', claim_id: cancelled.id, ticket_id: cancelled.ticket_id } }],
    }) }, 1800);
    await restarted.tick();
    settling = restarted['settlePersisted'](false);
    await until(() => stopDone, Boolean, 'blocked cleanup');
    await until(() => [...restarted['slots']].some((slot) => slot.inflight?.waiters.length), Boolean, 'reattached kept wait');
    expect(end.mock.calls).toEqual([[cancelled.id, { end_reason: 'released:owner-stop', next: null }], [saved.id, { end_reason: 'done' }]]);
    expect(exec).not.toHaveBeenCalled();
    now = T0 + 530_000; // expire the original cutoff but not the renewed lease or the wait budget
    await until(() => end.mock.calls.length, (count) => count === 3, 'kept wait end before cleanup timeout');
    expect(end.mock.calls.at(-1)).toEqual([waiting.id, { end_reason: 'suspended:checked', reached: 'checked', next: 'gate' }]);
    expect(advance).not.toHaveBeenCalled();
    expect(said().map(({ ev, ticket }) => [ev, ticket])).toEqual([['handoff', waiting.ticket_id]]);
    await settling;
    expect(installed.file.get().kept_sessions_to_stop).toEqual([{ claim_id: saved.id, handle: cleanup }]);
    expect(installed.file.get().claims).toEqual([]);
  } finally {
    stopDone?.();
    await settling;
    for (const runner of runners) {
      runner.drain('test end');
      await Promise.allSettled([...runner['tasks']]);
    }
    installed.close();
  }
}, HARD_STOP_MS + 20_000);

beforeEach(async () => {
  await clock.set(T0);
  down = false;
  held = null;
  caught = 0;
  dir = mkdtempSync(join(tmpdir(), 'baton-229-'));
  log = join(dir, 'legs.jsonl');
  gates = join(dir, 'gates');
  mkdirSync(gates, { recursive: true });
  head = null;
  writeHome();
  await cutover();
});

afterEach(async () => {
  releaseBeat?.();
  releaseBeat = undefined;
  for (const r of runners.splice(0)) {
    r.drain('test end');
    r.killInflight();
    r.stop();
  }
  await Promise.allSettled(work.splice(0));
  rmSync(dir, { recursive: true, force: true });
});

it.each([1, 2])('S-BTN-423: raise from %i only after an answered beat, then lower without stopping claims', async (start) => {
  await post(['T-1', 'T-2', 'T-3', 'T-4']);
  const r = makeRunner({ concurrency: start });
  await grant(r, 4);
  work.push(r.work());
  const starts = () => said().filter((x) => x.ev === 'start');
  const active = async () => (await claimRows()).filter((x) => x.status === 'active');
  await until(starts, (x) => x.length === start, 'startup concurrency reached');

  held = new Promise((resolve) => { releaseBeat = resolve; });
  expect(r.localConcurrency(3)).toEqual({ set: 3, declared: start, start, paused: false });
  await until(() => caught, (x) => x > 0, 'extra heartbeat waits for its answer');
  expect(await active()).toHaveLength(start);
  held = null;
  releaseBeat!();
  const firstThree = await until(starts, (x) => x.length === 3, 'raised concurrency reached');
  expect(new Set(firstThree.map((x) => resolve(x.checkout!))).size).toBe(3);
  expect(firstThree.some((x) => resolve(x.checkout!) === resolve(homeDir))).toBe(start === 1);

  expect(r.localConcurrency(1).set).toBe(1);
  await r.tick();
  expect(r.localConcurrency().declared).toBe(1);
  expect(await active()).toHaveLength(3);
  for (const [i, x] of firstThree.entries()) {
    gate(x.ticket);
    if (i < 2) await until(active, (v) => v.length === 2 - i, 'lowered runner leaves the remaining claims alone');
  }
  const fourth = (await until(starts, (x) => x.length === 4, 'new claim after room under the lower limit')).at(-1)!;
  expect(resolve(fourth.checkout!)).toBe(resolve(homeDir));
  expect(said().filter((x) => x.ev === 'end')).toHaveLength(3);
  expect(said().some((x) => x.aborted)).toBe(false);
  gate(fourth.ticket);
  await until(active, (v) => v.length === 0, 'last claim finishes');
});

it('S-BTN-423: coalesced lower and re-raise wait for a new answer, then refill unnamed', async () => {
  const ids = ['T-1', 'T-2', 'T-3'];
  await post([]);
  const queue = new LocalQueue(join(dir, 'queue.json'));
  const beats: Record<string, unknown>[] = [];
  const claims: Record<string, unknown>[] = [];
  const r = makeRunner({ concurrency: 3, queue }, beats, claims);
  await grant(r, 4);
  expect(await r.runOnce()).toBeNull(); // Settle all declarations before the coalesced change.
  claims.length = 0;
  execFileSync('git', ['-C', homeDir, 'commit', '--allow-empty', '-qm', 'publish offers']);
  await post(ids);
  queue.add('docs:T-3', 'check', 'tester@host', T0);
  const beatCount = beats.length;
  r.localConcurrency(0);
  expect(r.localConcurrency(2)).toMatchObject({ set: 2, declared: 3 });
  // Give a regressed runOnce an open gate so a bad dispatch fails the assertion, not a timeout.
  for (const id of ids) gate(`docs:${id}`);
  expect(await r.runOnce()).toBeNull();
  expect(beats).toHaveLength(beatCount);
  expect(claims).toEqual([]);
  for (const id of ids) rmSync(join(gates, `docs:${id}`));
  await r.tick();
  expect(r.localConcurrency().declared).toBe(2);
  work.push(r.work());
  await until(() => said().filter((x) => x.ev === 'start').length === 2, Boolean, 'two new claims after the raise');
  expect(claims).toHaveLength(2);
  for (const claim of claims) expect(claim).not.toHaveProperty('ticket_id');
  expect(queue.read().orders).toMatchObject([{ ticket_id: 'docs:T-3' }]);
  for (const id of ids) gate(`docs:${id}`);
}, 60_000);

it('S-BTN-423: a reattached claim keeps its checkout across a raise through a clone-root alias', async () => {
  await post(['T-1', 'T-2']);
  const stateFile = join(dir, 'resumed.json');
  const session = 'resumed-423';
  const first = makeRunner({ stateFile, session });
  await grant(first, 2);
  first.stop();
  const clones = join(dir, 'clones');
  const checkout = join(clones, '1');
  mkdirSync(clones);
  execFileSync('git', ['clone', '-q', homeDir, checkout]);
  const alias = join(dir, 'alias');
  symlinkSync(clones, alias, 'dir');
  const sentinel = join(checkout, 'untracked-resume-work');
  writeFileSync(sentinel, 'keep');

  const ticketId = 'docs:T-1';
  const requestId = 'run-resumed-0001';
  const nonce = 'n-resumed-0001';
  const id = await seedClaim({
    ticket_id: ticketId, runner_id: await runnerId(), request_id: requestId, nonce, snapshot_sha: head!,
    claimed_at: clock.now(), status: 'active', station: 'built', start_path: '[]', course_id: 'relay', leg: 'check',
  });
  await seedClaimLeg({ claim_id: id, seq: 1, leg: 'check', from_station: 'built', started_at: clock.now(), started_observation: 0 });
  const saved = { id, ticket_id: ticketId, nonce, request_id: requestId, checkout, leg: 'check', at: 'built',
    handle: { session_id: 's-resumed-0001' }, ctx: { ticket: { id: ticketId }, claim: { id, nonce, station: 'built' },
      leg: 'check', run: 1, checkout, snapshot: { sha: head, path: [{ leg: 'build', reached: 'built' }], next: [] } } };
  const state = JSON.parse(readFileSync(stateFile, 'utf8'));
  writeFileSync(stateFile, JSON.stringify({ ...state, claims: [saved] }));

  const base = builtinExecutor();
  let observing = false;
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => { finish = resolve; });
  const executor: Executor = {
    ...base,
    async reattach(handle) {
      expect(handle).toEqual(saved.handle);
      return base.start({ brief: { kind: 'leg', session_id: saved.handle.session_id, checkout, paths: [], wrapper: '', env: {} } });
    },
    async end(handle) {
      if (handle.session_id !== saved.handle.session_id) return base.end(handle);
      observing = true;
      await finished;
      return { status: 'ended', result: { suspend: true, reached: 'checked' } };
    },
  };
  const resumed = makeRunner({ stateFile, session, clonesDir: alias, executor });
  const working = resumed.work();
  work.push(working);
  try {
    await until(() => observing, Boolean, 'reattached session still running at concurrency one');
    resumed.localConcurrency(2);
    const started = await until(() => said().find((x) => x.ev === 'start' && x.ticket === 'docs:T-2'));
    expect(realpathSync(started!.checkout!)).toBe(realpathSync(join(clones, '2')));
    expect(readFileSync(sentinel, 'utf8')).toBe('keep');
    expect((await claimRows()).filter((row) => row.status === 'active')).toHaveLength(2);
  } finally {
    resumed.drain('test end');
    gate('docs:T-2');
    finish();
  }
});

describe('S-BTN-229 (the runner half): a runner holds several claims (R-BTN-4, R-BTN-72)', () => {
  it('concurrency 2 holds two claims, runs their legs side by side, each in its own clone; a waiting claim holds only its own place; a release stops one claim alone', async () => {
    await post(['T-1', 'T-2', 'T-3']);
    const beats: Record<string, any>[] = [];
    const r = makeRunner({ concurrency: 2 }, beats);
    await grant(r, 2);
    const working = r.work();
    work.push(working);

    // Two legs start, side by side, before either ends — and no third claim is taken.
    const starts = await until(() => said().filter((x) => x.ev === 'start'), (v) => v.length === 2, 'two legs running');
    expect(new Set(starts.map((x) => x.ticket)).size).toBe(2);
    expect((await claimRows()).filter((c) => c.status === 'active')).toHaveLength(2);
    // R-BTN-4: every beat declares the runner's concurrency.
    expect(beats.at(-1)).toMatchObject({ concurrency: 2 });

    // R-BTN-72: each claim in a clone of its own — its own git directory, never the home's, never
    // a worktree sharing one.
    const [a, b] = starts.map((x) => resolve(x.checkout!));
    expect(a).not.toBe(b);
    for (const co of [a, b]) {
      expect(co).not.toBe(resolve(homeDir));
      expect(co.startsWith(resolve(join(dir, 'clones')))).toBe(true);
      expect(existsSync(join(co, '.git', 'HEAD'))).toBe(true); // a git dir of its own, not a worktree's `.git` file
      expect(execFileSync('git', ['-C', co, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()).toBe(head);
    }

    // The state file names both claims, `claim` the oldest (R-BTN-72; the hooks read it).
    const stateFile = (r as unknown as { o: { stateFile: string } }).o.stateFile;
    const state = JSON.parse(readFileSync(stateFile, 'utf8')) as { claims: { id: number; ticket_id: string }[]; claim: { id: number } };
    expect(state.claims.map((c) => c.ticket_id).sort()).toEqual(starts.map((x) => x.ticket).sort());
    expect(state.claim.id).toBe(Math.min(...state.claims.map((c) => c.id)));

    // A release message for one ticket stops that claim alone (R-BTN-119), with its hand-off.
    const [first, second] = starts.map((x) => x.ticket);
    const runner = await runnerId();
    expect((await owner('/v1/ui/messages', { kind: 'release', confirm: true, to_runner_id: runner, payload: { ticket_id: first, reason: 'requested' } })).status).toBe(200);
    await r.tick(); // Deliver the release explicitly, not on a wall-clock interval.
    await until(claimRows, (v) => v.some((c) => c.ticket_id === first && c.end_reason === 'released:requested'), 'the released claim ends');
    expect(said()).toContainEqual({ ev: 'end', ticket: first, aborted: true });
    expect(said()).toContainEqual({ ev: 'handoff', ticket: first });
    // The other leg still runs; its claim is still held — and the runner, with room again,
    // claims the third ticket beside it.
    expect(said().some((x) => x.ev === 'end' && x.ticket === second)).toBe(false);
    expect((await claimRows()).find((c) => c.ticket_id === second)?.status).toBe('active');
    const third = await until(() => said().filter((x) => x.ev === 'start' && x.ticket === 'docs:T-3'), (v) => v.length === 1, 'the third claim starts');
    // The third claim reuses the clone the released one gave back.
    expect(resolve(third[0].checkout!)).toBe(resolve(starts.find((x) => x.ticket === first)!.checkout!));

    // Each claim's leg ends at its own gate: the second suspends while the third runs on.
    gate(second);
    await until(claimRows, (v) => v.some((c) => c.ticket_id === second && c.end_reason === 'suspended:checked'), 'the second claim suspends');
    expect((await claimRows()).find((c) => c.ticket_id === 'docs:T-3')?.status).toBe('active');
    gate('docs:T-3');
    await until(claimRows, (v) => v.some((c) => c.ticket_id === 'docs:T-3' && c.end_reason === 'suspended:checked'), 'the third claim suspends');
    r.drain('test');
    await working;
  }, 120_000);

  it('a claim Baton no longer lists is fenced alone and reported in fenced; the lost lease stops every claim', async () => {
    await post(['T-1', 'T-2']);
    const beats: Record<string, any>[] = [];
    const r = makeRunner({ concurrency: 2}, beats);
    await grant(r, 2);
    const working = r.work();
    work.push(working);
    const starts = await until(() => said().filter((x) => x.ev === 'start'), (v) => v.length === 2, 'two legs running');
    const claims = await claimRows();
    const reaped = claims.find((c) => c.ticket_id === starts[0].ticket)!;
    const other = claims.find((c) => c.ticket_id === starts[1].ticket)!;

    // An administrator's force-reap of one claim: the answer stops listing it, so that leg stops
    // at once with no hand-off, the fence is reported (R-BTN-19), and the other claim runs on.
    expect((await owner(`/v1/ui/claims/${reaped.id}/reap`, { confirm: true })).status).toBe(200);
    await until(async () => { await r.tick(); return claimRows(); },
      (v) => v.find((c) => c.id === reaped.id)?.fence_pending === 0, 'the fence is reported');
    expect(beats.some((b) => Array.isArray(b.fenced) && b.fenced.some((f: { claim_id: number }) => f.claim_id === reaped.id))).toBe(true);
    expect(said().some((x) => x.ev === 'handoff' && x.ticket === reaped.ticket_id)).toBe(false);
    expect((await claimRows()).find((c) => c.id === other.id)?.status).toBe('active');
    expect(said().some((x) => x.ev === 'end' && x.ticket === other.ticket_id)).toBe(false);
    const stateFile = (r as unknown as { o: { stateFile: string } }).o.stateFile;
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).lease_lost).toBe(false); // the runner's lease holds

    // Baton goes out of reach and the runner's own lease lapses by its wall clock (R-BTN-26):
    // every claim it holds stops at once, no hand-off.
    // A beat Baton answered before the outage, read by the runner only after its clock moved,
    // renews the lease from when it left — never from when it was read, which would hold the
    // lease (and this leg) for as long as the outage lasts.
    r.drain('test'); // no new claim after it
    held = new Promise<void>((res) => { releaseBeat = res; });
    const delayed = r.tick();
    work.push(delayed);
    await until(() => caught, (v) => v > 0, 'a beat answered and not yet read');
    down = true;
    await clock.set(T0 + 20 * 60_000);
    releaseBeat!();
    await delayed;
    await working;
    expect(said().some((x) => x.ev === 'handoff' && x.ticket === other.ticket_id)).toBe(false);
    expect(said().some((x) => x.ev === 'end' && x.ticket === other.ticket_id)).toBe(false); // killed, never returned
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).claims).toEqual([]);
  }, 120_000);

  it('a restart within the lease ends a claim its executor cannot reattach to cannot-finish:transient, and reattaches through one that can', async () => {
    await post(['T-1', 'T-2']);
    const first = makeRunner({ concurrency: 2 });
    await grant(first, 2);
    const runner = await runnerId();
    const stateFile = (first as unknown as { o: { stateFile: string } }).o.stateFile;
    const session = (first as unknown as { o: { session: string } }).o.session;
    first.stop();
    // The two claims the first process held when it died mid-leg, as its state file left them:
    // each with its run, its executor's handle and its leg's place.
    const seed = async (id: string, request: string) => {
      const claimId = await seedClaim({
        ticket_id: id, runner_id: runner, request_id: request, nonce: `n-${request}`, snapshot_sha: head!,
        claimed_at: clock.now(), status: 'active', station: 'built', start_path: '[]', course_id: 'relay', leg: 'check',
      });
      await seedClaimLeg({ claim_id: claimId, seq: 1, leg: 'check', from_station: 'built', started_at: clock.now(), started_observation: 0 });
      return claimId;
    };
    const one = await seed('docs:T-1', 'run-one-0001');
    const place = (id: number, ticketId: string, request: string) => ({
      id, ticket_id: ticketId, nonce: `n-${request}`, request_id: request, checkout: homeDir,
      run_id: null, seq: null, leg: 'check', at: 'built', handle: { session_id: `s-${request}` },
      ctx: { ticket: { id: ticketId }, claim: { id, nonce: `n-${request}`, station: 'built' }, leg: 'check', run: 1, checkout: homeDir, snapshot: { sha: head, path: [{ leg: 'build', reached: 'built' }], next: [] } },
    });
    const state = JSON.parse(readFileSync(stateFile, 'utf8')) as Record<string, unknown>;
    writeFileSync(stateFile, JSON.stringify({ ...state, claims: [place(one, 'docs:T-1', 'run-one-0001')], claim: { id: one, ticket_id: 'docs:T-1', nonce: 'n-run-one-0001' }, last_ok: clock.now() }));

    // `builtin` offers no reattach: the restarted runner — its secret resumed, no re-key — ends
    // the claim cannot-finish:transient and says why.
    // The ticket the ended claim frees may be claimed again by the restarted runner: its leg
    // goes straight through.
    gate('docs:T-1');
    gate('docs:T-2');
    const lines: string[] = [];
    const restarted = makeRunner({ session, stateFile, concurrency: 2, log: (l: string) => lines.push(l) });
    await restarted.runOnce();
    expect((await claimRows()).find((c) => c.id === one)).toMatchObject({ status: 'released', end_reason: 'released:cannot-finish:transient' });
    expect(lines.some((l) => l.includes(`claim ${one} on docs:T-1`) && l.includes('cannot be reattached') && l.includes('offers no reattach'))).toBe(true);
    expect(await rows('SELECT reaped_at FROM runners')).toEqual([{ reaped_at: null }]);
    restarted.stop();

    // An executor that can reattach: the session is found again, its result is the leg's, and
    // the claim carries on to its end — the close and hand-off of a suspension, as any leg's.
    const base = builtinExecutor();
    const reattached: Record<string, unknown>[] = [];
    const reattaching: Executor = {
      ...base,
      start: base.start.bind(base), exec: base.exec.bind(base), stop: base.stop.bind(base), salvage: base.salvage.bind(base),
      async reattach(saved) {
        reattached.push(saved);
        // The session found again: calls run in it as in any session of this executor.
        const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === 'string'));
        const h = await base.start({ brief: { kind: 'leg', session_id: String(saved.session_id), checkout: homeDir, paths: [], wrapper: '', env } });
        return { ...h, reattached: true } as Handle;
      },
      async end(h) {
        if (h.reattached) {
          const socket = channelPath(stateFile, h.session_id);
          expect(await callChannel(socket, { op: 'status' })).toMatchObject({ ok: true, leg: 'check', station: 'built' });
          expect(await callChannel(socket, { op: 'suspend', reached: 'checked' })).toEqual({ ok: true });
          return { status: 'ended', result: (await h.posted!).result };
        }
        return base.end(h);
      },
    };
    const two = await seed('docs:T-2', 'run-two-0002');
    const again = JSON.parse(readFileSync(stateFile, 'utf8')) as Record<string, unknown>;
    writeFileSync(stateFile, JSON.stringify({ ...again, claims: [place(two, 'docs:T-2', 'run-two-0002')], claim: { id: two, ticket_id: 'docs:T-2', nonce: 'n-run-two-0002' }, last_ok: clock.now(), lease_lost: false }));
    const resumed = makeRunner({ session, stateFile, concurrency: 1, executor: reattaching, log: (l: string) => lines.push(l) });
    const out = await resumed.runOnce();
    expect(reattached).toEqual([{ session_id: 's-run-two-0002' }]);
    expect(out).toMatchObject({ ticket: 'docs:T-2', end_reason: 'suspended:checked' });
    expect((await claimRows()).find((c) => c.id === two)).toMatchObject({ end_reason: 'suspended:checked' });
    expect(said()).toContainEqual({ ev: 'close', ticket: 'docs:T-2' });
    expect(lines.some((l) => l.includes(`reattached to claim ${two} on docs:T-2`))).toBe(true);
  }, 120_000);

  it.each([
    { name: 'review gets verified text outside ordinary scratch', legacy: false, reviewNext: true },
    { name: 'legacy pathless resume keeps the ordinary file', legacy: true, reviewNext: false },
    { name: 'legacy pathless resume does not pass the ordinary file to review', legacy: true, reviewNext: true },
    { name: 'legacy read-only resume keeps the ordinary file', legacy: true, reviewStart: true, reviewNext: false },
    { name: 'legacy read-only resume does not pass its saved file to another review', legacy: true, reviewStart: true, reviewNext: true },
  ])('reattaches a leg: $name', async ({ legacy, reviewStart = false, reviewNext }) => {
    const graph = { ...relay, legs: { ...relay.legs, check: { ...relay.legs.check, reads_only: reviewStart }, gate: { ...relay.legs.gate, reads_only: reviewNext }, adjudicate: { ...relay.legs.adjudicate, reads_only: true } } };
    const home = new GitRepo('baton-229-resume-', { dir: homeDir });
    const path = legacy ? null : 'tickets/T-1.mdx';
    const verified = '# Verified source ticket\n';
    const ordinary = '# Ordinary scratch content\n';
    const sourceReads = join(dir, 'source-reads');
    const versions = legacy ? 'current' : 'pinned';
    if (path) home.write(path, 'checkout ticket, not the verified source');
    home.write('.baton/tickets.mjs', `import { appendFileSync } from 'node:fs';
export const versions = ${JSON.stringify(versions)};
export function read() {
  appendFileSync(${JSON.stringify(sourceReads)}, 'read\\n');
  return { version: 'v1', ticket: ${JSON.stringify(verified)} };
}`);
    home.write('.baton/courses/relay/course.json', JSON.stringify(graph));
    if (reviewStart) home.write('.baton/courses/relay/legs/check.mjs', `${checkLeg(log, gates)}\nexport const readsOnly = true;\n`);
    const received = join(dir, 'gate-ticket.json');
    home.write('.baton/courses/relay/legs/gate.mjs', `import { readFileSync, writeFileSync } from 'node:fs';
export const readsOnly = ${reviewNext};
export function run(ctx) {
  const { file, version } = ctx.ticket;
  writeFileSync(${JSON.stringify(received)}, JSON.stringify({ file, version, text: file && readFileSync(file, 'utf8') }));
  return { suspend: true, reached: 'adjudicated' };
}
export const close = () => null;
export const handoff = () => null;`);
    head = home.commit('versioned ticket and read-only successor');
    const posted = await syncCall('/v1/sync/board', {
      registry: [course(3, 3, { id: 'relay', course: graph })], sha: head, parent_sha: null,
      source: { kind: 'custom', versions, cli: '0.0.0-test' },
      tickets: [ticket('T-1', { course_id: 'relay', path: path ?? undefined, version: 'v1', ...(legacy ? { key: 'tracker:T-1' } : {}) })], closed: [],
      stations: { 'T-1': placed('built', [['build', 'built']], [['check', 'ready']]) },
    });
    expect(posted.status, await posted.text()).toBe(200);
    await seedPosition('docs:T-1', placed('built', [['build', 'built']], [['check', 'ready']]));

    const stateFile = join(dir, 'state', 'restart.json');
    const session = 'read-only-restart';
    let interrupted = false;
    let gatePaths: string[] | undefined;
    let interruptedBrief: Parameters<Executor['start']>[0] | undefined;
    const base = builtinExecutor();
    const executor: Executor = {
      ...base,
      async start(o) {
        if (o.brief.leg === 'check') {
          interruptedBrief = o;
        }
        if (o.brief.leg === 'gate') gatePaths = o.brief.paths;
        return base.start(o);
      },
      async reattach(saved) {
        expect(saved.session_id).toBe(interruptedBrief?.brief.session_id);
        return base.start(interruptedBrief!);
      },
      async end() { return { status: 'ended', result: { reached: 'checked', next: 'gate' } }; },
    };
    const api = runnerApi({ transport: async (req) => {
      if (interrupted) throw new Error('first runner interrupted');
      return hostCall(req);
    } });
    const first = makeRunner({ session, stateFile, executor, api });
    const running = first.runOnce();
    work.push(running);
    await until(said, (v) => v.some((x) => x.ev === 'start'), 'the interrupted leg starts');
    const saved = readFileSync(stateFile, 'utf8');
    const view = readFileSync(`${stateFile}.view`, 'utf8');
    const state = JSON.parse(saved) as RunnerState;
    const savedClaim = state.claims![0];
    const oldFile = join(interruptedBrief!.brief.paths[0], 'ticket.md');
    expect(savedClaim.ctx?.ticket).toEqual({ id: 'docs:T-1', path: path ?? '', home: 'docs', version: 'v1', ...(legacy ? { file: reviewStart ? join(savedClaim.review_ticket_dir!, 'ticket.md') : oldFile } : {}) });
    expect(existsSync(oldFile)).toBe(legacy);
    expect(savedClaim.verified_ticket_text).toBe(verified);
    expect(view).not.toContain('verified_ticket_text');
    writeFileSync(oldFile, ordinary);

    // Keep the state at interruption, then drain the first instance locally without reporting its
    // teardown to Baton. The executor supplies the interrupted session's result on reattach.
    interrupted = true;
    first.stop();
    await running;
    if (legacy) delete savedClaim.verified_ticket_text;
    // Before B-377 a read-only leg also saved the claim scratch file, not a dedicated copy.
    if (reviewStart) {
      delete savedClaim.review_ticket_dir;
      savedClaim.ctx!.ticket = { ...savedClaim.ctx!.ticket as object, file: oldFile };
    }
    writeFileSync(stateFile, JSON.stringify(state));
    // The test drains the first process, which removes its scratch; a real interruption leaves it.
    mkdirSync(dirname(oldFile), { recursive: true });
    writeFileSync(oldFile, ordinary);
    if (path) writeFileSync(join(homeDir, path), 'checkout changed while the runner was stopped');
    const lines: string[] = [];
    const resumed = makeRunner({ session, stateFile, executor, log: (line: string) => lines.push(line) });
    const out = await resumed.runOnce().finally(() => rmSync(dirname(oldFile), { recursive: true, force: true }));
    expect(out, lines.join('\n')).toMatchObject({ end_reason: 'suspended:adjudicated' });
    const gate = JSON.parse(readFileSync(received, 'utf8'));
    if (!legacy) {
      expect(gate).toEqual({ file: expect.any(String), version: 'v1', text: verified });
      expect(gatePaths).toContain(dirname(gate.file));
      expect(interruptedBrief!.brief.paths).not.toContain(dirname(gate.file));
      expect(gatePaths!.slice(0, 2)).not.toContain(dirname(gate.file));
      expect(existsSync(gate.file)).toBe(false);
    } else if (reviewNext) {
      expect(gate).toEqual({ version: 'v1' });
      expect(gatePaths).not.toContain(dirname(oldFile));
    } else {
      expect(gate).toEqual({ file: oldFile, version: 'v1', text: ordinary });
      expect(gatePaths).toContain(dirname(oldFile));
    }
    expect(readFileSync(sourceReads, 'utf8')).toBe('read\n');
  }, 60_000);

  it('a reattached pinned session stays live for its own hand-off when the successor waits (S-BTN-210)', async () => {
    await post(['T-1']);
    const first = makeRunner();
    await grant(first, 1);
    const runner = await runnerId();
    const { stateFile, session } = (first as unknown as { o: { stateFile: string; session: string } }).o;
    first.stop();
    const id = await seedClaim({
      ticket_id: 'docs:T-1', runner_id: runner, request_id: 'run-one-0001', nonce: 'n-run-one-0001', snapshot_sha: head!,
      claimed_at: clock.now(), status: 'active', station: 'built', start_path: '[]', course_id: 'relay', leg: 'check',
    });
    await seedClaimLeg({ claim_id: id, seq: 1, leg: 'check', from_station: 'built', started_at: clock.now(), started_observation: 0 });
    const state = JSON.parse(readFileSync(stateFile, 'utf8')) as Record<string, unknown>;
    writeFileSync(stateFile, JSON.stringify({ ...state, claims: [{
      id, ticket_id: 'docs:T-1', nonce: 'n-run-one-0001', request_id: 'run-one-0001', checkout: homeDir,
      run_id: null, seq: null, leg: 'check', at: 'built', handle: { session_id: 's-old' },
      ctx: { ticket: { id: 'docs:T-1' }, claim: { id, nonce: 'n-run-one-0001', station: 'built' }, leg: 'check', run: 1, checkout: homeDir, snapshot: { sha: head, path: [{ leg: 'build', reached: 'built' }], next: [] } },
    }], claim: { id, ticket_id: 'docs:T-1', nonce: 'n-run-one-0001' }, last_ok: clock.now() }));
    const base = builtinExecutor();
    const log: [string, string, string?][] = [];
    const executor: Executor = {
      ...base, source: 'pinned', digest: 'test',
      start: async (o) => { log.push(['start', o.brief.session_id]); return base.start(o); },
      exec: (h, argv, o) => { log.push(['exec', h.session_id, argv[2]]); return base.exec(h, argv, o); },
      stop: async (h, reason) => { log.push(['stop', h.session_id, reason]); await base.stop(h, reason); },
      salvage: base.salvage.bind(base),
      async reattach(saved) {
        const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === 'string'));
        return base.start({ brief: { kind: 'leg', session_id: String(saved.session_id), checkout: homeDir, paths: [], wrapper: '', env } });
      },
      end: async () => ({ status: 'ended', result: { reached: 'checked', next: 'gate' } }),
    };
    // The successor waits at once: the hand-off is the finished leg's, after the advance.
    const api = runnerApi({ transport: async (req) => {
      const res = await hostCall(req);
      if (!res.ok || !new URL(req.url).pathname.endsWith('/advance')) return res;
      return Response.json({ ...await res.json() as Record<string, unknown>, next: [{ leg: 'gate', state: 'waiting', waiting_on: 'findings' }] });
    } });
    const out = await makeRunner({ session, stateFile, executor, api }).runOnce();
    expect(out).toMatchObject({ end_reason: 'suspended:checked' });
    const handoff = log.findIndex(([op, , call]) => op === 'exec' && call === 'handoff');
    const stopped = log.findIndex(([op, s]) => op === 'stop' && s === 's-old');
    expect(handoff).toBeGreaterThanOrEqual(0);
    expect(log[handoff][1]).toBe('s-old');
    expect(stopped).toBeGreaterThan(handoff);
    expect(log[stopped]).toEqual(['stop', 's-old', 'claim-ended']);
  }, 60_000);

  it('a runner at the default 1 works its one claim in the home checkout, its beats keeping the one-claim shapes beside the new', async () => {
    await post(['T-1']);
    gate('docs:T-1');
    const beats: Record<string, any>[] = [];
    const r = makeRunner({}, beats);
    expect(await r.runOnce()).toMatchObject({ ticket: 'docs:T-1', end_reason: 'suspended:checked' });
    expect(resolve(said().find((x) => x.ev === 'start')!.checkout!)).toBe(resolve(homeDir));
    expect(existsSync(join(dir, 'clones'))).toBe(false);
    expect(beats.every((b) => b.concurrency === 1)).toBe(true);
    // R-BTN-90: the finished run on both shapes — the bare one a Baton before B-188 reads.
    const finished = beats.find((b) => b.leg_finished !== undefined)!;
    expect(finished.legs_finished).toEqual([{ claim_id: expect.any(Number), seq: finished.leg_finished }]);
  }, 60_000);

  it('a claim Baton lists that the runner does not hold is ended released:lease-lost, and said', async () => {
    await post(['T-1']);
    const lines: string[] = [];
    const r = makeRunner({ concurrency: 2, log: (l: string) => lines.push(l) });
    await grant(r, 2);
    const runner = await runnerId();
    await seedClaim({
      ticket_id: 'docs:T-1', runner_id: runner, request_id: 'stray', nonce: 'n-stray', snapshot_sha: head,
      claimed_at: clock.now(), status: 'active', station: 'built', start_path: '[]', course_id: 'relay',
    });
    await r.tick();
    expect((await claimRows())[0]).toMatchObject({ status: 'released', end_reason: 'released:lease-lost' });
    expect(lines.some((l) => l.includes('which this runner does not hold'))).toBe(true);
  }, 60_000);
});
