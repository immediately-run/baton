// S-BTN-413 operator legs, and S-BTN-415 a person meets `human-operator` (R-BTN-121, R-BTN-75,
// R-BTN-372, B-329). Must hold: an `OP` ticket's review leg is offered to a runner that declares no
// `human-operator`, and its operator leg is not — in the candidate query (fast and reference) and
// at the gate alike (G-BTN-40, scoped); with no live runner declaring it the ticket has no
// capability block; on a course with no operator legs it is blocked as on any capability and binds
// at every leg (G-BTN-40, unscoped); a person's session claim on an `OP` ticket's operator leg
// passes rule 4. Runs on both hosts.
import { describe, it, expect, beforeEach } from 'vitest';
import { makeKey, type TestKey } from '../lib/sshKeys';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import {
  Git, course, cutover, keyCall, placed, recommended, register, rows, seedRepositoryOwner, setAdminKeys, setClock, tick, withCore,
} from '../helpers';

const T0 = Date.parse('2026-12-08T12:00:00Z');

/** roadmap-pr with `implement` and `fix` a person's legs: a deadline, sessions, and named. */
const OPERABLE = {
  ...roadmapPr,
  operator_legs: ['implement', 'fix'],
  legs: {
    ...roadmapPr.legs,
    implement: { ...roadmapPr.legs.implement, sessions: 'allow', max_duration: 1800 },
    fix: { ...roadmapPr.legs.fix, sessions: 'allow', max_duration: 1800 },
  },
};
const OP = { requires: ['human-operator'], operator_only: true };

let git: Git;

/** The query (fast, then the reference) and the gate, for a runner and a ticket at its queued leg. */
async function faces(runnerId: number, ticketId: string) {
  return withCore((o) => {
    const c = o.claims as unknown as {
      candidates: (w: unknown, page: number) => { id: string }[]; runner: (id: number) => unknown; reference: boolean;
      item: (id: string) => unknown; gate: (w: unknown, item: unknown, leg: string, phase: string) => { ok: boolean; rule?: number };
    };
    const w = c.runner(runnerId);
    const fast = c.candidates(w, 0).some((r) => r.id === ticketId);
    c.reference = true;
    try {
      const reference = c.candidates(w, 0).some((r) => r.id === ticketId);
      const leg = (o.store.exec<{ next_leg: string }>('SELECT next_leg FROM ticket_stations WHERE ticket_id = ?', ticketId).toArray()[0]).next_leg;
      return { fast, reference, gate: c.gate(w, c.item(ticketId), leg, 'claim').ok };
    } finally { c.reference = false; }
  });
}

const capabilityRows = () => rows<{ ticket_id: string; ref: string; leg: string }>(
  `SELECT ticket_id, ref, leg FROM ticket_blocks WHERE kind = 'capability' ORDER BY ticket_id, ref`);

beforeEach(async () => {
  await setClock(T0);
  await cutover();
  git = new Git();
  git.registry = [course(3, 3, { course: OPERABLE })];
  git.add('OP-1', OP)
    .add('OP-2', OP, placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]))
    .add('N-1', {}, placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
  // Positions past the start are Baton's own history, seeded as a fixture (main's postWithHistory).
  expect((await git.postWithHistory(['OP-2', 'N-1'])).status).toBe(200);
});

describe('S-BTN-413 operator legs', () => {
  it('offers an OP ticket\'s review leg to a runner without human-operator, and not its operator leg — query and gate agree', async () => {
    const { id } = await register('vm-a', { capabilities: ['agent-venue'] });
    await tick();
    const got = await recommended(id);
    expect(got).toContain('docs:OP-2');
    expect(got).toContain('docs:N-1');
    expect(got).not.toContain('docs:OP-1');
    // G-BTN-40, scoped: the fast query, the reference and the gate, at each leg.
    expect(await faces(id, 'docs:OP-2')).toEqual({ fast: true, reference: true, gate: true });
    expect(await faces(id, 'docs:OP-1')).toEqual({ fast: false, reference: false, gate: false });
    // No live runner declares human-operator, and still no capability row: it counts only at the
    // operator legs, where a person may meet it.
    expect(await capabilityRows()).toEqual([]);
    // The prerequisites read names it only where it binds: at OP-1's operator leg, this runner's
    // missing declaration; at OP-2's review, nothing.
    const asked = await withCore((o) => {
      const b = o.blocks as unknown as { prerequisitesOf: (id: string, leg: string | null, runner: number | null) => { prerequisites: { kind: string; ref: string; why: string | null }[] } };
      const operator = (t: string) => b.prerequisitesOf(t, null, id).prerequisites.filter((p) => p.ref === 'human-operator').map((p) => p.why);
      return { op1: operator('docs:OP-1'), op2: operator('docs:OP-2') };
    });
    expect(asked).toEqual({ op1: ['not-declared'], op2: [] });
    const required = await rows<{ ticket_id: string; required_caps: string }>(`SELECT ticket_id, required_caps FROM ready_tickets ORDER BY ticket_id`);
    expect(required).toEqual([
      { ticket_id: 'docs:N-1', required_caps: '[]' },
      { ticket_id: 'docs:OP-1', required_caps: '["human-operator"]' },
      { ticket_id: 'docs:OP-2', required_caps: '[]' },
    ]);
  });

  it('follows the queued leg: an OP ticket moved from its operator leg to review is offered there', async () => {
    const { id } = await register('vm-a', { capabilities: ['agent-venue'] });
    expect(await recommended(id)).not.toContain('docs:OP-1');
    git.add('OP-1', OP, placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
    expect((await git.postWithHistory(['OP-1'])).status).toBe(200);
    expect(await recommended(id)).toContain('docs:OP-1');
    expect(await faces(id, 'docs:OP-1')).toEqual({ fast: true, reference: true, gate: true });
  });

  it('on a course with no operator legs, human-operator binds at every leg and blocks as any capability', async () => {
    git.registry = [course(4, 3, { course: roadmapPr })];
    expect((await git.post()).status).toBe(200);
    const { id } = await register('vm-a', { capabilities: ['agent-venue'], courses: [{ repository: 'docs', course: 'roadmap-pr', version: 4 }] });
    await tick();
    const got = await recommended(id);
    expect(got).toContain('docs:N-1');
    expect(got).not.toContain('docs:OP-1');
    expect(got).not.toContain('docs:OP-2');
    // G-BTN-40, unscoped.
    expect(await faces(id, 'docs:OP-2')).toEqual({ fast: false, reference: false, gate: false });
    expect(await faces(id, 'docs:N-1')).toEqual({ fast: true, reference: true, gate: true });
    expect(await capabilityRows()).toEqual([
      { ticket_id: 'docs:OP-1', ref: 'human-operator', leg: '' },
      { ticket_id: 'docs:OP-2', ref: 'human-operator', leg: '' },
    ]);
    // And back: naming operator legs again lifts the rows and the review leg is offered.
    git.registry = [course(5, 3, { course: OPERABLE })];
    expect((await git.post()).status).toBe(200);
    expect(await capabilityRows()).toEqual([]);
    const { id: again } = await register('vm-b', { capabilities: ['agent-venue'], courses: [{ repository: 'docs', course: 'roadmap-pr', version: 5 }] });
    expect(await recommended(again)).toContain('docs:OP-2');
  });

  it('a runner that declares human-operator is offered both legs', async () => {
    const { id } = await register('mac', { capabilities: ['agent-venue', 'human-operator'] });
    const got = await recommended(id);
    expect(got).toContain('docs:OP-1');
    expect(got).toContain('docs:OP-2');
  });
});

describe('S-BTN-415 a person meets human-operator', () => {
  let owner: TestKey;
  beforeEach(async () => {
    const admin = await makeKey('ssh-ed25519', 'admin');
    owner = await makeKey('ssh-ed25519', 'owner');
    await setAdminKeys(admin);
    await seedRepositoryOwner({ repository_id: 'docs', public_key: owner.publicKey, fingerprint: owner.fingerprint, added_by: `admin:${admin.fingerprint}`, added_at: T0 });
  });

  it('a session claim on an OP ticket\'s operator leg passes rule 4; one on a leg requiring a host capability is refused', async () => {
    const ok = await keyCall(owner, '/v1/session/claims', { request_id: 'session-req-op-1', ticket_id: 'docs:OP-1' });
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ ticket_id: 'docs:OP-1', status: 'active' });
    // The same leg asking a capability no course declares `from: executor`: not the person's to meet.
    git.registry = [course(4, 3, { course: { ...OPERABLE, legs: { ...OPERABLE.legs, implement: { ...OPERABLE.legs.implement, requires: { capabilities: ['vpn:corp'] } } } } })];
    git.add('OP-3', OP);
    expect((await git.post()).status).toBe(200);
    const refused = await keyCall(owner, '/v1/session/claims', { request_id: 'session-req-op-3', ticket_id: 'docs:OP-3' });
    expect(refused.json).toMatchObject({ code: 'not-eligible', rule: 4, rule_code: 'missing-capability' });
  });
});
