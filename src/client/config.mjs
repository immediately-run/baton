import { homedir } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_URL = 'https://baton.immediately.run';
/** Where the CLI's profiles.json sits (R-BTN-127): `$XDG_CONFIG_HOME` (or `~/.config`)/baton/
 *  profiles.json — the directory keys.json, origins.json and runner.json's own rules name
 *  (R-BTN-137, R-BTN-144). Both the CLI fast path and the arena in force use this path. */
export function profilesPath(env = process.env) {
  return join(env.XDG_CONFIG_HOME || join(env.HOME || homedir(), '.config'), 'baton', 'profiles.json');
}
/** The retired homes.json beside it, which `profile import-homes` reads and whose presence
 *  without profiles.json refuses (R-BTN-127). */
export function homesPath(env = process.env) {
  return join(env.XDG_CONFIG_HOME || join(env.HOME || homedir(), '.config'), 'baton', 'homes.json');
}
