// check-traces.test.ts — scripts/check-traces.mjs rejects a trace the model forbids, naming the
// step (R3-1244 "Tests"): a claim on a held ticket, and an end confirmed by an observation no
// greater than its own. Each starts from a trace the model accepts, so the rejection is the
// mutation's. Node only: it runs Quint.
import { describe, it, expect, afterAll, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toItf, type ClaimView, type Projection, type Step } from '../integration/trace';
import { checkTrace, checkTraces, groupTraces, readTrace, scopeErrors, translate } from '../../scripts/check-traces.mjs';
import { check as checkLinks, closureText, declarations, hashOf, pendingLines } from '../../scripts/check-model-links.mjs';
import { readFileSync } from 'node:fs';

const dir = mkdtempSync(join(tmpdir(), 'baton-check-traces-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
vi.mock('node:child_process', { spy: true });

const T = 'docs:T-1';
const base = (): Projection => ({ counter: 0, lastAccepted: 0, outstanding: false, tickets: {}, claims: {}, held: {}, ownerBars: [], runners: { 1: [] }, required: [], courseFile: null, dependencies: {}, liveness: { 1: { lastSeen: 0, lease: 900_000 } } });
const claim = (over: Partial<ClaimView> = {}): ClaimView => ({
  ticket: T, runner: 1, status: 'active', endReason: null, station: 'filed', leg: '', finished: [], legBars: [], startPath: [], claimObs: 1, endObs: -1,
  confirmed: false, fencePending: false, ...over,
});

/** A small run: a number, a post putting T-1 at filed, then `rest`. */
function trace(rest: [Step['origin'], (p: Projection) => Projection][]): Step[] {
  const steps: Step[] = [];
  let s = base();
  const push = (origin: Step['origin'], f: (p: Projection) => Projection) => {
    s = f(structuredClone(s));
    steps.push({ kind: origin?.kind ?? 'harness', origin, now: 0, state: s });
  };
  push({ kind: 'request', method: 'POST', path: '/v1/sync/observation', status: 200 }, (p) => ({ ...p, counter: 1, outstanding: true }));
  push({ kind: 'request', method: 'POST', path: '/v1/sync/board', body: { observation: 1 }, status: 200 },
    (p) => ({ ...p, outstanding: false, lastAccepted: 1, tickets: { [T]: { present: true, path: [], queued: 'implement', closed: null, bars: {}, status: 'ready' } } }));
  for (const [o, f] of rest) push(o, f);
  return steps;
}

const req = (method: string, path: string, body?: unknown): Step['origin'] => ({ kind: 'request', method, path, body, status: 200 });
function writeTrace(name: string, steps: Step[]) {
  const file = join(dir, `${name}.itf.json`);
  writeFileSync(file, JSON.stringify(toItf('check-traces.test', name, steps)));
  return file;
}
const check = (name: string, steps: Step[]) => checkTrace(writeTrace(name, steps));

// the two cases below run Quint over the whole model, the second also bisecting a rejected trace; since
// R3-1254 part 2b's fleet that takes up to 85 s locally and over 120 s on a CI runner (baton#60's CI,
// 2026-10-19), so each allows 240 s
const QUINT_CASE_MS = 240_000;
// The cases that reach Quint (a trace the translation accepts, so `quint test` runs): left out under
// BATON_SKIP_QUINT=1 like test/model/replay.test.ts, so `npm test` runs no Quint at all. Found
// 2026-11-11: these took up to 240 s each of `npm test` in a leg sandbox, under the run-tests bound.
const itQuint = process.env.BATON_SKIP_QUINT === '1' ? it.skip : it;

describe('check-traces rejects what the model forbids, naming the step', () => {
  itQuint('S-BTN-39: one batch accepts two traces and bisects only the claim after a hold', async () => {
    const claimed = (p: Projection) => ({ ...p, claims: { 1: claim() } });
    const held = (p: Projection) => ({ ...p, held: { [T]: true } });
    const c = [req('POST', '/v1/runner/claim'), claimed] as const;
    const h = [req('POST', `/v1/ui/overrides/${T}`), held] as const;
    const files = [
      writeTrace('claim-then-hold', trace([[...c], [...h]])),
      writeTrace('hold-then-claim', trace([[...h], [...c]])),
      writeTrace('claim-without-hold', trace([[...c]])),
    ];
    vi.mocked(spawn).mockClear();
    const [before, r, after] = await checkTraces(files);
    expect(before).toMatchObject({ test: 'claim-then-hold', ok: true, checked: 4, end: null });
    expect(after).toMatchObject({ test: 'claim-without-hold', ok: true, checked: 3, end: null });
    expect(r.test).toBe('hold-then-claim');
    expect(r.ok).toBe(false);
    // the model refuses the claim: its gates fail on the hold
    expect(r.failure).toMatchObject({ step: 3, label: 'POST /v1/runner/claim → 200', actionRefused: true });
    expect(r.failure.actions).toContain('claim("w1", "docs:T-1")');
    const modules = vi.mocked(spawn).mock.calls.map(([, args]) => args?.[2]?.split('/').at(-1));
    expect(modules).toEqual(['batch.qnt', 'trace1.prefix.qnt', 'trace1.prefix.qnt', 'trace1.step.qnt']);
  }, QUINT_CASE_MS);

  itQuint('S-BTN-39: a generated run that does not compile cannot reject its batch mates', async () => {
    const file = (name: string, claimObs: number) => writeTrace(name, trace([
      [req('POST', '/v1/runner/claim'), (p) => ({ ...p, claims: { 1: claim({ claimObs }) } })],
    ]));
    const good = file('compiles', 1);
    // The recorder round-trips this Number, but its exponent notation is not a Quint integer.
    const bad = file('does-not-compile', 1e21);
    expect(translate(readTrace(good)).consts).toEqual(translate(readTrace(bad)).consts);
    vi.mocked(spawn).mockClear();
    const report = vi.fn();
    const [accepted, broken] = await checkTraces([good, bad], report);
    expect(accepted).toMatchObject({ ok: true, checked: 3, end: null });
    expect(broken).toMatchObject({ ok: false, checked: 3, end: null, failure: { error: expect.stringContaining('QNT000') } });
    expect(broken.failure).not.toHaveProperty('actionRefused');
    expect(report.mock.calls).toEqual([[accepted], [broken]]);
    expect(vi.mocked(spawn).mock.calls.map(([, args]) => args?.[2]?.split('/').at(-1)))
      .toEqual(['batch.qnt', 'batch.qnt', 'batch.qnt']);
  }, QUINT_CASE_MS);

  itQuint('an end confirmed by an observation not above its own: rejected at the post that claims it', async () => {
    const steps = trace([
      [req('POST', '/v1/runner/claim'), (p) => ({ ...p, claims: { 1: claim() } })],
      [req('POST', '/v1/runner/claims/1/advance', { leg: 'implement' }), (p) => ({ ...p, claims: { 1: claim({ leg: 'implement' }) } })],
      [req('POST', '/v1/runner/claims/1/end'), (p) => ({ ...p, claims: { 1: claim({ status: 'completed', endReason: 'suspended:pr-open', station: 'pr-open', finished: ['implement'], endObs: 1 }) } })],
    ]);
    // accepted: a newer reading (2) showing the leg confirms it
    const confirmed = [...steps,
      { kind: 'request', origin: req('POST', '/v1/sync/observation'), now: 0, state: { ...steps.at(-1)!.state, counter: 2, outstanding: true } },
    ] as Step[];
    confirmed.push({ kind: 'request', origin: req('POST', '/v1/sync/board', { observation: 2 }), now: 0, state: {
      ...confirmed.at(-1)!.state, outstanding: false, lastAccepted: 2, tickets: { [T]: { present: true, path: ['implement'], queued: 'review', closed: null, bars: {}, status: 'ready' } },
      claims: { 1: { ...confirmed.at(-1)!.state.claims[1], confirmed: true } } } } as unknown as Step);
    expect(await check('confirmed-by-newer', confirmed)).toMatchObject({ ok: true, end: null });
    // rejected: the same confirmation credited to a refused post of the end's own number (1)
    const stale = [...steps,
      { kind: 'request', origin: { ...req('POST', '/v1/sync/board', { observation: 1 }), status: 409 }, now: 0, state: {
        ...steps.at(-1)!.state, claims: { 1: { ...steps.at(-1)!.state.claims[1], confirmed: true } } } },
    ] as Step[];
    const r = await check('confirmed-by-older', stale);
    expect(r.ok).toBe(false);
    expect('failure' in r && r.failure).toMatchObject({ step: 5 });
    expect(r.failure && 'fields' in r.failure && r.failure.fields).toContain('claim 1 confirmed');
  }, QUINT_CASE_MS);
});

function instanceFiles() {
  const taggedClaim = (tag: string) => trace([[req('POST', '/v1/runner/claim'), (p) => ({
    ...p, runners: { 1: [tag] }, claims: { 1: claim() },
  })]]);
  return [
    writeTrace('family-a', taggedClaim('family:a')),
    writeTrace('family-b', taggedClaim('family:b')),
    writeTrace('no-claims', trace([])),
    writeTrace('family-a-again', taggedClaim('family:a')),
  ];
}

it('groups recorder output by model instance, including runner tags and the claim bound', () => {
  const [a, b, unclaimed, aAgain] = instanceFiles().map((file) => translate(readTrace(file)));
  expect(a.consts.TAGS).not.toBe(b.consts.TAGS);
  expect(a.consts.MAX_CLAIMS).not.toBe(unclaimed.consts.MAX_CLAIMS);
  expect(groupTraces([a, b, unclaimed, aAgain])).toEqual([[a, aAgain], [b], [unclaimed]]);
});

itQuint('dispatches each recorder-derived instance to its own Quint module', async () => {
  const files = instanceFiles();
  vi.mocked(spawn).mockClear();
  const results = await checkTraces(files);
  expect(results.map((r: { file: string; ok: boolean }) => [r.file, r.ok]))
    .toEqual(files.map((file) => [file, true]));
  const modules = vi.mocked(spawn).mock.calls.map(([, args]) => args?.[2]);
  expect(modules).toHaveLength(3);
  expect(new Set(modules).size).toBe(3);
}, QUINT_CASE_MS);

it('reports a shared model compile error without splitting the batch or bisecting a trace', async () => {
  const [first, , , second] = instanceFiles();
  const real = await vi.importActual<typeof import('node:child_process')>('node:child_process');
  const mockedSpawn = vi.mocked(spawn);
  mockedSpawn.mockClear();
  mockedSpawn.mockImplementationOnce(() => real.spawn(process.execPath, ['-e', `
    console.error(' Error [QNT000]: invalid model');
    console.error('  at model/baton.qnt:100:1');
    console.error('error: typechecking failed');
    process.exitCode = 1;
  `]));
  const results = await checkTraces([first, second]);
  expect(mockedSpawn).toHaveBeenCalledTimes(1);
  for (const result of results) {
    expect(result).toMatchObject({ ok: false, failure: { error: expect.stringContaining('incomplete or inconsistent batch results') } });
    expect(result.failure).not.toHaveProperty('actionRefused');
  }
});

// each case checks one trace through the model; the first also pays for loading it, which outgrew
// the default 5 s with R3-1254's prerequisites (the cases above allow more; most cases here are
// rejected by translate before Quint starts)
describe('check-traces rejects each step round 1 found accepted (round 2, 2-r2-1)', { timeout: 120_000 }, () => {
  const claimed = (over: Partial<ClaimView> = {}) => (p: Projection) => ({ ...p, claims: { 1: claim(over) } });
  const rejected = async (name: string, rest: [Step['origin'], (p: Projection) => Projection][], reason: string) => {
    const r = await check(name, trace(rest));
    expect(r.ok).toBe(false);
    expect(r.failure && 'reason' in r.failure && r.failure.reason).toContain(reason);
    return r;
  };
  const claimReq = req('POST', '/v1/runner/claim');
  itQuint('the base claim is accepted', async () => {
    expect(await check('claim-base', trace([[claimReq, claimed()]]))).toMatchObject({ ok: true, end: null });
  });
  it('a second observation number under ten minutes after the first (R-BTN-62 sync-busy)', async () => {
    await rejected('sync-busy', [[req('POST', '/v1/sync/observation'), (p) => ({ ...p, counter: 2, outstanding: true })],
      [req('POST', '/v1/sync/observation'), (p) => ({ ...p, counter: 3, outstanding: true })]], 'sync-busy');
  });
  it('an alarm reap before the lease ran out by the recorded clock', async () => {
    await rejected('early-reap', [[claimReq, claimed()], [{ kind: 'alarm' }, claimed({ status: 'reaped', endReason: 'reaped:silent' })]], 'before runner 1\'s lease ran out');
  });
  it('a claim\'s legs moved by anything but its advance', async () => {
    await rejected('legs-by-heartbeat', [[claimReq, claimed()], [req('POST', '/v1/runner/heartbeat'), claimed({ leg: 'implement' })]], 'legs changed by /v1/runner/heartbeat');
  });
  it('a finishing heartbeat re-armed the deadline one millisecond late (S-BTN-52)', async () => {
    await rejected('wrong-rearm', [[claimReq, claimed()],
      [req('POST', '/v1/runner/claims/1/advance', { leg: 'implement' }), claimed({ leg: 'implement', runningSeq: 1, deadlineAt: 30 * 60_000 })],
      [req('POST', '/v1/runner/heartbeat', { legs_finished: [{ claim_id: 1, seq: 1 }] }),
        claimed({ leg: 'implement', runningSeq: 1, deadlineAt: 40 * 60_000 + 1 })]], 'finishing beat re-armed the wrong deadline');
  });
  it.each([{ claim_id: 1, seq: 999 }, { claim_id: 2, seq: 1 }, { claim_id: '1', seq: 1 }])('rejects a finishing beat for the wrong run (%j, S-BTN-52)', async (finished) => {
    const running = { leg: 'implement', runningSeq: 1 };
    await rejected('wrong-finishing-run', [[claimReq, claimed()],
      [req('POST', '/v1/runner/claims/1/advance', { leg: 'implement' }), claimed({ ...running, deadlineAt: 30 * 60_000 })],
      [req('POST', '/v1/runner/heartbeat', { legs_finished: [finished] }),
        claimed({ ...running, deadlineAt: 40 * 60_000 })]], 'finishing beat did not name its current run');
  });
  it('rejects a finishing beat that names the run only after the validator cap (S-BTN-52)', async () => {
    const running = { leg: 'implement', runningSeq: 1 };
    await rejected('finishing-run-past-cap', [[claimReq, claimed()],
      [req('POST', '/v1/runner/claims/1/advance', { leg: 'implement' }), claimed({ ...running, deadlineAt: 30 * 60_000 })],
      [req('POST', '/v1/runner/heartbeat', { legs_finished: [...Array(32).fill(null), { claim_id: 1, seq: 1 }] }),
        claimed({ ...running, deadlineAt: 40 * 60_000 })]], 'finishing beat did not name its current run');
  });
  it('an advance whose stored bars are not the ones the holder sent', async () => {
    await rejected('bars-not-sent', [[claimReq, claimed()],
      [req('POST', '/v1/runner/claims/1/advance', { leg: 'implement', bars: ['family:a'] }), claimed({ leg: 'implement', legBars: ['family:b'] })]], 'not the ["family:a"] the holder sent');
  });
  it('the board changed outside a board post', async () => {
    await rejected('board-outside-post', [[req('POST', '/v1/runner/heartbeat'), (p) => ({ ...p, tickets: { [T]: { ...p.tickets[T], path: ['implement'] } } })]], 'outside a board post');
  });
  // S-BTN-69: disabling API keys with a fence already pending freezes the last authorized
  // heartbeat cutoff (here 0 + 900 s) and leaves a fixed fence deadline alone.
  const disable = req('POST', '/v1/owner/docs/settings', { api_keys: false });
  const fenced = (over: Partial<ClaimView> = {}) => claimed({ status: 'reaped', endReason: 'reaped:forced', fencePending: true, ...over });
  const reapReq = req('POST', '/v1/admin/claims/1/reap', { confirm: true });
  const translated = (rest: [Step['origin'], (p: Projection) => Projection][]) => translate(readTrace(writeTrace('fence-cap', trace(rest))));
  it('accepts a pending fence frozen at the last authorized heartbeat (S-BTN-69)', () => {
    expect(translated([[claimReq, claimed()], [reapReq, fenced()], [disable, fenced({ apiLeaseCapAt: 900_000 })]])).not.toHaveProperty('reject');
  });
  it.each([
    ['a shortened cutoff', disable, {}, { apiLeaseCapAt: 1 }],
    ['a lengthened cutoff', disable, {}, { apiLeaseCapAt: 900_001 }],
    ['a cutoff written by another route', req('POST', '/v1/runner/heartbeat'), {}, { apiLeaseCapAt: 900_000 }],
    ['a cutoff written while API keys stay enabled', req('POST', '/v1/owner/docs/settings', { api_keys: true }), {}, { apiLeaseCapAt: 900_000 }],
  ])('a pending fence with %s (S-BTN-69)', async (name, origin, before, after) => {
    await rejected('fence-cap', [[claimReq, claimed()], [reapReq, fenced(before)], [origin as Step['origin'], fenced({ ...before, ...after })]], 'did not freeze its authorized lease');
  });
  it('a pending fence whose deadline moved at policy disable (S-BTN-69)', async () => {
    await rejected('fence-deadline-cap', [[claimReq, claimed()], [reapReq, fenced()], [disable, fenced({ apiLeaseCapAt: 900_000, fenceDeadline: 1 })]], 'did not freeze its authorized lease');
  });
  it('a frozen cutoff shortened later (S-BTN-69)', async () => {
    await rejected('fence-cap-later', [[claimReq, claimed()], [reapReq, fenced()], [disable, fenced({ apiLeaseCapAt: 900_000 })],
      [req('POST', '/v1/runner/heartbeat'), fenced({ apiLeaseCapAt: 1 })]], 'did not freeze its authorized lease');
  });
  it('a pending fence whose deadline moved outside policy disable (S-BTN-69)', async () => {
    await rejected('fence-deadline', [[claimReq, claimed()], [reapReq, fenced()], [req('POST', '/v1/runner/heartbeat'), fenced({ fenceDeadline: 1 })]], 'pending fence changed its deadline');
  });
  it('a claim that vanished', async () => {
    await rejected('vanished', [[claimReq, claimed()], [req('POST', '/v1/runner/heartbeat'), (p) => ({ ...p, claims: {} })]], 'claim 1 vanished');
  });
});

describe('model:links hashes what an action rests on (round 1, 1-A-6)', () => {
  it('a change to a helper the action reaches — the claim gate, the judge — changes its hash', () => {
    const src = readFileSync(join(import.meta.dirname, '../../model/baton.qnt'), 'utf8');
    const hash = (text: string, action: string) => hashOf(closureText(action, declarations(text)));
    const gate = src.replace('activeOf(t).size() == 0, fencedOf(t).size() == 0', 'activeOf(t).size() <= 1, fencedOf(t).size() == 0');
    expect(gate).not.toBe(src);
    expect(hash(gate, 'claim')).not.toBe(hash(src, 'claim'));
    const judge = src.replace('if (ok) c.with("confirmed", true)', 'if (true) c.with("confirmed", true)');
    expect(judge).not.toBe(src);
    expect(hash(judge, 'syncPost')).not.toBe(hash(src, 'syncPost'));
    // and an unrelated action keeps its hash
    expect(hash(judge, 'setHold')).toBe(hash(src, 'setHold'));
  });
});

describe('every truncated trace is pinned in trace-scope.json (round 1, 1-B-5)', () => {
  const r = (test: string, checked: number, end: { index: number; reason: string } | null, ok = true) => ({ scenario: 'S', test, ok, checked, end });
  const why = 'the harness wrote a claim (a state Baton did not reach)';
  it('accepts a whole trace and a truncation listed with its step and reason', () => {
    expect(scopeErrors([r('whole', 4, null), r('cut', 3, { index: 3, reason: why })], { 'S › cut': { at: 3, reason: why } })).toEqual([]);
  });
  it('fails an unlisted truncation, a moved one, a changed reason, a stale entry and a trace with nothing checked', () => {
    expect(scopeErrors([r('cut', 3, { index: 3, reason: why })], {})).toEqual([expect.stringContaining('does not list')]);
    expect(scopeErrors([r('cut', 2, { index: 2, reason: why })], { 'S › cut': { at: 3, reason: why } })).toEqual([expect.stringContaining('not the listed step 3')]);
    expect(scopeErrors([r('cut', 3, { index: 3, reason: 'other' })], { 'S › cut': { at: 3, reason: why } })).toEqual([expect.stringContaining('not the listed step 3')]);
    expect(scopeErrors([r('whole', 4, null)], { 'S › whole': { at: 3, reason: why } })).toEqual([expect.stringContaining('judged whole')]);
    expect(scopeErrors([], { 'S › gone': { at: 3, reason: why } })).toEqual([expect.stringContaining('no accepted trace')]);
    expect(scopeErrors([], { 'S › gone': { at: 3, reason: why } }, false)).toEqual([]);
    expect(scopeErrors([r('cut', 0, { index: 0, reason: why })], { 'S › cut': { at: 0, reason: why } })).toEqual([expect.stringContaining('no step checked')]);
  });
});

describe('model:links matches a stamp to its function, not its file (round 2, 2-r2-2)', () => {
  it('a stamp above a function the action does not name, or a stale one there, fails', () => {
    const root = mkdtempSync(join(tmpdir(), 'baton-links-'));
    const repo = join(import.meta.dirname, '../..');
    cpSync(join(repo, 'model'), join(root, 'model'), { recursive: true });
    cpSync(join(repo, 'src'), join(root, 'src'), { recursive: true });
    expect(checkLinks(root).errors).toEqual([]);
    const file = join(root, 'src/core/claims.ts');
    const src = readFileSync(file, 'utf8');
    const advance = /@model advance sha256:([0-9a-f]{12})/.exec(src)![1];
    // the current hash, above a function the action does not name
    writeFileSync(file, src.replace('  handedOut(repo: string): number {', `  // @model advance sha256:${advance}\n  handedOut(repo: string): number {`));
    expect(checkLinks(root).errors).toEqual([expect.stringContaining('src/core/claims.ts#handedOut: @model advance, but the action does not name')]);
    // a second, stale stamp in a function the action does name
    writeFileSync(file, src.replace(`@model advance sha256:${advance}`, `@model advance sha256:${advance}\n  // @model advance sha256:000000000000`));
    expect(checkLinks(root).errors.some((e: string) => e.includes('stamped 000000000000'))).toBe(true);
    rmSync(root, { recursive: true, force: true });
  });
});

describe('model:links reads `@impl pending` notes (R3-1254 part 2, round 1, 1-B-3)', () => {
  const copy = () => {
    const root = mkdtempSync(join(tmpdir(), 'baton-links-'));
    const repo = join(import.meta.dirname, '../..');
    cpSync(join(repo, 'model'), join(root, 'model'), { recursive: true });
    cpSync(join(repo, 'src'), join(root, 'src'), { recursive: true });
    return root;
  };
  it('a pending-only action needs no stamp; beside an @impl the stamp is still checked', () => {
    const root = copy();
    const { errors, actions } = checkLinks(root);
    expect(errors).toEqual([]);
    expect(actions.get('endBlocked')?.impls).toEqual([{ pending: expect.stringContaining('B-21') }]);
    // syncPost is partly built: its implementing functions keep their stamps checked
    expect(actions.get('syncPost')?.impls.some((im: { pending?: string }) => im.pending)).toBe(true);
    const file = join(root, 'src/core/baton.ts');
    const src = readFileSync(file, 'utf8');
    writeFileSync(file, src.replace(/@model syncPost sha256:[0-9a-f]{12}/, '@model syncPost sha256:000000000000'));
    const errors2 = checkLinks(root).errors;
    expect(errors2.length).toBeGreaterThan(0);
    expect(errors2.every((e: string) => e.includes('src/core/baton.ts#board: action syncPost changed'))).toBe(true);
    rmSync(root, { recursive: true, force: true });
  });
  it('a note without the em dash and its text is no note: the action then names no implementation', () => {
    const root = copy();
    const model = join(root, 'model/baton.qnt');
    const src = readFileSync(model, 'utf8');
    const note = /\/\/ @impl pending — `released:blocked`[^\n]*/;
    expect(src).toMatch(note);
    writeFileSync(model, src.replace(note, (l) => l.replace('pending —', 'pending -')));
    expect(checkLinks(root).errors).toEqual([expect.stringContaining('action endBlocked names no implementation')]);
    writeFileSync(model, src.replace(note, '// @impl pending —'));
    expect(checkLinks(root).errors).toEqual([expect.stringContaining('action endBlocked names no implementation')]);
    rmSync(root, { recursive: true, force: true });
  });
  it('lists a pending-only action as not built and one beside an @impl as partly built', () => {
    const { actions } = checkLinks(join(import.meta.dirname, '../..'));
    const lines = pendingLines(actions);
    expect(lines).toContainEqual(expect.stringMatching(/^endBlocked: not built — /));
    expect(lines).toContainEqual(expect.stringMatching(/^syncPost: partly built — /));
  });
});
