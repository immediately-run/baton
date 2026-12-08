// R-BTN-136: the local file sink and the server agree on binding names and file checks.
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export class SecretFileModeError extends Error {}

export function readSecret(path, option) {
  const parent = dirname(resolve(path));
  if (statSync(realpathSync(parent)).mode & 0o022) {
    throw new SecretFileModeError(`${option}: secret directory must not be group- or world-writable`);
  }
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o066)) {
      throw new SecretFileModeError(`${option}: secret must be a regular file without group or world read/write permissions`);
    }
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

// Binding names also delimit the local file namespace and the inventory's consumers.
export const SECRET_BINDINGS = {
  BATON_ADMIN_KEYS: 'administrator authentication',
  ACCESS_IDENTITIES: 'dashboard sign-in',
  OWNER_EMAILS: 'dashboard sign-in',
  BATON_HUMAN_KEYS: 'human-only authentication',
  BATON_FORGE_BROKER_KEYS: 'forge broker authentication',
  BATON_FORGE_SECRETS: 'forge dispatch and notifications',
  BATON_GITHUB_APP_ID: 'GitHub App',
  BATON_GITHUB_APP_KEY: 'GitHub App',
  BATON_GITHUB_WEBHOOK_SECRET: 'GitHub App webhook',
  BATON_LEG_JOIN_KEYS: 'leg joins (R-BTN-113)',
  BATON_REPOSITORIES: 'repository seed',
  BATON_OWNER_SEED: 'repository owner seed',
  BATON_KEYS: 'legacy runner authentication',
  TOKEN_HASHES: 'legacy runner authentication',
  CREDENTIALS: 'legacy runner authentication',
};
