// dibber.ts — Dibber, the writer of every ticket file (B-326; BATON_SPEC §4.2 R-BTN-74, §4.3
// R-BTN-199). Baton's CLI files no ticket and writes no status: `dibber` does, with Baton as its
// coordinator — the command `.dibber/config.json` names prints the whole id Baton hands out,
// prefix included (`baton tickets next ticket-<prefix> --coordinator` → `B-512`, B-512), which
// Dibber 0.6.0 and later take as it is (DIB-41). Two things here:
//
// - **The pin.** A leg runs only the `dibber` its stub pins: the `dibber` version in
//   `.dibber/config.json`, else `.baton/baton.json`, else this release's `DIBBER_VERSION`, run as
//   `npx --yes @immediately-run/dibber@<version>` — never a command a ticket or a branch names.
//   The host's `BATON_DIBBER` (a command, split as `agent_command` is) wins, as
//   `BATON_AGENT_WRAPPER` does: the runner host's choice, for a host with its own install and for
//   a test's stand-in.
// - **The settings `baton repo init` writes.** `.dibber/config.json` beside `.baton/baton.json`:
//   `store` from `items`, `prefix` from `ticket_prefix`, and the coordinator from a fixed
//   template. Over an existing file it adds what is missing and never overwrites a value.
import { splitWords } from './agent-words';
import { BATON_SETTINGS_PATH, DIBBER_CONFIG_PATH as CONFIG, DIBBER_PACKAGE, dibberPin, readDibberConfig } from './dibber-pin.mjs';
import { DIBBER_READS, DIBBER_VERSION, parseDibberFormatVersion, parseVersion } from '../shared/versions.mjs';
export { DIBBER_VERSION } from '../shared/versions.mjs';

export { readDibberConfig, DIBBER_PACKAGE, DIBBER_CONFIG_PATH } from './dibber-pin.mjs';

/** Translate only the fields Baton needs. Legacy arenas without the file keep their old settings. */
export function storeSettings(config: Record<string, unknown> | null, legacy: { items?: unknown; ticket_prefix?: unknown }): { items?: string; ticket_prefix?: string } {
  if (config === null) return {
    items: typeof legacy.items === 'string' ? legacy.items.trim() || undefined : undefined,
    ticket_prefix: typeof legacy.ticket_prefix === 'string' ? legacy.ticket_prefix.trim() || undefined : undefined,
  };
  const { store, prefix } = config;
  if (store !== undefined && (typeof store !== 'string' || !store || store.startsWith('/') || store.includes('\\') || store.split('/').includes('..'))) {
    throw new Error(`${CONFIG}: store must be a non-empty path relative to the repository root without '..' segments`);
  }
  if (prefix !== undefined && (typeof prefix !== 'string' || !/^[A-Za-z][A-Za-z0-9]*$/.test(prefix))) {
    throw new Error(`${CONFIG}: prefix must be letters and digits starting with a letter, without a dash`);
  }
  return { items: store, ticket_prefix: prefix };
}

/** The format a Dibber-backed source reads and reports (R-BTN-74, S-BTN-446). */
export function dibberStoreSpec(config: Record<string, unknown> | null): string | undefined {
  const spec = config?.spec;
  if (spec === undefined) return undefined;
  const format = parseDibberFormatVersion(spec);
  if (typeof spec !== 'string' || !format) {
    throw new Error(`${CONFIG}: spec is not a Dibber format version (such as "${DIBBER_READS}")`);
  }
  const reads = parseDibberFormatVersion(DIBBER_READS)!;
  if (format.major !== reads.major) {
    throw new Error(`${CONFIG}: store spec ${spec} is incompatible with this reader (${DIBBER_READS})${format.major < reads.major ? ' — run dibber migrate' : ''}`);
  }
  return spec;
}

/** The first Dibber that takes the whole id the coordinator prints (DIB-41, B-512); an older one
 *  refuses it, so `dibber new` fails under Baton's coordinator. */
export const DIBBER_WHOLE_IDS = '0.6.0';

/** `a` is older than `b`, comparing `major.minor.patch` (a pre-release counts as its release). */
function olderThan(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(/[-+]/)[0].split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
}

/** Init warns if the arena pins a Dibber that refuses the coordinator's whole id (B-512). */
export function dibberPinNote(settings: { dibber?: unknown }, config: { dibber?: unknown } | null = null): string | null {
  const v = dibberPin(config, settings);
  if (v === null || !olderThan(v, DIBBER_WHOLE_IDS)) return null;
  const path = config?.dibber === undefined ? BATON_SETTINGS_PATH : CONFIG;
  return `${path} pins dibber ${v}, which refuses the whole id Baton's coordinator prints — pin ${DIBBER_WHOLE_IDS} or later (or drop the pin for this release's ${DIBBER_VERSION}), or dibber new fails`;
}

/** The package Dibber's coordinator runs Baton from: this CLI's, at its own version. */
export const BATON_PACKAGE = '@immediately-run/baton';

/** A release version, and nothing a shell or npm would read as more: `1.2.3`, `1.2.3-rc.0`. */
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]{1,32})?$/;

/** The words that run the arena pin (else the release's), unless the host overrides it. */
export function dibberWords(settings: { dibber?: unknown }, env: Record<string, string | undefined> = process.env, config: { dibber?: unknown } | null = null): string[] {
  const host = env.BATON_DIBBER?.trim();
  if (host) return splitWords(host);
  return ['npx', '--yes', `${DIBBER_PACKAGE}@${dibberPin(config, settings) ?? DIBBER_VERSION}`];
}

/** The coordinator `baton repo init` writes (R-BTN-199): Baton's `next` for the store's prefix,
 *  the whole id alone or a refusal. Dibber replaces `<prefix>` with the store's. */
export function coordinatorNext(batonVersion: string): string[] {
  const pkg = VERSION.test(batonVersion) ? `${BATON_PACKAGE}@${batonVersion}` : BATON_PACKAGE;
  return ['npx', '--yes', pkg, 'tickets', 'next', 'ticket-<prefix>', '--coordinator'];
}

export function coordinatorStatus(batonVersion: string): string[] {
  return [...coordinatorNext(batonVersion).slice(0, 3), 'tickets', 'status', '--coordinator', '<ids>'];
}

/** Recognize exact npm package pins without resolving or executing the coordinator command. */
export function coordinatorBatonVersion(config: Record<string, unknown> | null): string | null {
  const next = (config?.coordinator as { next?: unknown } | null | undefined)?.next;
  if (!Array.isArray(next) || !next.every((word): word is string => typeof word === 'string')) return null;
  const npmExec = next[0] === 'npm' && next[1] === 'exec';
  if (!npmExec && next[0] !== 'npx') return null;
  let i = npmExec ? 2 : 1;
  while (['--yes', '-y', '--ignore-scripts'].includes(next[i])) i++;
  let pkg = next[i++];
  if (pkg === '-p' || pkg === '--package' || pkg?.startsWith('--package=')) {
    if (npmExec && pkg === '-p') return null; // npm reserves -p for --parseable.
    pkg = pkg.startsWith('--package=') ? pkg.slice('--package='.length) : next[i++];
    if (next[i] === '--') i++;
    else if (npmExec) return null; // npm can consume flags intended for Baton without the separator.
    if (next[i++] !== 'baton') return null;
  } else if (npmExec) return null;
  else if (pkg === '--') pkg = next[i++];
  const prefix = `${BATON_PACKAGE}@`;
  if (!pkg?.startsWith(prefix) || next[i] !== 'tickets' || next[i + 1] !== 'next' || !next.slice(i + 2).includes('--coordinator')) return null;
  const version = pkg.slice(prefix.length);
  return parseVersion(version) ? version : null;
}

/** Local ticket commands read the worktree; sync supplies its own snapshot bytes. */
export function batonCoordinates(root: string): boolean {
  return dibberConfigNamesBaton(readDibberConfig(root));
}

/** Recognize Baton's status command without executing any store configuration. */
export function dibberConfigNamesBaton(config: Record<string, unknown> | null): boolean {
  const status = (config?.coordinator as { status?: unknown } | null | undefined)?.status;
  return Array.isArray(status) && status.some((word, i) => word === 'tickets' && status[i + 1] === 'status' && status[i + 2] === '--coordinator');
}

/** `.dibber/config.json` as `baton repo init` leaves it: `existing` (null when there is none)
 *  with what is missing added — `store`, `prefix`, `dibber`, `coordinator` — never a value it holds
 *  overwritten. `changed` names each key added; empty when the file already says it all. A
 *  value that disagrees with Baton's settings is kept and named in `disagrees`, for init to
 *  print. */
export function dibberConfig(
  existing: Record<string, unknown> | null,
  baton: { items?: string; ticket_prefix?: string },
  batonVersion: string,
  settings: { dibber?: unknown },
): { config: Record<string, unknown>; changed: string[]; disagrees: string[] } {
  const config: Record<string, unknown> = { ...(existing ?? {}) };
  const want: Record<string, unknown> = {
    store: (baton.items ?? 'tickets').replace(/\/$/, ''),
    prefix: (baton.ticket_prefix ?? 'B').replace(/-$/, ''),
    ...(config.dibber === undefined ? { dibber: dibberPin(null, settings) ?? DIBBER_VERSION } : {}),
    coordinator: { next: coordinatorNext(batonVersion), status: coordinatorStatus(batonVersion) },
  };
  const changed: string[] = [];
  const disagrees: string[] = [];
  for (const [key, value] of Object.entries(want)) {
    if (!(key in config)) {
      config[key] = value;
      changed.push(key);
    } else if (key === 'coordinator') {
      const current = config.coordinator as { next?: unknown; status?: unknown } | null;
      if (Array.isArray(current?.next) && current.next.some((word, i, next) => word === 'tickets' && next[i + 1] === 'next' && next.includes('--coordinator')) && !Object.hasOwn(current, 'status')) {
        config.coordinator = { ...current, status: coordinatorStatus(batonVersion) };
        changed.push('coordinator.status');
      }
    } else if (config[key] !== value) {
      disagrees.push(`${key} is ${JSON.stringify(config[key])}, .baton/baton.json says ${JSON.stringify(value)}`);
    }
  }
  return { config, changed, disagrees };
}
