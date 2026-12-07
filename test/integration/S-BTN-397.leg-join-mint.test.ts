// S-BTN-397 leg.join mints a Spotter join (B-459; BATON_SPEC §8.3 R-BTN-113): an administrator's
// dashboard session mints, for a running leg that reported a Spotter target, a compact JWS in
// Spotter's format — header `{"alg":"EdDSA","kid":…}` alone; `sub` the session's identity, `mux`
// and `aud` as reported, `mode` steer, `iat` the core's clock, `exp` ten minutes on, a fresh
// 128-bit `jti` — signed by a key `GET /v1/leg-join/keys` serves, with no credential, as
// `{keys: [{kid, x}]}`; the answer names the link the join is for, and the reads tell a session
// which running legs have a join to mint. Runs on both hosts.
import { describe, expect, it } from 'vitest';
import { call, sessionCall } from '../helpers';
import { signed, type Json } from '../lib/runnerFleet';
import { LINK, mint, readJoin, report, runningLeg, servedKeys, TARGET } from '../lib/legJoin';

const AT = Date.parse('2026-12-07T12:00:00Z');

describe('S-BTN-397 leg.join mints a Spotter join', () => {
  it('serves the public halves with no credential, and only to a GET', async () => {
    expect(await servedKeys()).toEqual([{ kid: 'baton-test-join', x: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) }]);
    const post = await call('/v1/leg-join/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(post.status).toBe(404);
  });

  it('signs the running leg’s target for the session’s own person, ten minutes from the clock', async () => {
    const { f, runner, claim } = await runningLeg(AT);
    await report(runner);
    const keys = await servedKeys();
    const first = await mint(f.cookie, claim);
    expect([first.status, first.json.code]).toEqual([200, undefined]);
    expect(first.json).toEqual({ ok: true, url: LINK, join: expect.any(String), mode: 'steer', expires_at: AT + 600_000 });
    const claims = await readJoin(first.json.join, keys);
    expect(claims).toEqual({
      sub: `admin:${f.admin.fingerprint}`, mux: TARGET.mux, aud: TARGET.aud, mode: 'steer',
      iat: AT / 1000, exp: AT / 1000 + 600, jti: expect.stringMatching(/^[0-9a-f]{32}$/),
    });
    // Each join is spent once by Spotter: a second mint is a new token with a new jti.
    const second = await mint(f.cookie, claim);
    expect(second.status).toBe(200);
    expect(second.json.join).not.toBe(first.json.join);
    expect((await readJoin(second.json.join, keys)).jti).not.toBe(claims.jti);
  });

  it('tells a session which running legs have a join to mint, and no key', async () => {
    const { f, runner, claim } = await runningLeg(AT);
    const surfaces: [string, (b: Json) => Json][] = [
      ['/v1/repositories/docs/tickets/T-1', (b) => b.claim],
      ['/v1/repositories/docs/tickets?state=running', (b) => b.tickets[0].detail],
      ['/v1/repositories/docs/runners', (b) => b.runners.find((r: Json) => r.runner_id === runner.id).claims[0]],
    ];
    const read = async (path: string) => (await (await sessionCall(f.cookie, path)).json()) as Json;
    await report(runner, { session_url: LINK });
    for (const [path, at] of surfaces) expect([path, at(await read(path))]).toEqual([path, expect.objectContaining({ session_url: LINK, session_join: false })]);
    await report(runner);
    for (const [path, at] of surfaces) {
      expect([path, at(await read(path))]).toEqual([path, expect.objectContaining({ session_url: LINK, session_join: true })]);
      const owner = await signed(f.docsOwner, path);
      expect([path, at(owner.json)]).toEqual([path, expect.objectContaining({ session_url: null, session_join: false })]);
      const own = await signed(runner.key, path, undefined, runner.secret);
      expect([path, at(own.json)]).toEqual([path, expect.objectContaining({ session_url: LINK, session_join: false })]);
    }
    expect((await mint(f.cookie, claim)).status).toBe(200);
  });
});
