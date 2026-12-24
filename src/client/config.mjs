import { homedir } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_URL = 'https://baton.immediately.run';

/** R-BTN-127: choose once, before reading any key. A blank -i must never
 *  silently switch the caller to the environment's identity.
 *  @param {string | undefined} identity */
export function identityFile(identity, env = process.env) {
  if (identity !== undefined) {
    if (!identity.trim()) throw new Error('-i KEY needs a non-empty key path');
    return identity;
  }
  return env.BATON_KEY_FILE?.trim() || null;
}

/** @param {string | undefined} identity @param {string} role */
export function requireIdentityFile(identity, role, env = process.env) {
  const file = identityFile(identity, env);
  if (!file) throw new Error(`-i KEY or BATON_KEY_FILE (${role}) is required`);
  return file;
}

/** Where the CLI's homes.json sits (B-121): `$XDG_CONFIG_HOME` (or `~/.config`)/baton/
 *  homes.json — the directory keys.json, origins.json and runner.json's own rules name
 *  (R-BTN-137, R-BTN-144). Both the CLI fast path and home resolution use this path. */
export function homesPath(env = process.env) {
  return join(env.XDG_CONFIG_HOME || join(env.HOME || homedir(), '.config'), 'baton', 'homes.json');
}
