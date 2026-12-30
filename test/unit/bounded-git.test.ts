// bounded-git.test.ts — B-94: no git call a stub or the runner makes can outlive its bound, and
// a runner's death always leaves a line. The defaults' `exec` (what every standard course's
// `close` runs) and the runner's own `git` are bounded and non-interactive, so a wedged
// `git push` fails the leg in seconds rather than holding the claim for hours; the bound the
// close's three attempts spend is pinned under the lease's margin; the runner can state its
// claim, its leg and its last beat in one line for a signal or `exit` hook.
// Node only: it spawns processes and drives the production seams with a real hanging git.
import { afterAll, afterEach, describe, it, expect, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { accessSync, chmodSync, constants, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildLegProcess } from '../../scripts/build-leg-process.mjs';
import { exec, execRaw, closeTicket, boundWords, runTestsBound, CLOSE_TIMEOUT_MS, RUN_TESTS_HOST_CEILING_MS, RUN_TESTS_TIMEOUT_ENV, RUN_TESTS_TIMEOUT_MS } from '../../src/defaults/ticket-state';
import { testsClose } from '../../src/defaults/pr-close';
import { stubBytes } from '../../src/defaults/stubs';
import { builtIn } from '../../src/defaults/courses';
import { git, gitAsync, GIT_TIMEOUT_MS } from '../../src/defaults/git.mjs';
import { GIT_NONINTERACTIVE_ENV } from '../../src/client/git-env.mjs';
import { BEAT_MS, Runner } from '../../src/runner/runner';
import type { BatonApi } from '../../src/runner/api';
import { exitHook, stopLine } from '../../src/runner/main';
import { StateFile } from '../../src/runner/state';

/** A real git that never returns: `git -c alias.hang='!sleep 3600' hang` shells out to a sleep,
 * so the production seams (exec, git) meet the wedge they are bounded against. */
const HANGING_GIT_ARGS = ['-c', 'alias.hang=!sleep 3600', 'hang'];
/** A stand-in git binary on PATH that hangs outright — for `exec`, which takes any command. */
const hangingGitBin = (): { dir: string; git: string } => {
  const dir = mkdtempSync(join(tmpdir(), 'baton-hang-'));
  const git = join(dir, 'git');
  writeFileSync(git, '#!/bin/sh\nexec sleep 3600\n');
  chmodSync(git, 0o755);
  return { dir, git };
};

describe('the defaults’ close is bounded and non-interactive (B-94)', () => {
  it('names a finite bound and a non-interactive environment', () => {
    expect(Number.isInteger(CLOSE_TIMEOUT_MS)).toBe(true);
    expect(CLOSE_TIMEOUT_MS).toBeGreaterThan(0);
    expect(CLOSE_TIMEOUT_MS).toBeLessThanOrEqual(5 * 60_000);
    expect(GIT_NONINTERACTIVE_ENV).toMatchObject({ GIT_TERMINAL_PROMPT: '0' });
    expect(GIT_NONINTERACTIVE_ENV.GIT_SSH_COMMAND).toContain('BatchMode=yes');
    expect(GIT_NONINTERACTIVE_ENV.GIT_SSH_COMMAND).toContain('ConnectTimeout=');
  });

  it('the real exec kills a hanging git at its bound and throws (review round 1: the production seam, not a replica)', () => {
    const { dir, git: bin } = hangingGitBin();
    const started = Date.now();
    let killed = false;
    try {
      exec(bin, [], dir, { timeoutMs: 150 });
    } catch (e) {
      killed = (e as NodeJS.ErrnoException).code === 'ETIMEDOUT' || (e as { killed?: boolean }).killed === true || String(e).includes('SPAWN');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(killed).toBe(true);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('the close’s three attempts stay under the lease’s margin (the bound is lease arithmetic, named and pinned)', () => {
    // callClose tries three times (src/runner/runner.ts) with the synchronous exec, so the
    // runner's loop is blocked for 3 × CLOSE_TIMEOUT_MS with no beat possible; the lease goes
    // at lease_timeout − 4 min (§9.2), 900 s at today's floor.
    expect(3 * CLOSE_TIMEOUT_MS).toBeLessThan(900_000 - 240_000);
  });

  it('the run-tests gate retries the same marker after two server failures within its close timeout (S-BTN-376)', async () => {
    const calls: string[][] = [];
    const sha = 'a'.repeat(40);
    const marker = 'b'.repeat(40);
    await expect(testsClose({ checkout: '/co', ticket: { id: 'A-1' }, leg: 'run-tests' }, { reached: 'pr-open', next: 'review', tests: 'green', branch: 'claude/A-1-x', tested: sha, marker }, (_cmd, args, _cwd, opts) => {
      expect(3 * opts!.timeoutMs! + 1_250).toBeLessThan(CLOSE_TIMEOUT_MS);
      calls.push(args);
      if (calls.length < 3) throw Object.assign(new Error('push failed'), { stderr: '! [remote rejected] HEAD -> claude/A-1-x (fatal error in commit_refs_rules)' });
      return '';
    })).resolves.toBe(marker);
    expect(calls).toEqual(Array.from({ length: 3 }, () => ['push', 'origin', `${marker}:refs/heads/claude/A-1-x`]));
    // The generated stub carries the gate's bound by name, and bounds its own git and npm the
    // way B-94 bounds every child: SIGKILL at the bound, stdin never an open pipe, no prompt.
    expect(RUN_TESTS_TIMEOUT_MS).toBeGreaterThan(0);
    const stub = (await stubBytes(builtIn('create-pr')!, 'run-tests')).toString('utf8');
    expect(stub).toMatch(/RUN_TESTS_TIMEOUT_MS = 18e5/);
    // B-464: the script run and the merge's npm ci take the run's bound, the leg's or the host's.
    expect(stub).toMatch(/timeoutMs: bound\.ms/);
    expect(stub).toMatch(/timeoutMs: runTestsBound\(\)\.ms/);
    expect(stub).toContain("timeout: opts.timeoutMs ?? CLOSE_TIMEOUT_MS");
    expect(stub).toContain('stdio: ["ignore", "pipe", "pipe"]'); // stdin never an open pipe (B-84)
    expect(stub).toContain('killSignal: "SIGKILL"');
    expect(stub).toContain('GIT_TERMINAL_PROMPT');
  });

  it('the environment is merged in at the real seams, not only named (round 2: a probe sees it)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-env-'));
    const probe = join(dir, 'probe.sh');
    writeFileSync(probe, '#!/bin/sh\necho "$GIT_TERMINAL_PROMPT $GIT_SSH_COMMAND"\n');
    chmodSync(probe, 0o755);
    try {
      expect(exec(probe, [], dir).trim()).toBe('0 ssh -o BatchMode=yes -o ConnectTimeout=20');
      execFileSync('git', ['-C', dir, 'init', '-q'], { stdio: 'ignore' });
      // The alias's shell inherits the environment the runner's git merged in.
      vi.stubEnv('GIT_SSH_COMMAND', undefined);
      vi.stubEnv('GIT_SSH', undefined);
      const [prompt, override, fallback] = git(dir, ['-c',
        'alias.envprobe=!printf "%s\\n" "$GIT_TERMINAL_PROMPT" "$GIT_SSH_COMMAND" "$GIT_SSH"', 'envprobe']).trimEnd().split('\n');
      expect(prompt).toBe('0');
      expect(override).toBe('');
      expect(fallback).toMatch(/baton-transport\/ssh$/);
      expect(() => accessSync(fallback, constants.X_OK)).not.toThrow();
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a wedged close fails the leg: closeTicket with a hanging git at its bound throws (round 2: the timeout becomes the leg’s failure)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-hang-'));
    execFileSync('git', ['-C', dir, 'init', '-q'], { stdio: 'ignore' });
    // The injected run ignores what the close asks for and runs a genuinely hanging git through
    // the real exec at a short bound: the kill and the throw are the production mechanism.
    const hang: typeof exec = (_cmd, _args, cwd) => exec('git', HANGING_GIT_ARGS, cwd, { timeoutMs: 150 });
    try {
      await expect(closeTicket({ checkout: dir, ticket: { id: 'docs:B-2', path: 'tickets/B-2.md' }, leg: 'review' }, { reached: 'reviewed', next: 'merge' }, hang))
        .rejects.toThrow(/hang|killed|SPAWN|ETIMEDOUT/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('S-BTN-372 a host raises the test gate’s bound, never lowers it (B-464)', () => {
  const env = (v?: string) => (v == null ? {} : { [RUN_TESTS_TIMEOUT_ENV]: v });
  it('no host value: the leg’s bound, from the leg', () => {
    expect(runTestsBound(env())).toEqual({ ms: RUN_TESTS_TIMEOUT_MS, source: 'leg' });
    expect(runTestsBound(env('  '))).toEqual({ ms: RUN_TESTS_TIMEOUT_MS, source: 'leg' });
  });
  it('a larger host value wins and is named as the host’s', () => {
    const b = runTestsBound(env('3600'));
    expect(b).toEqual({ ms: 3_600_000, source: 'host' });
    expect(boundWords(b)).toBe(`3600 s (the host's ${RUN_TESTS_TIMEOUT_ENV})`);
    expect(boundWords(runTestsBound(env()))).toBe(`1800 s (the leg's)`);
    expect(runTestsBound(env(String(RUN_TESTS_HOST_CEILING_MS / 1000)))).toEqual({ ms: RUN_TESTS_HOST_CEILING_MS, source: 'host' });
  });
  it('a value below the leg’s bound, past the ceiling, or not a whole number leaves the leg’s bound in force and says why', () => {
    for (const [v, why] of [
      ['60', 'never lower it'], ['0', 'not a positive whole number'], ['-5', 'not a positive whole number'],
      ['1h', 'not a positive whole number'], ['3600.5', 'not a positive whole number'], ['1e4', 'not a positive whole number'],
      [String(RUN_TESTS_HOST_CEILING_MS / 1000 + 1), 'past the ceiling'],
    ] as const) {
      const b = runTestsBound(env(v));
      expect(b.ms).toBe(RUN_TESTS_TIMEOUT_MS);
      expect(b.source).toBe('leg');
      expect(b.ignored).toContain(RUN_TESTS_TIMEOUT_ENV);
      expect(b.ignored).toContain(why);
      expect(b.ignored).toContain('the leg\'s bound of 1800 s stands');
    }
    // Equal to the leg's: nothing to raise, nothing to say.
    expect(runTestsBound(env('1800'))).toEqual({ ms: RUN_TESTS_TIMEOUT_MS, source: 'leg' });
  });
  it('a suite that outlives the leg’s bound but finishes within the host’s passes; the same run under the leg’s bound times out', () => {
    // Scaled down: a 1 s leg bound and a 3 s host bound, through the real execRaw the gate runs npm with.
    const leg = runTestsBound(env(), 1000);
    const host = runTestsBound(env('3'), 1000);
    expect(host).toEqual({ ms: 3000, source: 'host' });
    const suite = ['-c', 'sleep 1.5; echo green'];
    expect(() => execRaw('sh', suite, undefined, { timeoutMs: leg.ms })).toThrow(expect.objectContaining({ code: 'ETIMEDOUT' }));
    expect(execRaw('sh', suite, undefined, { timeoutMs: host.ms }).trim()).toBe('green');
  });
});

describe('the runner’s own git is bounded and non-interactive (B-94)', () => {
  it('names its bound (well under a beat) and environment', () => {
    expect(Number.isInteger(GIT_TIMEOUT_MS)).toBe(true);
    expect(GIT_TIMEOUT_MS).toBeGreaterThan(0);
    expect(GIT_TIMEOUT_MS).toBeLessThan(BEAT_MS);
    expect(GIT_NONINTERACTIVE_ENV).toMatchObject({ GIT_TERMINAL_PROMPT: '0' });
    expect(GIT_NONINTERACTIVE_ENV.GIT_SSH_COMMAND).toContain('BatchMode=yes');
    expect(GIT_NONINTERACTIVE_ENV.GIT_SSH_COMMAND).toContain('ConnectTimeout=');
  });

  it('does not run inherited askpass helpers when git needs a credential (S-BTN-41, B-280)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-askpass-'));
    const helper = join(dir, 'askpass');
    writeFileSync(helper, '#!/bin/sh\necho unexpected\n', { mode: 0o755 });
    try {
      vi.stubEnv('GIT_ASKPASS', helper);
      vi.stubEnv('SSH_ASKPASS', helper);
      expect(() => git(dir, ['-c', 'credential.helper=', 'credential', 'fill'], {
        input: 'protocol=https\nhost=example.invalid\n\n',
      })).toThrow(/terminal prompts disabled/);
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('preserves configured SSH transports and uses batch mode only for the default (S-BTN-41)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-ssh-transport-'));
    const tmpdirBefore = process.env.TMPDIR;
    const repo = join(dir, 'repo');
    const ssh = (file: string, expected: string) => writeFileSync(file,
      `#!/bin/sh\n${expected}\nexec git-upload-pack '${repo}'\n`, { mode: 0o755 });
    const transport = join(dir, 'configured-ssh');
    const remote = ['ls-remote', 'ssh://example.invalid/repo'];
    try {
      vi.stubEnv('HOME', dir);
      vi.stubEnv('PATH', `${dir}:${process.env.PATH}`);
      vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
      vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
      vi.stubEnv('GIT_SSH_COMMAND', undefined);
      vi.stubEnv('GIT_SSH', undefined);
      vi.stubEnv('GIT_SSH_VARIANT', undefined);
      git(null, ['init', '--bare', '-q', repo]);
      ssh(join(dir, 'ssh'), '[ "$1 $2 $3 $4" = "-o BatchMode=yes -o ConnectTimeout=20" ] || exit 1');
      expect(git(repo, remote)).toBe('');
      ssh(transport, '[ "$1" = configured ] || exit 1');
      writeFileSync(join(dir, 'ssh'), '#!/bin/sh\nexit 1\n');
      git(repo, ['config', 'core.sshCommand', `${transport} configured`]);
      expect(git(repo, remote)).toBe('');
      await expect(gitAsync(repo, remote, 5_000)).resolves.toBe('');
      ssh(join(dir, 'ssh'), '[ "$1 $2 $3 $4" = "-o BatchMode=yes -o ConnectTimeout=20" ] || exit 1');
      const clone = ['clone', '-q', remote[1]];
      expect(git(repo, [...clone, join(dir, 'sync-clone')])).toBe('');
      await expect(gitAsync(repo, [...clone, join(dir, 'async-clone')], 5_000)).resolves.toBe('');
      // Neither location can host a helper; the shipped executable still supplies BatchMode.
      const noStorage = join(dir, 'not-a-directory');
      writeFileSync(noStorage, '');
      vi.stubEnv('TMPDIR', noStorage);
      vi.stubEnv('HOME', noStorage);
      expect.soft(() => git(repo, [...clone, join(dir, 'no-temp-sync')])).not.toThrow();
      await expect.soft(gitAsync(repo, [...clone, join(dir, 'no-temp-async')], 5_000)).resolves.toBe('');
      vi.stubEnv('HOME', dir);
      vi.stubEnv('TMPDIR', tmpdirBefore);
      expect.soft(() => git(repo, ['--no-optional-locks', ...clone, join(dir, 'no-locks-clone')])).not.toThrow();
      writeFileSync(join(dir, 'ssh'), '#!/bin/sh\nexit 1\n');
      expect(git(repo, ['-c', `core.sshCommand=${transport} configured`, ...clone, join(dir, 'override-clone')])).toBe('');
      expect.soft(() => git(repo, ['clone', '-q', '-c', `core.sshCommand=${transport} configured`, remote[1], join(dir, 'clone-config')])).not.toThrow();

      const global = join(dir, 'global-config');
      const included = join(dir, 'included-config');
      const conditional = join(dir, 'conditional-clone');
      writeFileSync(included, `[core]\n\tsshCommand = ${transport} configured\n`);
      writeFileSync(global, `[includeIf "gitdir:${conditional}/.git"]\n\tpath = ${included}\n`);
      vi.stubEnv('GIT_CONFIG_GLOBAL', global);
      await expect.soft(gitAsync(repo, [...clone, conditional], 5_000)).resolves.toBe('');
      writeFileSync(global, readFileSync(included));
      expect(git(repo, [...clone, join(dir, 'global-clone')])).toBe('');
      expect(git(dir, remote)).toBe('');
      git(repo, ['config', 'core.sshCommand', 'false']);
      vi.stubEnv('GIT_SSH_COMMAND', `${transport} configured`);
      expect(git(repo, remote)).toBe('');
      vi.stubEnv('GIT_SSH_COMMAND', undefined);
      vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
      ssh(transport, '[ "$1" = example.invalid ] || exit 1');
      vi.stubEnv('GIT_SSH', transport);
      expect(git(dir, remote)).toBe('');
      vi.stubEnv('GIT_SSH', undefined);
      vi.stubEnv('HOME', join(dir, 'missing-home'));
      vi.stubEnv('TMPDIR', join(dir, 'missing-temp'));
      expect(git(repo, ['-c', `core.sshCommand=${transport}`, ...remote])).toBe('');
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('can run local Git when neither home nor temp storage is available (S-BTN-41)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-no-ssh-storage-'));
    try {
      vi.stubEnv('GIT_SSH_COMMAND', undefined);
      vi.stubEnv('GIT_SSH', undefined);
      vi.stubEnv('HOME', join(dir, 'missing-home'));
      vi.stubEnv('TMPDIR', join(dir, 'missing-temp'));
      expect(git(null, ['--version'])).toMatch(/^git version /);
      await expect(gitAsync(null, ['--version'], 5_000)).resolves.toMatch(/^git version /);
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the generated run-tests leg needs only the staged wrapper and no executable scratch (S-BTN-41)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-generated-ssh-'));
    const repo = join(dir, 'repo');
    const remote = join(dir, 'remote');
    const script = join(dir, 'run-tests.mjs');
    const deny = join(dir, 'deny-scratch-exec.mjs');
    const runtime = join(dir, 'runtime');
    const wrapper = join(runtime, 'legProcess.mjs');
    try {
      mkdirSync(runtime);
      await buildLegProcess(runtime);
      expect(readdirSync(runtime)).toEqual(['legProcess.mjs']);
      writeFileSync(script, await stubBytes(builtIn('create-pr')!, 'run-tests'));
      // Simulate noexec for executable helpers anywhere, including /tmp.
      writeFileSync(deny, `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const access = fs.accessSync;
fs.accessSync = (path, mode) => {
  if ((mode & fs.constants.X_OK) && /\\/ssh$/.test(String(path))) {
    throw Object.assign(new Error('scratch is noexec'), { code: 'EACCES' });
  }
  return access(path, mode);
};
syncBuiltinESMExports();
`);
      const env = { ...process.env, HOME: dir, TMPDIR: dir, PATH: `${dir}:${process.env.PATH}`,
        GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_SSH: undefined, GIT_SSH_COMMAND: undefined, GIT_SSH_VARIANT: undefined };
      const fixtureGit = (...args: string[]) => execFileSync('git', args, { env, encoding: 'utf8' });
      fixtureGit('init', '-q', repo);
      fixtureGit('init', '--bare', '-q', remote);
      fixtureGit('-C', repo, '-c', 'commit.gpgSign=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
        'commit', '-q', '--allow-empty', '-m', 'fixture marker');
      const marker = fixtureGit('-C', repo, 'rev-parse', 'HEAD').trim();
      fixtureGit('-C', repo, 'remote', 'add', 'origin', 'ssh://example.invalid/repo');
      const fakeSsh = (name: string, check: string) => writeFileSync(join(dir, name),
        `#!/bin/sh\n${check} || exit 1\nexec git-receive-pack "$BATON_FIXTURE_REMOTE"\n`, { mode: 0o755 });
      fakeSsh('ssh', '[ "$1 $2 $3 $4" = "-o BatchMode=yes -o ConnectTimeout=20" ]');
      const close = (branch: string, extraEnv: NodeJS.ProcessEnv = {}) => {
        const out = execFileSync(process.execPath, ['--import', deny, wrapper, 'close', script], {
          cwd: repo, env: { ...env, ...extraEnv, BATON_FIXTURE_REMOTE: remote }, encoding: 'utf8', timeout: 10_000,
          input: `${JSON.stringify([{ checkout: repo, ticket: { id: 'B-388' }, leg: 'run-tests' },
            { reached: 'pr-open', next: 'review', tests: 'green', branch, tested: marker, marker }])}\n`,
        });
        expect(JSON.parse(out.trim().split('\n').at(-1)!)).toMatchObject({ ok: true, result: marker });
        expect(fixtureGit('-C', remote, 'rev-parse', `refs/heads/${branch}`).trim()).toBe(marker);
      };
      close('batch');
      close('batch-without-tmpdir', { TMPDIR: join(dir, 'missing-temp') });
      fakeSsh('ssh', 'false');
      fakeSsh('system-ssh', '[ "$1" = system ]');
      const system = join(dir, 'system config');
      writeFileSync(system, '[include]\n\tpath = system-included\n');
      writeFileSync(join(dir, 'system-included'), '[core]\n\tsshCommand = system-ssh system\n');
      const systemEnv = { GIT_CONFIG_SYSTEM: system, GIT_CONFIG_NOSYSTEM: undefined };
      close('system', systemEnv);
      // The top-level file plus ten include edges is valid in Git. Its relative
      // includes must retain both their base directory and their depth budget.
      for (let i = 0; i < 10; i++) {
        writeFileSync(i === 0 ? system : join(dir, `system-${i}`), `[include]\n\tpath = system-${i + 1}\n`);
      }
      writeFileSync(join(dir, 'system-10'), '[core]\n\tsshCommand = system-ssh system\n');
      execFileSync('git', ['-C', repo, 'push', '-q', 'origin', `${marker}:refs/heads/direct-system-limit`], {
        env: { ...env, ...systemEnv, BATON_FIXTURE_REMOTE: remote }, timeout: 10_000,
      });
      close('system-at-include-limit', systemEnv);
      fakeSsh('configured-ssh', '[ "$1" = configured ]');
      fixtureGit('-C', repo, 'config', 'core.sshCommand', 'configured-ssh configured');
      close('configured', systemEnv);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the real git kills a hanging git at its bound (review round 1: the production seam)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-hang-'));
    execFileSync('git', ['-C', dir, 'init', '-q'], { stdio: 'ignore' });
    const started = Date.now();
    let killed = false;
    try {
      git(dir, HANGING_GIT_ARGS, { timeoutMs: 150 });
    } catch (e) {
      killed = (e as NodeJS.ErrnoException).code === 'ETIMEDOUT' || (e as { killed?: boolean }).killed === true || String(e).includes('SPAWN');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(killed).toBe(true);
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

describe('the runner’s last line (B-94)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'baton-lastline-'));
  const stateFile = join(dir, 'state.json');
  const runner = (over: { log?: (l: string) => void } = {}) => {
    // A minimal API: the runner never calls it in these tests.
    const api = { setSecret: () => {}, heartbeat: async () => { throw new Error('not used'); } } as unknown as BatonApi;
    return new Runner({
      api, home: dir, repository: 'docs', hostname: 'vm-a', harness: 'opencode', session: 'last',
      courses: [{ course: 'create-pr', version: 1 }], stateFile, log: over.log,
    });
  };
  afterEach(() => {
    rmSync(stateFile, { force: true });
    rmSync(`${stateFile}.spool.jsonl`, { force: true });
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('says no claim and no step before anything happens, the last beat never', () => {
    const r = runner();
    expect(r.lastLine('stopping on SIGTERM')).toBe('stopping on SIGTERM: no claim, no step in flight, last beat never');
  });

  it('names the claim and the last beat from the state file', () => {
    const state = new StateFile(stateFile);
    state.set({ claim: { id: 77, ticket_id: 'docs:B-1', nonce: 'n' }, last_ok: Date.parse('2026-10-21T17:28:00Z') });
    const r = runner();
    const line = r.lastLine('exiting');
    expect(line).toContain('claim 77 on docs:B-1');
    expect(line).toContain('last beat 2026-10-21T17:28:00.000Z');
    expect(line).toContain('no step in flight');
  });

  it('installs its fatal hooks once, not once per runner (they are process-wide)', () => {
    // The guard is process-wide: a second runner does not stack another pair of handlers on
    // the process (which would both log and both exit on the same failure).
    const g = globalThis as { __batonFatalHooks?: boolean };
    const was = g.__batonFatalHooks;
    delete g.__batonFatalHooks;
    const before = {
      uncaught: new Set(process.listeners('uncaughtException')),
      rejection: new Set(process.listeners('unhandledRejection')),
    };
    // `process.listeners`'s overloads take one event name each; this helper takes either.
    const listenersOf = (event: string): unknown[] => (process.listeners as unknown as (e: string) => unknown[])(event);
    const addedFor = (event: string, before: Set<unknown>) => listenersOf(event).filter((l) => !before.has(l));
    const added: { uncaught: unknown[]; rejection: unknown[] } = { uncaught: [], rejection: [] };
    try {
      for (let i = 0; i < 3; i++) (runner() as unknown as { ensureFatalHooks: () => void }).ensureFatalHooks();
      added.uncaught = addedFor('uncaughtException', before.uncaught);
      added.rejection = addedFor('unhandledRejection', before.rejection);
      expect(added.uncaught).toHaveLength(1);
      expect(added.rejection).toHaveLength(1);
      expect(g.__batonFatalHooks).toBe(true);
    } finally {
      // Leave the process as this test found it: the handlers are exercised by tests elsewhere
      // and the guard is global, so restore both.
      for (const l of added.uncaught) process.off('uncaughtException', l as (e: unknown) => void);
      for (const l of added.rejection) process.off('unhandledRejection', l as (e: unknown) => void);
      if (was) g.__batonFatalHooks = true;
      else delete g.__batonFatalHooks;
    }
  });
});

describe('the shutdown hooks’ lines (B-94)', () => {
  it('stopLine names the signal; a runner not yet built still leaves a line', () => {
    expect(stopLine(null, 'SIGTERM')).toBe('the runner stopped on SIGTERM before its first claim');
    expect(stopLine({ lastLine: (why: string) => `${why}: no claim, no step in flight, last beat never` }, 'SIGTERM'))
      .toBe('stopping on SIGTERM: no claim, no step in flight, last beat never');
  });

  it('exitHook writes its line with the exit code and the last state, on SIGTERM', () => {
    const lines: string[] = [];
    const hook = exitHook({ lastLine: (why: string) => `${why}: claim 9 on docs:B-2, step review, last beat 2026-10-21T17:28:00.000Z` }, (l) => lines.push(l));
    hook(143);
    expect(lines).toEqual(['baton: the runner is exiting, code 143 (exiting: claim 9 on docs:B-2, step review, last beat 2026-10-21T17:28:00.000Z)']);
    hook(undefined);
    expect(lines[1]).toContain('code ?');
  });
});
