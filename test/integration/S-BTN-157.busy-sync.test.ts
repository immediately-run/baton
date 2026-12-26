// S-BTN-157 a busy sync is not a success (B-89, BATON_SPEC R-BTN-62, R-BTN-74): `baton repo sync`
// run while another run's observation is outstanding — the run that follows a failed one, within
// R-BTN-62's ten minutes — used to answer `busy`, post nothing and exit 0: a green check for a
// held board. Must hold: the run waits `--busy-retry` and takes a fresh number once, and the
// board lands when the first number has been released by then; a second `busy` is `busy:again`
// and exits 1; `--busy-retry 0` takes no retry (`busy`, exit 1); and the sync workflow annotates
// every outcome — a notice for a post, a warning for a held board, an error for a failed run.
// Node only: it writes a real repository and runs the workflow's own step against a log.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { decodeJwt } from 'jose';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { call as hostCall } from '#host';
import { BUSY_RETRY_S, initMain, parseSyncArgs, syncMain, syncWorkflow, type SyncArgs } from '../../src/defaults/cli';
import { resolveSyncAuth } from '../../src/defaults/sync';
import { ORIGIN, observe, rows, setClock, syncToken } from '../helpers';

// The harness's clock, a minute behind the real one `syncMain` signs with (S-BTN-156's reason).
const T0 = Date.now() - 60_000;
let minutes = 1;
const later = () => setClock(T0 + (minutes += 1) * 60_000);
/** The repository the checkout's origin names: `docs`, the local host's. */
const SLUG = 'immediately-run/docs';

/** A checkout with a tickets/ wiki as `baton repo init` writes it, committed. */
function repoWithTickets(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baton-s157-'));
  const g = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: 'ignore' });
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 'relay@test');
  g('config', 'user.name', 'relay test');
  g('remote', 'add', 'origin', `https://github.com/${SLUG}.git`);
  mkdirSync(join(dir, 'tickets'), { recursive: true });
  writeFileSync(join(dir, 'tickets', 'one.mdx'), '---\nid: T-1\ntitle: One\n---\n');
  return dir;
}

let dir: string;
let token: string;
beforeEach(async () => {
  minutes = 1;
  await setClock(T0);
  dir = repoWithTickets();
  expect(await initMain([], { root: dir, log: () => {} })).toBe(0);
  execFileSync('git', ['-C', dir, 'add', '-A'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'commit', '-qm', 'init'], { stdio: 'ignore' });
  writeFileSync(join(dir, '.baton', 'facts.json'), '[]');
  // The harness's sync token, spent through `--token` as the CI identity's run spends its own.
  token = await syncToken();
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** The number a failed run leaves outstanding: handed out by the host's route, never posted. */
async function heldNumber(): Promise<number> {
  const o = await observe();
  expect(o.status).toBe(200);
  return o.json.observation;
}

/** One sync from the checkout with the workflow's flags plus `extra`, its exit code, every line
 *  it logged and each wait's length. `busy` answers the run's first observation `sync-busy` — the
 *  failed run's number in flight, R-BTN-62 — and lets its retry's observation through to the host;
 *  `at` runs where the retry waits, and `then` is the host's clock from then on (a run that waited
 *  past R-BTN-62's ten minutes sees the stale number voided). */
async function sync(extra: string[], opts: { busy?: boolean; at?: () => Promise<void>; then?: number } = {}): Promise<{ code: number; lines: string[]; sleeps: number[] }> {
  const facts = join(dir, '.baton', 'facts.json');
  const args: Omit<SyncArgs, 'log'> = parseSyncArgs(['--root', dir, '--url', ORIGIN, '--facts', facts, '--token', token, ...extra], {});
  const lines: string[] = [];
  const sleeps: number[] = [];
  let busyLeft = opts.busy ? 1 : 0;
  const transport = (req: Request): Promise<Response> => {
    if (new URL(req.url).pathname === '/v1/sync/observation' && busyLeft > 0) {
      busyLeft--;
      return Promise.resolve(new Response(JSON.stringify({ code: 'sync-busy', message: 'observation is still outstanding' }), { status: 409, headers: { 'Content-Type': 'application/json' } }));
    }
    return hostCall(req);
  };
  const code = await syncMain({
    ...args,
    transport,
    sleep: async (ms) => {
      sleeps.push(ms);
      await opts.at?.();
      if (opts.then) await setClock(opts.then);
    },
    log: (l) => lines.push(l),
  });
  return { code, lines, sleeps };
}

/** Every repository's tickets, by qualified id. */
const boardOf = () => rows<{ id: string }>('SELECT id FROM tickets ORDER BY id');

describe('S-BTN-157 a busy sync is not a success', () => {
  it('a held number is waited out, then retried once with a fresh number, and the board lands', async () => {
    await later();
    // The failed run's number, and a run that starts while it is outstanding.
    await heldNumber();
    let postsDuringWait = 0;
    const { code, lines, sleeps } = await sync(['--busy-retry-s', '90'], {
      busy: true,
      // The retry waits ten minutes (past R-BTN-62's ten, as the run that started long enough ago
      // would have): the failed run's number is voided, and the retry's own observation takes the
      // next. Nothing posted before that — the wait is the first thing after the refusal.
      then: T0 + 12 * 60_000,
      at: async () => {
        postsDuringWait = (await boardOf()).length;
      },
    });
    expect(postsDuringWait).toBe(0);
    // One jittered wait and never a loop.
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBeGreaterThanOrEqual(81_000);
    expect(sleeps[0]).toBeLessThanOrEqual(99_000);
    expect(lines[0]).toContain(`retrying once in ${sleeps[0] / 1000}s, with a fresh number`);
    // The retry voided the stale number, took its own and posted.
    expect(code).toBe(0);
    expect(lines.at(-1)).toMatch(/^baton: advanced at /);
    expect(await boardOf()).toEqual([{ id: `${SLUG.split('/')[1]}:T-1` }]);
  });

  it('a run that fails after taking its number gives it back, so the next run is not busy (R-BTN-62 Release)', async () => {
    await later();
    // A ticket naming a repos short name baton.json does not map: the ticket source throws after
    // the observation was handed out — as a forge read or a course pin check would.
    writeFileSync(join(dir, 'tickets', 'bad.mdx'), '---\nid: T-2\ntitle: Bad\nrepos: [nowhere]\n---\n');
    execFileSync('git', ['-C', dir, 'add', '-A'], { stdio: 'ignore' });
    execFileSync('git', ['-C', dir, 'commit', '-qm', 'bad'], { stdio: 'ignore' });
    await expect(sync(['--busy-retry', '0'])).rejects.toThrow(/nowhere/);
    // Fixed, and synced again at once — well inside R-BTN-62's ten minutes.
    rmSync(join(dir, 'tickets', 'bad.mdx'));
    execFileSync('git', ['-C', dir, 'commit', '-qam', 'fix'], { stdio: 'ignore' });
    const { code, lines } = await sync(['--busy-retry', '0']);
    expect(lines.at(-1)).toMatch(/^baton: advanced at /);
    expect(code).toBe(0);
  });

  it('a release names only the outstanding number: a stale one voids nothing', async () => {
    await later();
    const n = await heldNumber();
    const release = async (m: unknown) => (await hostCall(new Request(`${ORIGIN}/v1/sync/observation`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ release: m }),
    }))).status;
    expect(await release(n - 1)).toBe(200);
    expect((await observe()).status).toBe(409); // the outstanding number is still held
    expect(await release('x')).toBe(400);
    expect(await release(n)).toBe(200);
    expect((await observe()).status).toBe(200);
  });

  it('the default retry is the workflow’s minute', () => {
    expect(BUSY_RETRY_S).toBe(60);
    expect(parseSyncArgs(['--busy-retry-s', '30'], {}).busyRetryS).toBe(30);
    expect(parseSyncArgs(['--busy-retry', '30'], {}).busyRetryS).toBe(30);
    expect(() => parseSyncArgs(['--busy-retry', '30', '--busy-retry-s', '40'], {})).toThrow('only once');
    for (const bad of ['0.5', '-1', 'soon', '601', '']) {
      expect(() => parseSyncArgs(['--busy-retry', bad], {})).toThrow(/--busy-retry .*: a whole number of seconds, at most 600/);
    }
    expect(parseSyncArgs([], {}).busyRetryS).toBeUndefined(); // then BUSY_RETRY_S
  });

  it('a second busy is busy:again, and the run exits 1 — a held board is never a green check', async () => {
    await later();
    await heldNumber();
    // The retry's own observation still finds the failed run's number outstanding (under ten
    // minutes): a `busy` retry is still `busy`, and the run says so — nothing posted never reads
    // as a green check.
    const { code, lines, sleeps } = await sync(['--busy-retry', '60'], { busy: true });
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBeGreaterThanOrEqual(54_000);
    expect(sleeps[0]).toBeLessThanOrEqual(66_000);
    expect(code).toBe(1);
    expect(lines.at(-1)).toMatch(/^baton: busy:again at /);
    expect(await boardOf()).toEqual([]);
  });

  it('--busy-retry 0 waits for nothing: busy is exit 1 at once, and no retry is named', async () => {
    await later();
    await heldNumber();
    // The subject of B-89: `busy` — exit 0 with nothing posted — now exits 1 and says why.
    const { code, lines, sleeps } = await sync(['--busy-retry', '0'], { busy: true });
    expect(sleeps).toEqual([]);
    expect(code).toBe(1);
    expect(lines.at(-1)).toMatch(/^baton: busy at .*observation: sync-busy$/);
  });

  it('the sync workflow annotates what the run posted: a notice, a warning for a held board, an error for a failure', () => {
    const wf = syncWorkflow('immediately-run/baton@' + 'a'.repeat(40));
    // The sync's outcome is kept in a log, its exit preserved, and the annotation runs even so.
    expect(wf).toContain('node .baton-cli/cli/baton.mjs repo sync --latest main 2>&1 | tee sync.log');
    // Round one's blocking 1: the workflow must not pass a flag the pinned CLI does not know.
    expect(wf).not.toContain('--busy-retry');
    expect(wf).toContain('set -o pipefail');
    expect(wf).toContain('if: ${{ !cancelled() }}');
    // The step's script, run verbatim as GitHub runs it, one annotation per outcome. `sync.log`
    // is written as `tee` writes it — the CLI's line without a timestamp — and each case carries
    // the stamped copy the step's stdout shows beside it: the grep is unanchored, so neither the
    // stamp nor a traced line hides the outcome (B-89 round two, finding 10).
    const script = 'outcome="' + wf.split('          outcome="')[1].split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n');
    const stamped = (line: string) => `2026-10-24T09:40:43.9024230Z ${line}\n`;
    const annotations = (lines: string[]): string => {
      writeFileSync(join(dir, 'sync.log'), lines.join(''));
      return execFileSync('bash', ['-c', script], { encoding: 'utf8', cwd: dir });
    };
    const retry = 'baton: busy — another run’s reading is in flight; retrying once in 60s, with a fresh number';
    const outcome = 'baton: advanced at 197b21c123 — advance over main; accepted';
    expect(annotations([stamped(retry), retry, stamped(outcome), outcome])).toBe('::notice title=baton sync::the board is posted — advanced\n');
    // A prefixed copy alone, and a traced line in front: both read the same.
    expect(annotations([stamped(outcome)])).toContain('the board is posted — advanced');
    expect(annotations([`+ echo '${outcome}'`])).toContain('the board is posted — advanced');
    // A line that names no sha is not an outcome, even after the real one: the run's is kept.
    expect(annotations([outcome, "+ printf '%s\\n' 'baton: busy — retrying once in 60s'\n"])).toContain('the board is posted — advanced');
    expect(annotations(['baton: busy:again at 197b21c123 — observation: sync-busy\n'])).toContain('::warning title=baton sync held::');
    expect(annotations(['baton: busy at 197b21c123 — observation: sync-busy\n'])).toContain('::warning title=baton sync held::');
    // `held` posted nothing: a warning that says so, never "the board is posted" (round one's 5).
    const held = annotations(['baton: held at 197b21c123 — force over main; snapshot-rejected\n']);
    expect(held).toContain('::warning title=baton sync held::a force post was refused into holding; nothing was posted');
    expect(held).not.toContain('the board is posted');
    expect(annotations(['baton: failed:unavailable at 197b21c123 — observation: unavailable\n'])).toContain('::error title=baton sync failed::the run posted nothing (outcome: failed:unavailable)');
    // No outcome line at all — `npm ci` failed before the CLI ran — names that case, rather
    // than sending an operator to a sync step that never ended one (round one's 9).
    expect(annotations(['added 280 packages, and audited 281 packages in 12s\n'])).toContain('::error title=baton sync failed::the sync ended no sync, so it posted nothing');
    expect(annotations([''])).toContain('the sync ended no sync');
  });

  it('this repository’s own workflow carries the same annotation, and passes no flag its pin lacks', () => {
    const ownWf = readFileSync(join(import.meta.dirname, '..', '..', '.github', 'workflows', 'baton-sync.yml'), 'utf8');
    expect(ownWf).toContain('repo sync --latest main 2>&1 | tee sync.log');
    expect(ownWf).toContain('if: ${{ !cancelled() }}');
    expect(ownWf).toContain('::warning title=baton sync held::');
    expect(ownWf).toContain('        timeout-minutes: 10\n');
    // The step's script is the generator's, line for line: one behaviour, two files.
    const generated = syncWorkflow('immediately-run/baton@' + 'a'.repeat(40));
    const stepOf = (wf: string) => wf.slice(wf.indexOf('        run: |\n          # The outcome'), wf.indexOf('\n\n', wf.indexOf('          esac')));
    expect(stepOf(ownWf)).toBe(stepOf(generated));
    // Neither invokes the CLI with a flag its pin (`838b5ec`) does not know: `--busy-retry`
    // arrives with the pin, not before it (round one, blocking 1).
    expect(ownWf).not.toMatch(/repo sync .*--busy-retry/);
  });
});

// GitHub's identity token lasts five minutes, and a sync may read for longer (B-712). Used to be:
// its last calls were refused, the refused release left its number out, and so the next run was
// busy too. Real tokens against the real host, except that the run's clock decides when one expires.
describe('S-BTN-470 a sync outlives its CI identity token', () => {
  const MINUTE = 60_000;
  const PATHS = { observation: '/v1/sync/observation', head: '/v1/sync/head', board: '/v1/sync/board' };
  type Call = 'observation' | 'head' | 'board' | 'release';

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  /** One sync as the workflow runs it. `takes` is how many minutes pass after each call, and
   *  `noToken` the token requests that GitHub refuses. `calls` names the token of each call. */
  async function ciSync({ takes = {}, noToken = [], answer, token }: {
    takes?: Partial<Record<Call | 'wait', number>>; noToken?: number[]; answer?: (call: Call, nth: number) => Response | undefined; token?: string;
  }) {
    let now = Date.now();
    const pass = (what: Call | 'wait') => { now += (takes[what] ?? 0) * MINUTE; };
    const tokens: (string | null)[] = [];
    vi.stubEnv('BATON_SYNC_KEY', undefined);
    vi.stubEnv('BATON_SYNC_TOKEN', undefined);
    vi.stubEnv('ACTIONS_ID_TOKEN_REQUEST_URL', 'https://actions.invalid/token');
    vi.stubEnv('ACTIONS_ID_TOKEN_REQUEST_TOKEN', 'synthetic-actions-token');
    vi.stubGlobal('fetch', async (url: string | URL) => {
      if (new URL(url).host !== 'actions.invalid') throw new Error('offline'); // the arena roster's read
      const refused = noToken.includes(tokens.length + 1);
      tokens.push(refused ? null : await syncToken({ jti: String(tokens.length) }, { expires: new Date(now + 5 * MINUTE) }));
      return refused ? new Response(null, { status: 500 }) : Response.json({ value: tokens.at(-1) });
    });
    const calls: string[] = [];
    const seen: Call[] = [];
    const lines: string[] = [];
    const run = syncMain({
      ...parseSyncArgs(['--root', dir, '--url', ORIGIN, '--facts', join(dir, '.baton', 'facts.json')], {}),
      ...(token ? { token } : {}),
      now: () => now,
      transport: async (req) => {
        const sent = req.headers.get('Authorization')!.replace('Bearer ', '');
        const path = new URL(req.url).pathname;
        const call = 'release' in (path === PATHS.observation ? await req.clone().json() : {}) ? 'release'
          : (Object.keys(PATHS) as (keyof typeof PATHS)[]).find((k) => PATHS[k] === path)!;
        calls.push(`${call} ${tokens.indexOf(sent) + 1}`);
        seen.push(call);
        const late = decodeJwt(sent).exp! * 1000 <= now;
        const res = late ? Response.json({ code: 'unauthenticated', message: 'the token has expired' }, { status: 401 })
          : answer?.(call, seen.filter((c) => c === call).length) ?? await hostCall(req);
        pass(call);
        return res;
      },
      sleep: async () => pass('wait'),
      log: (l) => lines.push(l),
    });
    return { code: await run.catch((e: Error) => e.message), calls, lines, requests: tokens.length };
  }

  const refused = (code: string, status: number) => Response.json({ code, message: `synthetic ${code}` }, { status });
  /** Whether the next run may read at once, so that no number is outstanding. */
  const nextIsFree = async () => (await observe()).status === 200;

  it('sends one token for as long as it is valid', async () => {
    await later();
    expect(await ciSync({ takes: { observation: 3 } })).toMatchObject({ code: 0, calls: ['observation 1', 'head 1', 'board 1'] });
  });

  it('reads the head and posts with a new token each time the last one has run out', async () => {
    await later();
    expect(await ciSync({ takes: { observation: 6, head: 6 } })).toMatchObject({ code: 0, calls: ['observation 1', 'head 2', 'board 3'] });
    expect(await boardOf()).toEqual([{ id: 'docs:T-1' }]);
  });

  it('replaces a token that would run out during the call', async () => {
    await later();
    expect(await ciSync({ takes: { observation: 4.5 } })).toMatchObject({ code: 0, calls: ['observation 1', 'head 2', 'board 2'] });
  });

  it('gives its number back with a new token, so the next run is not busy', async () => {
    await later();
    const run = await ciSync({ takes: { observation: 6, head: 6 }, answer: (call) => call === 'head' ? refused('forbidden', 403) : undefined });
    expect(run).toMatchObject({ code: 1, calls: ['observation 1', 'head 2', 'release 3'] });
    expect(await nextIsFree()).toBe(true);
  });

  it('waits for another run and then reads for minutes, and still posts', async () => {
    await later();
    const run = await ciSync({ takes: { wait: 1, observation: 4 }, answer: (call, nth) => call === 'observation' && nth === 1 ? refused('sync-busy', 409) : undefined });
    expect(run).toMatchObject({ code: 0, calls: ['observation 1', 'observation 2', 'head 3', 'board 3'] });
  });

  it('ends with the token request’s error, and never sends the token that ran out', async () => {
    await later();
    const { code, calls, lines } = await ciSync({ takes: { observation: 6 }, noToken: [2, 3] });
    expect(code).toBe('the Actions OIDC token request answered 500');
    expect(calls).toEqual(['observation 1']);
    expect(lines.at(-1)).toMatch(/^baton: could not give back observation \d+ \(the Actions OIDC token request answered 500\)/);
  });

  it('gives its number back when only the token for the post is refused', async () => {
    await later();
    const { code, calls } = await ciSync({ takes: { head: 6 }, noToken: [2] });
    expect(code).toBe('the Actions OIDC token request answered 500');
    expect(calls).toEqual(['observation 1', 'head 1', 'release 3']);
    expect(await nextIsFree()).toBe(true);
  });

  it('gives its number back when the token for the second attempt at the post is refused', async () => {
    await later();
    const { code, calls } = await ciSync({ takes: { wait: 6 }, noToken: [2], answer: (call) => call === 'board' ? refused('unavailable', 503) : undefined });
    expect(code).toBe('the Actions OIDC token request answered 500');
    expect(calls).toEqual(['observation 1', 'head 1', 'board 1', 'release 3']);
    expect(await nextIsFree()).toBe(true);
  });

  it.each([['unavailable', 503, 2], ['unauthenticated', 401, 1]])('gives its number back when the post ends in %s', async (code, status, posts) => {
    await later();
    const run = await ciSync({ answer: (call) => call === 'board' ? refused(code, status) : undefined });
    expect(run).toMatchObject({ code: 1, calls: ['observation 1', 'head 1', ...Array<string>(posts).fill('board 1'), 'release 1'] });
    expect(await nextIsFree()).toBe(true);
  });

  it('does not give its number back when the answer to the post is lost, since Baton may have the board', async () => {
    await later();
    const { calls } = await ciSync({ answer: (call) => { if (call === 'board') throw new TypeError('the connection was lost'); return undefined; } });
    expect(calls.at(0)).toBe('observation 1');
    expect(calls.at(-1)).toBe('board 1');
  });

  it('sends a passed token as it is, also after it has expired, and asks for no other', async () => {
    await later();
    const token = await syncToken({ jti: 'passed' }, { expires: new Date(Date.now() + 5 * MINUTE) });
    const run = await ciSync({ token, takes: { observation: 6 } });
    expect(run).toMatchObject({ code: 1, calls: ['observation 0', 'head 0', 'release 0'], requests: 0 });
    expect(run.lines.at(-1)).toMatch(/^baton: failed:unauthenticated at /);
  });

  it('asks for no token when it has a sync key', async () => {
    const key = join(dir, 'sync-key');
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key]);
    const request = vi.fn<typeof fetch>();
    const env = { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://actions.invalid/token', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'synthetic-actions-token' };
    const auth = await resolveSyncAuth({ audience: ORIGIN, explicit: true }, { syncKey: key }, env, request);
    expect(await auth('GET', `${ORIGIN}/v1/sync/head`, '', null)).toHaveProperty('Signature');
    expect(request).not.toHaveBeenCalled();
  });

  it('says that a release was refused, and keeps the run’s own outcome', async () => {
    await later();
    const { code, lines } = await ciSync({ answer: (call) => call === 'head' ? refused('forbidden', 403) : call === 'release' ? refused('unauthenticated', 401) : undefined });
    expect(code).toBe(1);
    expect(lines.at(-2)).toMatch(/^baton: could not give back observation \d+ \(synthetic unauthenticated\); the next sync may be busy until it lapses/);
    expect(lines.at(-1)).toMatch(/^baton: failed:forbidden at /);
  });
});
