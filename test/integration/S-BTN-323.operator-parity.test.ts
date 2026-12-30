// S-BTN-323 / G-BTN-174 (R-BTN-186): key equivalents of session writes on both hosts.
import { beforeEach, describe, expect, it } from 'vitest';
import { ACTIONS, keyCaller, listsSession, matchAction } from '../../src/core/actions';
import { validate } from '../../src/shared/schema.mjs';
import { ORIGIN, captureDispatches, claimRow, keyCall, register, rows, seedScopeFinding } from '../helpers';
import { call } from '#host';
import { grantedRunner } from '../lib/fleet';
import { fixture, postSession, readSession, running, T0, type Fixture } from '../lib/needsYouFixture';

let f: Fixture;
beforeEach(async () => { f = await fixture(); });

const surfaces = ['ui', 'admin', 'owner'].flatMap((role) => ['old', 'shared'].map((route) => ({ role, route })));
const send = (role: string, tail: string, body: unknown, shared?: string) => {
  const path = shared ?? `/v1/${role === 'owner' ? 'owner/docs' : role}/${tail}`;
  return role === 'ui' ? postSession(f.cookie, path, body) : keyCall(role === 'admin' ? f.admin : f.owner, path, body);
};

function stop(id: number, ticket = 'docs:A') {
  return { to_runner_id: id, kind: 'release', payload: { ticket_id: ticket, reason: 'requested' }, confirm: true };
}

describe('S-BTN-323 session writes have key equivalents', () => {
  it('lists a key route for every session write except logout, leg.join and a decision’s answer, and matches each role and discriminator', () => {
    const writes = ACTIONS.filter((a) => a.effect !== 'read' && listsSession(a));
    // B-459: a join names the session's person, so no key mints one (R-BTN-113).
    // S-BTN-467: a key answers a posted decision on ticket.resolve's signed route.
    expect(writes.filter((a) => a.sessionOnly).map((a) => a.id)).toEqual(['ticket.answer-decision', 'course.investigate', 'leg.join', 'ui.logout']);
    for (const a of writes.filter((a) => !a.sessionOnly)) {
      const sample = (path: string) => path.replaceAll(/\{[^}]+\}/g, '1');
      const body = Object.fromEntries(Object.entries(a.http.match ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
      expect(matchAction('POST', sample((a.ui!.route ?? a.http).path), body)?.action.id).toBe(a.id);
      expect(matchAction('POST', sample(a.http.path), body)?.action.id).toBe(a.id);
      if (a.id === 'ticket.resolve') {
        expect(keyCaller(a, 'administrator')).toBeNull();
        expect(keyCaller(a, 'owner')).not.toBeNull();
        continue; // R-BTN-163 uses the signed repository owner route.
      }
      expect(keyCaller(a, 'administrator')).not.toBeNull();
      if (a.callers.some((c) => c.roles?.includes('owner'))) {
        expect(keyCaller(a, 'owner')).not.toBeNull();
        for (const route of a.legacyHttp ?? []) expect(matchAction('POST', sample(route.path), body)?.action.id).toBe(a.id);
      }
    }
  });

  it.each(['ui', 'admin'])('reaps and clears the fence via %s', async (surface) => {
    const { claimId } = await running();
    for (const verb of ['reap', 'fence-clear']) {
      expect((await send(surface, `claims/${claimId}/${verb}`, { confirm: 'true' })).json.code).toBe('confirm-required');
      expect((await keyCall(f.owner, `/v1/admin/claims/${claimId}/${verb}`, { confirm: true })).json.code).toBe('forbidden');
      const reply = await send(surface, `claims/${claimId}/${verb}`, { confirm: true });
      expect(reply.status).toBe(200);
      const action = ACTIONS.find(({ id }) => id === (verb === 'reap' ? 'claim.force-reap' : 'claim.fence-clear'))!;
      expect(validate(reply.json, action.id, () => action.output ?? null)).toEqual([]);
    }
    expect(await claimRow(claimId)).toMatchObject({ status: 'reaped', fence_pending: 0 });
    expect((await send(surface, `claims/${claimId}/fence-clear`, { confirm: true })).json.code).toBe('conflict');
  });

  it.each(surfaces)('holds, expedites and lifts the hold via $role ($route)', async ({ role: surface, route }) => {
    const tail = surface === 'owner' ? 'overrides/A' : 'overrides/docs:A';
    const path = route === 'shared' ? '/v1/repositories/docs/tickets/A/overrides' : undefined;
    const overrides = async () => (await readSession(f.cookie, '/v1/repositories/docs/tickets/A')).json.overrides;
    expect((await send(surface, tail, { hold: 'yes' }, path)).json.code).toBe('invalid-params');
    expect((await send(surface, tail, { hold: true }, path)).status).toBe(200);
    expect((await overrides()).hold).not.toBeNull();
    expect((await send(surface, tail, { expedite: true }, path)).status).toBe(200);
    expect((await send(surface, tail, { hold: false }, path)).status).toBe(200);
    expect(await overrides()).toMatchObject({ hold: null, expedite: true });
    expect((await send(surface, tail, { expedite: false }, path)).status).toBe(200);
    expect((await overrides()).expedite).toBe(false);
    if (route === 'shared') {
      expect((await send(surface, tail, { hold: true, expedite: true }, path)).status).toBe(200);
      expect(await overrides()).toMatchObject({ hold: expect.anything(), expedite: true });
    }
    expect((await keyCall(f.owner, '/v1/owner/ops/overrides/A', { hold: true })).json.code).toBe('forbidden');
    expect((await keyCall(f.owner, '/v1/owner/docs/overrides/ops:A', { hold: true })).json.code).toBe('invalid-params');
  });

  it.each(surfaces)('stops, requests status and drains via $role ($route)', async ({ role: surface, route }) => {
    await running();
    const { claim } = (await readSession(f.cookie, '/v1/repositories/docs/tickets/A')).json;
    const runner = claim.runner_id;
    const path = (id: number) => route === 'shared' ? `/v1/runners/${id}/messages` : undefined;
    const incomplete = { to_runner_id: runner, kind: 'release' };
    expect(await send(surface, 'messages', incomplete, path(runner))).toMatchObject({ status: 428, json: { code: 'confirm-required' } });
    expect(await send(surface, 'messages', { ...incomplete, confirm: true }, path(runner))).toMatchObject({ status: 400, json: { code: 'invalid-params' } });
    expect((await keyCall(f.opsOwner, '/v1/owner/docs/messages', incomplete)).json.code).toBe('forbidden');
    expect((await send(surface, 'messages', { ...stop(runner), confirm: false }, path(runner))).json.code).toBe('confirm-required');
    expect((await send(surface, 'messages', stop(runner, 'docs:other'), path(runner))).json.code).toBe('forbidden');
    expect((await send(surface, 'messages', stop(runner), path(runner))).status).toBe(200);
    const single = await grantedRunner(f.owner, 'docs', 'single', ['agent-venue']);
    for (const kind of ['status_request', 'wind-down']) {
      expect((await send(surface, 'messages', { to_runner_id: single.id, kind }, path(single.id))).status).toBe(200);
      expect((await keyCall(f.opsOwner, '/v1/owner/ops/messages', { to_runner_id: single.id, kind })).json.code).toBe('forbidden');
    }
    expect(await rows('SELECT kind, to_runner_id FROM messages ORDER BY id')).toEqual([
      { kind: 'release', to_runner_id: runner }, { kind: 'status_request', to_runner_id: single.id }, { kind: 'wind-down', to_runner_id: single.id },
    ]);
    const other = await register('vm-b');
    expect((await send(surface, 'messages', stop(other.id), path(other.id))).json.code).toBe('forbidden');
  });

  it.each(surfaces)('resolves only a finding in scope via $role ($route)', async ({ role: surface, route }) => {
    const { claimId } = await running();
    await seedScopeFinding({ repository_id: 'docs', ticket_id: 'docs:A', claim_id: claimId,
      kind: 'unclaimed-write', target: 'docs', detail_json: '{}', raised_at: T0, updated_at: T0 });
    expect((await keyCall(f.opsOwner, '/v1/owner/ops/scope/1/resolve', {})).json.code).toBe('not-found');
    expect((await send(surface, 'scope/1/resolve', {}, route === 'shared' ? '/v1/scope/1/resolve' : undefined)).status).toBe(200);
    expect((await send(surface, 'scope/1/resolve', {}, route === 'shared' ? '/v1/scope/1/resolve' : undefined)).json.code).toBe('not-found');
    expect(await rows('SELECT resolved_at FROM scope_findings')).toEqual([{ resolved_at: T0 }]);
  });

  it.each(surfaces)('dispatches a sync and shares its throttle via $role ($route)', async ({ role: surface, route }) => {
    const path = route === 'shared' ? '/v1/repositories/docs/resync' : undefined;
    const dispatched = await captureDispatches({ configured: true });
    expect((await send(surface, 'resync', { repository: 'docs', force: true }, path)).json.code).toBe('invalid-params');
    expect((await send(surface, 'resync', { repository: 'docs' }, path)).status).toBe(200);
    expect((await send(surface === 'ui' ? 'admin' : 'ui', 'resync', { repository: 'docs' })).json.code).toBe('conflict');
    expect((await keyCall(f.owner, '/v1/owner/docs/resync', { repository: 'ops' })).json.code).toBe('forbidden');
    expect(dispatched).toEqual(['docs:sync']);
  });
  it('refuses writes outside the signed owner’s scope and refuses cross-origin sessions', async () => {
    await running();
    const { claim } = (await readSession(f.cookie, '/v1/repositories/docs/tickets/A')).json;
    await seedScopeFinding({ repository_id: 'docs', ticket_id: 'docs:A', claim_id: claim.claim_id,
      kind: 'unclaimed-write', target: 'docs', detail_json: '{}', raised_at: T0, updated_at: T0 });
    const overrides = '/v1/repositories/docs/tickets/A/overrides';
    const messages = `/v1/runners/${claim.runner_id}/messages`;
    expect((await keyCall(f.opsOwner, overrides, { hold: true })).json.code).toBe('forbidden');
    expect((await keyCall(f.reader, overrides, { hold: true })).status).toBe(401);
    expect((await keyCall(f.opsOwner, messages, stop(claim.runner_id))).json.code).toBe('forbidden');
    expect((await keyCall(f.admin, messages, stop(claim.runner_id + 1))).json.code).toBe('invalid-params');
    expect((await keyCall(f.opsOwner, '/v1/scope/1/resolve', {})).json.code).toBe('not-found');
    expect((await keyCall(f.owner, '/v1/repositories/docs/resync', { repository: 'ops' })).json.code).toBe('forbidden');
    expect((await keyCall(f.opsOwner, '/v1/repositories/docs/resolve', { decision: 'baton.retries', answer: 'retry' })).json.code).toBe('forbidden');
    expect((await call(new Request(ORIGIN + overrides, {
      method: 'POST', headers: { Cookie: f.cookie, Origin: 'https://elsewhere.example', 'Content-Type': 'application/json' }, body: '{"hold":true}',
    }))).status).toBe(403);
    expect(await rows('SELECT ticket_id FROM ticket_overrides')).toEqual([]);
    expect(await rows('SELECT id FROM messages')).toEqual([]);
    expect(await rows('SELECT resolved_at FROM scope_findings')).toEqual([{ resolved_at: null }]);
  });

  it('keeps runner-wide messages instance-scoped unless the owner owns every grant', async () => {
    const runner = await grantedRunner(f.owner, 'docs', 'shared', ['agent-venue']);
    expect((await keyCall(f.opsOwner, '/v1/owner/ops/grants', {
      public_key: runner.key.publicKey, hostname: runner.hostname, capabilities: ['agent-venue'],
    })).status).toBe(200);
    const path = `/v1/runners/${runner.id}/messages`;
    for (const kind of ['status_request', 'wind-down']) {
      const body = { kind, to_runner_id: runner.id };
      expect((await keyCall(f.owner, path, body)).json.code).toBe('forbidden');
      expect((await keyCall(f.opsOwner, path, body)).json.code).toBe('forbidden');
      expect((await keyCall(f.admin, path, body)).status).toBe(200);
    }
  });
});
