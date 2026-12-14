// S-BTN-34 progress is not staleness (BATON_SPEC §15, §5.3, R-BTN-35; R3-1232): W1 runs fix, pushes
// and advances into review before any sync, then waits on CI under its claim while syncs still
// place the ticket at reviewed; a ticket W2 holds is withdrawn; a third claim's PR is closed so its
// path goes backwards. Must hold: W1's claim stays active (its path only lagged) and its next
// advance succeeds; withdrawal releases W2; the backward move is not a fault for W3.
import { describe, it, expect, beforeEach } from 'vitest';
import { advance, beat, claimItem, claimRow, cutover, Git, observe, placed, register, rows, seedPosition, setClock, stateView } from '../helpers';

const T0 = Date.parse('2026-10-16T12:00:00Z');
const REVIEWED: [string, string][] = [['implement', 'pr-open'], ['review', 'reviewed']];
let git: Git;

beforeEach(async () => {
  await setClock(T0);
  git = new Git()
    .add('T-1', { rank: 1 }, placed('reviewed', REVIEWED, [['fix', 'ready']]))
    .add('T-2', { rank: 2 })
    .add('T-3', { rank: 3 }, placed('reviewed', REVIEWED, [['fix', 'ready']]));
  await git.post();
  for (const id of ['T-1', 'T-3']) await seedPosition(`docs:${id}`, placed('reviewed', REVIEWED, [['fix', 'ready']]));
  await git.refresh();
  await cutover();
});

describe('S-BTN-34 progress is not staleness', () => {
  it('does not flag or release a holder when an observation reserved before its advance posts a backward placement', async () => {
    const { secret } = await register('vm-a');
    const claim = await claimItem('vm-a', secret, { ticket_id: 'docs:T-1' });
    const id = claim.json.claim_id;
    expect((await advance('vm-a', secret, id, { leg: 'fix' })).status).toBe(200);

    // R3-1244 regression: the sync starts before the holder advances, but posts afterward.
    const reservation = await observe();
    expect(reservation.status).toBe(200);
    expect(Number.isInteger(reservation.json.observation)).toBe(true);
    expect((await advance('vm-a', secret, id, { reached: 'fixed', leg: 'review' })).status).toBe(200);
    git.place('T-1', placed('filed', [], [['implement', 'ready']]));
    expect(await git.post({ observation: reservation.json.observation })).toMatchObject({ status: 200, stale_released: 0 });

    expect(await claimRow(id)).toMatchObject({ status: 'active' });
    const reply = (await beat('vm-a', secret)).json;
    expect(reply.claim.station).toBe('fixed');
    // Baton keeps the position (B-120); the backward placement is only git's implied station.
    expect(reply.claim.git.station).toBe('fixed');
    expect(await rows(`SELECT implied_station FROM ticket_stations WHERE ticket_id = 'docs:T-1'`)).toEqual([{ implied_station: 'filed' }]);
    expect(reply.messages).toEqual([]);
    expect((await stateView() as { needs_you: object }).needs_you).not.toHaveProperty('regressed');
    expect(await rows("SELECT kind FROM events WHERE ticket_id = 'docs:T-1' AND kind IN ('regressed', 'discrepancy')")).toEqual([]);
  });

  it('lag keeps the claim; a withdrawal ends it stale; a backward placement leaves the holder alone', async () => {
    const w1 = await register('vm-a', { lease_timeout_s: 86_400 });
    const w2 = await register('vm-b', { lease_timeout_s: 86_400 });
    const w3 = await register('mac', { lease_timeout_s: 86_400 });
    const c1 = (await claimItem('vm-a', w1.secret, { ticket_id: 'docs:T-1' })).json;
    const c2 = (await claimItem('vm-b', w2.secret, { ticket_id: 'docs:T-2' })).json;
    const c3 = (await claimItem('mac', w3.secret, { ticket_id: 'docs:T-3' })).json;

    // W1: fix, pushed, and into review before any sync; then 20 minutes on CI under the claim.
    await advance('vm-a', w1.secret, c1.claim_id, { leg: 'fix' });
    await advance('vm-a', w1.secret, c1.claim_id, { reached: 'fixed', leg: 'review' });
    // T-2 is withdrawn (superseded); T-3's PR is closed, so git has it back at filed.
    git.close('T-2', 'withdrawn');
    git.place('T-3', placed('filed', [], [['implement', 'ready']]));
    expect(await git.post()).toMatchObject({ status: 200, stale_released: 1 });
    for (let m = 5; m <= 20; m += 5) {
      await setClock(T0 + m * 60_000);
      expect(await git.refresh()).toMatchObject({ status: 200, stale_released: 0 });
    }
    // W1: active — the sync still has reviewed, the path it started from.
    expect(await rows('SELECT status FROM claims WHERE id = ?', c1.claim_id)).toEqual([{ status: 'active' }]);
    expect((await advance('vm-a', w1.secret, c1.claim_id, { reached: 'reviewed', leg: 'merge' })).status).toBe(200);

    // W2: stale-board, told by a release message.
    expect(await claimRow(c2.claim_id)).toMatchObject({ status: 'released', end_reason: 'released:stale-board' });
    expect((await beat('vm-b', w2.secret, { lease_timeout_s: 86_400 })).json.messages).toEqual([
      expect.objectContaining({ kind: 'release', payload: expect.objectContaining({ ticket_id: 'docs:T-2', reason: 'stale-board', why: 'withdrawn' }) })]);

    await setClock(T0 + 30 * 60_000);
    expect(await claimRow(c3.claim_id)).toMatchObject({ status: 'active' });
    const reply = (await beat('mac', w3.secret, { lease_timeout_s: 86_400 })).json;
    expect(reply.claim.station).toBe('reviewed');
    expect(reply.claim.git).toEqual({ station: 'reviewed', path: REVIEWED.map(([leg, reached]) => ({ leg, reached })), path_len: 2, next: [{ leg: 'fix', state: 'ready' }] });
    expect(await rows(`SELECT implied_station FROM ticket_stations WHERE ticket_id = 'docs:T-3'`)).toEqual([{ implied_station: 'filed' }]);
    expect(reply.messages).toEqual([]);
    expect((await stateView() as { needs_you: object }).needs_you).not.toHaveProperty('regressed');
    expect(await rows("SELECT kind FROM events WHERE ticket_id = 'docs:T-3' AND kind IN ('regressed', 'discrepancy')")).toEqual([]);
    expect((await advance('mac', w3.secret, c3.claim_id, { leg: 'fix' })).status).toBe(200);
  });
});
