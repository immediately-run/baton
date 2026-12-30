// S-BTN-48 contracts and replay, the replay half (BATON_SPEC §9.8 R-BTN-84, §8.4 R-BTN-143/
// R-BTN-144, §5.5 R-BTN-82; B-190), Node only: a real repository, a real runner claim, and
// `baton step replay` re-running the recorded run without a claim. The runner reports each run's
// inputs at its start — the ticket's version and the digest of what its source's `read`
// returned, stored in `leg_run_inputs` beside the head the holder reported — and replay: runs
// the recorded run writing nothing to Baton, in R-BTN-144's replay environment (no
// write-capable credential reaches the leg, and the masked report carries nothing it would
// leak); refuses a leg marked `"replay_safe": false`; compares a second run of the scripts at
// `--against <sha>`; stops on a current source whose version moved since the run, running only
// with `--accept-moved` (the report says so); replays a pinned source at the recorded version;
// and fails a tampered input by its digest. The contracts' input/output half is B-39's.
import { runnerApi, testRunner } from '../lib/runnerRig';
import { GitRepo } from '../lib/gitRepo';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { call as hostCall } from '#host';
import { initMain, parseSyncArgs, syncMain } from '../../src/defaults/cli';
import { builtIn } from '../../src/defaults/courses';
import { stubBytes } from '../../src/defaults/stubs';
import { Runner } from '../../src/runner/runner';
import { replayMain } from '../../src/runner/replay';
import { expectProtocolContext } from '../lib/protocolContext';
import { closeTicket, exec } from '../../src/defaults/ticket-state';
import { outputAttestation } from '../../src/defaults/output-evidence';
import { fromRemote } from '../../src/defaults/forges/targets';
import { INFERS, call, ORIGIN, TOKENS, advance, claimItem, cutover, endClaim, makeApiKey, register, rows, setAdminKeys, setClock,
  syncToken, replaceClaimSnapshot, replaceRecordedInputDigest, } from '../helpers';

// Replay uses real git checkouts and starts leg processes, even under a loaded CI run.
vi.setConfig({ testTimeout: 30_000 });

const T0 = Date.parse('2026-11-13T12:00:00Z');
const sha256 = (text: string) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

/** The fixture tracker source of S-BTN-207's: `versions: "current"` over a JSON store outside
 *  git, its version the store's own stamp over a digest of the ticket — the shape whose edits
 *  reach replay's version check with no commit at all. */
const trackerSource = (store: string): string => `import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const STORE = ${JSON.stringify(store)};
const digest = (t) => createHash('sha256').update(JSON.stringify({ id: t.id, title: t.title, body: t.body ?? '', status: t.status ?? 'live' })).digest('hex').slice(0, 16);
const readStore = () => JSON.parse(readFileSync(STORE, 'utf8'));
export default {
  versions: 'current',
  async tickets(ctx) {
    const store = readStore();
    const tickets = store.tickets.filter((t) => t.status !== 'withdrawn').map((t) => ({
      id: t.id, version: store.rev + ':' + digest(t), key: 'tracker:' + (t.key ?? t.id), course_id: 'create-pr',
      title: t.title, requires: [], operator_only: false, expedite: false,
      depends_on: [], blocked_by: [], repos: [], rank: t.rank ?? 0,
    }));
    return { tickets, closed: [] };
  },
  async read(id) {
    const t = readStore().tickets.find((x) => x.id === id);
    if (t == null || t.status === 'withdrawn') return null;
    const store = readStore();
    return { version: store.rev + ':' + digest(t), ticket: t };
  },
};
`;

/** One scaffolded repository, as S-BTN-207's, with a real local origin: the remote's URL keeps
 *  the github spelling a `git:` input names, and an `insteadOf` rewrite sends its fetches to the
 *  bare clone beside it — so R-BTN-143's one bounded fetch into `refs/baton/<repository>/default`
 *  runs exactly as it would against the forge. */
class ReplayCheckout extends GitRepo {
  readonly store: string;
  private readonly tracker: boolean;
  /** What the leg script writes into its checkout, and what it reports of its environment. */
  scriptVersion = 'one';
  constructor(tracker: boolean) {
    super('baton-48-', { origin: true });
    this.tracker = tracker;
    this.git('remote', 'set-url', 'origin', 'https://github.com/immediately-run/docs.git');
    this.git('config', `url.${this.bare}.insteadOf`, 'https://github.com/immediately-run/docs.git');
    mkdirSync(join(this.dir, 'tickets'), { recursive: true });
    this.store = join(this.root, 'store.json');
  }

  /** `baton repo init`, the fixture source and the runnable leg: everything after the tree. */
  async setup(o: { unsafe?: boolean } = {}): Promise<ReplayCheckout> {
    expect(await initMain(['--own'], { root: this.dir, log: () => {} })).toBe(0);
    if (this.tracker) {
      writeFileSync(join(this.dir, '.baton', 'tickets.mjs'), trackerSource(this.store));
      this.writeStore({ rev: 5, tickets: [{ id: 'T-1', key: 'C-1', title: 'The tracked ticket', body: 'As first filed.', rank: 0 }] });
    } else {
      writeFileSync(join(this.dir, 'tickets', 'one.mdx'), '---\nid: T-1\ntitle: One\ntier: routine\n---\nThe body.\n');
    }
    // A leg the runner can run: it writes its version into its checkout (the would-be write
    // replay records) and reports the environment it was given (what R-BTN-144's replay
    // environment must not carry). Its `close` exists and is never called by replay.
    this.writeScript();
    if (o.unsafe) {
      // The scaffolded course is the CLI's own (sourced: its graph is kept exactly), so the
      // marker is written on the repository's own course — the `source` pin dropped first.
      const settings = JSON.parse(readFileSync(join(this.dir, '.baton', 'baton.json'), 'utf8')) as { courses: Record<string, unknown>[] };
      for (const c of settings.courses) delete c.source;
      writeFileSync(join(this.dir, '.baton', 'baton.json'), `${JSON.stringify(settings, null, 2)}\n`);
      const course = JSON.parse(readFileSync(join(this.dir, '.baton', 'courses', 'create-pr', 'course.json'), 'utf8')) as { legs: Record<string, unknown> };
      (course.legs.implement as Record<string, unknown>).replay_safe = false;
      writeFileSync(join(this.dir, '.baton', 'courses', 'create-pr', 'course.json'), `${JSON.stringify(course, null, 2)}\n`);
    }
    this.commit();
    return this;
  }
  /** The leg script of `version`: what it writes, and so what `--against` compares. */
  writeScript(): void {
    writeFileSync(join(this.dir, '.baton', 'courses', 'create-pr', 'legs', 'implement.mjs'), `import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
export async function run(ctx) {
  const id = ctx.ticket.id.split(':').pop();
  writeFileSync(join(ctx.checkout, 'leg-ran-' + id + '.txt'), ${JSON.stringify(this.scriptVersion)} + ' of ' + (ctx.replay ? 'a replay' : 'a claim') + ' at ' + (ctx.replay?.recorded.head_sha ?? '').slice(0, 10));
  const env = ctx.replay ? process.env : {};
  const context = { ...ctx, signal: ctx.signal instanceof AbortSignal, raise: typeof ctx.raise === 'function' };
  if (!ctx.replay) writeFileSync(${JSON.stringify(join(this.dir, '.git', 'claim-context.json'))}, JSON.stringify(context));
  return { end: 'done', reached: 'filed', version: ${JSON.stringify(this.scriptVersion)}, replay: ctx.replay != null,
           ...(env.CAPTURE_PROTOCOL_CONTEXT ? { context } : {}), env_keys: Object.keys(env).sort(), has_token: env.MY_PROVIDER_TOKEN != null, my_token: env.MY_PROVIDER_TOKEN ?? null };
}
export async function close() { return 'https://example.test/close'; }
`);
  }
  writeStore(store: unknown): void {
    writeFileSync(this.store, `${JSON.stringify(store, null, 2)}\n`);
  }
  readStore(): { rev: number; tickets: Record<string, unknown>[] } {
    return JSON.parse(readFileSync(this.store, 'utf8')) as { rev: number; tickets: Record<string, unknown>[] };
  }
  commit(message = 'wiki'): string {
    const sha = super.commit(message);
    this.git('push', '-q', 'origin', 'main');
    return sha;
  }

  head(): string { return this.sha(); }
  /** One sync: no facts, the harness's sync credential, the local host's transport. */
  async sync(): Promise<void> {
    const facts = join(this.dir, '.baton', 'facts.json');
    writeFileSync(facts, '[]');
    const token = await syncToken();
    const args = parseSyncArgs(['--root', this.dir, '--url', ORIGIN, '--facts', facts], {});
    const code = await syncMain({ ...args, auth: () => ({ Authorization: `Bearer ${token}` }), transport: (req) => hostCall(req), log: () => {} });
    expect(code).toBe(0);
  }
  /** The runner over this home, as S-BTN-207's: one session, one credential. */
  runner(session: string, transport: (req: Request) => Promise<Response> = hostCall): Runner {
    const api = runnerApi({ transport });
    return testRunner({
      api, home: this.dir, session,
      courses: [{ course: 'create-pr', version: 3 }], stateFile: join(tmpdir(), `baton-s48-${session}.json`),
      beatEvery: 60_000,
    });
  }
}

let repo: ReplayCheckout;
const repos: ReplayCheckout[] = [];
/** The administrator's API key replay reads the runs with, and its file. */
let key: { key: string; line: string };
let keyFile: string;
const work: string[] = [];

beforeEach(async () => {
  await setClock(T0);
  await cutover();
  key = await makeApiKey('replay');
  setAdminKeys(key.line);
  keyFile = join(mkdtempSync(join(tmpdir(), 'baton-s48-key-')), 'admin.key');
  writeFileSync(keyFile, `${key.key}\n`);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const w of work) rmSync(w, { recursive: true, force: true });
  work.length = 0;
  for (const r of repos) r.dispose();
  repos.length = 0;
});

/** One replay over `repo`, its report read back. The environment carries a secret under a name
 *  `--env` keeps, so the report's masking is exercised on every run. */
async function replay(args: string[], env: Record<string, string> = {}, leg = 'implement', onLog?: (line: string) => void): Promise<{ code: number; report: Record<string, any>; lines: string[] }> {
  const report = join(mkdtempSync(join(tmpdir(), 'baton-s48-report-')), 'report.json');
  work.push(report);
  const lines: string[] = [];
  const code = await replayMain(['docs:T-1', leg, '-i', keyFile, '--home', repo.dir, '--report', report, ...args], {
    transport: (req) => hostCall(req),
    env: { ...process.env, MY_PROVIDER_TOKEN: 'tok-secret-value-0123456789', SSH_AUTH_SOCK: '/agent.sock', ...env },
    log: (l) => { lines.push(l); onLog?.(l); },
  });
  return { code, report: JSON.parse(readFileSync(report, 'utf8')) as Record<string, any>, lines };
}

describe('S-BTN-48 replay: a recorded run re-run without a claim', () => {
  it('replays the standard create-pr fix without a claim offer or its owner-answer note', async () => {
    repo = new ReplayCheckout(false);
    repos.push(repo);
    await repo.setup();
    const configPath = join(repo.dir, '.baton', 'baton.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    delete config.courses[0].source;
    config.courses[0].min_runner_version = 1;
    config.agent_command = 'node fix-agent.mjs';
    writeFileSync(configPath, JSON.stringify(config));
    const dir = join(repo.dir, '.baton', 'courses', 'create-pr');
    writeFileSync(join(dir, 'course.json'), JSON.stringify({
      start: 'filed', start_leg: 'implement', end: ['fixed'], stations: { filed: {}, reviewed: {}, fixed: {} },
      legs: { implement: { from: ['filed'], to: 'reviewed' }, fix: { from: ['reviewed'], to: 'fixed' } },
    }));
    writeFileSync(join(dir, 'legs', 'fix.mjs'), await stubBytes(builtIn('create-pr')!, 'fix'));
    writeFileSync(join(dir, 'legs', 'fix.md'), 'Fix the findings.\n');
    // At reviewed (or fixed), an offered fix claim may append its recorded owner answer.
    // Replay has the recorded station but no ctx.claim.offered_leg, so it leaves that note out.
    repo.write('fix-agent.mjs', `import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
assert.equal(readFileSync(process.env.BATON_INSTRUCTIONS, 'utf8'), 'Fix the findings.\\n');
writeFileSync('fix-ran.txt', 'yes');
`);
    const snapshot = repo.commit('standard fix replay fixture');
    await repo.sync();
    const { secret } = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'create-pr', version: 3 }] });
    const offer = await claimItem('vm-a', secret, { ticket_id: 'docs:T-1' });
    expect(offer.status, JSON.stringify(offer.json)).toBe(200);
    const claim = offer.json.claim_id;
    expect((await advance('vm-a', secret, claim, { leg: 'implement' })).status).toBe(200);
    const fix = await advance('vm-a', secret, claim, { leg: 'fix', reached: 'reviewed', head_sha: snapshot,
      run_inputs: { ticket: { version: repo.blob('tickets/one.mdx'), read_digest: sha256(readFileSync(join(repo.dir, 'tickets', 'one.mdx'), 'utf8')) }, inputs: [] },
    });
    expect(fix.status, JSON.stringify(fix.json)).toBe(200);

    const out = await replay(['--run-id', fix.json.run_id, '--env', 'VITEST'], { VITEST: 'true' }, 'fix');
    expect(out.code, JSON.stringify(out.report)).toBe(0);
    expect(out.report).toMatchObject({
      wrote_to_baton: false, close: expect.stringMatching(/not called/),
      ran: { ok: true, result: { reached: 'fixed', next: 'review' } },
      would_have_written: [expect.stringMatching(/fix-ran\.txt$/)],
    });
  });

  it('replays the pinned script using either name after a rename between offer and start', async () => {
    repo = new ReplayCheckout(false);
    repos.push(repo);
    await repo.setup();
    const configPath = join(repo.dir, '.baton', 'baton.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    delete config.courses[0].source;
    config.courses[0].version = 1;
    config.courses[0].min_runner_version = 1;
    writeFileSync(configPath, JSON.stringify(config));
    const dir = join(repo.dir, '.baton', 'courses', 'create-pr');
    const graph = (name: string, extras = {}) => ({ start: 'filed', start_leg: name, end: ['done'], stations: { filed: {}, done: {} }, legs: { [name]: { from: ['filed'], to: 'done', ...extras } } });
    writeFileSync(join(dir, 'course.json'), JSON.stringify(graph('implement')));
    const pinned = repo.commit('original leg');
    await repo.sync();
    const { secret } = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'create-pr', version: 1 }] });
    const offered = await claimItem('vm-a', secret, { ticket_id: 'docs:T-1' });
    expect(offered.status).toBe(200);
    config.courses[0].version = 2;
    writeFileSync(configPath, JSON.stringify(config));
    writeFileSync(join(dir, 'course.json'), JSON.stringify(graph('deliver', { renamed_from: ['implement'], replay_safe: false })));
    writeFileSync(join(dir, 'legs', 'deliver.mjs'), 'export function run() { throw Error("unsafe"); }');
    const against = repo.commit('renamed leg');
    await repo.sync();
    const started = await advance('vm-a', secret, offered.json.claim_id, { leg: 'implement' });
    expect(started.status).toBe(200);
    expect(await rows('SELECT leg, contract_leg FROM claim_legs')).toEqual([{ leg: 'deliver', contract_leg: 'implement' }]);
    for (const name of ['implement', 'deliver']) {
      const result = await replay(['--run-id', started.json.run_id], {}, name);
      expect(result.code, JSON.stringify(result.report)).toBe(0);
      expect(result.report).toMatchObject({ recorded: { snapshot_sha: pinned }, ran: { result: { version: 'one' } } });
    }
    const compared = await replay(['--against', against], {}, 'deliver');
    expect(compared.report.refused).toMatch(/deliver at --against is marked/);
  });

  it('S-BTN-388: pushes a GitHub ticket close with outputs without a forge write', async () => {
    repo = new ReplayCheckout(false);
    repos.push(repo);
    await repo.setup();
    const g = (...args: string[]) => exec('git', args, repo.dir);
    const configPath = join(repo.dir, '.baton', 'baton.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    delete config.courses[0].source;
    config.courses[0].version = 1;
    config.courses[0].min_runner_version = 1;
    writeFileSync(configPath, JSON.stringify(config));
    const dir = join(repo.dir, '.baton', 'courses', 'create-pr');
    writeFileSync(join(dir, 'course.json'), JSON.stringify({ start: 'filed', start_leg: 'implement', end: ['done'], stations: { filed: {}, planned: {}, done: {} }, legs: {
      implement: { from: ['filed'], to: 'planned', outputs: { plan: { schema: 'std:url@1' } } },
      apply: { from: ['planned'], to: 'done', inputs: { plan: { from: 'implement.plan' } } },
    } }));
    writeFileSync(join(repo.dir, 'tickets', 'one.mdx'), '---\nid: T-1\ntitle: One\ntier: routine\n---\n## implement\nThe plan.\n');
    repo.commit('output contract');
    await repo.sync();
    const { secret } = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'create-pr', version: 1 }] });
    const offer = await claimItem('vm-a', secret, { ticket_id: 'docs:T-1' });
    expect(offer.status).toBe(200);
    const offered = offer.json;
    const start = await advance('vm-a', secret, offered.claim_id, { leg: 'implement' });
    expect(start.status).toBe(200);
    const started = start.json;
    vi.stubEnv('GITHUB_TOKEN', 'fixture');
    const forge = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      throw new Error(`unexpected forge request: ${init?.method ?? 'GET'} ${url}`);
    });
    vi.stubGlobal('fetch', forge);
    const outputs = [{ name: 'plan', schema: 'std:url@1', value: { url: 'https://example.test' } }];
    const forgeHome = fromRemote(g('config', 'remote.origin.url'));
    expect(forgeHome?.forge).toBe('github');
    const close = await closeTicket({ checkout: repo.dir, ticket: { id: 'docs:T-1', path: 'tickets/one.mdx', home: 'docs' },
      forge_home: forgeHome!,
      leg: 'implement', claim: offered, run_id: started.run_id }, {
      reached: 'planned', next: 'apply', outputs,
    }, (cmd, args, cwd, opts) => {
      if (cmd !== 'git') throw new Error(`unexpected forge command: ${cmd} ${args.join(' ')}`);
      return exec(cmd, args, cwd, opts);
    });
    expect(forge).not.toHaveBeenCalled();
    expect(g('ls-remote', 'origin', 'refs/heads/main')).toBe(`${close}\trefs/heads/main`);
    expect(outputAttestation(g('show', '-s', '--format=%b', close), close)).toMatchObject({
      ticket: 'T-1', value: { leg: 'implement', run_id: started.run_id, outputs },
    });
    const end = await endClaim('vm-a', secret, offered.claim_id, { end_reason: 'suspended:planned', reached: 'planned', next: 'apply', ended_at_sha: close, outputs });
    expect(end.status, JSON.stringify(end.json)).toBe(200);
    expect(await rows('SELECT name, confirmed FROM leg_outputs')).toEqual([{ name: 'plan', confirmed: 0 }]);
  });

  it.each(['valid', 'bad-output', 'bad-input'])('checks envelopes before run or close (%s)', async (mode) => {
    repo = new ReplayCheckout(false);
    repos.push(repo);
    await repo.setup();
    const dir = join(repo.dir, '.baton', 'courses', 'create-pr');
    const configPath = join(repo.dir, '.baton', 'baton.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    delete config.courses[0].source;
    // B-311 raised create-pr's min_runner_version for its reconcile leg; this graph has none.
    config.courses[0].min_runner_version = 1;
    writeFileSync(configPath, JSON.stringify(config));
    writeFileSync(join(repo.dir, 'plan.json'), JSON.stringify(mode === 'bad-output' ? { wrong: true } : { url: 'https://example.test' }));
    const artifact = repo.commit('plan artifact');
    writeFileSync(join(dir, 'course.json'), JSON.stringify({ start: 'filed', start_leg: 'implement', end: ['done'], stations: { filed: {}, planned: {}, done: {} }, legs: {
      implement: { from: ['filed'], to: 'planned', outputs: { plan: { schema: 'std:url@1' } } },
      apply: { from: ['planned'], to: 'done', inputs: { plan: { from: 'implement.plan' } } },
    } }));
    writeFileSync(join(dir, 'legs', 'implement.mjs'), `import { writeFileSync } from 'node:fs';
export function run() { return { reached: 'planned', next: 'apply', outputs: [{ name: 'plan', schema: 'std:url@1', uri: 'git:immediately-run/docs@${artifact}:plan.json' }] }; }
export function close(ctx) { writeFileSync(ctx.checkout + '/producer-closed', 'yes'); return '${artifact}'; }
export function handoff() { return null; }
`);
    writeFileSync(join(dir, 'legs', 'apply.mjs'), `import { writeFileSync } from 'node:fs';
export function run(ctx) { writeFileSync(ctx.checkout + '/consumer-value', ctx.inputs[0].value.url); return { end: 'done', reached: 'done' }; }
export function close() { return null; }
export function handoff() { return null; }
`);
    repo.commit('contract course');
    await repo.sync();
    const outcome = await repo.runner(`s48-contract-${process.pid}-${mode}`, async (req) => {
      const response = await hostCall(req);
      if (mode !== 'bad-input' || !req.url.endsWith('/advance') || !response.ok) return response;
      const answer = await response.clone().json() as { inputs?: { digest?: string }[] };
      if (!answer.inputs?.length) return response;
      // Simulate a recorded, well-shaped digest whose artifact bytes no longer match it.
      answer.inputs[0].digest = sha256('different bytes');
      return Response.json(answer);
    }).runOnce();
    if (mode === 'bad-output') {
      expect(outcome).toMatchObject({ end_reason: 'released:cannot-finish:contract-output' });
      expect(await rows('SELECT failed_attempt FROM claims')).toEqual([{ failed_attempt: 1 }]);
      expect(await rows('SELECT * FROM leg_outputs')).toEqual([]);
      expect(() => readFileSync(join(repo.dir, 'producer-closed'))).toThrow();
    } else if (mode === 'bad-input') {
      expect(outcome).toMatchObject({ end_reason: 'released:cannot-finish:contract-input' });
      expect(await rows('SELECT failed_attempt FROM claims')).toEqual([{ failed_attempt: 0 }]);
      expect(await rows("SELECT severity FROM conditions WHERE type = 'baton.contract' AND outcome = 'open'")).toEqual([
        { severity: 'high' },
      ]);
      expect(() => readFileSync(join(repo.dir, 'consumer-value'))).toThrow();
    } else {
      expect(outcome).toMatchObject({ end_reason: 'done' });
      expect(readFileSync(join(repo.dir, 'consumer-value'), 'utf8')).toBe('https://example.test');
      expect(await rows("SELECT schema, value_json FROM leg_run_inputs WHERE name = 'plan'")).toEqual([{ schema: 'std:url@1', value_json: null }]);
      const again = await replay([], {}, 'apply');
      expect(again.code, JSON.stringify(again.report)).toBe(0);
      expect(again.report.inputs).toMatchObject([{ name: 'plan', ok: true }]);
      expect(again.report.wrote_to_baton).toBe(false);
      const [{ nonce }] = await rows<{ nonce: string }>('SELECT nonce FROM claims');
      const outputs = encodeURIComponent(JSON.stringify([{ name: 'plan', schema: 'std:url@1', uri: `git:immediately-run/docs@${artifact}:plan.json` }]));
      writeFileSync(join(dir, 'sync.mjs'), `export default { stations() { return { stations: {}, markers: ${JSON.stringify([
        { ticket: 'T-1', leg: 'implement', ref: artifact, claim_nonce: nonce, outputs },
      ])} }; } };`);
      repo.commit('custom station emits an unverified marker');
      await repo.sync();
      expect(await rows('SELECT confirmed FROM leg_outputs')).toEqual([{ confirmed: 0 }]);
    }
  });
  it('the runner records each run\'s inputs — the ticket\'s version, its read\'s digest and the head — and replay runs the run writing nothing to Baton', async () => {
    repo = new ReplayCheckout(false);
    repos.push(repo);
    await repo.setup();
    await repo.sync();
    const outcome = await repo.runner(`s48-${process.pid}`).runOnce();
    expect(outcome).not.toBeNull();
    expectProtocolContext(JSON.parse(readFileSync(join(repo.dir, '.git', 'claim-context.json'), 'utf8')), 'claim');
    // The run's record: the ticket row (version, read digest) and the head the holder reported.
    const one = repo.blob('tickets/one.mdx');
    expect(await rows('SELECT name, ticket_version, read_digest, uri FROM leg_run_inputs')).toEqual([
      { name: '', ticket_version: one, read_digest: sha256(readFileSync(join(repo.dir, 'tickets', 'one.mdx'), 'utf8')), uri: null },
    ]);
    expect(await rows<{ head_sha: string | null }>('SELECT head_sha FROM claim_legs')).toEqual([{ head_sha: repo.head() }]);
    // What Baton holds as the replay is about to run — replay adds nothing to any of it.
    const before = {
      claims: (await rows<{ n: number }>('SELECT count(*) AS n FROM claims'))[0].n,
      history: (await rows<{ n: number }>('SELECT count(*) AS n FROM ticket_history'))[0].n,
      events: (await rows<{ n: number }>('SELECT count(*) AS n FROM events'))[0].n,
      legs: (await rows<{ n: number }>('SELECT count(*) AS n FROM claim_legs'))[0].n,
    };

    const out = await replay(['--env', 'CAPTURE_PROTOCOL_CONTEXT'], { CAPTURE_PROTOCOL_CONTEXT: '1' });
    expect(out.code).toBe(0);
    expect(out.report).toMatchObject({
      wrote_to_baton: false, run: 1, claim: expect.any(Number),
      version_check: { how: 'pinned', ok: true, recorded_version: one },
      checked_out_at: repo.head(),
      close: expect.stringMatching(/not called/),
    });
    expect(out.report.ran).toMatchObject({ ok: true, result: { version: 'one', replay: true } });
    expectProtocolContext(out.report.ran.result.context, 'replay');
    // The leg ran in a scratch worktree at the recorded head, and its write is recorded as a
    // would-be one — the home checkout itself is untouched (R-BTN-84: no write, no close).
    expect(out.report.would_have_written).toEqual([expect.stringMatching(/leg-ran-T-1\.txt$/)]);
    expect(out.report.inputs).toEqual([]);
    // Replay wrote nothing to Baton: no claim, no leg, no history row, no event (G-BTN-74).
    expect(await rows<{ n: number }>('SELECT count(*) AS n FROM claims')).toEqual([{ n: before.claims }]);
    expect(await rows<{ n: number }>('SELECT count(*) AS n FROM claim_legs')).toEqual([{ n: before.legs }]);
    expect(await rows<{ n: number }>('SELECT count(*) AS n FROM ticket_history')).toEqual([{ n: before.history }]);
    expect(await rows<{ n: number }>('SELECT count(*) AS n FROM events')).toEqual([{ n: before.events }]);
  });

  it('R-BTN-144\'s replay environment: no write credential reaches the leg, and the masked report carries nothing it would leak', async () => {
    repo = new ReplayCheckout(false);
    repos.push(repo);
    await repo.setup();
    await repo.sync();
    await repo.runner(`s48-env-${process.pid}`).runOnce();
    const out = await replay(['--env', 'MY_PROVIDER_TOKEN']);
    expect(out.code).toBe(0);
    const result = out.report.ran.result as { env_keys: string[]; has_token: boolean; my_token: string | null };
    // The allowlist: PATH, LANG, TZ, TERM, the isolated HOME, the named secret — never
    // SSH_AUTH_SOCK or anything else of the runner's own.
    expect(result.env_keys.filter((n) => !['PATH', 'LANG', 'TZ', 'TERM', 'HOME', 'MY_PROVIDER_TOKEN', 'BATON_REPLAY'].includes(n))).toEqual([]);
    // The leg saw the named token, and the masked report never carries it (R-BTN-144): the
    // result's copy of the value leaves as `***`.
    expect(result.has_token).toBe(true);
    expect(result.my_token).toBe('***');
    expect(readFileSync(join(work.at(-1)!), 'utf8')).not.toContain('tok-secret-value-0123456789');
  });

  it.each([
    { kind: 'CR-terminated secret', diagnostic: 'replay-cr-example\r\n', secret: 'replay-cr-example\r' },
    { kind: 'CR-terminated secret in an error', diagnostic: 'replay-cr-example\r\n', secret: 'replay-cr-example\r', errorTail: '***)' },
    { kind: 'LF-terminated secret', diagnostic: 'replay-lf-example\n', secret: 'replay-lf-example\n' },
    { kind: 'CRLF-terminated secret', diagnostic: 'replay-crlf-example\r\n', secret: 'replay-crlf-example\r\n' },
    { kind: 'secret in the assembled error', diagnostic: 'replay\texample\n', secret: 'replay\texample)', errorTail: '***', maskLine: false },
  ])('S-BTN-119: replay masks a $kind', async ({ kind, diagnostic, secret, errorTail, maskLine = true }) => {
    repo = new ReplayCheckout(false);
    repos.push(repo);
    await repo.setup();
    writeFileSync(join(repo.dir, '.baton', 'courses', 'create-pr', 'legs', 'implement.mjs'), `
export async function run(ctx) {
  if (ctx.replay) {
    await new Promise((resolve) => process.stderr.write('normal diagnostic\\r\\nreplay diagnostic: ' + ${JSON.stringify(diagnostic)}, resolve));
    if (${errorTail !== undefined}) process.exit(1);
  }
  return { end: 'done', reached: 'filed' };
}
export async function close() { return 'https://example.test/close'; }
`);
    repo.commit();
    await repo.sync();
    const runner = repo.runner(`s48-mask-${kind.replaceAll(' ', '-')}-${process.pid}`);
    await runner.runOnce();

    const out = await replay(['--env', 'MY_PROVIDER_TOKEN'], { MY_PROVIDER_TOKEN: secret });
    expect(out.code).toBe(errorTail === undefined ? 0 : 1);
    expect(out.lines).toContain('baton: normal diagnostic');
    if (errorTail !== undefined) {
      // The tab in the assembled-error case is escaped in JSON; check the decoded error.
      expect(out.report.ran.error).toBe(`the leg wrote no result (exit 1: replay diagnostic: ${errorTail}`);
    }
    if (maskLine) {
      expect(out.lines).toContain('baton: replay diagnostic: ***');
      expect(out.lines.join('\n')).not.toContain(secret.trimEnd());
      expect(JSON.stringify(out.report)).not.toContain(secret.trimEnd());
    }
  });

  it('a leg marked replay_safe: false is refused', async () => {
    repo = new ReplayCheckout(false);
    repos.push(repo);
    await repo.setup({ unsafe: true });
    await repo.sync();
    await repo.runner(`s48-unsafe-${process.pid}`).runOnce();
    const out = await replay([]);
    expect(out.code).toBe(1);
    expect(out.report.refused).toMatch(/replay_safe.*false/);
    expect(out.report.ran).toBeUndefined();
  });

  it('S-BTN-386: builtin replay gets ordinary forge routes only by explicit opt-in', async () => {
    repo = new ReplayCheckout(false);
    repos.push(repo);
    await repo.setup();
    const config = join(repo.root, 'runner.json');
    const host = {
      BATON_CONFIG: config,
      BATON_GITHUB_API_URL: 'https://replay-gate.example/api/v3',
      BATON_GITHUB_TOKEN_FILE: '/fixture/replay-token',
      BATON_TRUSTED_PUSH_URL: 'https://trusted-push.example',
    };
    await repo.sync();
    await repo.runner(`s48-forge-routes-${process.pid}`).runOnce();
    const keys = ['BATON_GITHUB_API_URL', 'BATON_GITHUB_TOKEN_FILE', 'BATON_TRUSTED_PUSH_URL'];
    const defaults = await replay([], host);
    expect(defaults.code).toBe(0);
    expect(defaults.report.ran.result.env_keys.filter((name: string) => keys.includes(name))).toEqual([]);

    writeFileSync(config, JSON.stringify({ replay_env: ['BATON_GITHUB_TOKEN_FILE'] }));
    const selected = await replay(['--env', 'BATON_GITHUB_API_URL', '--env', 'BATON_TRUSTED_PUSH_URL'], host);
    expect(selected.code).toBe(0);
    expect(selected.report.ran.result.env_keys.filter((name: string) => keys.includes(name))).toEqual(keys.slice(0, 2));
  });

  it('S-BTN-386: builtin replay masks rotated token-file values in stderr and retains them for the report', async () => {
    repo = new ReplayCheckout(false);
    repos.push(repo);
    await repo.setup();
    const tokenFile = join(repo.root, 'replay-token');
    const initial = 'fixture-original-replay-token';
    const rotated = 'fixture-rotated-replay-token';
    writeFileSync(tokenFile, `${initial}\n`);
    writeFileSync(join(repo.dir, '.baton', 'courses', 'create-pr', 'legs', 'implement.mjs'), `
import { readFileSync, writeFileSync } from 'node:fs';
export function run(ctx) {
  if (!ctx.replay) return { end: 'done', reached: 'filed' };
  const file = process.env.BATON_GITHUB_TOKEN_FILE;
  const before = readFileSync(file, 'utf8').trim();
  writeFileSync(file, ${JSON.stringify(`${rotated}\n`)});
  const after = readFileSync(file, 'utf8').trim();
  console.error('rotation diagnostic:', after);
  return { before, after };
}
export function close() { return 'https://example.test/close'; }
`);
    repo.commit();
    await repo.sync();
    await repo.runner(`s48-forge-rotation-${process.pid}`).runOnce();
    const out = await replay(['--env', 'BATON_GITHUB_TOKEN_FILE'], {
      BATON_CONFIG: join(repo.root, 'runner.json'),
      BATON_GITHUB_TOKEN_FILE: tokenFile,
    }, 'implement', (line) => {
      // By report time the rotation is no longer visible on disk.
      if (line.startsWith('baton: rotation diagnostic:')) writeFileSync(tokenFile, `${initial}\n`);
    });
    expect(out.code).toBe(0);
    expect(out.lines.filter((line) => line.startsWith('baton: rotation diagnostic:'))).toEqual(['baton: rotation diagnostic: ***']);
    expect(out.report.ran.result).toEqual({ before: '***', after: '***' });
  });

  it('--against <sha> compares the scripts at that sha on the same inputs: the same sha agrees, a changed script differs', async () => {
    repo = new ReplayCheckout(false);
    repos.push(repo);
    await repo.setup();
    await repo.sync();
    const recorded = repo.head();
    await repo.runner(`s48-against-${process.pid}`).runOnce();
    // The same scripts again: the comparison agrees.
    const same = await replay(['--against', recorded]);
    expect(same.code).toBe(0);
    expect(same.report.against).toMatchObject({ sha: recorded, same: true });
    // A changed script at a new sha: the comparison differs (R-BTN-143 does not bind --against).
    repo.scriptVersion = 'two';
    repo.writeScript();
    const moved = repo.commit('a different implement script');
    const diff = await replay(['--against', moved]);
    expect(diff.code).toBe(0);
    expect(diff.report.against).toMatchObject({ sha: moved, same: false });
    expect((diff.report.against.ran as { result: { version: string } }).result.version).toBe('two');
    expect((diff.report.ran.result as { version: string }).version).toBe('one');
  });

  it('a current source whose version moved since the run stops the replay; --accept-moved runs it and the report says so', async () => {
    repo = new ReplayCheckout(true);
    repos.push(repo);
    await repo.setup();
    await repo.sync();
    await repo.runner(`s48-moved-${process.pid}`).runOnce();
    // The tracker edits the ticket with no commit and no sync: the version the run recorded is
    // no longer the store's.
    const store = repo.readStore();
    store.tickets = store.tickets.map((t) => (t.id === 'T-1' ? { ...t, body: 'Edited after the run, in the tracker alone.' } : t));
    store.rev = 6;
    repo.writeStore(store);
    const refused = await replay([]);
    expect(refused.code).toBe(1);
    expect(refused.report.refused).toMatch(/ticket moved since the run/);
    expect(refused.report.version_check).toMatchObject({ how: 'current', ok: false, recorded_version: expect.stringMatching(/^5:/) });
    expect(refused.report.ran).toBeUndefined();
    // Deliberately: the replay runs, and the report says the content moved.
    const accepted = await replay(['--accept-moved']);
    expect(accepted.code).toBe(0);
    expect(accepted.report).toMatchObject({ accepted_moved: true });
    expect(accepted.report.version_check).toMatchObject({ ok: false });
    expect(accepted.report.ran.ok).toBe(true);
  });

  it('a pinned source replays at the recorded version: the file may have moved on the branch, the recorded bytes did not', async () => {
    repo = new ReplayCheckout(false);
    repos.push(repo);
    await repo.setup();
    await repo.sync();
    await repo.runner(`s48-pinned-${process.pid}`).runOnce();
    // The ticket file is edited and committed after the run: the ticket's version (the old
    // file's blob id) still names the bytes the run read, and replay reads at it (§4.2).
    writeFileSync(join(repo.dir, 'tickets', 'one.mdx'), '---\nid: T-1\ntitle: One, edited\ntier: routine\n---\nA different body.\n');
    repo.commit('the ticket edited');
    const out = await replay([]);
    expect(out.code).toBe(0);
    expect(out.report.version_check).toMatchObject({ how: 'pinned', ok: true });
    expect(out.report.ran.ok).toBe(true);
  });

  it('a tampered input fails its digest; an honest one passes it', async () => {
    repo = new ReplayCheckout(false);
    repos.push(repo);
    await repo.setup();
    await repo.sync();
    // A plan beside the leg, and a run recorded by a hand-driven advance carrying the input —
    // the report a runner makes at a run's start (R-BTN-82), here with an input to check.
    writeFileSync(join(repo.dir, 'plan.txt'), 'the plan as the run read it\n');
    const planSha = repo.commit('the plan');
    const uri = `git:immediately-run/docs@${planSha}:plan.txt`;
    const { secret } = await register('vm-a', { ...INFERS, courses: [{ repository: 'docs', course: 'create-pr', version: 3 }] });
    const claim = await claimItem('vm-a', secret, { ticket_id: 'docs:T-1' });
    const started = await advance('vm-a', secret, claim.json.claim_id, {
      leg: 'implement',
      run_inputs: {
        ticket: { version: repo.blob('tickets/one.mdx'), read_digest: sha256(readFileSync(join(repo.dir, 'tickets', 'one.mdx'), 'utf8')) },
        inputs: [{ name: 'plan', uri, digest: sha256('the plan as the run read it\n') }],
      },
    });
    expect(started.json).toMatchObject({ ok: true });
    expect(await rows('SELECT name, uri, digest FROM leg_run_inputs WHERE name != \'\'')).toEqual([{ name: 'plan', uri, digest: sha256('the plan as the run read it\n') }]);

    const honest = await replay([]);
    expect(honest.code).toBe(0);
    expect(honest.report.inputs).toEqual([{ name: 'plan', uri, digest: sha256('the plan as the run read it\n'), ok: true }]);

    // Tampered: the recorded digest names bytes the pointer does not hold — a substitution.
    await replaceRecordedInputDigest('plan', sha256('something else entirely\n'));
    const tampered = await replay([]);
    expect(tampered.code).toBe(1);
    expect(tampered.report.refused).toMatch(/failed its digest/);
    expect(tampered.report.inputs[0]).toMatchObject({ name: 'plan', ok: false, why: expect.stringMatching(/digest to/) });
    expect(tampered.report.ran).toBeUndefined();
  });

  it('the runs read is an owner\'s or an administrator\'s: a runner\'s key is refused, and the record names what replay needs', async () => {
    repo = new ReplayCheckout(false);
    repos.push(repo);
    await repo.setup();
    await repo.sync();
    await repo.runner(`s48-read-${process.pid}`).runOnce();
    // The read itself, with the administrator's API key: each field replay stands on.
    const read = await call(`/v1/repositories/docs/tickets/T-1/legs/implement/runs`, { headers: { Authorization: `Bearer ${key.key}` } });
    expect(read.status).toBe(200);
    const body = (await read.json()) as { default_branch: string; runs: { run: number; run_id: string; snapshot_sha: string; head_sha: string; ticket: { version: string } }[] };
    expect(body.default_branch).toBe('main');
    expect(body.runs).toHaveLength(1);
    expect(body.runs[0]).toMatchObject({ run: 1, run_id: expect.stringMatching(/^r_/), snapshot_sha: repo.head(), head_sha: repo.head(), ticket: { version: repo.blob('tickets/one.mdx') } });
    // A runner credential may not read it (§14), and so replay with one refuses at the read.
    const runner = await call(`/v1/repositories/docs/tickets/T-1/legs/implement/runs`, { headers: { Authorization: `Bearer ${TOKENS['vm-a']}` } });
    expect(runner.status).toBe(403);
  });

  it('the recorded snapshot must be code the default branch holds (R-BTN-143): an off-branch sha is refused, --against excepted', async () => {
    repo = new ReplayCheckout(false);
    repos.push(repo);
    await repo.setup();
    await repo.sync();
    await repo.runner(`s48-off-${process.pid}`).runOnce();
    // A commit on a side branch, and the claim's snapshot rewritten to it: the run's record now
    // names a sha the default branch does not hold.
    const g = (...a: string[]) => execFileSync('git', ['-C', repo.dir, ...a], { encoding: 'utf8', stdio: 'ignore' });
    g('checkout', '-q', '-b', 'side');
    writeFileSync(join(repo.dir, 'tickets', 'two.mdx'), '---\nid: T-2\ntitle: Two\ntier: routine\n---\nOff the branch.\n');
    g('add', '-A');
    g('commit', '-qm', 'off the default branch');
    const side = execFileSync('git', ['-C', repo.dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    g('checkout', '-q', 'main');
    await replaceClaimSnapshot('docs:T-1', side);
    const out = await replay([]);
    expect(out.code).toBe(1);
    expect(out.report.refused).toMatch(/not code the default branch main holds/);
    expect(out.report.ran).toBeUndefined();
    // The flag's sha is never ancestry-checked (R-BTN-143's last line) — but the recorded one
    // still is, so the refusal stands with --against given too.
    const withFlag = await replay(['--against', side]);
    expect(withFlag.code).toBe(1);
    expect(withFlag.report.refused).toMatch(/R-BTN-143/);
  });
});
