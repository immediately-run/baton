// The cloud script delegates the runner preflight and keeps only launch-specific guards; what it
// adds is one bounded run (B-716).
import { describe, it, expect } from 'vitest';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { namesASecret, SECRET_NAME_EXACT, SECRET_NAME_SUFFIXES } from '../../src/runner/mask';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'cloud-runner.sh');
const CACHE = (home: string) => join(home, '.cache', 'immediately-run', 'baton', 'cloud-runner');

/** An isolated HOME, a stub for the CLI and a clean clone of a local bare `docs` origin. */
function world(overrides: { node?: string; originName?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'baton-cloud-'));
  const home = join(dir, 'home');
  const bin = join(dir, 'bin');
  mkdirSync(home);
  mkdirSync(bin);
  const stub = (name: string, body: string) => {
    const file = join(bin, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  };
  // The script's own one-liners run in the real node; only the CLI is stubbed.
  stub('node', `[ "$1" = -e ] && exec "${process.execPath}" "$@"
` + (overrides.node ?? `[ "$2" = doctor ] || exit 99
printf 'pass doctor'; printf ' %s' "\${@}"; printf '\n'
[ -z "\${DOCTOR_CONFIG_COPY:-}" ] || while [ $# -gt 0 ]; do [ "$1" = --config ] && cp "$2" "$DOCTOR_CONFIG_COPY"; shift; done
exit "\${DOCTOR_STATUS:-0}"`));
  // `setsid` is supplied by util-linux in the Linux cloud container, but macOS has no native
  // command. Keep Linux exercising the real detach operation; on other development hosts a
  // transparent test shim preserves argv/process lifetime so the rest of the launch contract is
  // still tested without weakening cloud-runner.sh's production preflight.
  if (spawnSync('sh', ['-c', 'command -v setsid >/dev/null 2>&1']).status !== 0) stub('setsid', 'exec "$@"');
  // The origin every GitHub-shaped check reads: a bare `docs.git`, seeded with one commit, and
  // a clean clone of it as the runner's home checkout.
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  const origin = join(dir, `${overrides.originName ?? 'docs'}.git`);
  execFileSync('git', ['init', '-q', '-b', 'main', '--bare', origin], { stdio: 'ignore' });
  const seed = join(dir, 'seed');
  execFileSync('git', ['init', '-q', '-b', 'main', seed], { stdio: 'ignore' });
  writeFileSync(join(seed, 'README.md'), '# docs\n');
  git(seed, 'add', '.');
  git(seed, '-c', 'user.email=cloud@test', '-c', 'user.name=cloud test', 'commit', '-qm', 'seed');
  git(seed, 'push', '-q', origin, 'HEAD:main');
  const checkout = join(home, 'checkout');
  execFileSync('git', ['clone', '-q', origin, checkout], { stdio: 'ignore' });
  git(checkout, 'config', 'user.email', 'cloud@test');
  git(checkout, 'config', 'user.name', 'cloud test');
  return { dir, home, bin, checkout, origin, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** The script as the cloud session would run it, with each external command either stubbed (in
 *  `w.bin`, first on PATH) or real (git, node, setsid — this process's PATH). `env` replaces the
 *  defaults; a value of `undefined` unsets the name. */
function run(w: ReturnType<typeof world>, args: string[], env: Record<string, string | undefined> = {}, timeoutMs = 120_000) {
  const base: Record<string, string> = {
    PATH: `${w.bin}:${process.env.PATH}`,
    HOME: w.home,
    BATON_KEY: 'test-key-material',
    BATON_HOSTNAME: 'cloud-one',
    CLAUDE_CODE_SESSION_ID: 'ses_cloud1',
  };
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) delete base[name];
    else base[name] = value;
  }
  return spawnSync('bash', [SCRIPT, '--home', w.checkout, ...args], { cwd: w.dir, encoding: 'utf8', env: base, timeout: timeoutMs });
}

describe('the cloud runner script (B-115)', () => {
  it('ships in the package: package.json files and check-package both carry the script and the skill', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    for (const shipped of ['scripts/cloud-runner.sh', 'skills/baton-cloud-runner/SKILL.md']) {
      expect(pkg.files, `package.json files must carry ${shipped}`).toContain(shipped);
      expect(existsSync(join(ROOT, shipped)), `${shipped} must exist`).toBe(true);
    }
    const checkPackage = readFileSync(join(ROOT, 'scripts', 'check-package.mjs'), 'utf8');
    expect(checkPackage).toContain("'scripts/cloud-runner.sh'");
    expect(checkPackage).toContain("'skills/baton-cloud-runner/SKILL.md'");
  });

  it('--check delegates to doctor and prints the configured launch', () => {
    const w = world();
    try {
      const out = run(w, ['--check'], { GH_TOKEN: 'gh-test-token' });
      expect(out.status).toBe(0);
      expect(out.stderr).toBe('');
      expect(out.stdout).toMatch(/doctor --role runner --harness claude-code/);
      const would = out.stdout.split('\n').find((l) => l.includes('would run:'));
      expect(would).toContain('--harness claude-code');
      expect(would).toContain('--hostname cloud-one');
      expect(would).toContain('--session ses_cloud1');
      expect(would).toMatch(/--capabilities create-pr$/);
      // Only what was checked is declared: the grant's default (agent-venue, and the role's
      // other three) is never named, not even in the notes.
      expect(out.stdout).not.toMatch(/agent-venue|authentication|drivable-browser|llm-call/);
      // --check runs nothing and writes nothing: no pid, no log, no cache directory.
      expect(existsSync(CACHE(w.home))).toBe(false);
    } finally {
      w.cleanup();
    }
  });

  it('every failing check exits non-zero naming itself', () => {
    const cases: { name: string; make: () => ReturnType<typeof world>; env: Record<string, string | undefined>; args?: string[]; names: RegExp }[] = [
      { name: 'doctor failed', make: () => world(), env: { DOCTOR_STATUS: '1' }, names: /runner preflight failed/ },
      { name: 'no credential', make: () => world(), env: { BATON_KEY: undefined }, names: /BATON_KEY_FILE, BATON_KEY and BATON_TOKEN are all unset/ },
      { name: 'an idle limit past a day', make: () => world(), env: {}, args: ['--check', '--exit-when-idle-s', '86401'], names: /--exit-when-idle-s: an integer from 0 to 86400/ },
      { name: 'an end time with no zone', make: () => world(), env: {}, args: ['--check', '--until', '2099-01-01T00:00:00'], names: /--until: an ISO timestamp with a time zone/ },
      { name: 'an end time that has passed', make: () => world(), env: {}, args: ['--check', '--until', '2020-01-01T00:00:00Z'], names: /--until: .* still ahead/ },
      { name: 'legs that are not names', make: () => world(), env: {}, args: ['--check', '--legs', 'run-tests,'], names: /--legs: 1 to 50 comma-separated leg names/ },
      { name: 'a leg name baton run refuses', make: () => world(), env: {}, args: ['--check', '--legs', 'a'.repeat(41)], names: /--legs: 1 to 50 comma-separated leg names/ },
      { name: 'no BATON_HOSTNAME', make: () => world(), env: { BATON_HOSTNAME: undefined }, names: /BATON_HOSTNAME is not set/ },
      { name: 'no CLAUDE_CODE_SESSION_ID', make: () => world(), env: { CLAUDE_CODE_SESSION_ID: undefined }, names: /CLAUDE_CODE_SESSION_ID is not set/ },
      { name: 'a session id a session_name may not be', make: () => world(), env: { CLAUDE_CODE_SESSION_ID: 'bad id!' }, names: /CLAUDE_CODE_SESSION_ID is not a session_name/ },
      { name: 'a leg session never claims', make: () => world(), env: { BATON_PARENT: '22' }, names: /BATON_PARENT/ },
      { name: 'the home is not a git checkout', make: () => world(), env: {}, args: ['--check', '--home', 'W_BIN'], names: /is not a git checkout/ },
      { name: 'BATON_REPOSITORY names another repository', make: () => world(), env: { BATON_REPOSITORY: 'baton' }, names: /BATON_REPOSITORY names baton/ },
    ];
    for (const c of cases) {
      const w = c.make();
      try {
        const args = (c.args ?? ['--check']).map((a) => (a === 'W_BIN' ? w.bin : a));
        const out = run(w, args, c.env);
        expect(out.status, c.name).not.toBe(0);
        expect(out.stderr, c.name).toMatch(c.names);
      } finally {
        w.cleanup();
      }
    }
  }, 120_000);

  it('still refuses a dirty checkout', () => {
    const dirty = world();
    try {
      writeFileSync(join(dirty.checkout, 'scratch.txt'), 'uncommitted\n');
      const dirtyOut = run(dirty, ['--check']);
      expect(dirtyOut.status).not.toBe(0);
      expect(dirtyOut.stderr).toMatch(/home: .* has uncommitted changes/);

    } finally {
      dirty.cleanup();
    }
  });

  it('starts the runner detached: pid and log under the cache, the leg environment scrubbed, the credentials kept', () => {
    const args = join(tmpdir(), `baton-cloud-args-${process.pid}`);
    const envFile = join(tmpdir(), `baton-cloud-env-${process.pid}`);
    const w = world({
      // A stand-in runner: doctor answers 0; the
      // launch records argv and environment, then stays alive as the real runner would.
      node: `[ "$2" = doctor ] && exit 0
printf '%s\\n' "$@" >"${args}"
env | sort >"${envFile}"
exec sleep 600`,
    });
    try {
      const out = run(w, [], {
        GH_TOKEN: 'gh-test-token',
        // What a shell launched from a leg would carry down: the start scrubs it (start-runner's
        // precedent), while the forge credential and the identity stay (R-BTN-144).
        BATON_COURSE: 'create-pr', BATON_LEG: 'T-9.implement.1', BATON_INSTRUCTIONS: '/tmp/leg.md',
        BATON_TICKET_FILE: 'tickets/T-9.mdx', BATON_ANSWER: 'done',
      });
      expect(out.stderr).toBe('');
      expect(out.status).toBe(0);
      const pidfile = join(CACHE(w.home), 'runner.pid');
      expect(existsSync(pidfile)).toBe(true);
      expect(existsSync(join(CACHE(w.home), 'runner.log'))).toBe(true);
      const pid = Number(readFileSync(pidfile, 'utf8').trim());
      expect(Number.isInteger(pid)).toBe(true);
      expect(pid).toBeGreaterThan(1);
      // Detached: the script has returned, the runner lives on (and dies with the test's kill).
      expect(() => process.kill(pid, 0)).not.toThrow();
      const argv = readFileSync(args, 'utf8');
      expect(argv).toContain('run');
      expect(argv).toContain('--harness');
      expect(argv).toContain('claude-code');
      expect(argv).toContain('--home');
      expect(argv).toContain(w.checkout);
      expect(argv).toContain('--hostname');
      expect(argv).toContain('cloud-one');
      expect(argv).toContain('--session');
      expect(argv).toContain('ses_cloud1');
      expect(argv).toContain('--capabilities');
      expect(argv.split('\n')).toContain('create-pr');
      const childEnv = readFileSync(envFile, 'utf8').split('\n');
      expect(childEnv).toContain('BATON_KEY=test-key-material');
      expect(childEnv).toContain('BATON_HOSTNAME=cloud-one');
      expect(childEnv).toContain('GH_TOKEN=gh-test-token');
      for (const scrubbed of ['BATON_COURSE', 'BATON_LEG', 'BATON_INSTRUCTIONS', 'BATON_TICKET_FILE', 'BATON_ANSWER', 'BATON_PARENT']) {
        expect(childEnv.find((l) => l.startsWith(`${scrubbed}=`)), `${scrubbed} must not reach the runner`).toBeUndefined();
      }
      process.kill(pid, 'SIGTERM');
    } finally {
      rmSync(args, { force: true });
      rmSync(envFile, { force: true });
      w.cleanup();
    }
  });

  it('refuses to start over a live runner and takes over a stale pid file', async () => {
    const w = world();
    const pidfile = join(CACHE(w.home), 'runner.pid');
    let holder: ReturnType<typeof spawn> | null = null;
    try {
      mkdirSync(CACHE(w.home), { recursive: true });
      holder = spawn('sleep', ['60'], { stdio: 'ignore' });
      writeFileSync(pidfile, `${holder.pid}\n`);
      const live = run(w, ['--check']);
      expect(live.status).not.toBe(0);
      expect(live.stderr).toMatch(new RegExp(`a cloud runner is already running \\(pid ${holder.pid}`));

      // Wait for the kill to be reaped: an unreaped child keeps answering kill -0, and the
      // script would keep seeing a live runner (rightly — an undead pid is not stale).
      const reaped = new Promise<void>((resolve) => holder!.once('exit', resolve));
      process.kill(holder.pid as number, 'SIGTERM');
      await reaped;
      holder = null;
      const stale = run(w, ['--check']);
      expect(stale.status).toBe(0);
      expect(stale.stdout).toMatch(/replacing a stale pid file/);
    } finally {
      try { if (holder != null) process.kill(holder.pid as number, 'SIGTERM'); } catch { /* already gone */ }
      w.cleanup();
    }
  }, 60_000);

  /** One real start with a stand-in runner that records its argv and exits as told. */
  function launch(args: string[], env: Record<string, string | undefined> = {}, prepare: (w: ReturnType<typeof world>) => void = () => {}) {
    const w = world({ node: `[ "$2" = doctor ] && exit 0
shift; printf '%s\\n' "$@" >"$HOME/argv"
exec sleep 600` });
    try {
      prepare(w);
      const out = run(w, args, env);
      const pid = Number(readFileSync(join(CACHE(w.home), 'runner.pid'), 'utf8'));
      process.kill(pid, 'SIGTERM');
      const argv = readFileSync(join(w.home, 'argv'), 'utf8').trim().split('\n');
      const flag = (name: string) => argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined;
      const own = join(CACHE(w.home), 'runner.json');
      return { out, flag, own, home: w.home, written: existsSync(own) ? readFileSync(own, 'utf8') : null,
        host: existsSync(join(w.home, '.config/baton/runner.json')) ? readFileSync(join(w.home, '.config/baton/runner.json'), 'utf8') : null };
    } finally { w.cleanup(); }
  }

  it('S-BTN-475: with only BATON_TOKEN it starts, says it may be a placeholder and never prints it', () => {
    const { out } = launch([], { BATON_KEY: undefined, BATON_TOKEN: 'proxied-token-value' });
    expect(out.status).toBe(0);
    expect(out.stdout).toMatch(/credential: +BATON_TOKEN \(it may be a placeholder/);
    expect(out.stdout + out.stderr).not.toContain('proxied-token-value');
  });

  it('S-BTN-475: the launch is one bounded run-tests run by default', () => {
    const before = Date.now();
    const { flag } = launch([]);
    expect(flag('--legs')).toBe('run-tests');
    expect(flag('--exit-when-idle-s')).toBe('300');
    expect(flag('--capabilities')).toBe('create-pr');
    const ahead = Date.parse(flag('--until')!) - 4 * 3600_000;
    expect(ahead).toBeGreaterThanOrEqual(before);
    expect(ahead).toBeLessThanOrEqual(Date.now());
  });

  it('S-BTN-475: given values are passed on, and a leg that may start an agent brings the whole grant into the preflight', () => {
    const args = ['--legs', 'run-tests,reconcile', '--exit-when-idle-s', '0', '--until', '2099-01-01T00:00:00+02:00'];
    const { flag } = launch(args);
    expect(flag('--legs')).toBe('run-tests,reconcile');
    expect(flag('--exit-when-idle-s')).toBe('0');
    expect(flag('--until')).toBe('2099-01-01T00:00:00+02:00');
    expect(flag('--capabilities')).toBeUndefined();
    const w = world();
    try {
      const doctor = (extra: string[]) => run(w, ['--check', ...extra]).stdout.split('\n').find((l) => l.startsWith('pass doctor'));
      expect(doctor(args)).not.toContain('--capabilities');
      expect(doctor([])).toMatch(/--capabilities create-pr$/);
    } finally { w.cleanup(); }
  });

  it('S-BTN-475: its own runner.json names every secret-shaped variable and holds no value', () => {
    const secrets = Object.fromEntries([...SECRET_NAME_SUFFIXES.map((suffix) => `CLOUD${suffix}`), SECRET_NAME_EXACT, 'BATON_TOKEN']
      .map((name) => [name, `value-of-${name.toLowerCase()}`]));
    const plain = { CLOUD_KEY_FILE: '/nowhere', CLOUDTOKEN: 'plain-value', cloud_key: 'plain-value', EMPTY_TOKEN: '' };
    expect(Object.keys(secrets).every(namesASecret)).toBe(true);
    const { out, flag, own, written } = launch([], { ...secrets, ...plain });
    expect(flag('--config')).toBe(own);
    const config = JSON.parse(written!);
    expect(Object.keys(config)).toEqual(['mask_env']);
    // This process's own secret-shaped variables are not in the script's environment (`run`).
    expect(config.mask_env).toEqual([...Object.keys(secrets), 'BATON_KEY'].sort());
    for (const value of [...Object.values(secrets), 'test-key-material']) {
      expect(written).not.toContain(value);
      expect(out.stdout + out.stderr).not.toContain(value);
    }
  });

  it('S-BTN-475: a runner.json the host has is used as it stands, and --check leaves none behind', () => {
    const host = '{"mask_env":["BATON_KEY"],  "executor":"builtin"}';
    const started = launch([], { CLOUD_KEY: 'a-secret-value' }, (w) => {
      mkdirSync(join(w.home, '.config', 'baton'), { recursive: true });
      writeFileSync(join(w.home, '.config', 'baton', 'runner.json'), host);
    });
    expect(started.flag('--config')).toBe(join(started.home, '.config/baton/runner.json'));
    expect(started.host).toBe(host);
    expect(started.written).toBeNull();

    const w = world();
    try {
      const copy = join(w.dir, 'checked.json');
      const named = join(w.dir, 'named.json');
      expect(run(w, ['--check'], { DOCTOR_CONFIG_COPY: copy, TMPDIR: w.dir }).status).toBe(0);
      expect(JSON.parse(readFileSync(copy, 'utf8'))).toEqual({ mask_env: ['BATON_KEY'] });
      expect(existsSync(CACHE(w.home))).toBe(false);
      expect(readdirSync(w.dir).filter((f) => f.startsWith('tmp.'))).toEqual([]);
      // BATON_CONFIG names the host's file, there or not: the doctor says when it is missing.
      const would = run(w, ['--check'], { BATON_CONFIG: named }).stdout;
      expect(would).toContain(`--config ${named}`);
      expect(existsSync(named)).toBe(false);
    } finally { w.cleanup(); }
  });

  it('S-BTN-475: relative paths name the same files for the preflight and for the run, which starts in the checkout', () => {
    const w = world({ node: `[ "$2" = doctor ] && exit 0
shift; { pwd; printf '%s\\n' "$@" "key=$BATON_KEY_FILE"; } >"$HOME/argv"
exec sleep 600` });
    try {
      const out = spawnSync('bash', [SCRIPT, '--home', 'checkout'], { cwd: w.home, encoding: 'utf8', timeout: 120_000, env: {
        PATH: `${w.bin}:${process.env.PATH}`, HOME: w.home, BATON_HOSTNAME: 'cloud-one', CLAUDE_CODE_SESSION_ID: 'ses_cloud1',
        BATON_KEY: 'unused-key-material', BATON_KEY_FILE: 'keys/runner', BATON_CONFIG: 'host.json' } });
      expect(out.status, out.stderr).toBe(0);
      process.kill(Number(readFileSync(join(CACHE(w.home), 'runner.pid'), 'utf8')), 'SIGTERM');
      const argv = readFileSync(join(w.home, 'argv'), 'utf8').trim().split('\n');
      expect(argv[argv.indexOf('--home') + 1]).toBe(w.checkout);
      expect(argv[argv.indexOf('--config') + 1]).toBe(join(w.home, 'host.json'));
      expect(argv.at(-1)).toBe(`key=${join(w.home, 'keys/runner')}`);
      expect(argv[0]).toMatch(/\/checkout$/);
    } finally { w.cleanup(); }
  });

  it('S-BTN-475: preflight and launch use clean Git and Node settings and a 3600 s test bound', () => {
    const w = world({ node: `{
  env | sort | grep -E '^(GIT_CONFIG_(COUNT|KEY_[0-9]+|VALUE_[0-9]+)|NODE_OPTIONS|NODE_USE_ENV_PROXY|HTTPS_PROXY|BATON_RUN_TESTS_TIMEOUT_S)=' || :
  git config --global --list
} >"$HOME/$2-settings"` });
    try {
      const original = join(w.home, '.gitconfig');
      const contents = '[user]\n\tname = Cloud Test\n\temail = cloud@test\n[commit]\n\tgpgsign = true\n[credential]\n\thelper = test-helper\n';
      writeFileSync(original, contents);
      const out = run(w, [], {
        GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'url.https://github.com/.insteadOf', GIT_CONFIG_VALUE_0: 'ssh://fake/',
        GIT_CONFIG_KEY_2: 'user.name', GIT_CONFIG_VALUE_2: 'not the global name',
        NODE_OPTIONS: '--no-deprecation', NODE_USE_ENV_PROXY: '1', HTTPS_PROXY: 'http://proxy.test:8080',
      });
      expect(out.status, out.stderr).toBe(0);
      const expected = [
        'BATON_RUN_TESTS_TIMEOUT_S=3600', 'HTTPS_PROXY=http://proxy.test:8080',
        'NODE_OPTIONS=--no-deprecation --disable-warning=UNDICI-EHPA', 'NODE_USE_ENV_PROXY=1',
        'user.name=Cloud Test', 'user.email=cloud@test', '',
      ].join('\n');
      for (const phase of ['doctor', 'run']) expect(readFileSync(join(w.home, `${phase}-settings`), 'utf8')).toBe(expected);
      expect(existsSync(join(CACHE(w.home), 'gitconfig'))).toBe(true);
      expect(readFileSync(original, 'utf8')).toBe(contents);
    } finally { w.cleanup(); }
  });

  it('S-BTN-475: combines both global Git files in order without copying checkout identity', () => {
    const w = world({ node: 'git config --global --list >"$HOME/checked-gitconfig"' });
    try {
      const xdg = join(w.dir, 'xdg');
      mkdirSync(join(xdg, 'git'), { recursive: true });
      writeFileSync(join(xdg, 'git/config'), '[user]\nname = XDG name\nemail = xdg@test\n');
      writeFileSync(join(w.home, '.gitconfig'), '[user]\nname = Home name\n[commit]\ngpgsign = true\n');
      const out = run(w, ['--check'], { XDG_CONFIG_HOME: xdg });
      expect(out.status, out.stderr).toBe(0);
      expect(readFileSync(join(w.home, 'checked-gitconfig'), 'utf8')).toBe('user.name=Home name\nuser.email=xdg@test\n');
    } finally { w.cleanup(); }
  });

  it('S-BTN-475: resolves conditional includes in --home from an explicit global config', () => {
    const w = world({ node: 'git config --global --list >"$HOME/checked-gitconfig"' });
    try {
      writeFileSync(join(w.home, '.gitconfig'), '[user]\nname = Default name\n');
      writeFileSync(join(w.dir, 'custom.gitconfig'), '[includeIf "gitdir:~/checkout/.git"]\npath = identity.gitconfig\n');
      writeFileSync(join(w.dir, 'identity.gitconfig'), '[user]\nemail = included@test\n');
      // The launcher starts in w.dir, not in w.checkout; relative overrides start there too.
      const out = run(w, ['--check'], { GIT_CONFIG_GLOBAL: 'custom.gitconfig' });
      expect(out.status, out.stderr).toBe(0);
      expect(readFileSync(join(w.home, 'checked-gitconfig'), 'utf8')).toBe('user.email=included@test\n');
    } finally { w.cleanup(); }
  });

  it('S-BTN-475: keeps a host test bound and leaves no files even if TMPDIR is the checkout', () => {
    const w = world({ node: '[ "$2" = doctor ] && [ "$BATON_RUN_TESTS_TIMEOUT_S" = 5400 ] && [ -f "$GIT_CONFIG_GLOBAL" ]' });
    try {
      const before = readdirSync(w.dir, { recursive: true }).sort();
      const out = run(w, ['--check'], { TMPDIR: w.checkout, BATON_RUN_TESTS_TIMEOUT_S: '5400' });
      expect(out.status, out.stderr).toBe(0);
      expect(out.stdout).toContain('BATON_RUN_TESTS_TIMEOUT_S=5400');
      expect(out.stdout).toContain('--disable-warning=UNDICI-EHPA');
      expect(out.stdout).toContain('GIT_CONFIG_COUNT');
      expect(out.stdout).toContain(join(CACHE(w.home), 'gitconfig'));
      expect(readdirSync(w.dir, { recursive: true }).sort()).toEqual(before);
    } finally { w.cleanup(); }
  });

  it('a run that is over within the first second is an end, and a failure is still a death', () => {
    const quick = (code: number) => {
      const w = world({ node: `[ "$2" = doctor ] && exit 0
echo "the last line"; exit ${code}` });
      try {
        const out = run(w, []);
        expect(existsSync(join(CACHE(w.home), 'runner.pid'))).toBe(false);
        return out;
      } finally { w.cleanup(); }
    };
    const ended = quick(0);
    expect(ended.status).toBe(0);
    expect(ended.stdout).toMatch(/the runner has already finished/);
    const died = quick(3);
    expect(died.status).toBe(2);
    expect(died.stderr).toMatch(/the last line[\s\S]*the runner died at once/);
  });
});
