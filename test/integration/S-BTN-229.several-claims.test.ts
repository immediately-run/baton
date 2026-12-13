// S-BTN-229 several claims per runner (B-188), the server half: R-BTN-4's bound — the lower of the
// runner's declared `concurrency` and its grant's `max_claims` — the heartbeat's `claims`, its
// claim-named `session_urls`, `legs_finished` and `fenced` list, and per-claim reaps and fences.
import { describe, it, expect, inject, beforeEach } from 'vitest';
import {
  grantRunnerConcurrency, beat, claimItem, claimRow, cutover, ORIGIN, ownerCall, payload, register, rows,
  setClock, syncCall, tick, seedClaimLeg,
} from '../helpers';

const board = inject('board');
const T0 = Date.parse('2026-10-13T12:00:00Z');
// R3-9003 needs these; with them board A holds three tickets one runner can claim.
const CAPS = ['agent-venue', 'human-operator', 'github-admin'];
const owner = (path: string, body: unknown) =>
  ownerCall(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify(body) });

beforeEach(async () => {
  await setClock(T0);
  await syncCall('/v1/sync/board', payload(board.shas.A, null, board.states.A));
  await cutover();
});

describe('S-BTN-229: a runner holds several claims, up to R-BTN-4\'s bound', () => {
  it('the lower of concurrency and the grant\'s max_claims; the heartbeat answers every claim; raising the grant admits one more', async () => {
    const a = await register('vm-a', { concurrency: 3, capabilities: CAPS });
    expect(await rows('SELECT concurrency FROM runners WHERE id = ?', a.id)).toEqual([{ concurrency: 3 }]);
    await grantRunnerConcurrency(a.id, 2);
    const first = await claimItem('vm-a', a.secret);
    const second = await claimItem('vm-a', a.secret);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(first.json.ticket_id).not.toBe(second.json.ticket_id);
    // The third is past the grant's 2, below the declared 3.
    expect(await claimItem('vm-a', a.secret)).toMatchObject({ status: 409, json: { code: 'not-eligible', rule: 'max-claims', held: 2, concurrency: 3, max_claims: 2 } });

    // Every active claim, oldest first; `claim` stays the oldest for runners before B-188.
    const told = await beat('vm-a', a.secret, { concurrency: 3, capabilities: CAPS });
    expect(told.json.claims.map((c: { id: number }) => c.id)).toEqual([first.json.claim_id, second.json.claim_id]);
    expect(told.json.claim).toMatchObject({ id: first.json.claim_id });
    const paused = await beat('vm-a', a.secret, { concurrency: 0, capabilities: CAPS });
    expect(paused.json.claims.map((c: { id: number }) => c.id)).toEqual([first.json.claim_id, second.json.claim_id]);
    expect(await claimItem('vm-a', a.secret)).toMatchObject({ status: 409, json: { rule: 'max-claims', held: 2, concurrency: 0 } });
    await beat('vm-a', a.secret, { concurrency: 3, capabilities: CAPS });
    // A bare session_url names no claim among several: dropped, never a refused beat.
    expect((await beat('vm-a', a.secret, { concurrency: 3, capabilities: CAPS, session_url: 'https://claude.ai/code/x' })).json.session_url_dropped).toMatch(/several/);

    await grantRunnerConcurrency(a.id, 3);
    expect((await claimItem('vm-a', a.secret)).status).toBe(200);
    expect(await claimItem('vm-a', a.secret)).toMatchObject({ status: 409, json: { rule: 'max-claims', held: 3 } });
  });

  it('a runner declaring 1 — the default — holds one claim as before; concurrency is clamped, never refused', async () => {
    const a = await register('vm-a', { concurrency: 99 });
    expect(await rows('SELECT concurrency FROM runners WHERE id = ?', a.id)).toEqual([{ concurrency: 32 }]);
    // An ungranted key's bound is 1 whatever it declares.
    expect((await claimItem('vm-a', a.secret)).status).toBe(200);
    expect((await claimItem('vm-a', a.secret)).json.rule).toBe('max-claims');
    const b = await register('vm-b', { concurrency: 0 });
    expect(await rows('SELECT concurrency FROM runners WHERE id = ?', b.id)).toEqual([{ concurrency: 0 }]);
    expect(await claimItem('vm-b', b.secret)).toMatchObject({ status: 409, json: { rule: 'max-claims', held: 0, concurrency: 0 } });
  });

  it('shares the grant ceiling across sessions and frees room when a sibling claim ends', async () => {
    const a = await register('vm-a', { session_name: 'first', capabilities: CAPS });
    const b = await register('vm-a', { session_name: 'second', capabilities: CAPS });
    expect(a.id).not.toBe(b.id);
    await grantRunnerConcurrency(a.id, 1);
    const first = await claimItem('vm-a', a.secret);
    expect(first.status).toBe(200);
    const refused = { status: 409, json: { rule: 'max-claims', held: 0, key_held: 1, max_claims: 1 } };
    expect(await claimItem('vm-a', b.secret)).toMatchObject(refused);
    const next = await claimItem('vm-a', b.secret, { ticket_id: 'docs:R3-9003' });
    expect(next).toMatchObject(refused);
    expect((await owner(`/v1/ui/claims/${first.json.claim_id}/reap`, { confirm: true })).status).toBe(200);
    const second = await claimItem('vm-a', b.secret);
    expect(second.status).toBe(200);
    expect(second.json.claim_id).not.toBe(first.json.claim_id);
  });

  it('counts an expired sibling claim until it is reaped', async () => {
    const lease = 900_000;
    const a = await register('vm-a', { session_name: 'first', capabilities: CAPS, lease_timeout_s: lease / 1000 });
    const b = await register('vm-a', { session_name: 'second', capabilities: CAPS });
    await grantRunnerConcurrency(a.id, 1);
    const first = await claimItem('vm-a', a.secret);
    expect(first.status).toBe(200);
    const otherTicket = { ticket_id: 'docs:R3-9003' };
    expect(first.json.ticket_id).not.toBe(otherTicket.ticket_id);
    const refused = { status: 409, json: { rule: 'max-claims', held: 0, key_held: 1, max_claims: 1 } };

    await setClock(T0 + lease - 1);
    expect(await claimItem('vm-a', b.secret, otherTicket)).toMatchObject(refused);
    await setClock(T0 + lease);
    expect(await claimItem('vm-a', b.secret, otherTicket)).toMatchObject(refused);
    expect(await claimRow(first.json.claim_id)).toMatchObject({ status: 'active' });

    const renewed = await beat('vm-a', a.secret, { session_name: 'first', capabilities: CAPS, lease_timeout_s: lease / 1000 });
    expect(renewed.json.claims).toEqual([expect.objectContaining({ id: first.json.claim_id })]);

    await setClock(T0 + 2 * lease - 1);
    await tick();
    expect(await claimRow(first.json.claim_id)).toMatchObject({ status: 'active' });
    await setClock(T0 + 2 * lease);
    await tick();
    expect(await claimRow(first.json.claim_id)).toMatchObject({ status: 'reaped' });
    expect(await beat('vm-a', a.secret, { session_name: 'first', capabilities: CAPS })).toMatchObject({ json: { code: 'runner-reaped' } });
    expect((await claimItem('vm-a', b.secret, otherTicket)).status).toBe(200);
  });

  it('one claim\'s force-reap fences that claim alone; the fenced list clears it; silence reaps every claim', async () => {
    const a = await register('vm-a', { concurrency: 2, capabilities: CAPS });
    await grantRunnerConcurrency(a.id, 2);
    const one = (await claimItem('vm-a', a.secret)).json;
    const two = (await claimItem('vm-a', a.secret)).json;
    expect(await (await owner(`/v1/ui/claims/${one.claim_id}/reap`, { confirm: true })).json()).toEqual({ ok: true, fence_pending: true });
    expect(await claimRow(one.claim_id)).toMatchObject({ status: 'reaped', fence_pending: 1 });
    expect(await claimRow(two.claim_id)).toMatchObject({ status: 'active' });
    const told = await beat('vm-a', a.secret, { concurrency: 2, capabilities: CAPS, fenced: [{ claim_id: one.claim_id, terminated: true }] });
    expect(told.json.claims.map((c: { id: number }) => c.id)).toEqual([two.claim_id]);
    expect((await claimRow(one.claim_id)).fence_pending).toBe(0);

    // Silent past its lease: every claim it still holds is reaped (one lease, the runner's).
    const three = (await claimItem('vm-a', a.secret)).json;
    expect(three.claim_id).toBeTruthy();
    await setClock(T0 + 8 * 60_000);
    await tick(); // Baton is still serving.
    await setClock(T0 + 16 * 60_000);
    await tick();
    expect(await rows(`SELECT status FROM claims WHERE id IN (?, ?) ORDER BY id`, two.claim_id, three.claim_id)).toEqual([{ status: 'reaped' }, { status: 'reaped' }]);
  });

  it('session_urls and legs_finished land on their own claims\' runs', async () => {
    const a = await register('vm-a', { concurrency: 2 });
    await grantRunnerConcurrency(a.id, 2);
    const one = (await claimItem('vm-a', a.secret)).json;
    const two = (await claimItem('vm-a', a.secret)).json;
    for (const c of [one, two]) {
      await seedClaimLeg({ claim_id: c.claim_id, seq: 1, leg: c.legs?.[0] ?? 'implement', from_station: c.station, started_at: T0, started_observation: 0 });
    }
    await beat('vm-a', a.secret, { concurrency: 2, session_urls: [
      { claim_id: one.claim_id, url: 'https://claude.ai/code/one' },
      { claim_id: two.claim_id, url: 'https://claude.ai/code/two' },
      { claim_id: 999_999, url: 'https://claude.ai/code/none' },
    ] });
    expect(await rows('SELECT claim_id, session_url FROM claim_legs WHERE claim_id IN (?, ?) ORDER BY claim_id', one.claim_id, two.claim_id)).toEqual([
      { claim_id: one.claim_id, session_url: 'https://claude.ai/code/one' },
      { claim_id: two.claim_id, session_url: 'https://claude.ai/code/two' },
    ]);
  });
});
