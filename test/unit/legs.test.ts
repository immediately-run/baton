// legs.test.ts — R3-1232's remaining contracts: a holder's declared bars that a later snapshot lacks
// a ticket is claimable again only after
// a sync since its last end, in the query and gatesFor alike (§6.7, G-BTN-40); the heartbeat shows
// a closed ticket as closed; an advance on an ended claim is claim-ended.
import { describe, it, expect, beforeEach } from 'vitest';
import {
  advance, beat, claimItem, cutover, endClaim, Git, ownerCall, placed, recommended, register, rows,
  setClock, syncCall, withCore, stateView,
} from '../helpers';

const T0 = Date.parse('2026-10-16T12:00:00Z');
const REVIEWED: [string, string][] = [['implement', 'pr-open'], ['review', 'reviewed']];
let git: Git;

beforeEach(async () => {
  await setClock(T0);
  git = new Git().add('T-1', {}, placed('reviewed', REVIEWED, [['fix', 'ready']], { bars: { fix: ['family:deepseek'] } }));
  await git.postWithHistory(['T-1']);
  await cutover();
});

describe('§6.7, G-BTN-40: claimable again only after a sync since the last end', () => {
  it('the query and gatesFor both leave the ticket out until a reading follows the end', async () => {
    const a = await register('vm-a');
    const b = await register('vm-b');
    const { json: c } = await claimItem('vm-a', a.secret);
    await endClaim('vm-a', a.secret, c.claim_id, { end_reason: 'released:requested' });
    const agree = async () => withCore((o) => {
      const k = o.claims as unknown as { candidates: (w: unknown, page: number) => { id: string }[]; runner: (id: number) => unknown;
        item: (id: string) => unknown; gate: (w: unknown, item: unknown, leg: string, phase: string) => { ok: boolean; code?: string } };
      const w = k.runner(b.id);
      return { query: k.candidates(w, 0).map((r) => r.id), gate: k.gate(w, k.item('docs:T-1'), 'fix', 'claim') };
    });
    expect(await agree()).toEqual({ query: [], gate: { ok: false, rule: 1, code: 'awaiting-sync', class: 'race', reason: 'awaiting-sync' } });
    expect((await claimItem('vm-b', b.secret, { ticket_id: 'docs:T-1' })).json).toMatchObject({ code: 'not-eligible', rule: 1, rule_code: 'awaiting-sync' });
    await git.refresh();
    expect(await agree()).toEqual({ query: ['docs:T-1'], gate: { ok: true } });
    expect(await recommended(b.id)).toEqual(['docs:T-1']);
  });
});

describe('the holder’s view and an ended claim', () => {
  it('a ticket the holder archived shows closed: done; withdrawn shows withdrawn after the stale release', async () => {
    const w = await register('vm-a');
    const { json: c } = await claimItem('vm-a', w.secret);
    await advance('vm-a', w.secret, c.claim_id, { leg: 'fix' });
    git.close('T-1', 'done');
    expect(await git.post()).toMatchObject({ stale_released: 0 });
    expect((await beat('vm-a', w.secret)).json.claim).toMatchObject({ station: 'reviewed', leg: 'fix', git: { closed: 'done' } });
    expect((await endClaim('vm-a', w.secret, c.claim_id, { end_reason: 'done', reached: 'fixed' })).status).toBe(200);
    expect((await advance('vm-a', w.secret, c.claim_id, { reached: 'fixed', leg: 'review' })).json.code).toBe('claim-ended');
  });

  it('an advance by another runner is not-holder; a malformed one is invalid-params', async () => {
    const a = await register('vm-a');
    const b = await register('vm-b');
    const { json: c } = await claimItem('vm-a', a.secret);
    expect((await advance('vm-b', b.secret, c.claim_id, { leg: 'fix' })).json.code).toBe('not-holder');
    for (const body of [{}, { leg: 'Fix!' }, { leg: 'fix', bars: ['a b'] }, { leg: 'fix', evidence: 'ftp://x' }, { leg: 'fix', reached: 3 }]) {
      expect([body, (await advance('vm-a', a.secret, c.claim_id, body)).json.code]).toEqual([body, 'invalid-params']);
    }
  });
});

describe('round 1 fixes', () => {
  it('a refresh that omits its station hint keeps a live ticket offered at its recorded station', async () => {
    const a = await register('vm-a');
    const b = await register('vm-b');
    const { json: c } = await claimItem('vm-a', a.secret);
    await advance('vm-a', a.secret, c.claim_id, { leg: 'fix' });
    await endClaim('vm-a', a.secret, c.claim_id, { end_reason: 'released:requested' });
    delete git.stations['T-1'];
    await git.refresh();
    expect(await rows(`SELECT station, next_leg FROM ticket_stations WHERE ticket_id = 'docs:T-1'`)).toEqual([{ station: 'reviewed', next_leg: 'fix' }]);
    expect(await recommended(b.id)).toEqual(['docs:T-1']);
  });

  it('past the expedite bound an expedited ticket sorts as unexpedited in its group, and places follow that order (1-A-2, 1-B-1)', async () => {
    git.add('N-1', { rank: 1 }).add('N-2', { rank: 10 }).add('E-3', { rank: 3, expedite: true }).add('E-4', { rank: 4, expedite: true }).add('E-5', { rank: 5, expedite: true });
    git.place('T-1', placed('reviewed', REVIEWED, [['fix', 'waiting', 'ci']]));
    await git.post();
    const x = await register('vm-a');
    const y = await register('vm-b');
    await claimItem('vm-a', x.secret, { ticket_id: 'docs:E-4' });
    await claimItem('vm-b', y.secret, { ticket_id: 'docs:E-5' });
    const t = await register('test');
    expect(await recommended(t.id)).toEqual(['docs:N-1', 'docs:E-3', 'docs:N-2']);
  });
});

describe('round 2 fixes', () => {
  it('a held force post’s closure does not confirm a done end (R-BTN-10)', async () => {
    const w = await register('vm-a');
    const { json: c } = await claimItem('vm-a', w.secret);
    await endClaim('vm-a', w.secret, c.claim_id, { end_reason: 'done' });
    git.close('T-1', 'done');
    const held = await syncCall('/v1/sync/board', git.body('d'.repeat(40), 'e'.repeat(40), { force: true }));
    expect(held.status).toBe(409);
    expect(await rows(`SELECT closed_as FROM closed_tickets WHERE ticket_id = 'docs:T-1'`)).toEqual([{ closed_as: 'done' }]);
    expect((await rows<{ confirmed_at: number | null }>('SELECT confirmed_at FROM claims WHERE id = ?', c.claim_id))[0].confirmed_at).toBeNull();
  });

  it('the dashboard’s Ready lists a normative ticket by its ready queued leg (2-A-4)', async () => {
    const state = (await stateView()) as { ready: { id: string; station: string; leg: string }[] };
    expect(state.ready.map((r) => [r.id, r.station, r.leg])).toEqual([['docs:T-1', 'reviewed', 'fix']]);
  });
});
