// S-BTN-12 completion confirmation (BATON_SPEC §15, §9.6): a runner completes before its push's
// sync arrives, and a push that never lands. Must hold: unclaimable until the sync attests the
// commit found; the never-landed one is flagged at 6 h and never re-issued.
import { describe, it, expect, inject, beforeEach } from 'vitest';
import { syncOnce, type PostResult, type Head } from '../../src/shared/batonSync.mjs';
import { claimItem, claimRow, cutover, endClaim, evidenceFound, observe, payload, register, setClock, syncCall, tick, stateView } from '../helpers';

const board = inject('board');
const sha = board.shas;
const T0 = Date.parse('2026-10-13T12:00:00Z');
type Label = keyof typeof sha;
const labelOf = (s: string) => Object.entries(sha).find(([, v]) => v === s)?.[0];
const items = (l: Label) => board.states[l].state.items as { id: string; status: string }[];

/** The real sync, run for a push of `next`. */
const sync = (next: Label) => {
  let pending: { claim: number; ticket: string; evidence: string }[] = [];
  const isAncestor = (a: string, b: string) => board.ancestry[`${labelOf(a)}<${labelOf(b)}`] === true;
  return syncOnce(sha[next], {
    // R-BTN-62: the run's number first, from the real route.
    observe: async () => {
      const o = await observe();
      pending = (o.json as { unconfirmed?: typeof pending }).unconfirmed ?? [];
      return o.status === 200 ? o.json : { ok: false, code: o.json.code ?? `HTTP ${o.status}` };
    },
    readHead: async (): Promise<Head> => (await syncCall('/v1/sync/head')).json(),
    post: async (body: unknown) => {
      const res = await syncCall('/v1/sync/board', body);
      const json = (await res.json()) as Record<string, unknown>;
      return (res.ok ? { ok: true, ...json } : json) as PostResult;
    },
    isAncestor: async (a: string, b: string) => isAncestor(a, b),
    buildPayload: async () => ({ ...board.states[next], attestations: pending
      .filter((u) => u.evidence === sha[next] || isAncestor(u.evidence, sha[next]))
      .flatMap((u) => evidenceFound(u.claim, u.evidence, u.ticket).attestations) }),
    statusOf: (id: string) => items(next).find((i) => i.id === id)?.status ?? null,
    sleep: async () => {},
  });
};

beforeEach(async () => {
  await setClock(T0);
  await syncCall('/v1/sync/board', payload(sha.A, null, board.states.A));
  await cutover();
});

describe('S-BTN-12 completion confirmation', () => {
  it('completed before the sync: unclaimable until a sync sees it landed, then claimable', async () => {
    const a = await register('vm-a');
    const b = await register('vm-b');
    const { json: c } = await claimItem('vm-a', a.secret, { ticket_id: 'docs:R3-9001' });
    // The runner pushed A's history (git first, R-BTN-8) and ends before any sync has run.
    // Older clients' retired field is ignored; the evidence still needs confirmation.
    expect((await endClaim('vm-a', a.secret, c.claim_id, { end_reason: 'done', ended_at_sha: sha.A, exit_status: 'ignored' })).status).toBe(200);
    expect((await claimRow(c.claim_id)).confirmed_at).toBeNull();
    expect((await claimItem('vm-b', b.secret, { ticket_id: 'docs:R3-9001' })).json.rule).toBe(3);
    // The sync for D finds A in its history and attests the named commit.
    expect(await sync('D')).toMatchObject({ outcome: 'advanced' });
    expect((await claimRow(c.claim_id)).confirmed_at).toBe(T0);
    expect((await claimItem('vm-b', b.secret, { ticket_id: 'docs:R3-9001' })).status).toBe(200);
  });

  it('a push that never lands: flagged on the dashboard at 6 h, never re-issued', async () => {
    const a = await register('vm-a', { lease_timeout_s: 86_400 });
    const b = await register('vm-b', { lease_timeout_s: 86_400 });
    const { json: c } = await claimItem('vm-a', a.secret, { ticket_id: 'docs:R3-9001' });
    // It names C — a commit main will never carry once D rewrites it.
    await endClaim('vm-a', a.secret, c.claim_id, { end_reason: 'done', ended_at_sha: sha.C });
    // The sync refreshes A without finding C. Nothing is confirmed.
    expect(await sync('A')).toMatchObject({ outcome: 'confirmed' });
    expect((await claimRow(c.claim_id)).confirmed_at).toBeNull();
    const needs = async () => (await stateView()).needs_you.conditions.filter((c: { type: string }) => c.type === 'baton.unconfirmed');
    await setClock(T0 + 6 * 3_600_000 - 1);
    expect(await needs()).toEqual([]);
    await setClock(T0 + 6 * 3_600_000);
    await tick();
    expect(await needs()).toEqual([expect.objectContaining({ ticket_id: 'docs:R3-9001', detail: { claim: c.claim_id } })]);
    // Days later, the alarm has run and nothing confirmed or re-issued it.
    await setClock(T0 + 3 * 86_400_000);
    await tick();
    expect(await claimRow(c.claim_id)).toMatchObject({ status: 'completed', confirmed_at: null });
    expect((await claimItem('vm-b', b.secret, { ticket_id: 'docs:R3-9001' })).json).toMatchObject({ code: 'not-eligible', rule: 3 });
  });
});
