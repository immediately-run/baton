// S-BTN-426 the CLI's old names (BATON_SPEC §15, §11.3 R-BTN-127, B-358): the arena cut gave
// the CLI three words — `--arena <id>`, `--checkout <path>`, `--profile <name>` — and retired the
// names they replace. Old names are refused, never read. Must hold: `--home`, `--repo`,
// `--repository`, `--repositories`, BATON_HOME, BATON_REPOSITORY, `baton home`, `baton repo`, `admin repos` and
// `owner repo` each exit 2 before any request, naming their replacement (`--arena`, `--checkout`
// or `--profile`; BATON_ARENA or BATON_CHECKOUT; `profile`, `arena` and `arenas`); a
// `~/.config/baton/homes.json` beside no `~/.config/baton/profiles.json` exits 2 naming
// `profile import-homes`, which writes the profiles with each home's `repository` as its `arena`
// (its checkout and the default kept) and refuses over an existing profiles.json.
// The CLI runs as a child process, so each exit code is the real one, with a stand-in fetch
// preloaded that records every request it would make. The arena in force itself is S-BTN-225's.
// Node only: it runs the CLI, ssh-keygen and git.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const CLI = join(import.meta.dirname, '../../cli/baton.mjs');
const ORIGIN = 'https://baton.fieldhouse.example';
/** The leg variables a CLI call must not inherit (this suite may run inside a leg session), and
 *  the old names, which a test sets only where it means to. */
const LEG_ENV = ['BATON_ARENA', 'BATON_CHECKOUT', 'BATON_HOME', 'BATON_REPOSITORY', 'BATON_URL', 'BATON_KEY_FILE', 'BATON_TOKEN', 'BATON_KEY', 'BATON_PARENT', 'BATON_SOCKET'];

let dir: string;
let cfg: string;
let key: string;
let requests: string;
let standIn: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'baton-s426-'));
  cfg = mkdtempSync(join(tmpdir(), 'baton-s426-cfg-'));
  key = join(dir, 'the.key');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key], { stdio: 'ignore' });
  // The stand-in fetch: every request the CLI makes is a line in `requests`, answered `{}`.
  requests = join(dir, 'requests.log');
  standIn = join(dir, 'stand-in-fetch.mjs');
  writeFileSync(standIn, `import { appendFileSync } from 'node:fs';
globalThis.fetch = async (url, init) => {
  appendFileSync(process.env.STAND_IN_FETCH_LOG, \`\${init?.method ?? 'GET'} \${url instanceof Request ? url.url : url}\\n\`);
  return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
};
`);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(cfg, { recursive: true, force: true });
});

/** `baton …` as a child process: its own config directory, a cwd that is no checkout, no leg
 *  variables beyond `env`, and the stand-in fetch preloaded. */
function baton(argv: string[], env: Record<string, string> = {}) {
  const base: Record<string, string | undefined> = { ...process.env };
  for (const n of LEG_ENV) delete base[n];
  const out = spawnSync(process.execPath, ['--import', pathToFileURL(standIn).href, CLI, ...argv], {
    encoding: 'utf8', cwd: dir, env: { ...base, XDG_CONFIG_HOME: cfg, STAND_IN_FETCH_LOG: requests, NODE_NO_WARNINGS: '1', ...env },
  });
  const sent = existsSync(requests) ? readFileSync(requests, 'utf8').split('\n').filter(Boolean) : [];
  rmSync(requests, { force: true });
  return { status: out.status, stdout: out.stdout, stderr: out.stderr, requests: sent };
}

const configFile = (name: string) => join(cfg, 'baton', name);
function writeConfig(name: string, json: unknown): string {
  mkdirSync(join(cfg, 'baton'), { recursive: true });
  writeFileSync(configFile(name), JSON.stringify(json));
  return configFile(name);
}

describe('S-BTN-426 the CLI\'s old names (R-BTN-127)', () => {
  it('the stand-in fetch records the request a command with the new names makes', () => {
    // The control: the same commands the refusals below take, with the new names, do reach it.
    const read = baton(['board', '--arena', 'docs', '-i', key]);
    expect(read.stderr).toBe('');
    expect(read.status).toBe(0);
    expect(read.requests).toEqual(['GET https://baton.immediately.run/v1/arenas/docs/board']);
    expect(baton(['board', 'docs', '-i', key], { BATON_ARENA: 'docs' }).requests).toHaveLength(1);
  });

  it('--home, --repo, --repository and --repositories exit 2 before any request, naming --arena, --checkout or --profile', () => {
    const cases: [string[], string][] = [
      [['board', '--home', 'docs', '-i', key], 'baton: --home is no longer a flag — use --arena, --checkout or --profile (R-BTN-127)\n'],
      [['board', 'docs', '--repo', dir, '-i', key], 'baton: --repo is no longer a flag — use --checkout (R-BTN-127)\n'],
      [['board', '--repository', 'docs', '-i', key], 'baton: --repository is no longer a flag — use --arena (R-BTN-127)\n'],
      [['admin', 'instance', 'add', 'vm', '--repositories', 'docs', '-i', key], 'baton: --repositories is no longer a flag — use --arenas (R-BTN-127)\n'],
      // The `--flag=value` spelling, and a flag after the command's own, refuse the same.
      [['board', '-i', key, '--home=docs'], 'baton: --home is no longer a flag — use --arena, --checkout or --profile (R-BTN-127)\n'],
      [['ticket', 'show', 'docs:B-5', '-i', key, '--repository=docs'], 'baton: --repository is no longer a flag — use --arena (R-BTN-127)\n'],
    ];
    for (const [argv, said] of cases) {
      const out = baton(argv);
      expect(out.stderr, argv.join(' ')).toBe(said);
      expect(out.status, argv.join(' ')).toBe(2);
      expect(out.requests, argv.join(' ')).toEqual([]);
    }
  });

  it('BATON_HOME and BATON_REPOSITORY set in the environment exit 2 before any request, naming BATON_ARENA or BATON_CHECKOUT', () => {
    const home = baton(['board', 'docs', '-i', key], { BATON_HOME: 'docs' });
    expect(home.stderr).toBe('baton: BATON_HOME is no longer read — set BATON_ARENA or BATON_CHECKOUT instead, and unset BATON_HOME (R-BTN-127)\n');
    expect(home.status).toBe(2);
    expect(home.requests).toEqual([]);
    const repository = baton(['board', 'docs', '-i', key], { BATON_REPOSITORY: 'docs' });
    expect(repository.stderr).toBe('baton: BATON_REPOSITORY is no longer read — set BATON_ARENA instead, and unset BATON_REPOSITORY (R-BTN-127)\n');
    expect(repository.status).toBe(2);
    expect(repository.requests).toEqual([]);
    // Refused even beside the new name, and even when empty: set is set — never read.
    const both = baton(['board', '-i', key], { BATON_ARENA: 'docs', BATON_HOME: '' });
    expect(both.status).toBe(2);
    expect(both.stderr).toContain('BATON_HOME is no longer read');
    expect(both.requests).toEqual([]);
  });

  it('`baton home`, `baton repo`, `admin repos` and `owner repo` exit 2 before any request, naming profile, arena and arenas', () => {
    const cases: [string[], string][] = [
      [['home', 'list'], 'baton: baton home is no longer a command — use baton profile (R-BTN-127)\n'],
      [['home', 'use', 'docs'], 'baton: baton home is no longer a command — use baton profile (R-BTN-127)\n'],
      [['repo', 'sync', '-i', key], 'baton: baton repo is no longer a command — use baton arena (R-BTN-127)\n'],
      [['repos', '-i', key], 'baton: baton repos is no longer a command — use baton arenas (R-BTN-127)\n'],
      [['admin', 'repos', '-i', key], 'baton: baton admin repos is no longer a command — use baton admin arenas (R-BTN-127)\n'],
      [['admin', 'repos', '--dev', '-i', key], 'baton: baton admin repos is no longer a command — use baton admin arenas (R-BTN-127)\n'],
      [['admin', 'repo', 'add', '-i', key], 'baton: baton admin repo is no longer a command — use baton admin arena (R-BTN-127)\n'],
      [['owner', 'repo', 'resync', 'docs', '-i', key], 'baton: baton owner repo is no longer a command — use baton owner arena (R-BTN-127)\n'],
      [['owner', 'repos', '-i', key], 'baton: baton owner repos is no longer a command — use baton owner arenas (R-BTN-127)\n'],
      // A connection option before the noun does not hide it.
      [['-i', key, 'admin', 'repos'], 'baton: baton admin repos is no longer a command — use baton admin arenas (R-BTN-127)\n'],
    ];
    for (const [argv, said] of cases) {
      const out = baton(argv);
      expect(out.stderr, argv.join(' ')).toBe(said);
      expect(out.status, argv.join(' ')).toBe(2);
      expect(out.requests, argv.join(' ')).toEqual([]);
    }
  });

  it('a homes.json beside no profiles.json exits 2 naming `profile import-homes`, before any request', () => {
    const homes = writeConfig('homes.json', { default: 'fieldhouse', homes: { fieldhouse: { origin: ORIGIN, repository: 'fieldhouse' } } });
    const said = `baton: ${homes} is retired: the CLI's saved entries are profiles now — run baton profile import-homes to write them, then remove ${homes} (R-BTN-127, B-358)\n`;
    for (const argv of [['board', '-i', key], ['ticket', 'show', 'B-5', '-i', key], ['profile', 'list'], ['profile', 'show']]) {
      const out = baton(argv);
      expect(out.stderr, argv.join(' ')).toBe(said);
      expect(out.status, argv.join(' ')).toBe(2);
      expect(out.requests, argv.join(' ')).toEqual([]);
    }
    // The file is refused, never read: its default names no arena for a command.
    expect(existsSync(configFile('profiles.json'))).toBe(false);
  });

  it('`profile import-homes` writes profiles.json with each home\'s repository as its arena, its checkout and the default kept', () => {
    const homes = writeConfig('homes.json', {
      default: 'fh',
      homes: {
        fh: { origin: ORIGIN, repository: 'fieldhouse', checkout: '/w/fieldhouse' },
        docs: { origin: 'https://baton.immediately.run', repository: 'docs' },
      },
    });
    const out = baton(['profile', 'import-homes']);
    expect(out.stderr).toBe('');
    expect(out.status).toBe(0);
    expect(out.requests).toEqual([]);
    const profiles = configFile('profiles.json');
    expect(out.stdout).toBe(`wrote ${profiles}: 2 profile(s) from ${homes}, each home's repository as its arena, default fh — remove ${homes} when you are done with it\n`);
    expect(JSON.parse(readFileSync(profiles, 'utf8'))).toEqual({
      default: 'fh',
      profiles: {
        docs: { origin: 'https://baton.immediately.run', arena: 'docs' },
        fh: { origin: ORIGIN, arena: 'fieldhouse', checkout: '/w/fieldhouse' },
      },
    });
    // homes.json is left where it was; beside profiles.json it no longer refuses, and the
    // profiles are what the CLI reads: the default supplies the arena and its origin.
    expect(existsSync(homes)).toBe(true);
    const read = baton(['board', '-i', key]);
    expect(read.stderr).toBe('');
    expect(read.status).toBe(0);
    expect(read.requests).toEqual([`GET ${ORIGIN}/v1/arenas/fieldhouse/board`]);
  });

  it('`profile import-homes` refuses over an existing profiles.json, leaving it as it was', () => {
    writeConfig('homes.json', { homes: { fh: { origin: ORIGIN, repository: 'fieldhouse' } } });
    const existing = { profiles: { docs: { origin: 'https://baton.immediately.run', arena: 'docs' } } };
    const profiles = writeConfig('profiles.json', existing);
    const before = readFileSync(profiles, 'utf8');
    const out = baton(['profile', 'import-homes']);
    expect(out.stderr).toBe(`baton: ${profiles} exists — import-homes writes it only where there is none; edit it with baton profile add | remove\n`);
    expect(out.status).toBe(2);
    expect(out.requests).toEqual([]);
    expect(readFileSync(profiles, 'utf8')).toBe(before);
  });

  it('`profile import-homes` with no homes.json, or a home that is no profile, refuses and writes nothing', () => {
    const homes = configFile('homes.json');
    const none = baton(['profile', 'import-homes']);
    expect(none.stderr).toBe(`baton: no ${homes} to import\n`);
    expect(none.status).toBe(2);
    writeConfig('homes.json', { homes: { fh: { origin: ORIGIN, repository: 'Fieldhouse' } } });
    const bad = baton(['profile', 'import-homes']);
    expect(bad.stderr).toBe(`baton: ${homes}: profiles.fh.arena: an arena id (R-BTN-47), e.g. docs\n`);
    expect(bad.status).toBe(2);
    expect(existsSync(configFile('profiles.json'))).toBe(false);
    expect(baton(['profile', 'import-homes', 'extra']).stderr).toBe('baton: extra: baton profile import-homes takes no argument\n');
  });
});
