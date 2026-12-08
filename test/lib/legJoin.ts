// legJoin.ts — what the leg-join scenarios (S-BTN-398 to -402, B-459) share: a running leg that
// reported a session link and a Spotter target, `leg.join` as the dashboard calls it, and a
// join read as Spotter reads it (R-SPT-9), its signature checked against the served key with
// WebCrypto, on both hosts.
import { expect } from 'vitest';
import { call, course, sessionCall } from '../helpers';
import { claimAndStart, fleet, grantedRunner, heartbeat, type Fleet, type Granted, type Json } from './runnerFleet';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';

export const LINK_TOKEN = 'synthetic-leg-page-token-459';
export const LINK = `https://claude.ai/leg/T-1/${LINK_TOKEN}`;
export const TARGET = { mux: 'r_01JLEGJOIN.implement', aud: 'c0'.repeat(32) };

/** A fleet whose runner holds `docs:T-1` at `implement`, the leg `autonomous` when asked. */
export async function runningLeg(at: number, opts: { autonomous?: boolean } = {}): Promise<{ f: Fleet; runner: Granted; claim: number }> {
  const f = await fleet(at);
  f.git.registry = [course(3, 3, { course: { ...roadmapPr, legs: {
    ...roadmapPr.legs, implement: { ...roadmapPr.legs.implement, max_duration: 600, ...(opts.autonomous ? { autonomous: true } : {}) },
  } } })];
  expect((await f.git.post()).status).toBe(200);
  const runner = await grantedRunner('leg-runner', 'leg-host', [{ repository: 'docs', owner: f.docsOwner }]);
  const claim = (await claimAndStart(runner, 'docs:T-1', 'implement')).claim_id;
  return { f, runner, claim };
}

/** The runner reports its running leg's link and Spotter target on a heartbeat. */
export async function report(runner: Granted, over: Json = { session_url: LINK, session_join: TARGET }) {
  const hb = await heartbeat(runner.key, runner.hostname, runner.secret, over);
  expect(hb.status).toBe(200);
  return hb.json;
}

/** `POST /v1/ui/claims/{claim}/join` as the dashboard sends it (R-BTN-16: JSON from its origin). */
export async function mint(cookie: string, claim: number | string) {
  const res = await sessionCall(cookie, `/v1/ui/claims/${claim}/join`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  return { status: res.status, json: (await res.json()) as Json };
}

/** `GET /v1/leg-join/keys`, with no credential at all. */
export async function servedKeys(): Promise<{ kid: string; x: string }[]> {
  const res = await call('/v1/leg-join/keys');
  expect(res.status).toBe(200);
  return ((await res.json()) as { keys: { kid: string; x: string }[] }).keys;
}

const text = (part: string) => new TextDecoder().decode(fromB64(part));
function fromB64(part: string): Uint8Array<ArrayBuffer> {
  const raw = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (part.length % 4)) % 4));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** A join read as Spotter reads it: the header exactly `{"alg":"EdDSA","kid":…}`, the kid one of
 *  the served keys, the signature that key's; its claims. */
export async function readJoin(token: string, keys: { kid: string; x: string }[]): Promise<Json> {
  const [h, c, s, more] = token.split('.');
  expect(more).toBeUndefined();
  const header = JSON.parse(text(h)) as { alg: string; kid: string };
  expect(text(h)).toBe(JSON.stringify({ alg: 'EdDSA', kid: header.kid }));
  const served = keys.find((k) => k.kid === header.kid);
  expect(served).toBeDefined();
  const key = await crypto.subtle.importKey('raw', fromB64(served!.x), { name: 'Ed25519' }, false, ['verify']);
  expect(await crypto.subtle.verify({ name: 'Ed25519' }, key, fromB64(s), new TextEncoder().encode(`${h}.${c}`))).toBe(true);
  const claims = JSON.parse(text(c)) as Json;
  expect(Object.keys(claims)).toEqual(['aud', 'exp', 'iat', 'jti', 'mode', 'mux', 'sub']);
  return claims;
}
