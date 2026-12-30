// S-BTN-405 no join for a caller the link is not disclosed to (B-459; BATON_SPEC §8.3
// R-BTN-113): `leg.join` answers a dashboard session alone — a runner's key (even the reporting
// incarnation's), an owner's key, an administrator's key and a request with no session are
// refused, and no join or record results; for a session, a leg that reported no target is
// `conflict`, an ended claim or an unknown one `not-found`, and an instance with no signing key
// `unavailable`, none of them recorded. Runs on both hosts.
import { describe, expect, it } from 'vitest';
import { call, keyCall, ORIGIN, rows, withCore } from '../helpers';
import { signed } from '../lib/runnerFleet';
import { LINK, mint, report, runningLeg } from '../lib/legJoin';

const AT = Date.parse('2026-12-07T12:00:00Z');

describe('S-BTN-405 no join for a caller the link is not disclosed to', () => {
  it('keeps unsupported methods on protocol endpoints private', async () => {
    for (const [path, method] of [
      ['/v1/leg-join/keys', 'POST'],
      ['/v1/human-keys', 'GET'],
      ['/v1/github/webhook', 'GET'],
      ['/v1/forges/docs/notify', 'GET'],
    ]) {
      const response = await call(path, { method });
      expect(response.status, path).toBe(404);
      expect(response.headers.get('Cache-Control'), path).toContain('no-store');
    }
  });

  it('refuses every key and a request without a session, recording nothing', async () => {
    const { f, runner, claim } = await runningLeg(AT);
    await report(runner);
    const path = `/v1/ui/claims/${claim}/join`;
    const refusals = [
      await signed(runner.key, path, {}, runner.secret),
      await signed(f.docsOwner, path, {}),
      await signed(f.admin, path, {}),
      await keyCall(f.docsOwner, `/v1/owner/docs/claims/${claim}/join`, {}),
      await keyCall(f.admin, `/v1/admin/claims/${claim}/join`, {}),
    ];
    for (const r of refusals) {
      expect([401, 403, 404]).toContain(r.status);
      expect(JSON.stringify(r.json)).not.toMatch(/eyJ/);
    }
    const bare = await call(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: '{}' });
    expect(bare.status).toBe(401);
    // R-BTN-16: a session's state-changing request from another origin is refused too.
    const crossSite = await call(path, { method: 'POST', headers: { Cookie: f.cookie, 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{}' });
    expect(crossSite.status).toBe(403);
    expect(await rows('SELECT * FROM leg_joins')).toEqual([]);
  });

  it('has no join to mint for a leg that reported no target, an ended claim or an unknown one', async () => {
    const { f, runner, claim } = await runningLeg(AT);
    await report(runner, { session_url: LINK });
    expect((await mint(f.cookie, claim)).json.code).toBe('conflict');
    expect((await mint(f.cookie, claim + 1000)).json.code).toBe('not-found');
    expect((await mint(f.cookie, 'abc')).json.code).toBe('not-found');
    await report(runner);
    const end = await signed(runner.key, `/v1/runner/claims/${claim}/end`, { end_reason: 'done' }, runner.secret);
    expect(end.status).toBe(200);
    expect((await mint(f.cookie, claim)).json.code).toBe('not-found');
    expect(await rows('SELECT * FROM leg_joins')).toEqual([]);
  });

  it('is unavailable with no signing key, naming the binding and nothing of it', async () => {
    const { f, runner, claim } = await runningLeg(AT);
    await report(runner);
    const saved = await withCore((c) => { const v = c.config.BATON_LEG_JOIN_KEYS; c.config.BATON_LEG_JOIN_KEYS = undefined; return v; });
    try {
      const res = await mint(f.cookie, claim);
      expect([res.status, res.json.code]).toEqual([503, 'unavailable']);
      expect(res.json.message).toContain('BATON_LEG_JOIN_KEYS');
      expect(await (await call('/v1/leg-join/keys')).json()).toEqual({ keys: [] });
    } finally {
      await withCore((c) => { c.config.BATON_LEG_JOIN_KEYS = saved; });
    }
    expect(await rows('SELECT * FROM leg_joins')).toEqual([]);
    expect((await mint(f.cookie, claim)).status).toBe(200);
  });
});
