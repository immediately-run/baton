// S-BTN-427 (§15): heartbeat validation and the ticket's stalled advice on both hosts.
import { describe, expect, it } from 'vitest';
import { SIGNATURE_WINDOW_MS } from '../../src/core/auth';
import { adminSession, beat, claimItem, cutover, endClaim, Git, keyCall, register, rows, sessionCall, setAdminKeys, setClock } from '../helpers';
import { makeKey } from '../lib/sshKeys';

const T0 = Date.parse('2026-11-23T12:00:00Z');
const MIN = 60_000;

describe('S-BTN-427 session activity (§15)', () => {
  it('renews a claim past its original lease even when a skewed clock keeps reporting pre-session activity', async () => {
    await setClock(T0);
    const git = new Git();
    git.add('T-1');
    expect((await git.post()).status).toBe(200);
    await cutover(T0);
    const runner = await register('vm-a', { last_activity_at: T0 });
    const claim = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:T-1' });
    expect(claim.status).toBe(200);
    // A leg outputs two minutes after registration on a runner clock four minutes behind.
    const skewedActivity = T0 + 2 * MIN - 4 * MIN;
    for (const minute of [10, 20]) {
      await setClock(T0 + minute * MIN);
      const answer = await beat('vm-a', runner.secret, { last_activity_at: skewedActivity });
      expect(answer.status).toBe(200);
      expect(answer.json.claims).toEqual([expect.objectContaining({ id: claim.json.claim_id })]);
    }
    const now = T0 + 21 * MIN;
    await setClock(now);
    for (const at of [now + 0.5, now + SIGNATURE_WINDOW_MS + 1]) {
      expect((await beat('vm-a', runner.secret, { last_activity_at: at })).status).toBe(200);
      expect(await rows('SELECT last_seen_at, last_activity_at FROM runners WHERE id = ?', runner.id))
        .toEqual([{ last_seen_at: now, last_activity_at: T0 }]);
    }
    const allowed = now + SIGNATURE_WINDOW_MS;
    expect((await beat('vm-a', runner.secret, { last_activity_at: allowed })).status).toBe(200);
    expect(await rows('SELECT last_seen_at, last_activity_at FROM runners WHERE id = ?', runner.id))
      .toEqual([{ last_seen_at: now, last_activity_at: allowed }]);
  });

  it('a live three-hour claim stalls only after two hours without a new signal', async () => {
    await setClock(T0);
    const admin = await makeKey('ssh-ed25519', 'admin');
    await setAdminKeys(admin);
    const cookie = await adminSession(admin);
    const git = new Git();
    git.add('T-1');
    git.add('T-2');
    expect((await git.post()).status).toBe(200);
    await cutover(T0);
    const runner = await register();
    const first = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:T-1' });
    expect(first.status).toBe(200);
    const get = async (path: string) => {
      const response = await sessionCall(cookie, path);
      expect(response.status).toBe(200);
      return await response.json();
    };
    const checkViews = async (ticket: string, stalled: boolean, lastActivity?: number) => {
      const detail = await get(`/v1/repositories/docs/tickets/${ticket}`) as { claim: unknown };
      const list = await get('/v1/repositories/docs/tickets?state=running') as { tickets: Array<{ ticket_id: string; detail: unknown }> };
      const stateResponse = await keyCall(admin, '/v1/admin/state');
      expect(stateResponse.status).toBe(200);
      const state = stateResponse.json as { running: Array<{ ticket_id: string }> };
      const expected = { alive: true, stalled, ...(lastActivity === undefined ? {} : { last_activity_at: lastActivity }) };
      expect(detail.claim).toMatchObject(expected);
      expect(list.tickets.find((row) => row.ticket_id === `docs:${ticket}`)?.detail).toMatchObject(expected);
      expect(state.running.find((row) => row.ticket_id === `docs:${ticket}`)).toMatchObject(expected);
    };
    const activity = T0 + 179 * MIN;
    for (let minute = 10; minute <= 300; minute += 10) {
      await setClock(T0 + minute * MIN);
      expect((await beat('vm-a', runner.secret, minute === 180 ? { last_activity_at: activity } : {})).status).toBe(200);
      if (minute === 170) await checkViews('T-1', true);
      if (minute === 180) await checkViews('T-1', false, activity);
    }
    await checkViews('T-1', true, activity);
    expect((await endClaim('vm-a', runner.secret, first.json.claim_id, { end_reason: 'released:requested' })).status).toBe(200);
    expect((await claimItem('vm-a', runner.secret, { ticket_id: 'docs:T-2' })).status).toBe(200);
    await setClock(T0 + 300 * MIN + 1_000);
    await checkViews('T-2', false, activity);
  });
});
