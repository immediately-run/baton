// S-BTN-427 (§15): heartbeat validation and the ticket's stalled advice on both hosts.
import { describe, expect, it } from 'vitest';
import { SIGNATURE_WINDOW_MS } from '../../src/core/auth';
import { adminSession, beat, claimItem, cutover, Git, register, rows, sessionCall, setAdminKeys, setClock } from '../helpers';
import { makeKey } from '../lib/sshKeys';

const T0 = Date.parse('2026-11-23T12:00:00Z');
const MIN = 60_000;

describe('S-BTN-427 session activity (§15)', () => {
  it('refuses malformed, pre-session and excessively future activity without updating liveness', async () => {
    await setClock(T0);
    const runner = await register('vm-a', { last_activity_at: T0 });
    const now = T0 + MIN;
    await setClock(now);
    for (const at of [T0 - 1, now + 0.5, now + SIGNATURE_WINDOW_MS + 1]) {
      const answer = await beat('vm-a', runner.secret, { last_activity_at: at });
      expect(answer.status).toBe(400);
      expect(answer.json).toMatchObject({ code: 'invalid-params', message: expect.stringContaining('last_activity_at') });
    }
    expect(await rows('SELECT last_seen_at, last_activity_at FROM runners WHERE id = ?', runner.id))
      .toEqual([{ last_seen_at: T0, last_activity_at: T0 }]);
    expect((await beat('vm-a', runner.secret, { last_activity_at: now + SIGNATURE_WINDOW_MS })).status).toBe(200);
  });

  it('a live three-hour claim stalls only after two hours without a new signal', async () => {
    await setClock(T0);
    const admin = await makeKey('ssh-ed25519', 'admin');
    await setAdminKeys(admin);
    const cookie = await adminSession(admin);
    const git = new Git();
    git.add('T-1');
    expect((await git.post()).status).toBe(200);
    await cutover(T0);
    const runner = await register();
    expect((await claimItem('vm-a', runner.secret, { ticket_id: 'docs:T-1' })).status).toBe(200);
    const read = async () => {
      const response = await sessionCall(cookie, '/v1/repositories/docs/tickets/T-1');
      expect(response.status).toBe(200);
      return (await response.json() as { claim: unknown }).claim;
    };
    const activity = T0 + 179 * MIN;
    for (let minute = 10; minute <= 300; minute += 10) {
      await setClock(T0 + minute * MIN);
      expect((await beat('vm-a', runner.secret, minute === 180 ? { last_activity_at: activity } : {})).status).toBe(200);
      if (minute === 170) expect(await read()).toMatchObject({ alive: true, stalled: true });
      if (minute === 180) expect(await read()).toMatchObject({ alive: true, stalled: false, last_activity_at: activity });
    }
    expect(await read()).toMatchObject({ alive: true, stalled: true, last_activity_at: activity });
  });
});
