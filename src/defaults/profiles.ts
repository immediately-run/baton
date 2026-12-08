// profiles.ts — the CLI's three words and its saved entries (BATON_SPEC §11.3 R-BTN-127, B-358):
// `--arena <id>` names an arena, `--checkout <path>` a working copy, `--profile <name>` a saved
// entry in `~/.config/baton/profiles.json`, beside keys.json, origins.json and runner.json
// (R-BTN-137). `BATON_ARENA` is the environment's arena id and `BATON_CHECKOUT` its checkout. A
// profile is a convenience, never a boundary: it grants nothing, and every request is still
// signed and checked as without it.
//
// The arena in force is the first of `--arena`, `--profile`'s arena, `--checkout`'s arena,
// `BATON_ARENA`, `BATON_CHECKOUT`'s arena and the default profile's — never a guess: `--arena`
// and `--profile` naming different arenas refuse, both named; an origin that disagrees with
// `--url`/`BATON_URL` refuses, both named (R-BTN-56); and with profiles and none in force a
// command that needs an arena refuses, listing them. `profile *` is local: it calls no server, so
// a refusal is thrown and the CLI prints it as one `baton: …` line, exit 2.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { ORIGIN, REPOSITORY_ID } from '../core/validate';
import { readSettingsJson } from './tickets-config';
import { remoteSlug } from './remote-slug';
import { profilesPath } from '../client/config.mjs';

/** One profile as profiles.json holds it: the origin its arena's Baton serves (a checkout's
 *  `baton_url`, R-BTN-56), the arena id, and — when the operator named one — a checkout of it. */
export interface Profile {
  origin: string;
  arena: string;
  checkout?: string;
}

/** profiles.json: `{default?: <name>, profiles: {<name>: {origin, arena, checkout?}}}`. A name
 *  defaults to the arena id and matches its pattern; `default` names a profile. */
export interface ProfilesFile {
  default?: string;
  profiles: Record<string, Profile>;
}

/** The refusal's shape: `<file>: <field>: <why>`, one line, exit 2 thrown. */
function bad(what: string, field: string, why: string): never {
  throw new Error(`${what}: ${field}: ${why}`);
}

/** The retired file beside profiles.json, which `profile import-homes` reads. */
export const homesPathBeside = (path: string): string => join(dirname(path), 'homes.json');

/** profiles.json as it must be, validated through src/core/validate.ts's patterns: a profile
 *  name and its `arena` are arena ids (R-BTN-47), its `origin` an origin (R-BTN-137). */
export function parseProfiles(text: string, what: string): ProfilesFile {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return bad(what, 'profiles.json', 'not JSON');
  }
  const shape = '{default?: <name>, profiles: {<name>: {origin, arena, checkout?}}}';
  if (json == null || typeof json !== 'object' || Array.isArray(json)) bad(what, 'profiles.json', `the file is ${shape}`);
  const { default: def, profiles, ...rest } = json as Record<string, unknown>;
  for (const key of Object.keys(rest)) bad(what, key, 'unknown key — the file keeps default and profiles');
  if (profiles == null || typeof profiles !== 'object' || Array.isArray(profiles)) bad(what, 'profiles', 'an object {<name>: {origin, arena, checkout?}}');
  const out: Record<string, Profile> = {};
  for (const [name, entry] of Object.entries(profiles as Record<string, unknown>)) {
    if (!REPOSITORY_ID.test(name)) bad(what, `profiles.${name}`, 'a profile name is like an arena id (R-BTN-47): lowercase, a letter first, at most 40 of [a-z0-9-]');
    if (entry == null || typeof entry !== 'object' || Array.isArray(entry)) bad(what, `profiles.${name}`, 'an object {origin, arena, checkout?}');
    const { origin, arena, checkout, ...extra } = entry as Record<string, unknown>;
    for (const key of Object.keys(extra)) bad(what, `profiles.${name}.${key}`, 'unknown key — a profile keeps origin, arena and checkout');
    if (typeof origin !== 'string' || !ORIGIN.test(origin)) bad(what, `profiles.${name}.origin`, 'an origin (R-BTN-137): scheme and host, no path, no trailing slash, e.g. https://baton.immediately.run');
    if (typeof arena !== 'string' || !REPOSITORY_ID.test(arena)) bad(what, `profiles.${name}.arena`, 'an arena id (R-BTN-47), e.g. docs');
    if (checkout !== undefined && (typeof checkout !== 'string' || checkout === '')) bad(what, `profiles.${name}.checkout`, 'a checkout path');
    out[name] = { origin, arena, ...(checkout != null ? { checkout } : {}) };
  }
  if (def !== undefined && (typeof def !== 'string' || !(def in out))) bad(what, 'default', 'names one of profiles');
  return { ...(def !== undefined ? { default: def as string } : {}), profiles: out };
}

/** The refusal a retired homes.json beside no profiles.json gets (R-BTN-127): exit 2, naming
 *  the move. */
export function homesMoved(homes: string): Error {
  return new Error(`${homes} is retired: the CLI's saved entries are profiles now — run baton profile import-homes to write them, then remove ${homes} (R-BTN-127, B-358)`);
}

/** profiles.json read (null when absent). A malformed file refuses naming the file and the
 *  field; a homes.json with no profiles.json beside it refuses, naming `profile import-homes`. */
export function readProfiles(path: string = profilesPath()): ProfilesFile | null {
  if (!existsSync(path)) {
    const homes = homesPathBeside(path);
    if (existsSync(homes)) throw homesMoved(homes);
    return null;
  }
  return parseProfiles(readFileSync(path, 'utf8'), path);
}

/** profiles.json as `profile use|add|remove|import-homes` leave it: one JSON object, a trailing
 *  newline, the profiles in name order. The config directory is made when it is not there. */
export function writeProfiles(path: string, file: ProfilesFile): void {
  mkdirSync(dirname(path), { recursive: true });
  const profiles = Object.fromEntries(Object.keys(file.profiles).sort().map((name) => [name, file.profiles[name]]));
  writeFileSync(path, `${JSON.stringify({ ...(file.default != null ? { default: file.default } : {}), profiles }, null, 2)}\n`);
}

/** Two origins equal with only a trailing slash apart. */
export const sameOrigin = (a: string, b: string): boolean => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

/** The origin a checkout's `.baton/baton.json` `baton_url` names, or the refusal naming the
 *  checkout (R-BTN-56). */
function batonUrlOf(checkout: string, settings: ReturnType<typeof readSettingsJson>): string {
  if (!settings.baton_url) throw new Error(`${checkout}: no .baton/baton.json baton_url — a checkout names its Baton (R-BTN-56)`);
  return settings.baton_url.replace(/\/+$/, '');
}

/** The arena a checkout names, and its origin: `baton_url` from its `.baton/baton.json`
 *  (R-BTN-56), and the settings' `repos` short name for the checkout's remote, else the remote's
 *  last path segment lowercased — `admin arena add`'s own default id. */
export function arenaOfCheckout(checkout: string): Profile & { checkout: string } {
  const settings = readSettingsJson(checkout);
  const origin = batonUrlOf(checkout, settings);
  const slug = remoteSlug(checkout)?.toLowerCase() ?? null;
  const short = slug != null ? Object.entries(settings.repos ?? {}).find(([, path]) => path.toLowerCase() === slug)?.[0] : undefined;
  const arena = short ?? (slug != null ? (slug.split('/').at(-1) ?? '') : '');
  if (!REPOSITORY_ID.test(arena)) {
    throw new Error(`${checkout}: its remote (${slug ?? 'none'}) names no arena id — name the arena with --arena, or save the checkout as a profile: baton profile add <name> --arena <id> --checkout ${checkout}`);
  }
  return { origin, arena, checkout };
}

/** Where the arena in force came from — `baton profile show` prints it. */
export type ArenaSource = '--arena' | '--profile' | '--checkout' | 'BATON_ARENA' | 'BATON_CHECKOUT' | 'default';

/** The arena in force: its id; the origin the profile or checkout that named it serves (null
 *  when only an id named it and no profile is in force); the profile's name, if one. */
export interface ArenaInForce {
  arena: string;
  origin: string | null;
  profile: string | null;
  checkout: string | null;
  source: ArenaSource;
}

export interface ArenaResolution {
  inForce: ArenaInForce | null;
  names: string[];
}

export interface ArenaFlags {
  arena?: string;
  profile?: string;
  checkout?: string;
}

/** The arena in force (R-BTN-127): `--arena`, `--profile`'s arena, `--checkout`'s, `BATON_ARENA`,
 *  `BATON_CHECKOUT`'s, then the default profile's. `--arena` and `--profile` naming different
 *  arenas refuse, both named. An origin read from a profile or a checkout that differs from
 *  `explicitUrl` — the `--url` flag or `BATON_URL`, never a default — refuses, both named. */
export function resolveArena(opts: ArenaFlags & { env?: NodeJS.ProcessEnv; explicitUrl?: string | null; file?: ProfilesFile | null; path?: string; cwd?: string } = {}): ArenaResolution {
  const env = opts.env ?? process.env;
  const file = 'file' in opts ? opts.file : readProfiles(opts.path ?? profilesPath(env));
  const names = file ? Object.keys(file.profiles) : [];
  const listing = names.length ? `profiles: ${names.join(', ')}` : 'no profiles configured';
  const given = (v: string | undefined): v is string => v !== undefined && v !== '';
  const byName = (name: string, source: ArenaSource): ArenaInForce => {
    const p = file?.profiles[name];
    if (!p) throw new Error(`${source === 'default' ? 'the default' : source} names no profile ${name} — ${listing} (baton profile list)`);
    return { arena: p.arena, origin: p.origin, profile: name, checkout: p.checkout ?? null, source };
  };
  const byCheckout = (path: string, source: ArenaSource): ArenaInForce => {
    const at = arenaOfCheckout(resolve(opts.cwd ?? process.cwd(), path));
    return { arena: at.arena, origin: at.origin, profile: null, checkout: at.checkout, source };
  };
  const byId = (id: string, source: ArenaSource): ArenaInForce => {
    if (!REPOSITORY_ID.test(id)) throw new Error(`${source} ${id}: an arena id (R-BTN-47), e.g. docs`);
    // An id alone names no origin: the default profile's, when there is one, as a fallback that
    // never refuses against --url/BATON_URL.
    const fallback = file?.default != null ? file.profiles[file.default] : undefined;
    return { arena: id, origin: fallback?.origin ?? null, profile: null, checkout: null, source };
  };
  const profile = given(opts.profile) ? byName(opts.profile, '--profile') : null;
  let inForce: ArenaInForce | null;
  if (given(opts.arena)) {
    const named = byId(opts.arena, '--arena');
    if (profile && profile.arena !== named.arena) {
      throw new Error(`--arena ${named.arena} and --profile ${profile.profile} (arena ${profile.arena}) name different arenas — name one (R-BTN-127)`);
    }
    inForce = profile ? { ...profile, source: '--arena' } : named;
  } else if (profile) inForce = profile;
  else if (given(opts.checkout)) inForce = byCheckout(opts.checkout, '--checkout');
  else if (given(env.BATON_ARENA)) inForce = byId(env.BATON_ARENA, 'BATON_ARENA');
  else if (given(env.BATON_CHECKOUT)) inForce = byCheckout(env.BATON_CHECKOUT, 'BATON_CHECKOUT');
  else if (file?.default != null) inForce = byName(file.default, 'default');
  else inForce = null;
  const vouched = inForce != null && inForce.origin != null && inForce.source !== '--arena' && inForce.source !== 'BATON_ARENA';
  if (vouched && opts.explicitUrl != null && opts.explicitUrl !== '' && !sameOrigin(inForce!.origin!, opts.explicitUrl)) {
    throw new Error(`the arena in force (${inForce!.arena}, from ${inForce!.source}) is on origin ${inForce!.origin}, but --url/BATON_URL names ${opts.explicitUrl} — never guess across origins (R-BTN-56): make them agree, or drop one`);
  }
  return { inForce, names };
}

/** The checkout in force (R-BTN-127): `--checkout`, else `--profile`'s checkout, else
 *  `BATON_CHECKOUT`, else the working directory. `baton run` and `baton runner start` work it;
 *  a `--profile` with no checkout refuses there. */
export function checkoutInForce(opts: ArenaFlags & { env?: NodeJS.ProcessEnv; path?: string; cwd?: string } = {}): string {
  const env = opts.env ?? process.env;
  const cwd = opts.cwd ?? process.cwd();
  if (opts.checkout) return resolve(cwd, opts.checkout);
  if (opts.profile) {
    const file = readProfiles(opts.path ?? profilesPath(env));
    const p = file?.profiles[opts.profile];
    if (!p) throw new Error(`--profile names no profile ${opts.profile}${file ? ` — profiles: ${Object.keys(file.profiles).join(', ')}` : ' and no profiles.json is configured'} (baton profile list)`);
    if (p.checkout == null) {
      throw new Error(`the profile ${opts.profile} names no checkout — baton profile add ${opts.profile} --arena ${p.arena} --origin ${p.origin} --checkout <path> names one, or pass --checkout <path>`);
    }
    return p.checkout;
  }
  if (env.BATON_CHECKOUT) return resolve(cwd, env.BATON_CHECKOUT);
  return cwd;
}

/** The help `baton profile --help` prints. */
export function profilesHelp(): string[] {
  return [
    'baton profile list                                            the profiles, the default marked',
    'baton profile use <name>                                      make <name> the default profile',
    'baton profile add [<name>] --arena <id> [--origin <url>] [--checkout <path>]',
    '                   <name> defaults to the arena id; with --checkout the origin is read',
    '                   from its .baton/baton.json (baton_url) and an --origin that differs is',
    '                   refused; without one, --origin is required',
    'baton profile remove <name>                                   remove the profile (and the default, if it was)',
    'baton profile show [--arena <id>] [--profile <name>] [--checkout <path>]',
    '                                                              the arena in force, and where it came from',
    'baton profile import-homes                                    write profiles.json from a retired homes.json',
    '',
    `The profiles live in ${profilesPath()} — {default?: <name>, profiles: {<name>: {origin,`,
    'arena, checkout?}}}. A profile grants nothing: every request is still signed and checked as',
    'without it. Three words, one meaning each: --arena <id> names an arena, --checkout <path> a',
    'working copy, --profile <name> a saved entry; BATON_ARENA is an arena id and BATON_CHECKOUT a',
    'path. The arena in force is the first of --arena, --profile, --checkout, BATON_ARENA,',
    "BATON_CHECKOUT and the default profile; it supplies a command's missing <arena>, the arena a",
    'bare ticket id is read in, and the origin a missing --url/BATON_URL calls (R-BTN-127).',
  ];
}

export interface ProfilesIo {
  log?: (line: string) => void;
  env?: NodeJS.ProcessEnv;
  /** profiles.json's path, for a test of its own; the default is profilesPath's. */
  path?: string;
  /** The directory a relative --checkout resolves against (a test's stand-in for the cwd). */
  cwd?: string;
}

/** Each `--flag value` of `rest` among `allowed`, and the positionals; anything else refuses. */
function flagsOf(rest: string[], allowed: string[], command: string, positionals: number): { flags: Record<string, string>; positional: string[] } {
  const flags: Record<string, string> = {};
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (allowed.includes(a)) {
      const v = rest[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      flags[a.slice(2)] = v;
    } else if (a.startsWith('--')) throw new Error(`${a}: not a flag of baton profile ${command}${allowed.length ? ` (${allowed.join(', ')})` : ''}`);
    else if (positional.length >= positionals) throw new Error(`${a}: baton profile ${command} takes ${positionals ? `one ${positionals === 1 ? 'name' : 'argument'}` : 'no argument'}`);
    else positional.push(a);
  }
  return { flags, positional };
}

/** `baton profile list | use | add | remove | show | import-homes` (R-BTN-127) — local
 *  configuration, no request. Exit 0 when the command did what it says; a refusal throws, and
 *  the CLI prints it as one `baton: …` line, exiting 2. */
export function profileMain(argv: string[], io: ProfilesIo = {}): number {
  const log = io.log ?? ((l: string) => process.stdout.write(`${l}\n`));
  const env = io.env ?? process.env;
  const path = io.path ?? profilesPath(env);
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') {
    for (const line of profilesHelp()) log(line);
    return 0;
  }
  const [command, ...rest] = argv;
  if (command === 'import-homes') {
    flagsOf(rest, [], command, 0);
    const homes = homesPathBeside(path);
    if (existsSync(path)) throw new Error(`${path} exists — import-homes writes it only where there is none; edit it with baton profile add | remove`);
    if (!existsSync(homes)) throw new Error(`no ${homes} to import`);
    let json: unknown;
    try {
      json = JSON.parse(readFileSync(homes, 'utf8'));
    } catch {
      throw new Error(`${homes}: not JSON`);
    }
    const old = (json ?? {}) as { default?: unknown; homes?: Record<string, { origin?: unknown; repository?: unknown; checkout?: unknown }> };
    const profiles: Record<string, unknown> = {};
    for (const [name, h] of Object.entries(old.homes ?? {})) {
      profiles[name] = { origin: h?.origin, arena: h?.repository, ...(h?.checkout != null ? { checkout: h.checkout } : {}) };
    }
    // Validated as profiles.json is read: a bad entry refuses, naming the field, and nothing is written.
    const file = parseProfiles(JSON.stringify({ ...(old.default != null ? { default: old.default } : {}), profiles }), homes);
    writeProfiles(path, file);
    log(`wrote ${path}: ${Object.keys(file.profiles).length} profile(s) from ${homes}, each home's repository as its arena${file.default ? `, default ${file.default}` : ''} — remove ${homes} when you are done with it`);
    return 0;
  }
  const file = readProfiles(path);
  const names = file ? Object.keys(file.profiles) : [];
  const listing = names.length ? `profiles: ${names.join(', ')}` : 'no profiles configured';
  if (command === 'list') {
    flagsOf(rest, [], command, 0);
    if (!file || !names.length) {
      log('no profiles configured — baton profile add <name> --arena <id> --origin <url> [--checkout <path>]');
      return 0;
    }
    for (const name of names) {
      const p = file.profiles[name];
      log(`${file.default === name ? '*' : ' '} ${name}  ${p.arena}  ${p.origin}${p.checkout ? `  ${p.checkout}` : ''}`);
    }
    log(`* the default (baton profile use <name> moves it) — ${path}`);
    return 0;
  }
  if (command === 'show') {
    const { flags } = flagsOf(rest, ['--arena', '--profile', '--checkout'], command, 0);
    const { inForce } = resolveArena({ ...flags, env, file, cwd: io.cwd });
    if (!inForce) {
      log(`no arena in force — ${listing}`);
      return 0;
    }
    log(`arena in force: ${inForce.arena}${inForce.profile ? ` (profile ${inForce.profile})` : ''}${inForce.origin ? `, origin ${inForce.origin}` : ''}${inForce.checkout ? `, checkout ${inForce.checkout}` : ''}`);
    log(`from ${inForce.source}${inForce.source === 'default' ? ' (the default profile; --arena, --profile, --checkout, BATON_ARENA or BATON_CHECKOUT overrides it)' : ''}`);
    return 0;
  }
  if (command === 'use') {
    const { positional: [name] } = flagsOf(rest, [], command, 1);
    if (!name) throw new Error('baton profile use <name> — the profile to make the default');
    if (!file || !(name in file.profiles)) throw new Error(`no profile ${name} — ${listing} (baton profile list)`);
    writeProfiles(path, { ...file, default: name });
    const p = file.profiles[name];
    log(`default profile: ${name} — arena ${p.arena}, origin ${p.origin}`);
    return 0;
  }
  if (command === 'remove') {
    const { positional: [name] } = flagsOf(rest, [], command, 1);
    if (!name) throw new Error('baton profile remove <name> — the profile to remove');
    if (!file || !(name in file.profiles)) throw new Error(`no profile ${name} — ${listing} (baton profile list)`);
    const { [name]: _removed, ...kept } = file.profiles;
    const wasDefault = file.default === name;
    writeProfiles(path, { profiles: kept, ...(wasDefault || file.default == null ? {} : { default: file.default }) });
    log(`removed profile ${name}${wasDefault ? ' (the default with it — baton profile use <name> names the next)' : ''}`);
    return 0;
  }
  if (command === 'add') {
    const { flags, positional } = flagsOf(rest, ['--arena', '--origin', '--checkout'], command, 1);
    const name = positional[0] ?? flags.arena;
    if (!name) throw new Error('baton profile add [<name>] --arena <id> [--origin <url>] [--checkout <path>]');
    if (!REPOSITORY_ID.test(name)) throw new Error(`${name}: a profile name is like an arena id (R-BTN-47): lowercase, a letter first, at most 40 of [a-z0-9-]`);
    if (!flags.arena) throw new Error('--arena is required — the arena\'s id, e.g. docs');
    if (!REPOSITORY_ID.test(flags.arena)) throw new Error(`--arena ${flags.arena}: an arena id (R-BTN-47), e.g. docs`);
    let origin = flags.origin;
    let checkout: string | undefined;
    if (flags.checkout != null) {
      checkout = resolve(io.cwd ?? process.cwd(), flags.checkout);
      if (!existsSync(checkout) || !statSync(checkout).isDirectory()) throw new Error(`--checkout ${checkout}: not a directory`);
      const url = batonUrlOf(checkout, readSettingsJson(checkout));
      if (origin != null && !sameOrigin(origin, url)) {
        throw new Error(`--origin ${origin} differs from ${checkout}'s baton_url ${url} (R-BTN-56) — never guess across origins: drop --origin, or make them agree`);
      }
      origin = url;
    }
    if (origin == null) throw new Error('--origin is required without --checkout (or name a checkout whose .baton/baton.json baton_url is its origin)');
    if (!ORIGIN.test(origin)) throw new Error(`--origin ${origin}: an origin (R-BTN-137): scheme and host, no path, no trailing slash, e.g. https://baton.immediately.run`);
    const replaced = file?.profiles[name] != null;
    writeProfiles(path, { ...(file ?? { profiles: {} }), profiles: { ...(file?.profiles ?? {}), [name]: { origin, arena: flags.arena, ...(checkout != null ? { checkout } : {}) } } });
    log(`profile ${name}: arena ${flags.arena}, origin ${origin}${checkout ? `, checkout ${checkout}` : ''}${replaced ? ' (replaced the previous profile of that name)' : ''}`);
    return 0;
  }
  throw new Error(`${command}: baton profile list | use <name> | add [<name>] --arena <id> [--origin <url>] [--checkout <path>] | remove <name> | show | import-homes`);
}

export { profilesPath };
