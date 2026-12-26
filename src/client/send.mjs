import { API_KEY, requestCredential, prepareSignature } from './sign.mjs';
import { DEFAULT_URL } from './config.mjs';
import { confirmSigning } from './confirmSigning.mjs';
import { checkBearerTransport } from './transport.mjs';
import { clientVersion } from './version.mjs';
import { compareVersions, parseClientVersions } from '../shared/versions.mjs';

/** A redirect, named for what it is (B-80): an intermediary in front of Baton — Cloudflare
 *  Access's login — answered, so the request never reached Baton. */
const redirectAnswered = (target, status, to) => new Error(
  `a redirect answered ${target}${status ? ` (HTTP ${status}${to ? ` to ${to}` : ''})` : ''} — not followed; the request never reached Baton (an Access login in front of it?)`,
);

// Only an explicit CLI option selects the proxy. No key filename or file contents can select it.
export const PROXY_BEARER = Symbol('proxy-bearer');
/** @typedef {string | typeof PROXY_BEARER} RequestIdentity */

/** S-BTN-126: the proxy substitutes the API key on the way to the configured HTTPS origin.
 *  Check the final URL, including any override from --url, a home or the planned path.
 *  @param {URL} destination
 *  @returns {{bearer: string, key?: never}} */
function proxyCredential(destination) {
  const origin = new URL(process.env.BATON_URL ?? DEFAULT_URL);
  if (destination.protocol !== 'https:' || destination.port || destination.username || destination.password ||
      destination.origin !== origin.origin) {
    throw new Error('--proxy-bearer requires the configured Baton HTTPS origin on port 443 (BATON_URL or the default)');
  }
  const value = process.env.BATON_OWNER_KEY;
  if (!value || !/^[!-~]+$/.test(value) || API_KEY.test(value)) {
    throw new Error('--proxy-bearer requires a BATON_OWNER_KEY HTTP secret placeholder; keep the actual API key in the proxy');
  }
  return { bearer: value };
}

/** Send a planned request, signed with a key file — or, when it holds an API key (R-BTN-159),
 *  with that key as a bearer. Returns `{status, json, text, headers}`: `json` is null when the body is
 *  not JSON, `text` the body as it arrived, for the caller to show. A redirect is refused,
 *  never followed (B-80): a 3xx is an error naming what answered — a login page in front of
 *  Baton is not Baton's answer. R-BTN-197 (B-254): every request says which client it is
 *  (`Baton-Client`, `clientVersion`'s one place), and the first answer that names a
 *  `recommended` above it draws the warning — once per command, on stderr, so a script's
 *  stdout stays its own. `client` names the version for a test (a CLI this code never shipped
 *  as); a command's own requests are always `clientVersion()`'s. */
let saidClientVersions = false;
/** @typedef {(url: string, init: RequestInit) => Promise<Response>} BatonFetch */
/** @param {string} url
 * @param {{path: string, method: string, body?: unknown, headers?: Record<string, string>, runnerSecret?: string}} p
 * @param {RequestIdentity} identity
 * @param {BatonFetch} [fetchImpl]
 * @returns {Promise<{status: number, json: unknown, text: string, headers: Headers}>}
 */
export async function send(url, p, identity, fetchImpl = fetch, client = clientVersion()) {
  const token = new Headers(p.headers).has('Authorization');
  const destination = new URL(p.path, url);
  const target = destination.href;
  // A GET carries no body; its digest is of the empty one.
  const body = p.method === 'GET' ? undefined : JSON.stringify(p.body ?? {});
  if (identity === PROXY_BEARER && token) throw new Error('--proxy-bearer conflicts with an explicit Authorization header');
  const cred = token ? null : identity === PROXY_BEARER ? proxyCredential(destination) : requestCredential(identity);
  let auth = cred?.bearer !== undefined ? { Authorization: `Bearer ${cred.bearer}` } : {};
  if (cred?.key) {
    const request = prepareSignature({ method: p.method, url: target, body, key: cred.key });
    const write = p.method !== 'GET' && p.method !== 'HEAD';
    // The client cannot tell which approver entry the server will match. Show the view for
    // owner commands, human-key changes, decisions and administrator membership changes.
    const approval = /^\/v1\/(?:owner\/|human-keys$|repositories\/[^/]+\/attestations$|admin\/(?:grants|repositories)$)/.test(destination.pathname);
    if (write && (cred.key.securityKey || approval)) {
      await confirmSigning(request.base, body, cred.key.securityKey);
    }
    auth = request.sign();
  }
  const headers = { 'Baton-Client': client, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...auth, ...(p.runnerSecret ? { 'X-Runner-Secret': p.runnerSecret } : {}), ...p.headers };
  checkBearerTransport(destination, new Headers(headers));
  // A Baton that does not answer in 30 seconds is reported, never waited on for ever (round 3, 3-A-5).
  let res;
  try {
    // A 3xx is never followed (B-80): `redirect: 'error'` makes fetch refuse it outright.
    res = await fetchImpl(target, { method: p.method, headers, body, redirect: 'error', signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    // `redirect: 'error'` surfaces that refusal as a fetch failure whose cause names it: report
    // what happened, not the generic failure (B-80).
    if (/redirect/i.test(`${e?.message ?? ''} ${e?.cause?.message ?? ''}`)) throw redirectAnswered(target);
    throw e;
  }
  // A fetch stand-in may hand the 3xx back instead of throwing: the same refusal (B-80).
  if (res.status >= 300 && res.status < 400) throw redirectAnswered(target, res.status, res.headers.get('location'));
  warnClientVersions(res.headers.get('Baton-Client-Versions'), client);
  const raw = await res.text();
  let json = null;
  try {
    json = JSON.parse(raw);
  } catch {
    json = null;
  }
  return { status: res.status, json, text: raw, headers: res.headers };
}

/** R-BTN-197: `baton: this CLI is <version>; Baton recommends <recommended> and refuses below
 *  <min>`, said at most once per command (one command is one process), only when the
 *  recommendation is above this CLI's version — compared by semver precedence, `+dev` taking no
 *  part. An answer that recommends nothing above it says nothing and spends nothing: a later
 *  answer of the same command that does (an administrator raised it mid-run) still gets its
 *  line. Nothing installs or switches anything: the header carries version numbers only, and
 *  updating stays the operator's act. */
function warnClientVersions(headerValue, client) {
  if (saidClientVersions || headerValue == null) return;
  const served = parseClientVersions(headerValue);
  if (!served) return;
  if (compareVersions(client.replace(/^baton\//, ''), served.recommended) >= 0) return;
  saidClientVersions = true;
  process.stderr.write(`baton: this CLI is ${client}; Baton recommends ${served.recommended} and refuses below ${served.min}\n`);
}
