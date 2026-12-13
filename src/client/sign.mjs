// sign.mjs — a request signed by an SSH key, as Baton's one verifier checks it (BATON_SPEC §10.1
// R-BTN-13 as amended; §10.6): an RFC 9421 `Signature-Input` and `Signature` over `@method`,
// `@authority`, `@path`, `@query` and `content-digest`, whose value is an SSHSIG in the namespace
// `baton-request`, made by `ssh-keygen -Y sign`. The key is the file `-i` names — an administrator's
// or an owner's key, kept out of every agent's ssh-agent (R-BTN-57) — or a public key whose private
// half ssh-agent holds. The private key never reaches stdout, stderr or an argument list.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const NAMESPACE = 'baton-request';

/** How long ssh-keygen may take before the call fails (§6.3's bound; B-88). */
export const KEYGEN_TIMEOUT_MS = 30_000;

/** How the key is run: the program (a test's stand-in by PATH) and the bound. */
const KEYGEN = { command: 'ssh-keygen', timeout: KEYGEN_TIMEOUT_MS };

/** ssh-keygen's own options for one call, over the caller's. */
const run = (args, options, { command, timeout }) =>
  spawnSync(command, args, { encoding: 'utf8', ...options, timeout, killSignal: 'SIGKILL' });

/** The lines of ssh-keygen's own answer, without a banner. A fault — a key another user can
 *  read, a file that is no key — opens with ssh-keygen's `@@@@…` warning box and the reason comes
 *  after it; the first line is a banner, never the fault. Its trailing blank line is no part of
 *  the reason. */
function reason(r) {
  const lines = (r.stderr || '').split(/\r?\n/).map((l) => l.trim());
  const i = lines.findIndex((l) => l && !l.startsWith('@'));
  const rest = i === -1 ? [] : lines.slice(i).filter((l) => l);
  return rest.length ? rest.join(' ') : (r.error?.code ?? '');
}

/** The key at `file`: `{file, fingerprint}`, or throws. Bounded like every git and forge call:
 * a key on a stalled mount or behind a busy agent fails the call, it never waits for ever.
 * `-l` alone — the fingerprint is all signing needs, and `-l` answers for every key
 * `ssh-keygen -Y sign` signs with: a private file (passphrase-protected or not) and a `.pub`
 * whose private half an ssh-agent holds (R-BTN-13, §8.1: signers sign "through ssh-agent or the
 * key file"). No probe reads the private half: `-y` decrypts the file itself, never the agent,
 * so it would refuse the agent-held keys the spec prescribes. A key that cannot sign is named at
 * the first signature, by `-Y sign`'s own reason (round 4, 4-r0-1). */
/** @param {string} file */
export function signingKey(file, keygen = KEYGEN) {
  const listing = run(['-l', '-E', 'sha256', '-f', file], {}, keygen);
  const fingerprint = listing.status === 0 ? /\b(SHA256:[A-Za-z0-9+/]{43})\b/.exec(listing.stdout)?.[1] ?? null : null;
  if (!fingerprint) throw new Error(`${file} is not an SSH key ssh-keygen can read${reason(listing) ? ` (${reason(listing)})` : ''}`);
  return { file, fingerprint, securityKey: /\((?:ECDSA|ED25519)-SK\)\s*$/m.test(listing.stdout) };
}

/** R-BTN-159: an API key, `bak_<id>_<secret>` — an administrator's, an owner's or a runner's.
 *  The one copy outside `src/core/auth.ts` (whose `API_KEY` the CLI and the runner do not import:
 *  it would bring jose); every client tests a key file against this. */
export const API_KEY = /^bak_[0-9a-f]{16}_[0-9a-f]{64}$/;

/** The credential a key file holds, as a request sends it: an API key (R-BTN-159) as a bearer,
 *  `{bearer}`, else an SSH key that signs (R-BTN-13), `{key}` from `signingKey` — which throws
 *  for a file that is neither. The one dispatch `send` and the ticket commands' key check share. */
/** @param {string} file
 * @returns {{bearer: string, key?: never} | {bearer?: never, key: ReturnType<typeof signingKey>}}
 */
export function requestCredential(file, keygen = KEYGEN) {
  const text = readFileSync(file, 'utf8').trim();
  return API_KEY.test(text) ? { bearer: text } : { key: signingKey(file, keygen) };
}

/** `Content-Digest` (RFC 9530): sha-256 of the body. */
export function contentDigest(body = '') {
  return `sha-256=:${createHash('sha256').update(body).digest('base64')}:`;
}

/** The RFC 9421 signature base Baton rebuilds. */
/** @param {{method: string, url: string | URL, digest: string, params: string}} input */
export function signatureBase({ method, url, digest, params }) {
  const u = new URL(url);
  return [
    `"@method": ${method.toUpperCase()}`,
    `"@authority": ${u.host.toLowerCase()}`,
    `"@path": ${u.pathname}`,
    `"@query": ${u.search || '?'}`,
    `"content-digest": ${digest}`,
    `"@signature-params": ${params}`,
  ].join('\n');
}

/** Prepare the exact signature base before allowing the caller to confirm it. */
/** @param {{method: string, url: string | URL, body?: string | null, key: {file: string, fingerprint: string}, now?: number}} input */
export function prepareSignature({ method, url, body, key, now = Date.now() }, keygen = KEYGEN) {
  const digest = contentDigest(body ?? '');
  const nonce = randomBytes(16).toString('base64url');
  const params = `("@method" "@authority" "@path" "@query" "content-digest");created=${Math.floor(now / 1000)};nonce="${nonce}";keyid="${key.fingerprint}";tag="${NAMESPACE}"`;
  const base = signatureBase({ method, url, digest, params });
  return { base, sign: () => {
    const blob = signMessage(key.file, NAMESPACE, base, keygen);
    return { 'Content-Digest': digest, 'Signature-Input': `sig1=${params}`, Signature: `sig1=:${blob}:` };
  } };
}

/** @param {string} file @param {string} namespace @param {string} message */
export function signMessage(file, namespace, message, keygen = KEYGEN) {
  const r = run(['-Y', 'sign', '-f', file, '-n', namespace, '-q'], { input: message }, keygen);
  if (r.status !== 0) throw new Error(`ssh-keygen -Y sign failed (${reason(r)})`);
  return r.stdout.split('\n').filter((l) => l && !l.startsWith('-----')).join('');
}

/** @param {Parameters<typeof prepareSignature>[0]} input */
export function signHeaders(input, keygen = KEYGEN) {
  return prepareSignature(input, keygen).sign();
}
