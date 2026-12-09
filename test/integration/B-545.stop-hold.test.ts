import { beforeEach, describe, expect, it } from 'vitest';
import { beat, claimItem, claimRow, endClaim, keyCall, rows } from '../helpers';
import { fixture, postSession, readSession, running, type Fixture } from '../lib/needsYouFixture';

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
});
