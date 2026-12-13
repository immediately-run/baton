// legJoin.ts — the join a person opens a leg's Spotter session with (BATON_SPEC §8.3 R-BTN-113,
// §7.1 R-BTN-195; B-459). Baton signs it (the owner, 2026-12-01); Spotter, the leg's ACP
// multiplexer, verifies it locally against the public keys its host copied from
// `GET /v1/leg-join/keys`, and never calls Baton.
//
// The format is Spotter's, byte for byte (acp-spotter `docs/protocol.md`, *People: joins on the
// WebSocket*; its SPEC R-SPT-9; `acp_spotter::join::sign`): a compact JWS whose header is
// exactly `{"alg":"EdDSA","kid":…}` and whose claims are `sub`, `mux`, `aud`, `mode`, `iat`,
// `exp` and `jti`, serialized in that signer's order (the keys sorted), so the same key and
// claims give the same token here as there.
//
// The signing key is a credential: its private half is the Worker secret BATON_LEG_JOIN_KEYS,
// which the owner provisions. This module reads the binding, never logs or returns any part of
// it, and names it in no refusal beyond its name.
import { BatonError } from './http';

/** R-BTN-113: a join lives ten minutes (Spotter refuses one over fifteen, R-SPT-9). */
export const JOIN_TTL_S = 600;
/** R-BTN-113: at most two keys are live at once, for a rotation; the first signs. */
export const JOIN_KEYS_MAX = 2;
/** Spotter's `mux_id`, as a run reports it in `session_join.mux`: at most 128 bytes. */
export const JOIN_MUX = /^[A-Za-z0-9._-]{1,128}$/;
/** Spotter's run `nonce`, reported in `session_join.aud`: 64 lowercase hex. */
export const JOIN_AUD = /^[0-9a-f]{64}$/;
/** A key id: what Spotter's `join_keys` table names the key by. */
export const JOIN_KID = /^[A-Za-z0-9._-]{1,64}$/;
/** Spotter's bound on `sub`, in bytes. */
export const JOIN_SUB_MAX = 256;
/** The binding the private halves are read from. */
export const JOIN_KEYS_BINDING = 'BATON_LEG_JOIN_KEYS';

export type JoinMode = 'view' | 'steer';
export type JoinClaims = { sub: string; mux: string; aud: string; mode: JoinMode; iat: number; exp: number; jti: string };
export type JoinTarget = { mux: string; aud: string };
type SigningKey = { kid: string; x: string; key: CryptoKey };

const bytes = (s: string) => new TextEncoder().encode(s);

/** RFC 4648 §5 base64url without padding — the JWS encoding (RFC 7515 §2). */
export function base64url(data: Uint8Array): string {
  let s = '';
  for (const b of data) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** A run's reported target, or null when it is not one: `{mux, aud}` and nothing else. */
export function checkJoinTarget(value: unknown): JoinTarget | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).some((k) => k !== 'mux' && k !== 'aud')) return null;
  if (typeof v.mux !== 'string' || !JOIN_MUX.test(v.mux) || typeof v.aud !== 'string' || !JOIN_AUD.test(v.aud)) return null;
  return { mux: v.mux, aud: v.aud };
}

/** R-BTN-195: an autonomous leg is view only, so its join is `view`; every other leg's `steer`. */
export const joinMode = (autonomous: boolean): JoinMode => (autonomous ? 'view' : 'steer');

/** The claims as `acp_spotter::join::sign` serializes them: the keys in sorted order. */
export function joinClaimsJson(c: JoinClaims): string {
  return JSON.stringify({ aud: c.aud, exp: c.exp, iat: c.iat, jti: c.jti, mode: c.mode, mux: c.mux, sub: c.sub });
}

/** The header, exactly `{"alg":"EdDSA","kid":…}`: no `jwk`, `jku`, `x5u`, `x5c` or `crit`. */
export const joinHeaderJson = (kid: string): string => JSON.stringify({ alg: 'EdDSA', kid });

const unavailable = (why: string) => new BatonError('unavailable', `${why} (${JOIN_KEYS_BINDING}, R-BTN-113)`);

let parsed: { raw: string; keys: Promise<SigningKey[]> } | null = null;

/**
 * The keys the binding holds, the signing one first; null when the binding is unset. The binding
 * is a JSON array of one or two Ed25519 private keys as JWKs, `{"kty":"OKP","crv":"Ed25519",
 * "kid":…,"d":…,"x":…}`, `d` and `x` each 32 bytes in base64url. A malformed binding, or one
 * whose `x` is not its `d`'s public half, is `unavailable`, its value never quoted.
 */
export function joinKeys(raw: string | undefined): Promise<SigningKey[]> | null {
  if (raw == null || raw.trim() === '') return null;
  if (parsed?.raw !== raw) parsed = { raw, keys: loadKeys(raw) };
  const keys = parsed.keys;
  // A refused binding is not kept: the next request reads it again.
  keys.catch(() => { if (parsed?.keys === keys) parsed = null; });
  return keys;
}

async function loadKeys(raw: string): Promise<SigningKey[]> {
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    throw unavailable('the leg-join keys are not JSON');
  }
  if (!Array.isArray(list) || list.length < 1 || list.length > JOIN_KEYS_MAX) throw unavailable(`the leg-join keys are not a list of 1 to ${JOIN_KEYS_MAX} keys`);
  const kids = new Set<string>();
  const out: SigningKey[] = [];
  for (const entry of list as unknown[]) {
    const k = (typeof entry === 'object' && entry !== null && !Array.isArray(entry) ? entry : {}) as Record<string, unknown>;
    if (k.kty !== 'OKP' || k.crv !== 'Ed25519' || typeof k.kid !== 'string' || !JOIN_KID.test(k.kid) || kids.has(k.kid)
      || typeof k.d !== 'string' || fromBase64url(k.d)?.length !== 32 || typeof k.x !== 'string' || fromBase64url(k.x)?.length !== 32) {
      throw unavailable('a leg-join key is not an Ed25519 private JWK with a distinct kid');
    }
    kids.add(k.kid);
    let key: CryptoKey;
    let pub: CryptoKey;
    try {
      key = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', d: k.d, x: k.x }, { name: 'Ed25519' }, false, ['sign']);
      pub = await crypto.subtle.importKey('raw', fromBase64url(k.x)!, { name: 'Ed25519' }, false, ['verify']);
    } catch {
      throw unavailable('a leg-join key could not be imported');
    }
    // The public half is served for hosts to verify with: it must be the signing half's.
    const probe = bytes(`baton leg-join key check ${k.kid}`);
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key, probe));
    if (!(await crypto.subtle.verify({ name: 'Ed25519' }, pub, sig, probe))) throw unavailable('a leg-join key’s x is not its d’s public half');
    out.push({ kid: k.kid, x: k.x, key });
  }
  return out;
}

/** `GET /v1/leg-join/keys`: the public halves, `{keys: [{kid, x}]}`, which a runner host copies
 *  into Spotter's `join_keys`; `{keys: []}` when no key is configured. */
export async function publicJoinKeys(raw: string | undefined): Promise<{ keys: { kid: string; x: string }[] }> {
  const keys = joinKeys(raw);
  return { keys: keys ? (await keys).map(({ kid, x }) => ({ kid, x })) : [] };
}

/** Sign `claims` with `key` as a compact JWS in Spotter's format. */
export async function signJoin(key: { kid: string; key: CryptoKey }, claims: JoinClaims): Promise<string> {
  const signed = `${base64url(bytes(joinHeaderJson(key.kid)))}.${base64url(bytes(joinClaimsJson(claims)))}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key.key, bytes(signed)));
  return `${signed}.${base64url(sig)}`;
}

/** The signing key — the binding's first — or `unavailable` when none is configured. */
export async function signingKey(raw: string | undefined): Promise<SigningKey> {
  const keys = joinKeys(raw);
  if (!keys) throw unavailable('no leg-join key is configured');
  return (await keys)[0];
}

/** What `leg.join` reaches the core through: one SQL helper, a transaction, the one clock
 *  (R-BTN-32) and the random source (B-185), the course graph and the binding. */
export type MintCtx = {
  rows<T>(query: string, ...params: unknown[]): T[];
  transaction<T>(fn: () => T): T;
  now(): number;
  random(n: number): Uint8Array;
  /** Whether the course in force marks `leg` autonomous (R-BTN-195); null when the course or
   *  its leg is not found. */
  autonomous(repository: string, course: string | null, leg: string): boolean | null;
  /** Whether the caller may read `repository`: the reach R-BTN-113 discloses its links in. */
  readable(repository: string): boolean;
  /** R-BTN-195's join record: one `leg_joins` row. */
  record(row: { repository: string; ticket: string; claim: number; seq: number; run_id: string | null; leg: string; person: string; mode: JoinMode; at: number }): void;
  keys: string | undefined;
};

type RunningLeg = { ticket_id: string; course_id: string | null; seq: number; run_id: string | null; leg: string; session_url: string | null; session_mux: string | null; session_aud: string | null };

function runningLeg(cx: MintCtx, claimId: number): RunningLeg | null {
  return cx.rows<RunningLeg>(
    `SELECT c.ticket_id, c.course_id, l.seq, l.run_id, l.leg, l.session_url, l.session_mux, l.session_aud
     FROM claims c JOIN claim_legs l ON l.claim_id = c.id
     WHERE c.id = ? AND c.status = 'active' AND l.finished_at IS NULL AND l.abandoned_at IS NULL
     ORDER BY l.seq DESC LIMIT 1`, claimId)[0] ?? null;
}

/**
 * `leg.join` (R-BTN-113, R-BTN-195; B-459): a join for `person`, a dashboard session's own
 * identity (`admin:<fingerprint>`), to the running leg of claim `claimId`. The claims are the
 * run's reported target, the mode its leg's autonomy decides, ten minutes from the clock, and a
 * fresh 128-bit `jti`. Recorded in `leg_joins` — the person, the run, the mode, the time — in
 * the transaction that hands the join out; the join itself is stored nowhere and
 * never logged. A claim the caller cannot read answers as one that is not running.
 */
export async function mintLegJoin(cx: MintCtx, claimId: number, person: string): Promise<{ ok: true; url: string | null; join: string; mode: JoinMode; expires_at: number }> {
  if (new TextEncoder().encode(person).length > JOIN_SUB_MAX) throw new BatonError('invalid-params', `the caller's identity is over ${JOIN_SUB_MAX} bytes, too long for a join's sub`);
  const repository = (ticket: string) => ticket.slice(0, ticket.indexOf(':'));
  const run = runningLeg(cx, claimId);
  if (!run || !cx.readable(repository(run.ticket_id))) throw new BatonError('not-found', `claim ${claimId} runs no leg`);
  if (run.session_mux == null || run.session_aud == null) {
    throw new BatonError('conflict', 'the running leg reported no session_join: there is no join to mint (R-BTN-113)');
  }
  const key = await signingKey(cx.keys);
  // Settled 6 (R-BTN-195): an autonomous leg is view only; a leg whose course is not found is
  // given the narrower mode too.
  const mode = joinMode(cx.autonomous(repository(run.ticket_id), run.course_id, run.leg) !== false);
  const iat = Math.floor(cx.now() / 1000);
  const jti = [...cx.random(16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const join = await signJoin(key, { sub: person, mux: run.session_mux, aud: run.session_aud, mode, iat, exp: iat + JOIN_TTL_S, jti });
  return cx.transaction(() => {
    // The signature awaited: the run must still be the one, with the same target.
    const now = runningLeg(cx, claimId);
    if (!now || now.seq !== run.seq || now.session_mux !== run.session_mux || now.session_aud !== run.session_aud) {
      throw new BatonError('conflict', `claim ${claimId}'s running leg changed while its join was signed: ask again`);
    }
    cx.record({ repository: repository(run.ticket_id), ticket: run.ticket_id, claim: claimId, seq: run.seq, run_id: run.run_id, leg: run.leg, person, mode, at: cx.now() });
    return { ok: true as const, url: run.session_url, join, mode, expires_at: (iat + JOIN_TTL_S) * 1000 };
  });
}
