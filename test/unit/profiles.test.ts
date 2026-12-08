// profiles.test.ts — B-358's unit half (R-BTN-127): profiles.json's parsing and validation
// (through src/core/validate.ts's patterns — arena id, origin), the `baton profile` commands, and
// the arena in force through the CLI's own entry (`--arena`, `--profile`, `--checkout`,
// BATON_ARENA, BATON_CHECKOUT, then the file's default; a positional arena or a qualified ticket
// id always wins), the way S-BTN-225 exercises the same rules against a real Baton. The old
// names' refusals and `profile import-homes` are S-BTN-426's. Node only: it runs ssh-keygen and git.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { main, plan, profilesPath } from '../../cli/baton.mjs';
import { checkoutInForce, parseProfiles, profileMain, profilesHelp, readProfiles, resolveArena } from '../../src/defaults/profiles';

const CLI = join(import.meta.dirname, '../../cli/baton.mjs');
const URLS = {
  docs: 'https://baton.docs.example',
  fieldhouse: 'https://baton.fieldhouse.example',
  baton: 'https://baton.baton.example',
};
/** Three profiles, each an arena on its own origin, as a profiles.json file writes them. */
const profilesOf = (over: Record<string, unknown> = {}) => ({
  profiles: {
    docs: { origin: URLS.docs, arena: 'docs' },
    fieldhouse: { origin: URLS.fieldhouse, arena: 'fieldhouse' },
    baton: { origin: URLS.baton, arena: 'baton' },
    ...over,
  },
});

let dir: string;
let cfg: string;
let key: string;

/** A checkout whose .baton/baton.json names its Baton and its repos' short names. */
function checkout(name: string, batonUrl: string, repos: Record<string, string> = {}): string {
  const at = join(dir, name);
  mkdirSync(join(at, '.baton'), { recursive: true });
  writeFileSync(join(at, '.baton', 'baton.json'), JSON.stringify({ baton_url: batonUrl, repos }));
  execFileSync('git', ['-C', at, 'init', '-q', '.'], { stdio: 'ignore' });
  execFileSync('git', ['-C', at, 'remote', 'add', 'origin', `git@github.com:immediately-run/${name}.git`], { stdio: 'ignore' });
  return at;
}

/** The environment a CLI call runs in: a config directory of its own, no leg variables (this
 *  suite may itself run inside a leg session, whose BATON_ARENA and BATON_CHECKOUT name this very
 *  checkout), and none of the old names, which the CLI refuses before anything else. */
const LEG_ENV = ['BATON_ARENA', 'BATON_CHECKOUT', 'BATON_HOME', 'BATON_REPOSITORY', 'BATON_URL', 'BATON_KEY_FILE', 'BATON_TOKEN', 'BATON_KEY', 'BATON_PARENT'];
let saved: Record<string, string | undefined>;
let wasCwd: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'baton-profiles-'));
  cfg = mkdtempSync(join(tmpdir(), 'baton-profiles-cfg-'));
  saved = {};
  for (const n of [...LEG_ENV, 'XDG_CONFIG_HOME']) {
    saved[n] = process.env[n];
    delete process.env[n];
  }
  process.env.XDG_CONFIG_HOME = cfg;
  wasCwd = process.cwd();
  process.chdir(dir);   // a cwd that is no checkout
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
  rmSync(cfg, { recursive: true, force: true });
});

/** profiles.json at the config of this test's environment. */
const profilesFile = () => join(cfg, 'baton', 'profiles.json');
const writeProfilesFile = (file: unknown) => {
  mkdirSync(dirname(profilesFile()), { recursive: true });
  writeFileSync(profilesFile(), JSON.stringify(file));
};

/** main() against a stand-in fetch that records each target and answers JSON: what the
 *  resolution-order tests read, with no Baton behind it. */
async function mainCapturing(argv: string[]): Promise<{ code: number; urls: string[] }> {
  const urls: string[] = [];
  const was = globalThis.fetch;
  const out = process.stdout.write;
  const err = process.stderr.write;
  process.stdout.write = process.stderr.write = (() => true) as typeof process.stdout.write;
  globalThis.fetch = (async (url: string | URL | Request) => {
    urls.push(String(url instanceof Request ? url.url : url));
    return new Response(JSON.stringify({ arena: { id: 'stub' } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    const code = await main(argv);
    return { code, urls };
  } finally {
    globalThis.fetch = was;
    process.stdout.write = out;
    process.stderr.write = err;
  }
}

/** One env variable set for the length of `fn`. */
async function withEnv<T>(env: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const was: Record<string, string | undefined> = {};
  for (const [n, v] of Object.entries(env)) {
    was[n] = process.env[n];
    process.env[n] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [n, v] of Object.entries(was)) {
      if (v === undefined) delete process.env[n];
      else process.env[n] = v;
    }
  }
}

describe('profiles.json: parsing and validation through src/core/validate.ts\'s patterns', () => {
  it('reads the file the spec shapes: default optional, each profile {origin, arena, checkout?}', () => {
    const file = parseProfiles(JSON.stringify({ default: 'docs', profiles: { docs: { origin: URLS.docs, arena: 'docs', checkout: '/a/b' }, fieldhouse: { origin: URLS.fieldhouse, arena: 'fieldhouse' } } }), '/x/profiles.json');
    expect(file).toEqual({ default: 'docs', profiles: { docs: { origin: URLS.docs, arena: 'docs', checkout: '/a/b' }, fieldhouse: { origin: URLS.fieldhouse, arena: 'fieldhouse' } } });
    // A profile's name need not be its arena's id.
    expect(parseProfiles(JSON.stringify({ profiles: { relay: { origin: URLS.baton, arena: 'baton' } } }), 'x').profiles.relay.arena).toBe('baton');
    expect(readProfiles(join(dir, 'absent.json'))).toBeNull();
  });
  it('a malformed file names the file and the field, each refusal its own', () => {
    const what = '/x/profiles.json';
    const one = (entry: unknown) => JSON.stringify({ profiles: { docs: entry } });
    expect(() => parseProfiles('{', what)).toThrow(`${what}: profiles.json: not JSON`);
    expect(() => parseProfiles('[]', what)).toThrow(`${what}: profiles.json: the file is {default?: <name>, profiles: {<name>: {origin, arena, checkout?}}}`);
    expect(() => parseProfiles('{"profiles": {}, "homes": {}}', what)).toThrow(`${what}: homes: unknown key — the file keeps default and profiles`);
    expect(() => parseProfiles('{"profiles": []}', what)).toThrow(`${what}: profiles: an object {<name>: {origin, arena, checkout?}}`);
    expect(() => parseProfiles('{}', what)).toThrow(`${what}: profiles: an object`);
    expect(() => parseProfiles(JSON.stringify({ profiles: { Docs: { origin: URLS.docs, arena: 'docs' } } }), what)).toThrow(`${what}: profiles.Docs: a profile name is like an arena id (R-BTN-47)`);
    expect(() => parseProfiles(one('docs'), what)).toThrow(`${what}: profiles.docs: an object {origin, arena, checkout?}`);
    expect(() => parseProfiles(one({}), what)).toThrow(`${what}: profiles.docs.origin: an origin (R-BTN-137)`);
    expect(() => parseProfiles(one({ origin: 'https://baton.docs.example/run', arena: 'docs' }), what)).toThrow(`${what}: profiles.docs.origin: an origin`);
    expect(() => parseProfiles(one({ origin: 'https://baton.docs.example/', arena: 'docs' }), what)).toThrow(`${what}: profiles.docs.origin: an origin`);
    expect(() => parseProfiles(one({ origin: URLS.docs }), what)).toThrow(`${what}: profiles.docs.arena: an arena id (R-BTN-47), e.g. docs`);
    expect(() => parseProfiles(one({ origin: URLS.docs, arena: 'Docs' }), what)).toThrow(`${what}: profiles.docs.arena: an arena id`);
    // The old file's field is an unknown key here, never read as the arena.
    expect(() => parseProfiles(one({ origin: URLS.docs, arena: 'docs', repository: 'docs' }), what)).toThrow(`${what}: profiles.docs.repository: unknown key — a profile keeps origin, arena and checkout`);
    expect(() => parseProfiles(one({ origin: URLS.docs, arena: 'docs', checkout: '' }), what)).toThrow(`${what}: profiles.docs.checkout: a checkout path`);
    expect(() => parseProfiles(one({ origin: URLS.docs, arena: 'docs', checkout: 7 }), what)).toThrow(`${what}: profiles.docs.checkout: a checkout path`);
    expect(() => parseProfiles(JSON.stringify({ default: 'nope', ...profilesOf() }), what)).toThrow(`${what}: default: names one of profiles`);
    expect(() => parseProfiles(JSON.stringify({ default: 3, ...profilesOf() }), what)).toThrow(`${what}: default: names one of profiles`);
  });
  it('profilesPath: $XDG_CONFIG_HOME, else ~/.config, beside keys.json and runner.json', () => {
    expect(profilesPath({ XDG_CONFIG_HOME: '/cfg' })).toBe('/cfg/baton/profiles.json');
    expect(profilesPath({ HOME: '/u' })).toBe('/u/.config/baton/profiles.json');
    expect(profilesPath({ XDG_CONFIG_HOME: '', HOME: '/u' })).toBe('/u/.config/baton/profiles.json');
  });
});

describe('baton profile: the local commands (R-BTN-127)', () => {
  const run = (argv: string[], io = {}) => {
    const lines: string[] = [];
    const code = profileMain(argv, { log: (l) => lines.push(l), path: profilesFile(), ...io });
    return { code, lines, text: lines.join('\n') };
  };

  it('add with --checkout reads the origin from the checkout\'s .baton/baton.json', () => {
    const at = checkout('fieldhouse', URLS.fieldhouse, { fieldhouse: 'immediately-run/fieldhouse' });
    const { code, lines } = run(['add', 'fieldhouse', '--arena', 'fieldhouse', '--checkout', at]);
    expect(code).toBe(0);
    expect(lines).toEqual([`profile fieldhouse: arena fieldhouse, origin ${URLS.fieldhouse}, checkout ${at}`]);
    expect(readProfiles(profilesFile())?.profiles.fieldhouse).toEqual({ origin: URLS.fieldhouse, arena: 'fieldhouse', checkout: at });
    // An --origin that agrees is accepted (the slash aside, R-BTN-56's rule); a relative
    // --checkout resolves against the working directory.
    run(['add', 'fh2', '--arena', 'fieldhouse', '--origin', `${URLS.fieldhouse}/`, '--checkout', 'fieldhouse'], { cwd: dir });
    expect(readProfiles(profilesFile())?.profiles.fh2).toEqual({ origin: URLS.fieldhouse, arena: 'fieldhouse', checkout: at });
    // Adding a name again replaces it, and says so.
    expect(run(['add', 'fh2', '--arena', 'docs', '--origin', URLS.docs]).lines[0]).toBe(`profile fh2: arena docs, origin ${URLS.docs} (replaced the previous profile of that name)`);
    expect(readProfiles(profilesFile())?.profiles.fh2).toEqual({ origin: URLS.docs, arena: 'docs' });
  });
  it('add refuses an --origin that differs from the checkout\'s baton_url, both named; a checkout with none; a path that is no directory', () => {
    const at = checkout('fieldhouse', URLS.fieldhouse);
    expect(() => run(['add', 'fieldhouse', '--arena', 'fieldhouse', '--origin', 'https://another.example', '--checkout', at]))
      .toThrow(`--origin https://another.example differs from ${at}'s baton_url ${URLS.fieldhouse} (R-BTN-56) — never guess across origins: drop --origin, or make them agree`);
    const bare = join(dir, 'bare');
    mkdirSync(bare, { recursive: true });
    expect(() => run(['add', 'x', '--arena', 'x', '--checkout', bare])).toThrow(`${bare}: no .baton/baton.json baton_url — a checkout names its Baton (R-BTN-56)`);
    expect(() => run(['add', 'x', '--arena', 'x', '--checkout', join(dir, 'nowhere')])).toThrow(`--checkout ${join(dir, 'nowhere')}: not a directory`);
    expect(readProfiles(profilesFile())).toBeNull();
  });
  it('add without --checkout requires --origin; the name defaults to the arena id and matches its pattern', () => {
    expect(() => run(['add', 'docs', '--arena', 'docs'])).toThrow('--origin is required without --checkout');
    expect(run(['add', '--arena', 'docs', '--origin', URLS.docs]).code).toBe(0);
    expect(readProfiles(profilesFile())?.profiles.docs).toEqual({ origin: URLS.docs, arena: 'docs' });
    expect(() => run(['add', 'Nope', '--arena', 'docs', '--origin', URLS.docs])).toThrow('Nope: a profile name is like an arena id (R-BTN-47)');
    expect(() => run(['add', 'docs2', '--origin', URLS.docs])).toThrow('--arena is required — the arena\'s id, e.g. docs');
    expect(() => run(['add', 'docs2', '--arena', 'Docs', '--origin', URLS.docs])).toThrow('--arena Docs: an arena id (R-BTN-47), e.g. docs');
    expect(() => run(['add', 'docs2', '--arena', 'docs', '--origin', 'ftp://x'])).toThrow('--origin ftp://x: an origin (R-BTN-137)');
    expect(() => run(['add'])).toThrow('baton profile add [<name>] --arena <id> [--origin <url>] [--checkout <path>]');
    // --repository is no flag of profile add: the arena is --arena's.
    expect(() => run(['add', 'docs2', '--repository', 'docs', '--origin', URLS.docs])).toThrow('--repository: not a flag of baton profile add (--arena, --origin, --checkout)');
  });
  it('use refuses an unknown name listing the names (exit 2 through the CLI) and sets the default otherwise', () => {
    writeProfilesFile(profilesOf());
    expect(() => run(['use', 'nope'])).toThrow('no profile nope — profiles: docs, fieldhouse, baton (baton profile list)');
    expect(() => run(['use'])).toThrow('baton profile use <name> — the profile to make the default');
    expect(run(['use', 'fieldhouse']).lines).toEqual([`default profile: fieldhouse — arena fieldhouse, origin ${URLS.fieldhouse}`]);
    expect(readProfiles(profilesFile())?.default).toBe('fieldhouse');
    run(['use', 'docs']);
    expect(readProfiles(profilesFile())?.default).toBe('docs');
    // With no file at all, the refusal says so.
    rmSync(profilesFile());
    expect(() => run(['use', 'docs'])).toThrow('no profile docs — no profiles configured (baton profile list)');
    // The exit the CLI gives a refusal: 2, one baton: line.
    writeProfilesFile({ profiles: { docs: { origin: URLS.docs, arena: 'docs' } } });
    const env: Record<string, string | undefined> = { ...process.env, XDG_CONFIG_HOME: cfg };
    for (const n of LEG_ENV) delete env[n];
    const out = spawnSync(process.execPath, [CLI, 'profile', 'use', 'nope'], { encoding: 'utf8', env });
    expect(out.stderr).toBe('baton: no profile nope — profiles: docs (baton profile list)\n');
    expect(out.status).toBe(2);
  });
  it('remove removes the profile and the default with it; list marks the default; show names the source', () => {
    expect(run(['list']).lines).toEqual(['no profiles configured — baton profile add <name> --arena <id> --origin <url> [--checkout <path>]']);
    writeProfilesFile({ default: 'docs', ...profilesOf({ relay: { origin: URLS.baton, arena: 'baton', checkout: '/w/relay' } }) });
    // The file's order is as written: docs, fieldhouse, baton, relay — the default marked with *.
    expect(run(['list']).lines).toEqual([
      `* docs  docs  ${URLS.docs}`,
      `  fieldhouse  fieldhouse  ${URLS.fieldhouse}`,
      `  baton  baton  ${URLS.baton}`,
      `  relay  baton  ${URLS.baton}  /w/relay`,
      `* the default (baton profile use <name> moves it) — ${profilesFile()}`,
    ]);
    expect(run(['show'], { env: {} }).lines).toEqual([
      `arena in force: docs (profile docs), origin ${URLS.docs}`,
      'from default (the default profile; --arena, --profile, --checkout, BATON_ARENA or BATON_CHECKOUT overrides it)',
    ]);
    expect(run(['remove', 'docs']).lines).toEqual(['removed profile docs (the default with it — baton profile use <name> names the next)']);
    expect(readProfiles(profilesFile())?.default).toBeUndefined();
    // Written by `profile remove` itself, the profiles land in name order.
    expect(Object.keys(readProfiles(profilesFile())!.profiles)).toEqual(['baton', 'fieldhouse', 'relay']);
    expect(() => run(['remove', 'docs'])).toThrow('no profile docs — profiles: baton, fieldhouse, relay (baton profile list)');
    expect(() => run(['remove'])).toThrow('baton profile remove <name> — the profile to remove');
    // A profile not the default goes alone, the default kept.
    run(['use', 'baton']);
    expect(run(['remove', 'fieldhouse']).lines).toEqual(['removed profile fieldhouse']);
    expect(readProfiles(profilesFile())?.default).toBe('baton');
    run(['remove', 'baton']);
    // No default and none named: show says no arena is in force, listing the profiles.
    expect(run(['show'], { env: {} }).lines).toEqual(['no arena in force — profiles: relay']);
    // show reads the flags and the environment through the same resolution the API commands use.
    expect(run(['show', '--profile', 'relay'], { env: {} }).lines).toEqual([
      `arena in force: baton (profile relay), origin ${URLS.baton}, checkout /w/relay`, 'from --profile',
    ]);
    expect(run(['show', '--arena', 'docs'], { env: {} }).lines).toEqual(['arena in force: docs', 'from --arena']);
    expect(run(['show'], { env: { BATON_ARENA: 'fieldhouse' } }).lines).toEqual(['arena in force: fieldhouse', 'from BATON_ARENA']);
    const at = checkout('fieldhouse', URLS.fieldhouse);
    expect(run(['show', '--checkout', 'fieldhouse'], { env: {}, cwd: dir }).lines).toEqual([
      `arena in force: fieldhouse, origin ${URLS.fieldhouse}, checkout ${at}`, 'from --checkout',
    ]);
    expect(run(['show'], { env: { BATON_CHECKOUT: at } }).lines[1]).toBe('from BATON_CHECKOUT');
    expect(() => run(['show', '--arena'], { env: {} })).toThrow('--arena needs a value');
    expect(() => run(['show', 'baton'], { env: {} })).toThrow('baton: baton profile show takes no argument');
    expect(() => run(['show', '--arena', 'docs', '--profile', 'relay'], { env: {} })).toThrow('--arena docs and --profile relay (arena baton) name different arenas — name one (R-BTN-127)');
  });
  it('an unknown subcommand, a stray flag and --help keep the CLI\'s own refusals', () => {
    expect(() => run(['teleport'])).toThrow('teleport: baton profile list | use <name> | add [<name>] --arena <id> [--origin <url>] [--checkout <path>] | remove <name> | show | import-homes');
    expect(() => run(['use', 'docs', '--fast'])).toThrow('--fast: not a flag of baton profile use');
    expect(() => run(['use', 'docs', 'baton'])).toThrow('baton: baton profile use takes one name');
    expect(() => run(['list', 'docs'])).toThrow('docs: baton profile list takes no argument');
    for (const help of [[], ['--help'], ['-h'], ['help']]) expect(run(help).lines).toEqual(profilesHelp());
  });
  it('the CLI routes `baton profile …` to the bundled command: local, no request', async () => {
    writeProfilesFile({ default: 'docs', ...profilesOf() });
    const { code, urls } = await mainCapturing(['profile', 'show']);
    expect(code).toBe(0);
    expect(urls).toEqual([]);
    const env: Record<string, string | undefined> = { ...process.env, XDG_CONFIG_HOME: cfg };
    for (const n of LEG_ENV) delete env[n];
    const unknown = spawnSync(process.execPath, [CLI, 'profile', 'teleport'], { encoding: 'utf8', env });
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toMatch(/^baton: teleport: baton profile list \| use <name>/);
    const shown = spawnSync(process.execPath, [CLI, 'profile', 'show', '--arena', 'fieldhouse'], { encoding: 'utf8', env });
    expect(shown.status).toBe(0);
    expect(shown.stdout).toBe(`arena in force: fieldhouse, origin ${URLS.docs}\nfrom --arena\n`);
  });
});

describe('the arena in force: --arena, --profile, --checkout, BATON_ARENA, BATON_CHECKOUT, then default (S-BTN-225\'s unit half)', () => {
  it('the default supplies the arena and the origin a missing --url/BATON_URL calls', async () => {
    writeProfilesFile({ default: 'fieldhouse', ...profilesOf() });
    const { code, urls } = await mainCapturing(['board', '-i', key]);
    expect(code).toBe(0);
    expect(urls).toEqual([`${URLS.fieldhouse}/v1/arenas/fieldhouse/board`]);
  });
  it('--arena, --profile, --checkout, BATON_ARENA and BATON_CHECKOUT override the default, in that order', async () => {
    writeProfilesFile({ default: 'fieldhouse', ...profilesOf() });
    const at = checkout('docs-checkout', URLS.docs, { docs: 'immediately-run/docs-checkout' });
    const board = async (argv: string[], env: Record<string, string> = {}) => (await withEnv(env, () => mainCapturing(['board', ...argv, '-i', key]))).urls;
    // --arena names an id alone: the default profile's origin carries it.
    expect(await board(['--arena', 'baton'])).toEqual([`${URLS.fieldhouse}/v1/arenas/baton/board`]);
    expect(await board(['--arena', 'baton'], { BATON_ARENA: 'docs', BATON_CHECKOUT: at })).toEqual([`${URLS.fieldhouse}/v1/arenas/baton/board`]);
    // --profile brings its own arena and origin, and agrees with an --arena naming the same.
    expect(await board(['--profile', 'baton'])).toEqual([`${URLS.baton}/v1/arenas/baton/board`]);
    expect(await board(['--profile', 'baton', '--arena', 'baton'])).toEqual([`${URLS.baton}/v1/arenas/baton/board`]);
    expect(await board(['--profile', 'baton', '--checkout', at], { BATON_ARENA: 'docs' })).toEqual([`${URLS.baton}/v1/arenas/baton/board`]);
    // --checkout: the arena its remote names (the repos short name), the origin its baton_url.
    expect(await board(['--checkout', at])).toEqual([`${URLS.docs}/v1/arenas/docs/board`]);
    expect(await board(['--checkout', at], { BATON_ARENA: 'baton' })).toEqual([`${URLS.docs}/v1/arenas/docs/board`]);
    // BATON_ARENA, then BATON_CHECKOUT, then the default.
    expect(await board([], { BATON_ARENA: 'baton', BATON_CHECKOUT: at })).toEqual([`${URLS.fieldhouse}/v1/arenas/baton/board`]);
    expect(await board([], { BATON_CHECKOUT: at })).toEqual([`${URLS.docs}/v1/arenas/docs/board`]);
    expect(await board([])).toEqual([`${URLS.fieldhouse}/v1/arenas/fieldhouse/board`]);
    // Without a default, an id alone names no origin: the CLI's default origin, or --url.
    writeProfilesFile(profilesOf());
    expect(await board(['--arena', 'baton', '--url', 'https://elsewhere.example'])).toEqual(['https://elsewhere.example/v1/arenas/baton/board']);
  });
  it('a positional arena and a qualified ticket id win over every source', async () => {
    writeProfilesFile({ default: 'fieldhouse', ...profilesOf() });
    await withEnv({ BATON_ARENA: 'baton' }, async () => {
      expect((await mainCapturing(['board', 'docs', '--profile', 'baton', '-i', key])).urls).toEqual([`${URLS.baton}/v1/arenas/docs/board`]);
      expect((await mainCapturing(['board', 'docs', '--arena', 'baton', '-i', key])).urls).toEqual([`${URLS.fieldhouse}/v1/arenas/docs/board`]);
      expect((await mainCapturing(['ticket', 'show', 'docs:B-5', '-i', key])).urls).toEqual([`${URLS.fieldhouse}/v1/arenas/docs/tickets/B-5`]);
      expect((await mainCapturing(['ticket', 'show', 'docs:B-5', '--profile', 'baton', '-i', key])).urls).toEqual([`${URLS.baton}/v1/arenas/docs/tickets/B-5`]);
    });
  });
  it('a bare ticket id reads in the arena in force; plan() takes the planning half', async () => {
    writeProfilesFile({ default: 'fieldhouse', ...profilesOf() });
    expect((await mainCapturing(['ticket', 'history', 'B-5', '-i', key])).urls).toEqual([`${URLS.fieldhouse}/v1/arenas/fieldhouse/tickets/B-5/history`]);
    expect((await mainCapturing(['ticket', 'show', 'B-5', '--profile', 'docs', '-i', key])).urls).toEqual([`${URLS.docs}/v1/arenas/docs/tickets/B-5`]);
    expect((await mainCapturing(['ticket', 'show', 'B-5', '--arena', 'docs', '-i', key])).urls).toEqual([`${URLS.fieldhouse}/v1/arenas/docs/tickets/B-5`]);
    expect((await mainCapturing(['blocked', 'B-7', '-i', key])).urls).toEqual([`${URLS.fieldhouse}/v1/arenas/fieldhouse/tickets/B-7/blocks`]);
    // plan() pure, as every command's request is: the arena in force, in the body too.
    const inForce = { arena: 'fieldhouse', names: [] };
    expect(plan('owner', ['grants'], undefined, undefined, inForce).path).toBe('/v1/owner/fieldhouse/grants');
    expect(plan('owner', ['revoke', 'SHA256:abc'], undefined, undefined, inForce).path).toBe('/v1/owner/fieldhouse/grants/SHA256%3Aabc/revoke');
    expect(plan('owner', ['resolve', 'B-5', 'baton:stalled', 'retry'], undefined, undefined, inForce).path).toBe('/v1/owner/fieldhouse/tickets/fieldhouse%3AB-5/resolve');
    expect(plan('admin', ['grant', '--key', 'ssh-ed25519 AAAA', '--capabilities', 'a'], undefined, undefined, inForce).body?.arena).toBe('fieldhouse');
    expect(plan('board', [], undefined, undefined, inForce).path).toBe('/v1/arenas/fieldhouse/board');
    expect(plan('board', ['docs'], undefined, undefined, inForce).path).toBe('/v1/arenas/docs/board');
    expect(plan('ticket', ['show', 'docs:B-5'], undefined, undefined, inForce).path).toBe('/v1/arenas/docs/tickets/B-5');
    // With no arena in force, the bare id keeps its refusal.
    expect(() => plan('ticket', ['show', 'B-5'])).toThrow('the ticket is <arena>:<id>');
  });
  it('the owner verbs keep their shapes — a named arena wins, the short shape reads the arena in force', () => {
    const inForce = { arena: 'fieldhouse', names: [] };
    expect(plan('owner', ['bar', 'lift', 'docs', 'B-7'], undefined, undefined, inForce)).toEqual({ method: 'POST', path: '/v1/owner/docs/bars/B-7/lift', body: {} });
    expect(plan('owner', ['bar', 'lift', 'B-7'], undefined, undefined, inForce)).toEqual({ method: 'POST', path: '/v1/owner/fieldhouse/bars/B-7/lift', body: {} });
    expect(plan('owner', ['courier', 'revoke', 'docs', 'SHA256:abc'], undefined, undefined, inForce))
      .toEqual({ method: 'POST', path: '/v1/owner/docs/couriers', body: { fingerprint: 'SHA256:abc', revoke: true } });
    expect(plan('owner', ['courier', 'revoke', 'SHA256:abc'], undefined, undefined, inForce))
      .toEqual({ method: 'POST', path: '/v1/owner/fieldhouse/couriers', body: { fingerprint: 'SHA256:abc', revoke: true } });
    expect(plan('owner', ['settings', '--no-required-bars'], undefined, undefined, inForce)).toEqual({ method: 'PUT', path: '/v1/owner/fieldhouse/settings', body: { required_bars: [] } });
    expect(plan('owner', ['settings', '--code-repos', 'a/b'], undefined, undefined, inForce)).toHaveProperty('resolveCodeRepos', { repository: 'fieldhouse', offline: null });
    expect(plan('owner', ['settings', 'docs', '--code-repos', 'a/b'], undefined, undefined, inForce)).toHaveProperty('resolveCodeRepos', { repository: 'docs', offline: null });
    // Without an arena in force, the plain refusals stand — the shapes are not re-read.
    expect(() => plan('owner', ['bar', 'lift', 'B-7'])).toThrow('the bar id is required');
    expect(() => plan('owner', ['courier', 'revoke', 'SHA256:abc'])).toThrow('the key fingerprint is required');
    expect(() => plan('owner', ['settings', '--no-required-bars'])).toThrow('the arena id is required');
  });
  it('a leading-colon id keeps its parse refusal; a bare id with profiles and none in force lists them', () => {
    const inForce = { arena: 'fieldhouse', names: [] };
    expect(() => plan('ticket', ['show', ':B-5'], undefined, undefined, inForce)).toThrow('the ticket is <arena>:<id>');
    expect(() => plan('ticket', ['show', ':B-5'])).toThrow('the ticket is <arena>:<id>');
    expect(() => plan('ticket', ['show', 'B-5'], undefined, undefined, { arena: null, names: ['docs', 'fieldhouse'] }))
      .toThrow('no arena in force and none named — name one, or baton profile use one of: docs, fieldhouse (R-BTN-127)');
  });
  it('an origin that differs from --url/BATON_URL refuses, both named (R-BTN-56: never guess)', async () => {
    writeProfilesFile({ default: 'fieldhouse', ...profilesOf() });
    await expect(mainCapturing(['board', '-i', key, '--url', 'https://another.example'])).rejects.toThrow(
      `the arena in force (fieldhouse, from default) is on origin ${URLS.fieldhouse}, but --url/BATON_URL names https://another.example — never guess across origins (R-BTN-56): make them agree, or drop one`,
    );
    await expect(mainCapturing(['board', '--profile', 'docs', '-i', key, '--url', 'https://another.example'])).rejects.toThrow(
      `the arena in force (docs, from --profile) is on origin ${URLS.docs}, but --url/BATON_URL names https://another.example`,
    );
    const at = checkout('docs', URLS.docs);
    await expect(mainCapturing(['board', '--checkout', at, '-i', key, '--url', URLS.baton])).rejects.toThrow(
      `the arena in force (docs, from --checkout) is on origin ${URLS.docs}, but --url/BATON_URL names ${URLS.baton}`,
    );
    await expect(withEnv({ BATON_URL: 'https://another.example' }, () => mainCapturing(['board', '-i', key]))).rejects.toThrow('never guess across origins (R-BTN-56)');
    // An agreeing one passes, a trailing slash aside.
    expect((await mainCapturing(['board', '-i', key, '--url', `${URLS.fieldhouse}/`])).urls[0]).toMatch(new RegExp(`^${URLS.fieldhouse}/+v1/arenas/fieldhouse/board$`));
    // An --arena id names no origin of its own, so --url names it: no disagreement.
    expect((await mainCapturing(['board', '--arena', 'docs', '-i', key, '--url', URLS.docs])).urls).toEqual([`${URLS.docs}/v1/arenas/docs/board`]);
  });
  it('--arena and --profile naming different arenas refuse, both named', async () => {
    writeProfilesFile({ default: 'fieldhouse', ...profilesOf() });
    await expect(mainCapturing(['board', '--arena', 'docs', '--profile', 'baton', '-i', key]))
      .rejects.toThrow('--arena docs and --profile baton (arena baton) name different arenas — name one (R-BTN-127)');
  });
  it('with profiles and none in force, a command that needs an arena exits 2 listing them — never picking one', async () => {
    writeProfilesFile(profilesOf());
    await expect(mainCapturing(['board', '-i', key])).rejects.toThrow('no arena in force and none named — name one, or baton profile use one of: docs, fieldhouse, baton (R-BTN-127)');
    await expect(mainCapturing(['owner', 'grants', '--dev', '-i', key])).rejects.toThrow('no arena in force');
    await expect(mainCapturing(['ticket', 'show', 'B-5', '-i', key])).rejects.toThrow('no arena in force');
    // With no profiles at all, the plain requirement stands.
    rmSync(profilesFile());
    await expect(mainCapturing(['board', '-i', key])).rejects.toThrow('the arena id is required');
  });
  it('--profile names a profile and --checkout a path: an unknown name refuses listing the profiles', async () => {
    writeProfilesFile(profilesOf());
    await expect(mainCapturing(['board', '--profile', 'nope', '-i', key])).rejects.toThrow('--profile names no profile nope — profiles: docs, fieldhouse, baton (baton profile list)');
    await expect(mainCapturing(['board', '--arena', 'Nope', '-i', key])).rejects.toThrow('--arena Nope: an arena id (R-BTN-47), e.g. docs');
    await expect(withEnv({ BATON_ARENA: 'Nope' }, () => mainCapturing(['board', '-i', key]))).rejects.toThrow('BATON_ARENA Nope: an arena id (R-BTN-47)');
    // A checkout is read as its checkout: origin from its baton_url, arena the repos short name
    // of its remote, else the remote's last segment (admin arena add's own default id).
    const short = checkout('fieldhouse', URLS.fieldhouse, { fh: 'immediately-run/fieldhouse' });
    expect((await mainCapturing(['board', '--checkout', short, '-i', key])).urls).toEqual([`${URLS.fieldhouse}/v1/arenas/fh/board`]);
    const slug = checkout('immediately-run-baton', URLS.baton);
    expect((await mainCapturing(['board', '--checkout', slug, '-i', key])).urls).toEqual([`${URLS.baton}/v1/arenas/immediately-run-baton/board`]);
    // A relative --checkout resolves against the working directory; BATON_CHECKOUT reads the same.
    expect((await mainCapturing(['board', '--checkout', 'immediately-run-baton', '-i', key])).urls).toEqual([`${URLS.baton}/v1/arenas/immediately-run-baton/board`]);
    expect((await withEnv({ BATON_CHECKOUT: short }, () => mainCapturing(['board', '-i', key]))).urls).toEqual([`${URLS.fieldhouse}/v1/arenas/fh/board`]);
    // A remote whose last segment is no arena id refuses, naming the checkout.
    const odd = checkout('Odd_Name', URLS.baton);
    await expect(mainCapturing(['board', '--checkout', odd, '-i', key])).rejects.toThrow(`${odd}: its remote (immediately-run/odd_name) names no arena id — name the arena with --arena`);
  });
  it('a checkout with no baton_url names the checkout; a malformed profiles.json names the file and the field', async () => {
    const bare = join(dir, 'bare');
    mkdirSync(bare, { recursive: true });
    writeProfilesFile(profilesOf());
    await expect(mainCapturing(['board', '--checkout', bare, '-i', key])).rejects.toThrow(`${bare}: no .baton/baton.json baton_url — a checkout names its Baton (R-BTN-56)`);
    await expect(withEnv({ BATON_CHECKOUT: bare }, () => mainCapturing(['board', '-i', key]))).rejects.toThrow(`${bare}: no .baton/baton.json baton_url`);
    writeProfilesFile({ profiles: { docs: { origin: 'nope', arena: 'docs' } } });
    await expect(mainCapturing(['board', '-i', key])).rejects.toThrow(`${profilesFile()}: profiles.docs.origin: an origin`);
    await expect(mainCapturing(['profile', 'list'])).rejects.toThrow(`${profilesFile()}: profiles.docs.origin: an origin`);
    writeFileSync(profilesFile(), '{');
    await expect(mainCapturing(['board', 'docs', '-i', key])).rejects.toThrow(`${profilesFile()}: profiles.json: not JSON`);
  });
});

describe('resolveArena and checkoutInForce: the pure halves', () => {
  it('resolveArena: the source of each win, the origin it carries, and the names for the none-in-force listing', () => {
    const file = parseProfiles(JSON.stringify({ default: 'fieldhouse', ...profilesOf({ relay: { origin: URLS.baton, arena: 'baton', checkout: '/w/relay' } }) }), 'x');
    expect(resolveArena({ env: {}, file })).toEqual({
      inForce: { arena: 'fieldhouse', origin: URLS.fieldhouse, profile: 'fieldhouse', checkout: null, source: 'default' },
      names: ['docs', 'fieldhouse', 'baton', 'relay'],
    });
    expect(resolveArena({ arena: 'docs', env: { BATON_ARENA: 'baton' }, file }).inForce)
      .toEqual({ arena: 'docs', origin: URLS.fieldhouse, profile: null, checkout: null, source: '--arena' });
    expect(resolveArena({ profile: 'relay', env: { BATON_ARENA: 'docs' }, file }).inForce)
      .toEqual({ arena: 'baton', origin: URLS.baton, profile: 'relay', checkout: '/w/relay', source: '--profile' });
    // --arena agreeing with --profile keeps the profile's origin and checkout, the source --arena.
    expect(resolveArena({ arena: 'baton', profile: 'relay', env: {}, file }).inForce)
      .toEqual({ arena: 'baton', origin: URLS.baton, profile: 'relay', checkout: '/w/relay', source: '--arena' });
    expect(resolveArena({ env: { BATON_ARENA: 'baton' }, file }).inForce?.source).toBe('BATON_ARENA');
    // An empty flag or variable is no source.
    expect(resolveArena({ arena: '', env: { BATON_ARENA: '' }, file }).inForce?.source).toBe('default');
    const at = checkout('docs', URLS.docs);
    expect(resolveArena({ checkout: 'docs', env: { BATON_ARENA: 'baton' }, file, cwd: dir }).inForce)
      .toEqual({ arena: 'docs', origin: URLS.docs, profile: null, checkout: at, source: '--checkout' });
    expect(resolveArena({ env: { BATON_CHECKOUT: at }, file }).inForce?.source).toBe('BATON_CHECKOUT');
    // None in force: null, the names kept; no file: no names.
    const none = parseProfiles(JSON.stringify(profilesOf()), 'x');
    expect(resolveArena({ env: {}, file: none })).toEqual({ inForce: null, names: ['docs', 'fieldhouse', 'baton'] });
    expect(resolveArena({ arena: 'docs', env: {}, file: none }).inForce?.origin).toBeNull();
    expect(resolveArena({ env: {}, file: null })).toEqual({ inForce: null, names: [] });
    expect(() => resolveArena({ profile: 'nope', env: {}, file: null })).toThrow('--profile names no profile nope — no profiles configured (baton profile list)');
    // The origin check: an id alone is never vouched for; a profile or a checkout is.
    expect(() => resolveArena({ env: {}, file, explicitUrl: URLS.docs })).toThrow(`the arena in force (fieldhouse, from default) is on origin ${URLS.fieldhouse}, but --url/BATON_URL names ${URLS.docs}`);
    expect(resolveArena({ env: {}, file, explicitUrl: `${URLS.fieldhouse}/` }).inForce?.arena).toBe('fieldhouse');
    expect(resolveArena({ env: { BATON_ARENA: 'docs' }, file, explicitUrl: URLS.docs }).inForce?.origin).toBe(URLS.fieldhouse);
    expect(resolveArena({ env: {}, file, explicitUrl: '' }).inForce?.arena).toBe('fieldhouse');
  });
  it('resolveArena reads profiles.json from its path when no file is given', () => {
    writeProfilesFile({ default: 'docs', ...profilesOf() });
    expect(resolveArena({ env: { XDG_CONFIG_HOME: cfg } }).inForce?.arena).toBe('docs');
    expect(resolveArena({ env: {}, path: profilesFile() }).inForce?.arena).toBe('docs');
    expect(resolveArena({ env: {}, path: join(dir, 'absent.json') })).toEqual({ inForce: null, names: [] });
  });
  it('checkoutInForce: --checkout, else --profile\'s checkout, else BATON_CHECKOUT, else the working directory', () => {
    const env = { XDG_CONFIG_HOME: cfg };
    writeProfilesFile({ profiles: { relay: { origin: URLS.baton, arena: 'baton', checkout: '/w/relay' }, bare: { origin: URLS.baton, arena: 'baton' } } });
    expect(checkoutInForce({ checkout: '/a/checkout', profile: 'relay', env: { ...env, BATON_CHECKOUT: '/b' } })).toBe('/a/checkout');
    expect(checkoutInForce({ checkout: 'rel', env, cwd: '/c' })).toBe('/c/rel');
    expect(checkoutInForce({ profile: 'relay', env: { ...env, BATON_CHECKOUT: '/b' } })).toBe('/w/relay');
    expect(checkoutInForce({ env: { ...env, BATON_CHECKOUT: '/b' } })).toBe('/b');
    expect(checkoutInForce({ env: { ...env, BATON_CHECKOUT: 'b' }, cwd: '/c' })).toBe('/c/b');
    expect(checkoutInForce({ env, cwd: '/c' })).toBe('/c');
    expect(() => checkoutInForce({ profile: 'bare', env })).toThrow(`the profile bare names no checkout — baton profile add bare --arena baton --origin ${URLS.baton} --checkout <path> names one, or pass --checkout <path>`);
    expect(() => checkoutInForce({ profile: 'nope', env })).toThrow('--profile names no profile nope — profiles: relay, bare (baton profile list)');
    expect(() => checkoutInForce({ profile: 'nope', env: { XDG_CONFIG_HOME: join(dir, 'empty') } })).toThrow('--profile names no profile nope and no profiles.json is configured (baton profile list)');
  });
});
