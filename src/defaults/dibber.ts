// dibber.ts — Dibber, the writer of every ticket file (B-326; BATON_SPEC §4.2 R-BTN-74, §4.3
// R-BTN-199). Baton's CLI files no ticket and writes no status: `dibber` does, with Baton as its
// coordinator — the command `.dibber/config.json` names prints the whole id Baton hands out,
// prefix included (`baton tickets next ticket-<prefix> --coordinator` → `B-512`, B-512), which
// Dibber 0.6.0 and later take as it is (DIB-41). Two things here:
//
// - **The pin.** A leg runs only the `dibber` its stub pins: the `dibber` version in
//   `.baton/baton.json`, else this release's `DIBBER_VERSION`, run as
//   `npx --yes @immediately-run/dibber@<version>` — never a command a ticket or a branch names.
//   The host's `BATON_DIBBER` (a command, split as `agent_command` is) wins, as
//   `BATON_AGENT_WRAPPER` does: the runner host's choice, for a host with its own install and for
//   a test's stand-in.
// - **The settings `baton repo init` writes.** `.dibber/config.json` beside `.baton/baton.json`:
//   `store` from `items`, `prefix` from `ticket_prefix`, and the coordinator from a fixed
//   template. Over an existing file it adds what is missing and never overwrites a value.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitWords } from './agent-words';
import { git } from './git.mjs';

const CONFIG = '.dibber/config.json';

/** Read the store's configuration, at the posted commit when called by a sync. Never run its coordinator. */
export function readDibberConfig(root: string, at?: string): Record<string, unknown> | null {
  let text: string;
  if (at !== undefined) {
    if (!git(root, ['ls-tree', at, '--', CONFIG])) return null;
    text = git(root, ['show', `${at}:${CONFIG}`]);
  } else {
    try { text = readFileSync(join(root, CONFIG), 'utf8'); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }
  try {
    const config: unknown = JSON.parse(text);
    if (config == null || typeof config !== 'object' || Array.isArray(config)) throw new Error('not a JSON object');
    return config as Record<string, unknown>;
  } catch (e) {
    throw new Error(`${CONFIG}: ${(e as Error).message.split('\n')[0]}`);
  }
}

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

/** The Dibber release this Baton release pins (DIB-33: coordinator ids, `--body-file`,
 *  `--field`; DIB-41: a coordinator's whole id taken as it is; DIB-43: a store schema's required
 *  keys filled from their defaults, B-516; DIB-42: a claim without `assignee` where the store
 *  schema allows none), when `.baton/baton.json` names none. */
export const DIBBER_VERSION = '0.7.1';

/** The first Dibber that takes the whole id the coordinator prints (DIB-41, B-512); an older one
 *  refuses it, so `dibber new` fails under Baton's coordinator. */
export const DIBBER_WHOLE_IDS = '0.6.0';

/** `a` is older than `b`, comparing `major.minor.patch` (a pre-release counts as its release). */
function olderThan(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(/[-+]/)[0].split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
}

/** What `baton repo init` says when `.baton/baton.json`'s `dibber` pins a Dibber that refuses
 *  the coordinator's whole id (B-512): null when it pins none, or one that takes it. A value
 *  that is not a release version is `dibberVersion`'s to refuse, not this note's. */
export function dibberPinNote(settings: { dibber?: unknown }): string | null {
  const v = settings.dibber;
  if (typeof v !== 'string' || !VERSION.test(v) || !olderThan(v, DIBBER_WHOLE_IDS)) return null;
  return `.baton/baton.json pins dibber ${v}, which refuses the whole id Baton's coordinator prints — pin ${DIBBER_WHOLE_IDS} or later (or drop the setting for this release's ${DIBBER_VERSION}), or dibber new fails`;
}

/** The package the pin names. */
export const DIBBER_PACKAGE = '@immediately-run/dibber';

/** The package Dibber's coordinator runs Baton from: this CLI's, at its own version. */
export const BATON_PACKAGE = '@immediately-run/baton';

/** A release version, and nothing a shell or npm would read as more: `1.2.3`, `1.2.3-rc.0`. */
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]{1,32})?$/;

/** The Dibber version `.baton/baton.json`'s `dibber` names, else this release's. A value that is
 *  not a release version is refused: the setting pins a version, never names a command. */
export function dibberVersion(settings: { dibber?: unknown }): string {
  const v = settings.dibber;
  if (v == null) return DIBBER_VERSION;
  if (typeof v !== 'string' || !VERSION.test(v)) throw new Error(`.baton/baton.json's dibber is ${JSON.stringify(v)}, not a release version (such as "${DIBBER_VERSION}") — it pins @immediately-run/dibber, it never names a command`);
  return v;
}

/** The words that run the pinned `dibber`: the host's `BATON_DIBBER`, else
 *  `npx --yes @immediately-run/dibber@<version>`. */
export function dibberWords(settings: { dibber?: unknown }, env: Record<string, string | undefined> = process.env): string[] {
  const host = env.BATON_DIBBER?.trim();
  if (host) return splitWords(host);
  return ['npx', '--yes', `${DIBBER_PACKAGE}@${dibberVersion(settings)}`];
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

export const DIBBER_CONFIG_PATH = '.dibber/config.json';

/** Local ticket commands read the worktree; sync supplies its own snapshot bytes. */
export function batonCoordinates(root: string): boolean {
  const file = join(root, DIBBER_CONFIG_PATH);
  return existsSync(file) && dibberConfigNamesBaton(readFileSync(file, 'utf8'));
}

/** Recognize Baton's status command without executing any store configuration. */
export function dibberConfigNamesBaton(text: string): boolean {
  const status: unknown = JSON.parse(text)?.coordinator?.status;
  return Array.isArray(status) && status.some((word, i) => word === 'tickets' && status[i + 1] === 'status' && status[i + 2] === '--coordinator');
}

/** Older init releases configured id allocation, but not status. This still opts out of
 *  the git lock; it does not opt into Baton-owned closure (which requires status). */
export function batonAllocatesTicketIds(root: string): boolean {
  const file = join(root, DIBBER_CONFIG_PATH);
  const next: unknown = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8'))?.coordinator?.next : undefined;
  return Array.isArray(next) && next.some((word, i) => word === 'tickets' && next[i + 1] === 'next'
    && next[i + 2] === 'ticket-<prefix>' && next[i + 3] === '--coordinator');
}

/** `.dibber/config.json` as `baton repo init` leaves it: `existing` (null when there is none)
 *  with what is missing added — `store`, `prefix`, `coordinator` — never a value it holds
 *  overwritten. `changed` names each key added; empty when the file already says it all. A
 *  value that disagrees with Baton's settings is kept and named in `disagrees`, for init to
 *  print. */
export function dibberConfig(
  existing: Record<string, unknown> | null,
  baton: { items?: string; ticket_prefix?: string },
  batonVersion: string,
): { config: Record<string, unknown>; changed: string[]; disagrees: string[] } {
  const config: Record<string, unknown> = { ...(existing ?? {}) };
  const want: Record<string, unknown> = {
    store: (baton.items ?? 'tickets').replace(/\/$/, ''),
    prefix: (baton.ticket_prefix ?? 'B').replace(/-$/, ''),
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
