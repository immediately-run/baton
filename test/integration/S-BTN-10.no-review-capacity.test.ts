// S-BTN-10 no reviewer capacity (BATON_SPEC §15, R-BTN-40, R-BTN-71; R3-1232): every qualifying seat
// is barred, so the sync posts `review` leaving pr-open as `waiting` on `review-seats`. Must hold:
// the holder at pr-open finds no ready leg, ends `suspended:pr-open`, and nothing is released —
// it is a completed end, never a failed attempt; the next sync confirms it; the ticket is not
// offered while its leg waits, and is recommended again, to anyone, once the sync shows it ready.
// (The owner bar that empties the seats, its lift dispatching a sync, is R3-1240's; listing the
// ticket under Needs you after 72 h not ready is R3-1251's.) Runs on both hosts.
import { describe, it, expect, beforeEach } from 'vitest';
import { advance, claimItem, claimRow, cutover, endClaim, Git, ownerCall, ORIGIN, placed, recommended, register, rows, setClock, tick } from '../helpers';

const T0 = Date.parse('2026-10-16T12:00:00Z');
let git: Git;

beforeEach(async () => {
  await setClock(T0);
  git = new Git().add('T-1');
  await git.post();
  await cutover();
});

describe('S-BTN-10 no reviewer capacity', () => {
  it('suspends at pr-open with no ready leg; confirmed; offered again once review is ready', async () => {
    const w1 = await register('vm-a');
    const w2 = await register('vm-b');
    const { json: c } = await claimItem('vm-a', w1.secret);
    await advance('vm-a', w1.secret, c.claim_id, { leg: 'implement' });
    // No review seat: the holder reports its arrival and suspends, without running review.
    expect((await endClaim('vm-a', w1.secret, c.claim_id, { end_reason: 'suspended:pr-open', reached: 'pr-open', next: 'review', detail: 'awaiting-review-seats' })).status).toBe(200);
    expect(await claimRow(c.claim_id)).toMatchObject({ status: 'completed', end_reason: 'suspended:pr-open', confirmed_at: null });
    expect(await rows('SELECT failed_attempt FROM claims WHERE id = ?', c.claim_id)).toEqual([{ failed_attempt: 0 }]);
    expect(await rows(`SELECT to_station, finished_at FROM claim_legs WHERE claim_id = ?`, c.claim_id)).toEqual([{ to_station: 'pr-open', finished_at: T0 }]);
    // The next sync confirms the unnamed end and updates review's readiness at Baton's station.
    git.place('T-1', placed('pr-open', [['implement', 'pr-open']], [['review', 'waiting', 'review-seats']]));
    expect(await git.refresh()).toMatchObject({ status: 200, confirmed: 1 });
    // Waiting, it is offered to nobody, and a claim by name is refused on readiness.
    expect(await recommended(w2.id)).toEqual([]);
    expect((await claimItem('vm-b', w2.secret, { ticket_id: 'docs:T-1' })).json).toMatchObject({ code: 'not-eligible', rule: 1, rule_code: 'not-ready' });
    const stalled = () => rows<{ id: number }>("SELECT id FROM conditions WHERE ticket_id = 'docs:T-1' AND type = 'baton.stalled' AND outcome = 'open'");
    const due = T0 + 72 * 3_600_000;
    await setClock(due - 1);
    await tick();
    expect(await stalled()).toEqual([]);
    await setClock(due);
    await tick();
    const [condition] = await stalled();
    expect(condition).toBeDefined();
    expect((await ownerCall(`/v1/ui/conditions/${condition.id}/resolve`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ restart: 'retry' }),
    })).status).toBe(200);
    await tick();
    expect(await stalled()).toEqual([]);
    expect(await rows('SELECT restart, closed_at FROM conditions WHERE id = ?', condition.id)).toEqual([{ restart: 'retry', closed_at: due }]);
    // The seats free up: the sync posts review ready, and the ticket is recommended again — the
    // same runner included — at pr-open, review queued, with no owner action.
    git.place('T-1', placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
    await git.refresh();
    expect(await recommended(w2.id)).toEqual(['docs:T-1']);
    expect(await recommended(w1.id)).toEqual(['docs:T-1']);
    const again = await claimItem('vm-b', w2.secret);
    expect(again.json).toMatchObject({ ticket_id: 'docs:T-1', station: 'pr-open', legs: ['review'] });
    expect(again.json.previous_attempts[0]).toMatchObject({ claim_id: c.claim_id, end_reason: 'suspended:pr-open', detail: 'awaiting-review-seats',
      legs: [{ leg: 'implement', from: 'filed', reached: 'pr-open', outcome: 'finished' }] });
  });
});
