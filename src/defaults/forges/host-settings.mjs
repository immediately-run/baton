import { readFileSync } from 'node:fs';

export const FORGE_HOSTS = Object.freeze({ github: 'github.com', gitlab: 'gitlab.com', gitea: 'gitea.com' });

/** @param {string} forge */
const namesOf = (forge) => ['API_URL', 'TOKEN_FILE', 'GIT_URL'].map((suffix) => `BATON_${forge.toUpperCase()}_${suffix}`);

/** @param {string | undefined} value @param {boolean} allowPath */
function httpsBase(value, allowPath) {
  if (!value || !/^https:\/\/[^/@\s?#\\]+(?:\/[^\s?#\\]*)?$/i.test(value)) return null;
  if (!allowPath && !/^https:\/\/[^/]+\/?$/i.test(value)) return null;
  try {
    const url = new URL(value);
    return allowPath ? `${url.origin}${url.pathname.replace(/\/+$/, '')}` : url.origin;
  } catch {
    return null;
  }
}

/** Identify the forge before validating its credentialed settings, so a partially configured
 * gate cannot be mistaken for an Enterprise host and receive the fallback credential.
 * @param {string} forge @param {NodeJS.ProcessEnv} env */
export const forgeGitOrigin = (forge, env) => httpsBase(env[namesOf(forge)[2]], false);

/** R-BTN-369: read the host's settings together, never from a checkout. B-504 owns REST-only use.
 * @param {string} forge @param {string} host @param {NodeJS.ProcessEnv} env */
export function forgeHostSettings(forge, host, env = process.env) {
  if (!Object.hasOwn(FORGE_HOSTS, forge) || Reflect.get(FORGE_HOSTS, forge) !== host) return null;
  const [apiName, tokenName, gitName] = namesOf(forge);
  if (env[gitName] === undefined) return null;
  const gitBase = forgeGitOrigin(forge, env);
  const apiBase = httpsBase(env[apiName], true);
  const tokenFile = env[tokenName];
  if (!gitBase || !apiBase || !tokenFile) {
    throw new Error(`${gitName} requires an HTTPS origin, ${apiName} an HTTPS base URL, and ${tokenName} a token file`);
  }
  return { gitBase, apiBase, token() {
    try {
      const value = readFileSync(tokenFile, 'utf8').replace(/\r?\n$/, '');
      if (/^[!-~]{1,256}$/.test(value) && !/[^!-~]/.test(value)) return value;
    } catch { /* Do not include the path or contents in the diagnostic. */ }
    throw new Error(`${tokenName} must name a readable file with one line of 1 to 256 printable non-space ASCII characters`);
  } };
}

/** @param {string} forge @param {string} host @param {string} path */
export function gitRepoUrl(forge, host, path) {
  return `${forgeHostSettings(forge, host)?.gitBase ?? `https://${host}`}/${path}.git`;
}

/** @param {string} name */
export const isForgeHostSetting = (name) => /^BATON_[A-Z][A-Z0-9_]*_(?:API_URL|TOKEN_FILE|GIT_URL)$/.test(name);
