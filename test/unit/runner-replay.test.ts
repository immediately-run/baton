import { verifiedArtifactBase } from '../../src/runner/contracts';
// runner-replay.test.ts — `baton step replay`'s pure half (BATON_SPEC §9.8 R-BTN-84; B-190): the
// flags (unknown ones refused, never dropped), which run the flags name (by number, by id, the
// newest), R-BTN-144's replay environment (the allowlist — nothing of the runner's own keeps),
// the version check's comparison (a moved version or read digest is a mismatch; a pinned source
// read at its version agrees), and a `git:` pointer's slug. The advance's `run_inputs` shape
// (§13.5 `leg_run_inputs`) is checked beside checkAdvance's; the whole replay runs in
// S-BTN-48's integration test, over a real repository.
import { describe, it, expect, vi } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtinExecutor } from '../../src/runner/executor';
import { compareRead, parseReplayArgs, pickRun, replayEnvironment, replayMain, slugOf, type RecordedRun } from '../../src/runner/replay';
import { checkAdvance, checkRunInputs } from '../../src/core/validate';
import { graphOf } from '../../src/core/graph';

const ENV = { BATON_HOME: '/home/leg/docs', BATON_URL: 'https://baton.test', PATH: '/usr/bin', LANG: 'C', TERM: 'xterm' };

vi.mock(import('node:child_process'), async (original) => ({ ...await original(), spawn: vi.fn() }));

it('S-BTN-48: replay receives the final wrapper output even when exit precedes pipe drain', async () => {
  const child = Object.assign(new EventEmitter(), {
    stdin: new EventEmitter(), stdout: new EventEmitter(), stderr: new EventEmitter(),
  });
  vi.mocked(spawn).mockReturnValueOnce(child as unknown as ChildProcess);
  const executor = builtinExecutor();
  const handle = await executor.start({ brief: { kind: 'leg', session_id: 'replay', checkout: '.', paths: [], wrapper: 'legProcess.mjs', env: {} } });
  const onStderr = vi.fn();
  const { result } = executor.exec(handle, ['node', 'legProcess.mjs'], { cwd: '.', onStderr });
  const outcome = '\n{"ok":true,"result":{"version":"one"}}\n';
  child.emit('exit', 0, null);
  child.stdout.emit('data', Buffer.from(outcome));
  child.stderr.emit('data', Buffer.from('final diagnostic'));
  child.emit('close', 0, null);

  expect(await result).toEqual({ status: 0, stdout: outcome, stderr: 'final diagnostic' });
  expect(onStderr).toHaveBeenCalledExactlyOnceWith('final diagnostic');
});

describe('parseReplayArgs: the flags, unknown ones refused', () => {
  const key = ['/home/leg/owner.key'];
  const base = ['docs:T-1', 'implement', '-i', ...key];
  it('takes the ticket, the leg and the key; --home and --url default to the environment', () => {
    expect(parseReplayArgs(base, ENV)).toMatchObject({ repository: 'docs', ticket: 'T-1', leg: 'implement', home: '/home/leg/docs', url: 'https://baton.test', acceptMoved: false, executor: 'builtin' });
  });
  it('uses BATON_KEY_FILE only when -i is absent (R-BTN-127)', () => {
    const env = { ...ENV, BATON_KEY_FILE: '/home/leg/admin.key' };
    expect(parseReplayArgs(['docs:T-1', 'implement'], env).key).toBe(env.BATON_KEY_FILE);
    expect(parseReplayArgs(base, env).key).toBe(key[0]);
    expect(() => parseReplayArgs(['docs:T-1', 'implement', '-i', ''], env)).toThrow(/-i/);
  });
  it('names the run by number or id, one of the two', () => {
    expect(parseReplayArgs([...base, '--run', '3'], ENV).run).toBe(3);
    expect(parseReplayArgs([...base, '--run-id', 'r_01J'], ENV).runId).toBe('r_01J');
    expect(() => parseReplayArgs([...base, '--run', '3', '--run-id', 'r_01J'], ENV)).toThrow(/one run/);
    expect(() => parseReplayArgs([...base, '--run', '0'], ENV)).toThrow(/at least 1/);
  });
  it('keeps --env names and --against, and accepts a moved ticket deliberately', () => {
    const a = parseReplayArgs([...base, '--accept-moved', '--against', '0123456789abcdef', '--env', 'ANTHROPIC_API_KEY', '--env', 'TZ'], ENV);
    expect(a).toMatchObject({ acceptMoved: true, against: '0123456789abcdef' });
    expect(a.envNames).toEqual(['ANTHROPIC_API_KEY', 'TZ']);
  });
  it('refuses an unknown flag, a bare ticket, a missing key and a bad leg', () => {
    expect(() => parseReplayArgs([...base, '--wibble'], ENV)).toThrow(/not a flag/);
    expect(() => parseReplayArgs(['T-1', 'implement', '-i', ...key], ENV)).toThrow(/<repository>:<id>/);
    expect(() => parseReplayArgs(['docs:T-1', 'implement'], ENV)).toThrow(/-i KEY/);
    expect(() => parseReplayArgs(['docs:T-1', 'Implement', '-i', ...key], ENV)).toThrow(/step id/);
  });
  it('--help answers the usage before any credential or network work', async () => {
    const lines: string[] = [];
    expect(await replayMain(['--help'], { log: (l) => lines.push(l), env: ENV })).toBe(0);
    expect(lines[0]).toMatch(/^baton step replay <repository>:<ticket> <step>/);
  });
});

it('S-BTN-125: replay reads with a bearer only over HTTPS or loopback HTTP, without redirects', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'baton-replay-transport-'));
  try {
    const key = join(dir, 'fixture.key');
    const fixture = `bak_${'a'.repeat(16)}_${'b'.repeat(64)}`;
    writeFileSync(key, fixture);
    const args = ['docs:T-1', 'implement', '-i', key, '--report', join(dir, 'report.json')];
    const transport = vi.fn(async (_req: Request) => Response.json({ runs: [] }));
    const log = vi.fn();

    await expect(replayMain([...args, '--url', 'http://baton.test'], { transport, log, env: ENV }))
      .rejects.toThrow('Baton bearer credentials require HTTPS or loopback HTTP');
    expect(transport).not.toHaveBeenCalled();

    for (const origin of ['https://baton.test', 'http://127.0.0.1']) {
      expect(await replayMain([...args, '--url', origin], { transport, log, env: ENV })).toBe(1);
      expect(log).toHaveBeenLastCalledWith(expect.stringContaining('no recorded runs'));
      const req = transport.mock.lastCall?.[0];
      expect(req?.url).toBe(`${origin}/v1/repositories/docs/tickets/T-1/legs/implement/runs`);
      expect(req?.headers.get('Authorization')).toBe(`Bearer ${fixture}`);
      expect(req?.redirect).toBe('error');
    }
    expect(transport).toHaveBeenCalledTimes(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('pickRun: which run the flags name', () => {
  const run = (n: number, id: string): RecordedRun => ({ run: n, run_id: id, claim: n, started_at: n, snapshot_sha: `${n}${'a'.repeat(39)}`, inputs: [] });
  const runs = [run(1, 'r_one'), run(2, 'r_two'), run(3, 'r_three')];
  it('absent flags name the newest; --run and --run-id name exactly', () => {
    expect(pickRun(runs, {}).run).toMatchObject({ run: 3 });
    expect(pickRun(runs, { run: 2 }).run).toMatchObject({ run: 2 });
    expect(pickRun(runs, { runId: 'r_one' }).run).toMatchObject({ run: 1 });
  });
  it('names what is missing, never a guess', () => {
    expect(pickRun(runs, { run: 9 })).toMatchObject({ run: null, why: expect.stringMatching(/no run 9/) });
    expect(pickRun(runs, { runId: 'r_nine' })).toMatchObject({ run: null, why: expect.stringMatching(/r_nine/) });
    expect(pickRun([], {})).toMatchObject({ run: null, why: expect.stringMatching(/no recorded runs/) });
  });
});

describe('replayEnvironment: R-BTN-144\'s allowlist', () => {
  it('S-BTN-386: allows explicit ordinary routes but never the trusted push URL', () => {
    const host = { BATON_TRUSTED_PUSH_URL: 'https://trusted-push.example', BATON_GITHUB_TOKEN_FILE: '/fixture-token' };
    expect(replayEnvironment(host, { home: '/tmp/h', envNames: Object.keys(host) })).toEqual({
      HOME: '/tmp/h', BATON_REPLAY: '1', BATON_GITHUB_TOKEN_FILE: '/fixture-token',
    });
  });
  it('keeps PATH, LANG, TZ, TERM and an isolated HOME; nothing else of the runner\'s own', () => {
    const env = replayEnvironment({ ...ENV, BATON_TOKEN: 'tok', SSH_AUTH_SOCK: '/sock', GIT_ASKPASS: '/ask', HOME: '/home/leg', CREDENTIALS: 'x' }, { home: '/tmp/replay-home' });
    expect(env).toEqual({ HOME: '/tmp/replay-home', PATH: '/usr/bin', LANG: 'C', TERM: 'xterm', BATON_REPLAY: '1' });
  });
  it('keeps the --env and replay_env names — a model provider\'s key among them', () => {
    const env = replayEnvironment({ ...ENV, ANTHROPIC_API_KEY: 'sk-ant-secret', MY_TOOL_HOME: '/tool' }, { home: '/tmp/h', envNames: ['ANTHROPIC_API_KEY'], replayEnv: ['MY_TOOL_HOME'] });
    expect(env.ANTHROPIC_API_KEY).toBe('sk-ant-secret');
    expect(env.MY_TOOL_HOME).toBe('/tool');
  });
});

describe('compareRead: the version check\'s comparison (R-BTN-84)', () => {
  const recorded = { version: '5:aaaaaaaaaaaaaaaa', read_digest: 'sha256:7d6a..' };
  it('agrees when both the version and the read digest agree; a pinned read is at its version', () => {
    expect(compareRead(recorded, { version: '5:aaaaaaaaaaaaaaaa', digest: 'sha256:7d6a..' }, 'current')).toMatchObject({ ok: true });
    expect(compareRead(recorded, { version: '5:aaaaaaaaaaaaaaaa', digest: 'sha256:7d6a..' }, 'pinned')).toMatchObject({ ok: true });
  });
  it('a moved version or a moved digest is a mismatch, whichever moved', () => {
    expect(compareRead(recorded, { version: '6:bbbbbbbbbbbbbbbb', digest: 'sha256:7d6a..' }, 'current')).toMatchObject({ ok: false, why: expect.stringMatching(/version is 6:bbbb/) });
    expect(compareRead(recorded, { version: '5:aaaaaaaaaaaaaaaa', digest: 'sha256:ffff..' }, 'current')).toMatchObject({ ok: false, why: expect.stringMatching(/digest differs/) });
    expect(compareRead(recorded, { version: '5:aaaaaaaaaaaaaaaa', digest: 'sha256:ffff..' }, 'pinned')).toMatchObject({ ok: false, why: expect.stringMatching(/digest differs/) });
  });
  it('a source that no longer reads, and a run that recorded no version, are findings too', () => {
    expect(compareRead(recorded, null, 'current')).toMatchObject({ ok: false, why: expect.stringMatching(/no longer reads/) });
    expect(compareRead(undefined, { version: '5:aaaaaaaaaaaaaaaa', digest: 'sha256:7d6a..' }, 'pinned')).toMatchObject({ ok: false, why: expect.stringMatching(/recorded no ticket version/) });
  });
});

describe('slugOf: a remote\'s owner/name as a git: pointer spells it', () => {
  it('reads the https and ssh spellings of one repository the same', () => {
    expect(slugOf('https://github.com/immediately-run/docs.git')).toBe('immediately-run/docs');
    expect(slugOf('git@github.com:immediately-run/docs.git')).toBe('immediately-run/docs');
  });
});

describe('checkRunInputs: the advance\'s run report (§13.5 leg_run_inputs)', () => {
  it('is absent by default; the ticket row carries the version and its read\'s digest', () => {
    expect(checkAdvance({ leg: 'implement' }).run_inputs).toEqual({ ticket: null, inputs: [] });
    const a = checkAdvance({ leg: 'implement', run_inputs: { ticket: { version: '5:aaaa', read_digest: `sha256:${'a'.repeat(64)}` } } });
    expect(a.run_inputs.ticket).toEqual({ version: '5:aaaa', read_digest: `sha256:${'a'.repeat(64)}` });
  });
  it('takes each input as a pointer or a bounded inline value, never both', () => {
    const a = checkAdvance({
      leg: 'implement',
      run_inputs: { inputs: [
        { name: 'review', uri: 'git:immediately-run/docs@' + 'a'.repeat(40) + ':review/1.json', digest: `sha256:${'b'.repeat(64)}` },
        { name: 'note', value: { said: 'ship it' } },
      ] },
    });
    expect(a.run_inputs.inputs).toEqual([
      { name: 'review', from_leg: null, from_run: null, uri: `git:immediately-run/docs@${'a'.repeat(40)}:review/1.json`, digest: `sha256:${'b'.repeat(64)}`, value: null, hasValue: false, leg_version: null },
      { name: 'note', from_leg: null, from_run: null, uri: '', digest: null, value: { said: 'ship it' }, hasValue: true, leg_version: null },
    ]);
  });
  it('refuses a name twice, a value with a digest, an unshaped digest and an unknown field', () => {
    expect(() => checkRunInputs({ inputs: [{ name: 'a', value: 1 }, { name: 'a', value: 2 }] })).toThrow(/repeats a/);
    expect(() => checkRunInputs({ inputs: [{ name: 'a', value: 1, digest: 'sha256:x' }] })).toThrow(/inline value carries no digest/);
    expect(() => checkRunInputs({ ticket: { version: 'v', read_digest: 'md5:zz' } })).toThrow(/read_digest/);
    expect(() => checkRunInputs({ inputs: [{ name: 'a', value: 1, extra: true }] })).toThrow(/not an input field/);
  });
});

describe('graphOf: a leg\'s replay_safe', () => {
  it('is true unless the course file marks it false — the marker replay refuses on', () => {
    const g = graphOf({
      start: 'filed', start_leg: 'implement', end: ['merged'], stations: { filed: {}, done: {} },
      legs: {
        implement: { from: ['filed'], to: 'done' },
        fix: { from: ['filed'], to: 'done', replay_safe: false },
      },
    });
    expect(g.legs.get('implement')?.replaySafe).toBe(true);
    expect(g.legs.get('fix')?.replaySafe).toBe(false);
  });
});

it('S-BTN-48: follows a repository rename by immutable ID, never a changed owner', async () => {
  const get = vi.fn().mockResolvedValueOnce(Response.json({ id: 123, owner: { id: 456 }, full_name: 'owner/renamed' }))
    .mockResolvedValueOnce(Response.json({ id: 123, owner: { id: 999 }, full_name: 'other/repo' }));
  vi.stubGlobal('fetch', get);
  try {
    const identity = { forge: 'github' as const, host: 'github.com', web_base: 'https://github.com/owner/repo', repo_id: '123', owner_id: '456' };
    await expect(verifiedArtifactBase(identity)).resolves.toBe('https://github.com/owner/renamed');
    expect(get).toHaveBeenCalledWith('https://api.github.com/repositories/123', expect.objectContaining({ redirect: 'error' }));
    await expect(verifiedArtifactBase(identity)).rejects.toThrow(/does not match/);
  } finally {
    vi.unstubAllGlobals();
  }
});
