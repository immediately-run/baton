import { beforeEach, describe, expect, it } from 'vitest';
import { beat, claimItem, claimRow, endClaim, keyCall, register, rows, seedLegacyOwnerCancelEnd, seedMessage, setClock, tick } from '../helpers';
import { fixture, postSession, readSession, running, T0, type Fixture } from '../lib/needsYouFixture';

let f: Fixture;
beforeEach(async () => { f = await fixture(); });

const override = (body: unknown) => postSession(f.cookie, '/v1/ui/overrides/docs:A', body);
const ticket = async () => (await readSession(f.cookie, '/v1/repositories/docs/tickets/A')).json;

describe('S-BTN-323 Stop and Hold', () => {
  it('Stop releases without a hold or a failed attempt and the ticket can be claimed again', async () => {
    const { claimId, cred, secret } = await running();
    expect((await postSession(f.cookie, '/v1/ui/messages', {
      to_runner_id: (await ticket()).claim.runner_id, kind: 'release', confirm: true,
      payload: { ticket_id: 'docs:A', reason: 'requested' },
    })).status).toBe(200);
    const { json: { messages } } = await beat(cred, secret);
    expect(messages).toEqual([expect.objectContaining({ kind: 'release', payload: { ticket_id: 'docs:A', reason: 'requested' } })]);
    expect((await endClaim(cred, secret, claimId, { end_reason: 'released:requested' })).status).toBe(200);
    expect(await rows('SELECT failed_attempt FROM claims WHERE id = ?', claimId)).toEqual([{ failed_attempt: 0 }]);
    expect((await f.git.post()).status).toBe(200);
    expect((await claimItem(cred, secret, { ticket_id: 'docs:A' })).status).toBe(200);
  });

  it('Hold alone keeps the running leg; confirmed Hold and stop releases it but keeps the ticket held', async () => {
    const { claimId, cred, secret } = await running();
    expect((await override({ hold: true, stop_holder: true })).json.code).toBe('confirm-required');
    expect((await override({ hold: true, stop_holder: 'true', confirm: true })).json.code).toBe('invalid-params');
    expect((await override({ hold: false, stop_holder: true, confirm: true })).json.code).toBe('invalid-params');
    expect((await keyCall(f.opsOwner, '/v1/owner/docs/overrides/A', { hold: true, stop_holder: true, confirm: true })).json.code).toBe('forbidden');
    expect((await ticket()).overrides.hold).toBeNull();
    expect((await override({ hold: true })).status).toBe(200);
    expect((await beat(cred, secret)).json.messages).toEqual([]);
    expect((await override({ hold: true, stop_holder: true, confirm: true })).status).toBe(200);
    expect((await beat(cred, secret)).json.messages).toEqual([
      expect.objectContaining({ kind: 'release', payload: { ticket_id: 'docs:A', claim_id: claimId, reason: 'owner-stop' } }),
    ]);
    expect((await endClaim(cred, secret, claimId, { end_reason: 'released:owner-stop' })).status).toBe(200);
    expect(await claimRow(claimId)).toMatchObject({ status: 'released', end_reason: 'released:owner-stop' });
    expect(await rows('SELECT failed_attempt FROM claims WHERE id = ?', claimId)).toEqual([{ failed_attempt: 0 }]);
    expect((await f.git.post()).status).toBe(200);
    expect((await ticket()).state).toBe('held');
    expect((await claimItem(cred, secret, { ticket_id: 'docs:A' })).status).not.toBe(200);
    expect((await override({ hold: false })).status).toBe(200);
    expect((await claimItem(cred, secret, { ticket_id: 'docs:A' })).status).toBe(200);
  });

  it('Hold with no holder queues no release; only the source withdrawal closes the ticket', async () => {
    expect((await override({ cancel: true })).json.code).toBe('invalid-params');
    expect((await override({ hold: true, stop_holder: true, confirm: true })).status).toBe(200);
    expect((await ticket()).state).toBe('held');
    expect(await rows('SELECT * FROM messages')).toEqual([]);
    expect(await rows('SELECT * FROM closed_tickets')).toEqual([]);
    expect((await f.git.close('A', 'withdrawn').post()).status).toBe(200);
    expect(await rows('SELECT closed_as FROM closed_tickets WHERE ticket_id = ?', 'docs:A')).toEqual([{ closed_as: 'withdrawn' }]);
  });

  it.each([
    { source: 'Hold-and-stop', state: 'pending' },
    { source: 'Hold-and-stop', state: 'delivered' },
    { source: 'legacy request', state: 'pending' },
    { source: 'pre-upgrade row', state: 'pending' },
    { source: 'pre-upgrade row', state: 'delivered' },
  ])('a $state stop from $source does not target a replacement claim', async ({ source, state }) => {
    const lease = { lease_timeout_s: 43_200 };
    const { id, secret } = await register('vm-a', lease);
    const take = () => claimItem('vm-a', secret, { ticket_id: 'docs:A' });
    const heartbeat = () => beat('vm-a', secret, lease);
    const first = await take();
    expect(first.status).toBe(200);
    const legacy = { ticket_id: 'docs:A', reason: 'owner-cancel' };
    if (source === 'pre-upgrade row') {
      await seedMessage({ kind: 'release', from_principal: 'owner:test', to_runner_id: id, sent_at: T0,
        payload_json: JSON.stringify(legacy), status: state, ...(state === 'delivered' ? { delivered_at: T0 } : {}) });
    } else {
      const stop = source === 'legacy request' ? await postSession(f.cookie, '/v1/ui/messages', {
        to_runner_id: id, kind: 'release', confirm: true, payload: legacy,
      }) : await override({ hold: true, stop_holder: true, confirm: true });
      expect(stop.status).toBe(200);
      if (state === 'delivered') expect((await heartbeat()).json.messages).toHaveLength(1);
    }
    const payload = source === 'pre-upgrade row' ? legacy : { ticket_id: 'docs:A', claim_id: first.json.claim_id, reason: 'owner-stop' };
    const queued = await rows("SELECT status, payload_json FROM messages WHERE kind = 'release'");
    expect(queued.map((m) => ({ status: m.status, payload: JSON.parse(String(m.payload_json)) }))).toEqual([{ status: state, payload }]);

    expect((await endClaim('vm-a', secret, first.json.claim_id, { end_reason: 'released:requested' })).status).toBe(200);
    if (source === 'Hold-and-stop') expect((await override({ hold: false })).status).toBe(200);
    expect((await f.git.post()).status).toBe(200);
    const replacement = await take();
    expect(replacement.status).toBe(200);
    expect(replacement.json.claim_id).not.toBe(first.json.claim_id);

    if (state === 'delivered') {
      // Reap before heartbeating again: the obsolete message is still delivered in storage.
      await setClock(T0 + 2 * 3_600_000);
      await tick();
      expect(await claimRow(replacement.json.claim_id)).toMatchObject({ status: 'active' });
    }
    expect((await heartbeat()).json.messages).toEqual([]);
    expect(await rows("SELECT status FROM messages WHERE kind = 'release'")).toEqual([{ status: 'expired' }]);
  });

  it('accepts a legacy end retry without rewriting the stored end', async () => {
    const { claimId, cred, secret } = await running();
    expect((await endClaim(cred, secret, claimId, { end_reason: 'released:owner-stop' })).status).toBe(200);
    const legacy = 'released:owner-cancel';
    await seedLegacyOwnerCancelEnd(claimId);
    const ended = await claimRow(claimId);
    for (const reason of [legacy, 'released:owner-stop']) {
      expect(await endClaim(cred, secret, claimId, { end_reason: reason })).toMatchObject({ status: 200, json: { ok: true } });
    }
    expect((await endClaim(cred, secret, claimId, { end_reason: 'released:requested' })).json.code).toBe('claim-ended');
    expect(await claimRow(claimId)).toEqual(ended);
  });
});
