// gates.test.ts — §7.2's gate table, R3-1232: every gate at a claim and at an advance, through the
// one pure function (`gatesFor`) the candidate query mirrors (G-BTN-40), and every advice input
// accepted without an override, never refused (R-BTN-45, S-BTN-24).
import { describe, it, expect, beforeEach } from 'vitest';
import { EXTRA_GATE_CODES, GATE_CODES, GATE_ORDER, gatesFor, type GateContext, type GateLeg, type GateTicket, type GateRunner } from '../../src/core/gates';
import { claimItem, cutover, payload, recommended, register, rows, setClock, syncCall, seedClaim, seedTicketOverride } from '../helpers';
import { REFUSAL_CLASSES } from '../../src/shared/refusals';
import { inject } from 'vitest';

const T0 = Date.parse('2026-10-16T12:00:00Z');
const runner = (over: Partial<GateRunner> = {}): GateRunner => ({
  declared: ['agent-venue'], tags: ['family:glm'], courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }], grants: null, ...over,
});
const ticket = (over: Partial<GateTicket> = {}): GateTicket => ({
  repository: 'docs', course: 'roadmap-pr', requires: ['agent-venue'], operator_only: false, ...over,
});
const leg = (over: Partial<GateLeg> = {}): GateLeg => ({ name: 'fix', state: 'ready', bars: [], ...over });
const facts = (over: Partial<GateContext> = {}): GateContext => ({
  now: T0, claims: [], override: null, minRunnerVersion: 3, headObservation: 5, lastEndObservation: 4, ...over,
});

describe('gatesFor: every gate of the table', () => {
  it('passes a ticket that meets them all, at a claim and at an advance', () => {
    expect(gatesFor(runner(), ticket(), leg(), 'claim', facts())).toEqual({ ok: true });
    expect(gatesFor(runner(), ticket(), leg(), 'advance', facts())).toEqual({ ok: true });
  });

  // [gate, the input that fails it, the verdict at a claim, the verdict at an advance (null: passes)]
  const cases: [string, () => Parameters<typeof gatesFor>, { rule: number | string; code: string; capability?: string }, { rule: number | string; code: string; capability?: string } | null][] = [
    ['rule 1: the queued leg is not ready', () => [runner(), ticket(), leg({ state: 'waiting' }), 'claim', facts()], { rule: 1, code: 'not-ready' }, null],
    ['rule 1: a leg no snapshot posted', () => [runner(), ticket(), leg({ state: null }), 'claim', facts()], { rule: 1, code: 'not-ready' }, null],
    ['§6.7: no sync since the last end', () => [runner(), ticket(), leg(), 'claim', facts({ headObservation: 4 })], { rule: 1, code: 'awaiting-sync' }, null],
    ['rule 3: an active claim', () => [runner(), ticket(), leg(), 'claim', facts({ claims: [{ status: 'active', confirmed_at: null, fence_pending: 0 }] })], { rule: 3, code: 'claimed' }, null],
    ['rule 3: an unconfirmed completion', () => [runner(), ticket(), leg(), 'claim', facts({ claims: [{ status: 'completed', confirmed_at: null, fence_pending: 0 }] })], { rule: 3, code: 'claimed' }, null],
    ['rule 3: a fence-pending reap', () => [runner(), ticket(), leg(), 'claim', facts({ claims: [{ status: 'reaped', confirmed_at: null, fence_pending: 1 }] })], { rule: 3, code: 'claimed' }, null],
    ['rule 3: a hold', () => [runner(), ticket(), leg(), 'claim', facts({ override: { hold: 1, retry_after: null } })], { rule: 3, code: 'held' }, { rule: 3, code: 'held' }],
    ['rule 1: a ticket dependency', () => [runner(), ticket(), leg(), 'claim', facts({ blocks: [{ kind: 'ticket', leg: '' }] })], { rule: 1, code: 'blocked' }, { rule: 1, code: 'blocked' }],
    ['rule 7: no arena grant', () => [runner({ grants: {} }), ticket(), leg(), 'claim', facts()], { rule: 7, code: 'not-granted' }, { rule: 7, code: 'not-granted' }],
    ['rule 4: a missing capability', () => [runner({ declared: [] }), ticket(), leg(), 'claim', facts()], { rule: 4, code: 'missing-capability' }, { rule: 4, code: 'missing-capability' }],
    ['rule 4: the leg’s own requires names a capability the runner lacks (R-BTN-120)', () => [runner({ declared: ['llm-call'] }), ticket({ requires: [] }), leg({ requires: ['create-pr'] }), 'claim', facts()], { rule: 4, code: 'missing-capability' }, { rule: 4, code: 'missing-capability' }],
    ['rule 8: a posted barred tag', () => [runner(), ticket(), leg({ bars: ['family:glm'] }), 'claim', facts()], { rule: 8, code: 'barred-tag' }, { rule: 8, code: 'barred-tag' }],
    ['rule 9: an older course version', () => [runner({ courses: [{ repository: 'docs', course: 'roadmap-pr', version: 2 }] }), ticket(), leg(), 'claim', facts()], { rule: 9, code: 'stale-skills' }, null],
    ['rule 9: a course not declared', () => [runner({ courses: [] }), ticket(), leg(), 'claim', facts()], { rule: 9, code: 'stale-skills' }, null],
    ['chain (R-BTN-106): the key ran a leg this one names', () => [runner(), ticket(), leg({ noChainFrom: ['implement'] }), 'claim', facts({ ranByKey: ['implement'] })], { rule: 'chain', code: 'chain' }, { rule: 'chain', code: 'chain' }],
    ['isolation (R-BTN-107): a session floor, a process runner', () => [runner(), ticket(), leg({ isolation: 'session' }), 'claim', facts()], { rule: 'isolation', code: 'isolation' }, { rule: 'isolation', code: 'isolation' }],
    ['isolation (R-BTN-107): a session floor, an attached runner', () => [runner({ isolation: 'attached' }), ticket(), leg({ isolation: 'session' }), 'claim', facts()], { rule: 'isolation', code: 'isolation' }, { rule: 'isolation', code: 'isolation' }],
    // G-BTN-90's person clause (R-BTN-116): a person's leg is answered by a person, never run —
    // whatever else the runner holds, at a claim and at an advance.
    ['person (R-BTN-116): a person\'s leg, at a claim and an advance', () => [runner(), ticket(), leg({ person: true }), 'claim', facts()], { rule: 'person', code: 'person' }, { rule: 'person', code: 'person' }],
    ['rule 10: backing off', () => [runner(), ticket(), leg(), 'claim', facts({ override: { hold: 0, retry_after: T0 + 1 } })], { rule: 10, code: 'backing-off' }, { rule: 10, code: 'backing-off' }],
    ['rule 11 (R-BTN-178): every seat of a required capability is held', () => [runner({ declared: ['agent-venue', 'capability:rdp-lab'] }), ticket({ requires: ['agent-venue', 'capability:rdp-lab'] }), leg(), 'claim', facts({ seats: { 'capability:rdp-lab': { capacity: 1, held: 1 } } })], { rule: 11, code: 'capacity-full', capability: 'capability:rdp-lab' }, { rule: 11, code: 'capacity-full', capability: 'capability:rdp-lab' }],
    ['rule 11: the leg\'s own requires seats it too', () => [runner({ declared: ['agent-venue', 'capability:rdp-lab'] }), ticket({ requires: [] }), leg({ requires: ['capability:rdp-lab'] }), 'claim', facts({ seats: { 'capability:rdp-lab': { capacity: 2, held: 2 } } })], { rule: 11, code: 'capacity-full', capability: 'capability:rdp-lab' }, { rule: 11, code: 'capacity-full', capability: 'capability:rdp-lab' }],
  ];
  it('S-BTN-338 ranks every gate refusal code exactly once', () => {
    expect([...GATE_ORDER].sort()).toEqual([...Object.values(GATE_CODES), ...EXTRA_GATE_CODES].sort());
  });
  it.each(cases)('%s', (_name, args, atClaim, atAdvance) => {
    const [w, t, l, , f] = args();
    for (const [phase, expected] of [['claim', atClaim], ['advance', atAdvance]] as const) {
      const actual = gatesFor(w, t, l, phase, f);
      if (!expected || actual.ok) {
        expect(actual).toEqual({ ok: !expected });
        continue;
      }
      const { class: kind, reason, retry_at, ...legacy } = actual;
      expect(legacy).toEqual({ ok: false, ...expected });
      expect(REFUSAL_CLASSES[kind]).toContain(reason);
      expect(reason).toBe(expected.code === 'not-granted' ? 'arena-not-granted' : expected.code);
      expect(retry_at).toBe(expected.code === 'backing-off' ? T0 + 1 : undefined);
    }
  });

  it('rule 11 (R-BTN-178): a seat free, a capability with no capacity, and the asking claim\'s own seat all pass', () => {
    const holds = runner({ declared: ['agent-venue', 'capability:rdp-lab'] });
    // One seat of two held: free.
    expect(gatesFor(holds, ticket({ requires: ['capability:rdp-lab'] }), leg(), 'claim', facts({ seats: { 'capability:rdp-lab': { capacity: 2, held: 1 } } }))).toEqual({ ok: true });
    // A capability with no capacity has unlimited seats: no fact, no check.
    expect(gatesFor(holds, ticket({ requires: ['capability:rdp-lab'] }), leg(), 'claim', facts())).toEqual({ ok: true });
    // The asking claim's own seat never counts against it — `held` arrives excluding it.
    expect(gatesFor(holds, ticket({ requires: ['capability:rdp-lab'] }), leg(), 'advance', facts({ seats: { 'capability:rdp-lab': { capacity: 1, held: 0 } } }))).toEqual({ ok: true });
    // A capacity on a capability neither the clause nor the leg names never refuses.
    expect(gatesFor(holds, ticket(), leg(), 'claim', facts({ seats: { 'capability:other-lab': { capacity: 1, held: 1 } } }))).toEqual({ ok: true });
  });

  it('rule 6 is retired: an operator-only ticket is never refused for the tag alone (B-104, R-BTN-121 as amended)', () => {
    // The posted operator_only field is shown, never read: the literal in the ticket's or the
    // leg's requires is rule 4's, met by declaring human-operator and granted like any capability.
    expect(gatesFor(runner(), ticket({ operator_only: true }), leg(), 'claim', facts())).toEqual({ ok: true });
    expect(gatesFor(runner(), ticket({ operator_only: true }), leg(), 'advance', facts())).toEqual({ ok: true });
    // A ticket whose clause carries the literal is refused without the declaration…
    expect(gatesFor(runner(), ticket({ requires: ['human-operator'] }), leg(), 'claim', facts())).toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
    // …and passes with it, granted or not (the grant bounds holdings, and there is none here).
    expect(gatesFor(runner({ declared: ['human-operator'] }), ticket({ requires: ['human-operator'] }), leg(), 'claim', facts())).toEqual({ ok: true });
  });

  it('chain and isolation pass a key that ran none of the named legs, and a session runner', () => {
    expect(gatesFor(runner(), ticket(), leg({ noChainFrom: ['implement', 'fix'] }), 'advance', facts({ ranByKey: ['review'] }))).toEqual({ ok: true });
    expect(gatesFor(runner(), ticket(), leg({ noChainFrom: [] }), 'claim', facts({ ranByKey: ['implement'] }))).toEqual({ ok: true });
    expect(gatesFor(runner({ isolation: 'session' }), ticket(), leg({ isolation: 'session' }), 'claim', facts())).toEqual({ ok: true });
    // No floor: any declared mode takes the leg.
    expect(gatesFor(runner({ isolation: 'attached' }), ticket(), leg({ isolation: null }), 'claim', facts())).toEqual({ ok: true });
  });

  it('rule 8 at an advance joins the holder’s own bars to the posted ones, which only add', () => {
    expect(gatesFor(runner(), ticket(), leg(), 'advance', facts({ holderBars: ['family:glm'] }))).toMatchObject({ ok: false, rule: 8, code: 'barred-tag' });
    expect(gatesFor(runner(), ticket(), leg(), 'advance', facts({ holderBars: ['family:qwen'] }))).toEqual({ ok: true });
    // A claim never reads holder bars: there is no holder yet.
    expect(gatesFor(runner(), ticket(), leg(), 'claim', facts({ holderBars: ['family:glm'] }))).toEqual({ ok: true });
  });

  it('rule 4 reads the leg\'s requires beside the ticket\'s clause (R-BTN-120, B-86)', () => {
    // The leg the runner lacks: refused at a claim and at an advance, even with the clause met.
    expect(gatesFor(runner({ declared: ['llm-call'] }), ticket({ requires: [] }), leg({ requires: ['create-pr'] }), 'claim', facts())).toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
    expect(gatesFor(runner({ declared: ['llm-call'] }), ticket(), leg({ requires: ['create-pr'] }), 'advance', facts())).toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
    // Held: it passes, whether by the capability or through the role that carries it.
    expect(gatesFor(runner({ declared: ['create-pr'] }), ticket({ requires: [] }), leg({ requires: ['create-pr'] }), 'claim', facts())).toEqual({ ok: true });
    // Review round 5, finding 0: a role on the leg side is read as on the clause side — one of the
    // role's four does not stand for the role. `graphOf` hands rule 4 the role's capabilities
    // (`legCapabilities` is the one expansion point, `graph.test` covers it), so a leg carries the
    // four; a partial declaration is refused at a claim and at an advance, the full one passes.
    const venue = ['authentication', 'llm-call', 'create-pr', 'drivable-browser'];
    expect(gatesFor(runner({ declared: ['agent-venue'] }), ticket({ requires: [] }), leg({ requires: venue }), 'claim', facts())).toEqual({ ok: true });
    expect(gatesFor(runner({ declared: ['llm-call'] }), ticket({ requires: [] }), leg({ requires: venue }), 'claim', facts())).toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
    expect(gatesFor(runner({ declared: ['llm-call'] }), ticket({ requires: [] }), leg({ requires: venue }), 'advance', facts())).toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
    // A partial grant is refused too: the declaration holds all four, the grant three.
    expect(gatesFor(runner({ declared: ['agent-venue'], grants: { docs: { capabilities: ['authentication', 'llm-call', 'create-pr'] } } }), ticket({ requires: [] }), leg({ requires: venue }), 'claim', facts())).toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
    // The full declaration on the full grant passes.
    expect(gatesFor(runner({ declared: ['agent-venue'], grants: { docs: { capabilities: venue } } }), ticket({ requires: [] }), leg({ requires: venue }), 'claim', facts())).toEqual({ ok: true });
    // A leg with no `requires` (and one that requires nothing) is unchanged.
    expect(gatesFor(runner({ declared: ['agent-venue'] }), ticket({ requires: [] }), leg(), 'claim', facts())).toEqual({ ok: true });
    expect(gatesFor(runner({ declared: ['agent-venue'] }), ticket({ requires: [] }), leg({ requires: [] }), 'claim', facts())).toEqual({ ok: true });
    // Within the grant too (rule 4's second half): a name the key's grant excludes is refused.
    expect(gatesFor(runner({ declared: ['agent-venue'], grants: { docs: { capabilities: ['authentication', 'drivable-browser', 'llm-call'] } } }), ticket({ requires: [] }), leg({ requires: ['create-pr'] }), 'claim', facts())).toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
  });

  it('rule 4 reads human-operator on the leg side as rule 6 reads it (R-BTN-121, review round 6)', () => {
    const hands = leg({ requires: ['human-operator'] });
    // An autonomous agent-venue runner is refused: the venue's four are never the operator, whether
    // the key is ungranted, granted the venue's four, or granted them plus the literal.
    for (const grants of [null, { docs: { capabilities: ['authentication', 'llm-call', 'create-pr', 'drivable-browser'] } }, { docs: { capabilities: ['authentication', 'llm-call', 'create-pr', 'drivable-browser', 'human-operator'] } }]) {
      expect(gatesFor(runner({ declared: ['agent-venue'], grants }), ticket({ requires: [] }), hands, 'claim', facts()), JSON.stringify(grants)).toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
      expect(gatesFor(runner({ declared: ['agent-venue'], grants }), ticket({ requires: [] }), hands, 'advance', facts())).toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
    }
    // A runner declaring the literal passes, ungranted or granted it.
    expect(gatesFor(runner({ declared: ['human-operator'], grants: null }), ticket({ requires: [] }), hands, 'claim', facts())).toEqual({ ok: true });
    expect(gatesFor(runner({ declared: ['human-operator'], grants: null }), ticket({ requires: [] }), hands, 'advance', facts())).toEqual({ ok: true });
    expect(gatesFor(runner({ declared: ['human-operator', 'agent-venue'], grants: { docs: { capabilities: [...['authentication', 'llm-call', 'create-pr', 'drivable-browser'], 'human-operator'] } } }), ticket({ requires: [] }), hands, 'claim', facts())).toEqual({ ok: true });
    // Within the grant as rule 6 checks it: declaring it is not enough for a granted key the grant leaves out.
    expect(gatesFor(runner({ declared: ['human-operator'], grants: { docs: { capabilities: ['llm-call'] } } }), ticket({ requires: [] }), hands, 'claim', facts())).toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
  });

  it('a role in the clause needs all its capabilities', () => {
    expect(gatesFor(runner({ declared: ['agent-venue'] }), ticket({ requires: ['authentication', 'llm-call'] }), leg(), 'claim', facts())).toEqual({ ok: true });
    expect(gatesFor(runner({ declared: ['llm-call'] }), ticket({ requires: ['agent-venue'] }), leg(), 'claim', facts())).toMatchObject({ rule: 4 });
  });
});

const board = inject('board');

describe('advice is never a gate (R-BTN-45, S-BTN-24): every advice input is accepted without an override', () => {
  beforeEach(async () => {
    await setClock(T0);
    await syncCall('/v1/sync/board', payload(board.shas.A, null, board.states.A));
    await cutover();
  });

  it('the order: a ticket claimed past the first recommendation does not record an override', async () => {
    const w = await register('vm-a');
    expect(await recommended(w.id)).toEqual(['docs:R3-9001', 'docs:R3-9002']);
    const c = await claimItem('vm-a', w.secret, { ticket_id: 'docs:R3-9002' });
    expect(c.status).toBe(200);
    expect(await rows(`SELECT 1 FROM events WHERE kind = 'advice-overridden' AND claim_id = ?`, c.json.claim_id)).toEqual([]);
  });

  it('the first recommendation, claimed without a ticket id, records the recommendation and no override', async () => {
    const w = await register('vm-a');
    const c = await claimItem('vm-a', w.secret);
    expect(JSON.parse((await rows<{ advice_json: string }>('SELECT advice_json FROM claims WHERE id = ?', c.json.claim_id))[0].advice_json))
      .toEqual({ recommendation: expect.objectContaining({ ticket_id: 'docs:R3-9001', legs: ['implement'] }) });
    expect(await rows(`SELECT 1 FROM events WHERE kind = 'advice-overridden'`)).toEqual([]);
  });

  it('the expedite lane’s bound: over it, an expedited ticket is still claimable, its override recorded', async () => {
    for (const t of ['R3-9001', 'R3-9002', 'R3-9004']) await seedTicketOverride({ ticket_id: `docs:${t}`, expedite: 1, set_by: 'owner:test', set_at: 0 });
    const a = await register('vm-a');
    const b = await register('vm-b');
    await seedClaim(a.id, 'docs:R3-9004');
    await seedClaim(b.id, 'docs:R3-9002');
    const t = await register('test');
    const c = await claimItem('test', t.secret, { ticket_id: 'docs:R3-9001' });
    expect(c.status).toBe(200);
    expect(JSON.parse((await rows<{ advice_json: string }>('SELECT advice_json FROM claims WHERE id = ?', c.json.claim_id))[0].advice_json).overridden)
      .toEqual(expect.arrayContaining([{ advice: 'expedite-bound', bound: 2 }]));
  });
});

// B-329 (R-BTN-121, R-BTN-372, R-BTN-374): rule 4's `human-operator` — scoped to a course's
// operator legs, met by a person's session claim, and for one run by a claim naming a join request.
describe('rule 4 and human-operator (S-BTN-413, S-BTN-415)', () => {
  const op = ticket({ requires: ['human-operator'], operator_only: true });
  const session = (executor: string[] = []) => ({ session: true as const, executorTypes: new Set(executor), arrivalAdmitted: true });

  it('S-BTN-413: at a leg outside the course\'s operator legs the ticket\'s human-operator does not count; at one it does', () => {
    const w = runner({ declared: [] });
    expect(gatesFor(w, op, leg({ name: 'review', humanOperatorCounts: false }), 'claim', facts())).toEqual({ ok: true });
    expect(gatesFor(w, op, leg({ name: 'review', humanOperatorCounts: false }), 'advance', facts())).toEqual({ ok: true });
    expect(gatesFor(w, op, leg({ name: 'implement', humanOperatorCounts: true }), 'claim', facts())).toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
    // A course with no operator legs: it counts at every leg, as before.
    expect(gatesFor(w, op, leg({ name: 'review' }), 'claim', facts())).toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
    // The leg's own requires is the leg's, and counts wherever it stands.
    expect(gatesFor(w, ticket({ requires: [] }), leg({ name: 'review', humanOperatorCounts: false, requires: ['human-operator'] }), 'claim', facts()))
      .toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
  });

  it('S-BTN-415: a session claim meets human-operator and an executor type, and nothing else', () => {
    const missing: string[][] = [];
    const at = leg({ name: 'implement', sessions: true, humanOperatorCounts: true, requires: ['inference:codegen-implement'] });
    expect(gatesFor(session(['inference']), op, at, 'claim', facts())).toEqual({ ok: true });
    expect(gatesFor(session(['inference']), op, at, 'advance', facts())).toEqual({ ok: true });
    const host = leg({ name: 'implement', sessions: true, requires: ['vpn:corp'] });
    expect(gatesFor(session(['inference']), op, host, 'claim', facts({ missingCapabilities: (n) => missing.push(n) })))
      .toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
    expect(missing).toEqual([['vpn:corp']]);
    // An executor type a course there does not declare is not the person's to meet.
    expect(gatesFor(session([]), op, at, 'claim', facts())).toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
  });

  it('R-BTN-374: a claim naming a join request for the leg meets human-operator for that run, where its grant admits it', () => {
    const at = leg({ name: 'implement', humanOperatorCounts: true });
    const granted = { docs: { capabilities: ['human-operator'] } };
    expect(gatesFor(runner({ declared: [], grants: granted, joinRequestLeg: 'implement' }), op, at, 'claim', facts())).toEqual({ ok: true });
    // Not where the grant does not admit it, not at an advance, not for another leg, not without one.
    expect(gatesFor(runner({ declared: [], grants: { docs: { capabilities: [] } }, joinRequestLeg: 'implement' }), op, at, 'claim', facts()))
      .toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
    expect(gatesFor(runner({ declared: [], grants: granted, joinRequestLeg: 'implement' }), op, at, 'advance', facts()))
      .toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
    expect(gatesFor(runner({ declared: [], grants: granted, joinRequestLeg: 'fix' }), op, at, 'claim', facts()))
      .toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
    expect(gatesFor(runner({ declared: [], grants: granted }), op, at, 'claim', facts())).toMatchObject({ ok: false, rule: 4, code: 'missing-capability' });
  });
});
