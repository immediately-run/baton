// S-BTN-413 the CLI's arena names (B-358 stage 3, BATON_SPEC §11.3 R-BTN-127, *The old names*):
// `--arena` and `--home`, and `BATON_ARENA` and `BATON_HOME`, name the same arena in force for a
// read, `arena show` and `baton run`; `baton arena`, `baton admin arena` and `baton owner arena`
// send the request their `repo` forms send, and `baton arena list` reads `home list`'s file; each
// pair given different values exits 2 naming both, and an old name prints one line naming its
// new one; `arena init` writes a workflow running `arena sync`, `--pin` to another commit keeps
// `repo sync`, and `arena init --check` reports a workflow pinned to this CLI that runs
// `repo sync`. Node only: it runs the CLI's entry in this process, ssh-keygen and git.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { main } from '../../cli/baton.mjs';
import { arenaArgs } from '../../cli/arena.mjs';
import { parseRunArgs } from '../../src/runner/main';
import { initMain, remoteSlug, syncWorkflow } from '../../src/defaults/cli';

const ROOT = resolve(import.meta.dirname, '../..');
const URLS = {
  docs: 'https://baton.docs.example',
  fieldhouse: 'https://baton.fieldhouse.example',
  baton: 'https://baton.baton.example',
};
const HOMES = {
  default: 'fieldhouse',
  homes: {
    docs: { origin: URLS.docs, repository: 'docs' },
    fieldhouse: { origin: URLS.fieldhouse, repository: 'fieldhouse' },
    baton: { origin: URLS.baton, repository: 'baton' },
  },
};
/** The variables the CLI reads an arena from; a leg session running this suite may set them. */
const ENV = ['BATON_ARENA', 'BATON_HOME', 'BATON_URL', 'BATON_KEY_FILE', 'BATON_TOKEN', 'BATON_KEY', 'BATON_PARENT', 'XDG_CONFIG_HOME'];
const OLD = (old: string, now: string) => `baton: ${old} is the old name of ${now} (B-358); both work until the owner retires the old name`;

let dir: string;
let key: string;
let saved: Record<string, string | undefined>;
let wasCwd: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'baton-s413-'));
  saved = Object.fromEntries(ENV.map((n) => [n, process.env[n]]));
  for (const n of ENV) delete process.env[n];
  process.env.XDG_CONFIG_HOME = join(dir, 'cfg');
  mkdirSync(join(dir, 'cfg', 'baton'), { recursive: true });
  writeFileSync(join(dir, 'cfg', 'baton', 'homes.json'), JSON.stringify(HOMES));
  wasCwd = process.cwd();
  process.chdir(dir);   // the arena names name no directory here, so they read as names
  key = join(dir, 'the.key');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key], { stdio: 'ignore' });
});

afterEach(() => {
  process.chdir(wasCwd);
  for (const [n, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[n];
    else process.env[n] = v;
  }
  rmSync(dir, { recursive: true, force: true });
});

/** main() against a stand-in fetch: each request's method, target and body, and what the CLI
 *  printed on each stream. */
async function cli(argv: string[]) {
  const sent: { method: string; url: string; body: string | null }[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const was = { fetch: globalThis.fetch, out: process.stdout.write, err: process.stderr.write };
  process.stdout.write = ((s: string) => { out.push(String(s)); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((s: string) => { err.push(String(s)); return true; }) as typeof process.stderr.write;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ method: init?.method ?? 'GET', url: String(url), body: init?.body == null ? null : String(init.body) });
    return new Response(JSON.stringify({ repository: { id: 'stub' } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    const code = await main(argv);
    return { code, sent, urls: sent.map((s) => s.url), out: out.join(''), err: err.join('').split('\n').filter(Boolean) };
  } finally {
    globalThis.fetch = was.fetch;
    process.stdout.write = was.out;
    process.stderr.write = was.err;
  }
}

describe('S-BTN-413 the CLI\'s arena names (B-358 stage 3)', () => {
  it('--arena and --home name the same arena in force; only the old name prints a line', async () => {
    const now = await cli(['board', '--arena', 'docs', '-i', key]);
    const old = await cli(['board', '--home', 'docs', '-i', key]);
    expect(now.urls).toEqual([`${URLS.docs}/v1/repositories/docs/board`]);
    expect(old.urls).toEqual(now.urls);
    expect(now.err).toEqual([]);
    expect(old.err).toEqual([OLD('--home', '--arena')]);
    // Both named with one value: read once, and the old one still says so.
    const both = await cli(['board', '--home', 'docs', '--arena', 'docs', '-i', key]);
    expect(both.urls).toEqual(now.urls);
  });

  it('BATON_ARENA and BATON_HOME name the same arena in force; a flag still wins over either', async () => {
    process.env.BATON_ARENA = 'baton';
    const now = await cli(['board', '-i', key]);
    expect(now.urls).toEqual([`${URLS.baton}/v1/repositories/baton/board`]);
    expect(now.err).toEqual([]);
    expect((await cli(['board', '--arena', 'docs', '-i', key])).urls).toEqual([`${URLS.docs}/v1/repositories/docs/board`]);
    delete process.env.BATON_ARENA;
    delete process.env.BATON_HOME;   // BATON_ARENA set it, for the commands that read it
    process.env.BATON_HOME = 'baton';
    const old = await cli(['board', '-i', key]);
    expect(old.urls).toEqual(now.urls);
    expect(old.err).toEqual([OLD('BATON_HOME', 'BATON_ARENA')]);
  });

  it('each pair given different values exits 2 naming both, and sends nothing', async () => {
    await expect(cli(['board', '--arena', 'docs', '--home', 'baton', '-i', key])).rejects.toThrow('--arena docs and --home baton disagree');
    process.env.BATON_ARENA = 'docs';
    process.env.BATON_HOME = 'baton';
    await expect(cli(['board', '-i', key])).rejects.toThrow('BATON_ARENA=docs and BATON_HOME=baton disagree');
    process.env.BATON_HOME = 'docs';
    expect((await cli(['board', '-i', key])).urls).toEqual([`${URLS.docs}/v1/repositories/docs/board`]);
  });

  it('arena show and arena list are home show and home list, printed in the arena\'s words', async () => {
    const show = await cli(['arena', 'show', '--arena', 'docs']);
    expect(show.out).toBe(`arena in force: docs — id docs, origin ${URLS.docs}\nfrom --arena\n`);
    expect(show.urls).toEqual([]);
    const now = await cli(['arena', 'list']);
    const old = await cli(['home', 'list']);
    expect(now.out).toBe(old.out);
    expect(now.out.split('\n')[1]).toBe(`* fieldhouse  fieldhouse  ${URLS.fieldhouse}`);
    expect(old.err).toEqual([OLD('`baton home`', '`baton arena`')]);
  });

  it('baton arena, baton admin arena and baton owner arena send the request of their repo forms', async () => {
    const pairs: [string[], string[], string][] = [
      [['owner', '--dev', '-i', key, 'arena', 'resync', 'docs'], ['owner', '--dev', '-i', key, 'repo', 'resync', 'docs'], '`baton owner repo`'],
      [['admin', '--dev', '-i', key, 'arena', 'resync', 'docs'], ['admin', '--dev', '-i', key, 'repo', 'resync', 'docs'], '`baton admin repo`'],
      [['admin', '--dev', '-i', key, 'arenas'], ['admin', '--dev', '-i', key, 'repos'], '`baton admin repos`'],
      [['admin', '--dev', '-i', key, 'arena', 'retire', 'docs', '--yes'], ['admin', '--dev', '-i', key, 'repo', 'retire', 'docs', '--yes'], '`baton admin repo`'],
    ];
    for (const [now, old, oldName] of pairs) {
      const a = await cli(now);
      const b = await cli(old);
      expect(a.sent.length).toBe(1);
      expect(a.sent.map(({ method, url, body }) => ({ method, url, body }))).toEqual(b.sent.map(({ method, url, body }) => ({ method, url, body })));
      expect(a.err).toEqual([]);
      expect(b.err).toEqual([OLD(oldName, oldName.replace(/repos?`$/, (m) => (m === 'repos`' ? 'arenas`' : 'arena`')))]);
    }
  });

  it('the rewrite: the top-level noun, the noun after admin or owner, never --repo DIR, never past --', () => {
    const quiet = (argv: string[], env: NodeJS.ProcessEnv = {}) => arenaArgs(argv, env, () => {});
    expect(quiet(['arena', 'sync', '--latest', 'main'])).toEqual(['repo', 'sync', '--latest', 'main']);
    expect(quiet(['arena', 'init', '--check'])).toEqual(['repo', 'init', '--check']);
    expect(quiet(['arena', 'migrate-markers'])).toEqual(['repo', 'migrate-markers']);
    for (const verb of ['list', 'use', 'add', 'remove', 'show']) expect(quiet(['arena', verb])[0]).toBe('home');
    expect(quiet(['arena'])).toEqual(['home']);
    expect(quiet(['-i', 'k', 'admin', '--url', 'https://u', 'arena', 'add', 'o/n'])).toEqual(['-i', 'k', 'admin', '--url', 'https://u', 'repo', 'add', 'o/n']);
    expect(quiet(['tickets', 'check', '--repo', 'arena'])).toEqual(['tickets', 'check', '--repo', 'arena']);
    expect(quiet(['owner', '-i', 'k', 'sign', '--repo', '.', '--', '--arena', 'x'])).toEqual(['owner', '-i', 'k', 'sign', '--repo', '.', '--', '--arena', 'x']);
    expect(quiet(['board', 'arena'])).toEqual(['board', 'arena']);
    expect(() => quiet(['board', '--arena'])).toThrow('--arena needs a value');
  });

  it('baton run takes --arena and BATON_ARENA as its checkout, as it took --home and BATON_HOME', () => {
    const checkout = join(dir, 'relay');
    mkdirSync(checkout);
    const flag = arenaArgs(['run', '--arena', checkout], {}, () => {});
    expect(flag).toEqual(['run', '--home', checkout]);
    expect(parseRunArgs(flag.slice(1), {}).home).toBe(checkout);
    const env: NodeJS.ProcessEnv = { BATON_ARENA: checkout };
    arenaArgs(['run'], env, () => {});
    expect(parseRunArgs([], env).home).toBe(checkout);
  });

  it('arena init writes arena sync; --pin to another commit keeps repo sync; --check reports this CLI\'s workflow on repo sync', async () => {
    const sha = execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const self = `${remoteSlug(ROOT)}@${sha}`;
    const other = 'immediately-run/baton@abababababababababababababababababababab';
    expect(syncWorkflow(self)).toContain('node .baton-cli/cli/baton.mjs arena sync --latest main');
    expect(syncWorkflow(self, 'repo')).toContain('node .baton-cli/cli/baton.mjs repo sync --latest main');

    const init = (root: string, argv: string[]) => {
      const log: string[] = [];
      return initMain(argv, { root, log: (l) => log.push(l) }).then((code) => ({ code, log }));
    };
    const repo = (name: string) => {
      const at = join(dir, name);
      execFileSync('git', ['init', '-q', '-b', 'main', at], { stdio: 'ignore' });
      return at;
    };
    const workflow = (root: string) => join(root, '.github', 'workflows', 'baton-sync.yml');

    const pinnedOther = repo('pinned-other');
    expect((await init(pinnedOther, ['--own', '--pin', other])).code).toBe(0);
    expect(readFileSync(workflow(pinnedOther), 'utf8')).toContain('baton.mjs repo sync --latest main');

    const ours = repo('ours');
    expect((await init(ours, [])).code).toBe(0);
    expect(readFileSync(workflow(ours), 'utf8')).toContain('baton.mjs arena sync --latest main');
    expect((await init(ours, ['--check'])).code).toBe(0);
    const text = readFileSync(workflow(ours), 'utf8');
    mkdirSync(dirname(workflow(ours)), { recursive: true });
    writeFileSync(workflow(ours), text.replace('baton.mjs arena sync', 'baton.mjs repo sync'));
    const check = await init(ours, ['--check']);
    expect(check.code).toBe(1);
    expect(check.log).toContain('baton: .github/workflows/baton-sync.yml runs `repo sync`, the old name of `arena sync` (B-358) — `baton arena init` writes it again');
    // Pinned to another commit, the old name is the one that commit knows: not reported.
    writeFileSync(workflow(ours), text.replace('baton.mjs arena sync', 'baton.mjs repo sync').replaceAll(`ref: ${sha}`, 'ref: abababababababababababababababababababab'));
    expect((await init(ours, ['--check'])).log.some((l) => l.includes('the old name of `arena sync`'))).toBe(false);
  }, 60_000);
});
