// arena.mjs — the CLI's arena names beside the old ones (BATON_SPEC §11.3 R-BTN-127, B-358 stage 3,
// S-BTN-413). "Arena" is the word for what the CLI called a home and a registered repository
// (the front's terminology note): `--arena` is `--home`, `BATON_ARENA` is `BATON_HOME`, and the
// noun `arena` is `repo` (`baton arena sync`, `baton admin arena add`, `baton owner arena resync`)
// or, for the homes.json verbs, `home` (`baton arena list | use | add | remove | show`). Each
// pair is one value: the new name is rewritten to the old before any command reads its
// arguments, so the two can never reach different code. Two names given with different values
// refuse, both named — never reconciled. An old name still works and says, on stderr, which new
// name replaces it, until the owner retires the old names (B-358 stage 5).
//
// `--repo DIR` (a checkout directory) is not an arena and keeps its name (the owner, 2026-12-08).

/** The options whose next argument is their value, before the command's own words. */
const VALUED = new Set(['-i', '--url', '--home', '--arena']);
/** `baton home`'s verbs (B-121), which `baton arena` takes too: its other verbs are `repo`'s. */
const HOME_VERBS = new Set(['list', 'use', 'add', 'remove', 'show', 'help', '--help', '-h']);

/** The positions of the command's words — the role (`admin`, `owner`, `repo`, `home`, …) and,
 *  after `admin` or `owner`, the noun — skipping `--dev` and the connection options with their
 *  values. */
function words(argv, end) {
  const at = [];
  for (let i = 0; i < end && at.length < 2; i++) {
    if (VALUED.has(argv[i])) { i++; continue; }
    if (argv[i].startsWith('-')) continue;
    at.push(i);
  }
  return at;
}

/** The arguments and environment a command reads, with every arena name rewritten to the old
 *  name it aliases. `env` is changed in place (`BATON_ARENA` sets `BATON_HOME`, which the
 *  repository commands and the runner read) so a child process inherits the same arena.
 *  `warn` takes each deprecation line. Throws when two names disagree.
 *  @param {string[]} argv @param {Record<string, string | undefined>} [env]
 *  @param {(line: string) => void} [warn] @returns {string[]} */
export function arenaArgs(argv, env = process.env, warn = (line) => { process.stderr.write(`${line}\n`); }) {
  const end = argv.indexOf('--') === -1 ? argv.length : argv.indexOf('--');
  const out = argv.slice();
  const said = new Set();
  const deprecated = (old, now) => {
    if (said.has(old)) return;
    said.add(old);
    warn(`baton: ${old} is the old name of ${now} (B-358); both work until the owner retires the old name`);
  };

  // The flag: every `--arena X` before `--` becomes `--home X`; a `--home` beside it must agree.
  const values = { '--arena': [], '--home': [] };
  for (let i = 0; i < end; i++) {
    if (out[i] !== '--arena' && out[i] !== '--home') continue;
    const v = out[i + 1];
    if (v === undefined || v === '--') throw new Error(`${out[i]} needs a value`);
    values[out[i]].push([i, v]);
    i++;
  }
  const given = [...values['--arena'], ...values['--home']].map(([, v]) => v);
  if (new Set(given).size > 1) {
    const named = [...values['--arena'].map(([, v]) => `--arena ${v}`), ...values['--home'].map(([, v]) => `--home ${v}`)];
    throw new Error(`${named.join(' and ')} disagree — name the arena once, or make them agree`);
  }
  if (values['--home'].length) deprecated('--home', '--arena');
  // Both named with one value: keep the first, drop the rest, so a command reads it once.
  const flags = [...values['--arena'], ...values['--home']].map(([i]) => i).sort((a, b) => a - b);
  for (const i of flags) out[i] = '--home';
  for (const i of flags.slice(1).reverse()) out.splice(i, 2);

  // The variable: `BATON_ARENA` sets `BATON_HOME`; both set must agree.
  const arena = env.BATON_ARENA || undefined;
  const home = env.BATON_HOME || undefined;
  if (arena != null && home != null && arena !== home) {
    throw new Error(`BATON_ARENA=${arena} and BATON_HOME=${home} disagree — set the arena once, or make them agree`);
  }
  if (arena != null) env.BATON_HOME = arena;
  else if (home != null) deprecated('BATON_HOME', 'BATON_ARENA');

  // The noun: `arena` is `repo` (or `home`, for homes.json's verbs); `arenas` is `admin repos`.
  const cut = out.indexOf('--') === -1 ? out.length : out.indexOf('--');
  const [role, noun] = words(out, cut);
  if (role === undefined) return out;
  if (out[role] === 'arena') {
    out[role] = noun === undefined || HOME_VERBS.has(out[noun]) ? 'home' : 'repo';
  } else if (out[role] === 'repo') {
    deprecated('`baton repo`', '`baton arena`');
  } else if (out[role] === 'home') {
    deprecated('`baton home`', '`baton arena`');
  } else if ((out[role] === 'admin' || out[role] === 'owner') && noun !== undefined) {
    const r = out[role];
    if (out[noun] === 'arena') out[noun] = 'repo';
    else if (r === 'admin' && out[noun] === 'arenas') out[noun] = 'repos';
    else if (out[noun] === 'repo') deprecated(`\`baton ${r} repo\``, `\`baton ${r} arena\``);
    else if (r === 'admin' && out[noun] === 'repos') deprecated('`baton admin repos`', '`baton admin arenas`');
  }
  return out;
}
