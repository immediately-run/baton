// leg-join.test.ts — B-459 (BATON_SPEC §8.3 R-BTN-113): the join Baton signs is Spotter's, byte
// for byte. Node only (tsconfig.test-node.json): the signature is checked with Node's own Ed25519,
// beside the WebCrypto the module signs with.
//
// The fixture is Spotter's own test vector, made with `acp_spotter::join::sign` from
// immediately-run/acp-spotter at d3ea810 (crates/acp-spotter/src/join.rs), the same key its unit
// tests use, `SigningKey::from_bytes(&[7u8; 32])`, kid `k1`:
//
//   let claims = json!({"sub":"owner@example.com","mux":"leg-1","aud":"ab".repeat(32),"mode":"steer",
//                       "iat":1764590000u64,"exp":1764590600u64,"jti":"0123456789abcdef0123456789abcdef"});
//   acp_spotter::join::sign(&key, "k1", &claims)
//
// and the same program's `JoinVerifier` accepted the token below at `now` 1764590000.
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { checkJoinTarget, joinKeys, joinMode, publicJoinKeys, signJoin, signingKey, type JoinClaims } from '../../src/core/legJoin';

const SEED = Buffer.alloc(32, 7).toString('base64url');
const X = '6kpsY-KcUgq-9VB7Ey7F-ZVHdq6-vnuSQh7qaRRG0iw';
const SPOTTER_TOKEN = 'eyJhbGciOiJFZERTQSIsImtpZCI6ImsxIn0.eyJhdWQiOiJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiIiwiZXhwIjoxNzY0NTkwNjAwLCJpYXQiOjE3NjQ1OTAwMDAsImp0aSI6IjAxMjM0NTY3ODlhYmNkZWYwMTIzNDU2Nzg5YWJjZGVmIiwibW9kZSI6InN0ZWVyIiwibXV4IjoibGVnLTEiLCJzdWIiOiJvd25lckBleGFtcGxlLmNvbSJ9.ow2giWmJvkK4qPpUKaMRBpbCAF4glQFjvQYYxBQQ4RhFvtnoKtmoIZefO0bWjEdGRsk4kljGMreJoQajaJoSBA';
const CLAIMS: JoinClaims = {
  sub: 'owner@example.com', mux: 'leg-1', aud: 'ab'.repeat(32), mode: 'steer', iat: 1764590000, exp: 1764590600, jti: '0123456789abcdef0123456789abcdef',
};
const BINDING = JSON.stringify([{ kty: 'OKP', crv: 'Ed25519', kid: 'k1', d: SEED, x: X }]);

/** R-SPT-9's reading of a join, as `JoinVerifier::verify` makes it — the header's `alg` and
 *  `kid`, no key carried in the header, the signature under the configured key, and every claim
 *  of the right type — without the run-specific checks (`mux`, `aud`, the clock, `jti` reuse). */
function readJoin(token: string, keys: Record<string, string>) {
  const parts = token.split('.');
  expect(parts).toHaveLength(3);
  const [h, c, s] = parts;
  const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as Record<string, unknown>;
  expect(header.alg).toBe('EdDSA');
  for (const k of ['jwk', 'jku', 'x5u', 'x5c', 'crit']) expect(header).not.toHaveProperty(k);
  const x = keys[header.kid as string];
  expect(x).toBeDefined();
  const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });
  expect(verify(null, Buffer.from(`${h}.${c}`), key, Buffer.from(s, 'base64url'))).toBe(true);
  const claims = JSON.parse(Buffer.from(c, 'base64url').toString('utf8')) as Record<string, unknown>;
  expect(typeof claims.sub === 'string' && claims.sub.length > 0 && Buffer.byteLength(claims.sub) <= 256).toBe(true);
  expect(['view', 'steer']).toContain(claims.mode);
  for (const k of ['iat', 'exp']) expect(Number.isSafeInteger(claims[k]) && (claims[k] as number) >= 0).toBe(true);
  expect(typeof claims.jti === 'string' && claims.jti.length > 0 && claims.jti.length <= 128).toBe(true);
  expect((claims.exp as number) - (claims.iat as number)).toBeLessThanOrEqual(15 * 60);
  return { header, headerText: Buffer.from(h, 'base64url').toString('utf8'), claims };
}

describe('B-459 a join in Spotter’s format', () => {
  it('signs Spotter’s test vector byte for byte', async () => {
    const key = await signingKey(BINDING);
    expect(await signJoin(key, CLAIMS)).toBe(SPOTTER_TOKEN);
    expect(await publicJoinKeys(BINDING)).toEqual({ keys: [{ kid: 'k1', x: X }] });
  });

  it('reads Spotter’s fixture and Baton’s own join the same way', async () => {
    const spotter = readJoin(SPOTTER_TOKEN, { k1: X });
    const ours = readJoin(await signJoin(await signingKey(BINDING), { ...CLAIMS, mode: 'view', jti: 'ff'.repeat(16) }), { k1: X });
    expect(spotter.headerText).toBe('{"alg":"EdDSA","kid":"k1"}');
    expect(ours.headerText).toBe(spotter.headerText);
    expect(spotter.claims).toEqual(CLAIMS);
    expect(ours.claims).toEqual({ ...CLAIMS, mode: 'view', jti: 'ff'.repeat(16) });
    expect(Object.keys(ours.claims)).toEqual(Object.keys(spotter.claims));
  });

  it('serves both keys of a rotation and signs with the first', async () => {
    const other = { ...(generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' }) as { kty: string; crv: string; d: string; x: string }), kid: 'k0' };
    const binding = JSON.stringify([{ kty: 'OKP', crv: 'Ed25519', kid: 'k1', d: SEED, x: X }, other]);
    expect((await publicJoinKeys(binding)).keys.map((k) => k.kid)).toEqual(['k1', 'k0']);
    const token = await signJoin(await signingKey(binding), CLAIMS);
    expect(readJoin(token, { k1: X, k0: other.x }).header.kid).toBe('k1');
  });

  it('refuses a binding that is absent or malformed, never quoting it', async () => {
    expect(joinKeys(undefined)).toBeNull();
    expect(await publicJoinKeys(undefined)).toEqual({ keys: [] });
    await expect(signingKey(undefined)).rejects.toMatchObject({ code: 'unavailable' });
    const k = { kty: 'OKP', crv: 'Ed25519', kid: 'k1', d: SEED, x: X };
    const bad = [
      'not json', '[]', JSON.stringify([k, { ...k, kid: 'k2' }, { ...k, kid: 'k3' }]), JSON.stringify([k, k]),
      JSON.stringify([{ ...k, crv: 'X25519' }]), JSON.stringify([{ ...k, kid: 'a b' }]), JSON.stringify([{ ...k, d: 'short' }]),
      // An `x` that is not `d`'s public half: hosts would refuse every join.
      JSON.stringify([{ ...k, x: Buffer.alloc(32, 1).toString('base64url') }]),
    ];
    for (const raw of bad) {
      const err = await signingKey(raw).catch((e: unknown) => e) as { code?: string; message?: string };
      expect([raw, err.code]).toEqual([raw, 'unavailable']);
      expect(err.message).not.toContain(SEED);
    }
  });

  it('takes a run’s target only in Spotter’s shapes, and an autonomous leg’s mode is view', () => {
    expect(checkJoinTarget({ mux: 'r_01J.leg-1', aud: 'ab'.repeat(32) })).toEqual({ mux: 'r_01J.leg-1', aud: 'ab'.repeat(32) });
    for (const v of [null, [], 'x', { mux: 'leg 1', aud: 'ab'.repeat(32) }, { mux: 'a'.repeat(129), aud: 'ab'.repeat(32) }, { mux: 'leg-1', aud: 'AB'.repeat(32) },
      { mux: 'leg-1', aud: 'ab'.repeat(31) }, { mux: 'leg-1' }, { mux: 'leg-1', aud: 'ab'.repeat(32), extra: 1 }]) {
      expect(checkJoinTarget(v)).toBeNull();
    }
    expect([joinMode(true), joinMode(false)]).toEqual(['view', 'steer']);
  });
});
