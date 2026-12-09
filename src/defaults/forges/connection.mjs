import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';

export const tokenOf = (forge) => `${forge.toUpperCase()}_TOKEN`;
const apiName = (forge) => `BATON_${forge.toUpperCase()}_API_URL`;
const fileName = (forge) => `BATON_${tokenOf(forge)}_FILE`;

export const publicHost = (forge) => `${forge}.com`;
export function forgeApi(forge, host) {
  if (forge === 'github') return host === publicHost(forge) ? 'https://api.github.com' : `https://${host}/api/v3`;
  return `https://${host}${forge === 'gitlab' ? '/api/v4' : '/api/v1'}`;
}

export const hasForgeRoute = (forge, env) => env[apiName(forge)] !== undefined || env[fileName(forge)] !== undefined;
const forges = ['github', 'gitlab', 'gitea'];
const routeNames = new Set(forges.flatMap((forge) => [apiName(forge), fileName(forge)]));
export const isForgeRouteVariable = (name) => routeNames.has(name);

export class ForgeRouteError extends Error {}

function readToken(file, name) {
  try {
    const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      if (fstatSync(fd).isFile()) {
        const bytes = Buffer.alloc(258);
        let length = 0;
        while (length < bytes.length) {
          const n = readSync(fd, bytes, length, bytes.length - length, null);
          if (!n) break;
          length += n;
        }
        const token = bytes.subarray(0, length).toString('latin1').replace(/\n$/, '');
        if (token.length >= 1 && token.length <= 256 && !/[^!-~]/.test(token)) return token;
      }
    } finally {
      closeSync(fd);
    }
  } catch {
    // Neither the file path nor the contents belong in the diagnostic.
  }
  throw new ForgeRouteError(`${name} must name a readable file with one line of 1 to 256 printable ASCII characters without spaces`);
}

/** Host token files are read afresh whenever a masking sink loads its values. */
export function forgeFileSecrets(env) {
  return forges.flatMap((forge) => {
    const name = fileName(forge);
    if (env[name] === undefined) return [];
    try { return [readToken(env[name], name)]; } catch { return []; }
  });
}

/** R-BTN-369: resolve credentialed REST only. Keep the ordinary credential lazy as well. */
export function forgeConnection(forge, host, env, ordinaryToken) {
  const configured = hasForgeRoute(forge, env);
  const urlName = apiName(forge);
  const tokenName = fileName(forge);
  const routed = configured && host === publicHost(forge);
  const api = () => {
    if (configured && (env[urlName] === undefined || env[tokenName] === undefined)) {
      throw new ForgeRouteError(`${urlName} and ${tokenName} must be set together`);
    }
    if (!routed) return forgeApi(forge, host);
    const raw = env[urlName];
    const url = URL.parse(raw);
    if (!url || url.protocol !== 'https:' || !/^https:\/\/[^/]+/i.test(raw) || /[\s\\?#]/.test(raw)
        || /^https:\/\/[^/]*@/i.test(raw)) {
      throw new Error(`${urlName} must be an HTTPS URL without user info, query or fragment`);
    }
    return url.href.replace(/\/+$/, '');
  };
  return { configured, routed, api, token: routed ? () => readToken(env[tokenName], tokenName) : ordinaryToken };
}
