import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from './git.mjs';
import { DIBBER_VERSION, isDibberVersion } from '../shared/versions.mjs';

export const DIBBER_CONFIG_PATH = '.dibber/config.json';
export const BATON_SETTINGS_PATH = '.baton/baton.json';
export const DIBBER_PACKAGE = '@immediately-run/dibber';

/** Read the store configuration, at the snapshot when one is supplied. Never run its commands. */
export function readDibberConfig(root, at) {
  let text;
  if (at !== undefined) {
    if (!git(root, ['ls-tree', at, '--', DIBBER_CONFIG_PATH])) return null;
    text = git(root, ['show', `${at}:${DIBBER_CONFIG_PATH}`]);
  } else {
    try { text = readFileSync(join(root, DIBBER_CONFIG_PATH), 'utf8'); }
    catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }
  try {
    const config = JSON.parse(text);
    if (config == null || typeof config !== 'object' || Array.isArray(config)) throw new Error('not a JSON object');
    return config;
  } catch (e) {
    throw new Error(`${DIBBER_CONFIG_PATH}: ${e.message.split('\n')[0]}`);
  }
}

/** Choose the arena pin from two files read at the same commit (or both from the worktree). */
export function dibberPin(config, settings) {
  const [value, path] = config?.dibber !== undefined
    ? [config.dibber, DIBBER_CONFIG_PATH] : [settings.dibber, BATON_SETTINGS_PATH];
  if (value === undefined) return null;
  if (!isDibberVersion(value)) throw new Error(`${path}: dibber is not a Dibber version (such as "${DIBBER_VERSION}") — it pins ${DIBBER_PACKAGE}, it never names a command`);
  return value;
}
