// S-BTN-408 a dependency target takes its waiting tickets' urgency (B-543; BATON_SPEC §6.6
// R-BTN-370, R-BTN-120, R-BTN-75, R-BTN-12, R-BTN-61, R-BTN-79). Must hold, each case afresh:
//   1. a target takes the lowest rank of the unheld tickets that wait on it, and expedite from
//      one with its own; the ticket read, the Tickets list and the Board say where it came from,
//      and a claim, a release and a rebuild of `ready_tickets` keep it; nothing is written to the
//      target's overrides;
//   2. a held waiting ticket lends nothing, on a diamond too; chains lend up to 16 waits; a board
//      settled whole agrees with the walk;
//   3. a qualified local id waits; another arena's ticket and a `select: "parent"` prerequisite
//      make no wait;
//   4. an inherited expedite shares rule 2's lane: an own expedite orders first, a claim on an
//      inheriting target counts, both carry `expedite-bound` past the bound, and a fan-out of
//      40 targets runs at most two with an expedite place; R-BTN-61's merge and R-BTN-79's closed
//      intake read it.
import { beforeEach, describe, expect, it } from 'vitest';
import { adminSession, course, cutover, Git, keyCall, rows, sessionCall, setAdminKeys, setClock, withCore } from '../helpers';
import { grantedRunner, signed, type FleetRunner } from '../lib/fleet';
import type { Json } from '../lib/needsYouFixture';
import { rebuildReadyTickets } from '../lib/readyRebuild';
import { makeKey, type TestKey } from '../lib/sshKeys';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';

const T0 = Date.parse('2026-12-08T12:00:00Z');
let owner: TestKey;
let cookie: string;
let requests = 0;

beforeEach(async () => {
  await setClock(T0);
  const admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  cookie = await adminSession(admin);
});

const waitsOn = (...tickets: string[]) => ({ depends_at: tickets.map((ticket) => ({ ticket, reached: ['merged'] })) });
const read = async (ticket: string): Promise<Json> => (await signed(owner, `/v1/repositories/docs/tickets/${ticket}`)).json;
const recommended = async (w: FleetRunner): Promise<Json[]> => (await w.call('/v1/runner/recommendations?limit=50')).json.recommendations;
const order = async (w: FleetRunner) => (await recommended(w)).map((r) => r.ticket_id.replace('docs:', ''));
const override = async (ticket: string, body: Record<string, unknown>) => {
  const res = await sessionCall(cookie, `/v1/ui/overrides/${encodeURIComponent(`docs:${ticket}`)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' }, body: JSON.stringify(body) });
  expect(res.status).toBe(200);
};
const claim = async (w: FleetRunner, ticket: string): Promise<number> => {
  const res = await w.call('/v1/runner/claim', { request_id: `req-s408-${++requests}`, ticket_id: `docs:${ticket}` });
  expect([res.status, res.json.code]).toEqual([200, undefined]);
  return res.json.claim_id as number;
};
const release = async (w: FleetRunner, claimId: number) => {
  expect((await w.call(`/v1/runner/claims/${claimId}/end`, { end_reason: 'released:requested' })).status).toBe(200);
};
async function start(git: Git): Promise<FleetRunner> {
  expect((await git.post()).status).toBe(200);
  await cutover(T0);
  return grantedRunner(owner, 'docs', 'runner', []);
}

describe('S-BTN-408 a dependency target takes its waiting tickets’ urgency', () => {
  it('a target takes the lowest waiting rank, shown where it came from, kept across a claim, a release and a rebuild', async () => {
    const git = new Git().add('B', { rank: 5 }).add('C', { rank: 3 }).add('A', { rank: 1, ...waitsOn('B') });
    const w = await start(git);
    expect(await order(w)).toEqual(['B', 'C']);
    const b = await read('B');
    expect(b).toMatchObject({ rank: 5, inherited: { rank: { rank: 1, from: 'docs:A' } }, waiting: { count: 1, ids: ['docs:A'] }, stuck_on: [] });
    expect(b.inherited.expedite).toBeUndefined();
    expect(b.waiting.truncated).toBeUndefined();
    expect((await read('A')).waits_on).toEqual({ count: 1, ids: ['docs:B'] });
    const board = (await signed(owner, '/v1/repositories/docs/board')).json;
    expect(board.ready.find((r: Json) => r.id === 'docs:B')).toMatchObject({ rank: 5, inherited: { rank: { rank: 1, from: 'docs:A' } } });
    expect(board.ready.find((r: Json) => r.id === 'docs:C').inherited).toBeUndefined();
    const list = (await signed(owner, '/v1/repositories/docs/tickets')).json.tickets as Json[];
    expect(list.find((r) => r.ticket_id === 'docs:B')).toMatchObject({ rank: 5, inherited: { rank: { rank: 1, from: 'docs:A' } } });
    // No override, tag or file: inheritance is its own table's.
    expect(await rows("SELECT * FROM ticket_overrides WHERE ticket_id = 'docs:B'")).toEqual([]);
    expect(await rows("SELECT rank, expedite FROM tickets WHERE id = 'docs:B'")).toEqual([{ rank: 5, expedite: 0 }]);

    // A claim and a release keep it; so does a rebuild of the projection from its view.
    const id = await claim(w, 'B');
    expect((await read('B')).inherited).toEqual({ rank: { rank: 1, from: 'docs:A' } });
    await release(w, id);
    expect((await git.refresh()).status).toBe(200);
    expect(await order(w)).toEqual(['B', 'C']);
    await rebuildReadyTickets();
    expect(await order(w)).toEqual(['B', 'C']);

    // A second waiter at the same rank: the source is the lower id.
    git.add('A2', { rank: 1, ...waitsOn('B') });
    expect((await git.post()).status).toBe(200);
    expect((await read('B')).inherited).toEqual({ rank: { rank: 1, from: 'docs:A' } });
  });

  it('a held waiting ticket lends nothing, on a diamond too', async () => {
    const git = new Git().add('B', { rank: 5 }).add('C', { rank: 3 }).add('A', { rank: 1, ...waitsOn('B') });
    const w = await start(git);
    await override('A', { hold: true });
    expect((await read('B')).inherited).toBeUndefined();
    expect(await order(w)).toEqual(['C', 'B']);
    await override('A', { hold: false });
    expect(await order(w)).toEqual(['B', 'C']);

    // A waits on E (held) and on M; both wait on B: B takes A's rank through M, and not once M is held.
    git.add('A', { rank: 1, ...waitsOn('E', 'M') })
      .add('E', { rank: 7, ...waitsOn('B') }).add('M', { rank: 8, ...waitsOn('B') });
    expect((await git.post()).status).toBe(200);
    await override('E', { hold: true });
    expect((await read('B')).inherited).toEqual({ rank: { rank: 1, from: 'docs:A' } });
    await override('M', { hold: true });
    expect((await read('B')).inherited).toBeUndefined();
  });

  it('a chain of 16 waits lends; a ticket 17 waits away does not, and the walk says truncated', async () => {
    // T1 waits on B, T2 on T1, … T17 on T16; only T17 has a rank below B's.
    const git = new Git().add('B', { rank: 5 }).add('C', { rank: 3 });
    for (let i = 1; i <= 17; i++) git.add(`T${i}`, { rank: i === 16 || i === 17 ? 1 + (17 - i) : 9, ...waitsOn(i === 1 ? 'B' : `T${i - 1}`) });
    const w = await start(git);
    const b = await read('B');
    // T16 (rank 2) is 16 waits away and lends; T17 (rank 1) is 17 away and does not.
    expect(b.inherited).toEqual({ rank: { rank: 2, from: 'docs:T16' } });
    expect(b.waiting).toMatchObject({ count: 16, truncated: true });
    expect(b.waiting.ids).toHaveLength(16);
    expect(await order(w)).toEqual(['B', 'C']);
  });

  it('a board settled whole agrees with the walk, holds and the 16-wait cap included', async () => {
    // 120 tickets in 30 layers of 4, each waiting on two of the next layer: a post that moves every
    // rank settles them all at once (an arena read whole), checked against the walk written out here.
    const L = 30;
    const N = 4;
    const name = (layer: number, k: number) => `G${layer}x${k}`;
    // Layer 9 held whole: nothing above it lends below it; G3x1 a hold the graph routes around.
    const held = new Set([name(3, 1), ...Array.from({ length: N }, (_, k) => name(9, k))]);
    const expedited = new Set([name(6, 3), name(18, 0)]);
    let mult = 37;
    const rank = (layer: number, k: number) => ((layer * N + k) * mult) % 97;
    const waiters = new Map<string, string[]>();
    const git = new Git();
    const board = () => {
      waiters.clear();
      for (let layer = 0; layer < L; layer++) {
        for (let k = 0; k < N; k++) {
          const targets = layer + 1 < L ? [name(layer + 1, k), name(layer + 1, (k + 1) % N)] : [];
          for (const t of targets) waiters.set(t, [...(waiters.get(t) ?? []), name(layer, k)]);
          git.add(name(layer, k), { rank: rank(layer, k), ...(expedited.has(name(layer, k)) ? { expedite: true } : {}), ...(targets.length ? waitsOn(...targets) : {}) });
        }
      }
    };
    board();
    expect((await git.post()).status).toBe(200);
    await cutover(T0);
    for (const t of held) await override(t, { hold: true });
    // Every rank moves under the holds: one settle takes the whole board again.
    mult = 53;
    board();
    expect((await git.post()).status).toBe(200);
    const facts = new Map<string, { rank: number; expedite: boolean }>();
    for (let layer = 0; layer < L; layer++) for (let k = 0; k < N; k++) facts.set(name(layer, k), { rank: rank(layer, k), expedite: expedited.has(name(layer, k)) });
    // R-BTN-370's walk: breadth-first, a held ticket visited but not walked through, 16 waits.
    const expected: Json[] = [];
    for (const target of facts.keys()) {
      const seen = new Set([target]);
      const lenders: string[] = [];
      let frontier = [target];
      let truncated = false;
      for (let depth = 1; frontier.length; depth++) {
        const fresh = [...new Set(frontier.flatMap((t) => waiters.get(t) ?? []))].filter((w) => !seen.has(w));
        if (!fresh.length) break;
        if (depth > 16) { truncated = true; break; }
        for (const w of fresh) { seen.add(w); lenders.push(w); }
        frontier = fresh.filter((w) => !held.has(w));
      }
      const by = (a: string, b: string) => facts.get(a)!.rank - facts.get(b)!.rank || (`docs:${a}` < `docs:${b}` ? -1 : 1);
      const free = lenders.filter((w) => !held.has(w)).sort(by);
      const low = free[0];
      const lends = low != null && facts.get(low)!.rank < facts.get(target)!.rank;
      const exp = free.find((w) => facts.get(w)!.expedite);
      if (lends || exp) expected.push({ ticket_id: `docs:${target}`, expedite_from: exp ? `docs:${exp}` : null,
        rank: lends ? facts.get(low)!.rank : null, rank_from: lends ? `docs:${low}` : null, truncated: Number(truncated) });
    }
    const got = await rows("SELECT ticket_id, expedite_from, rank, rank_from, truncated FROM inherited_urgency ORDER BY ticket_id");
    expect(got).toEqual(expected.sort((a, b) => (a.ticket_id < b.ticket_id ? -1 : 1)));
    expect(got.some((r) => r.truncated === 1)).toBe(true);
  });

  it('a qualified local id waits; another arena’s ticket and a parent prerequisite make none', async () => {
    const file = structuredClone(roadmapPr) as Json;
    file.legs.implement = { ...file.legs.implement, requires: { tickets: [{ select: 'parent', reached: ['merged'] }] } };
    const git = new Git().add('B', { rank: 5 }).add('P', { rank: 6 }).add('C', { rank: 3 })
      .add('A', { rank: 1, depends_at: [{ ticket: 'docs:B', reached: ['merged'] }, { ticket: 'ops:X', reached: ['merged'] }] })
      .add('K', { rank: 0, parent: 'P' });
    git.registry = [course(3, 3, { course: file })];
    await start(git);
    expect((await read('B')).inherited).toEqual({ rank: { rank: 1, from: 'docs:A' } });
    expect((await read('A')).waits_on).toEqual({ count: 1, ids: ['docs:B'] });
    // K's parent prerequisite blocks it on P, but no wait lends P K's rank.
    expect(await rows("SELECT kind FROM ticket_blocks WHERE ticket_id = 'docs:K'")).toEqual([{ kind: 'ticket' }]);
    expect((await read('P')).inherited).toBeUndefined();
    expect((await read('K')).waits_on).toEqual({ count: 0, ids: [] });
  });

  it('an inherited expedite shares rule 2’s lane, after an own expedite', async () => {
    const git = new Git().add('B', { rank: 5 }).add('C', { rank: 3 }).add('D', { rank: 9 }).add('G', { rank: 9 }).add('F', { rank: 9 })
      .add('A', { rank: 8, expedite: true, ...waitsOn('B') }).add('A3', { rank: 8, expedite: true, ...waitsOn('F') });
    const w = await start(git);
    await override('D', { expedite: true });
    expect((await read('B')).inherited).toEqual({ expedite: 'docs:A' });
    // Own expedite first (D), then inherited (B, F), then the rest by rank.
    expect(await order(w)).toEqual(['D', 'B', 'F', 'C', 'G']);
    // D and B claimed fill the lane: G (own) and F (inherited) both lose the place and say so.
    await override('G', { expedite: true });
    const w1 = await grantedRunner(owner, 'docs', 'one', []);
    const w2 = await grantedRunner(owner, 'docs', 'two', []);
    const d = await claim(w1, 'D');
    await claim(w2, 'B');
    const recs = await recommended(w);
    expect(recs.find((r) => r.ticket_id === 'docs:G')?.flags).toEqual(['expedite-bound']);
    expect(recs.find((r) => r.ticket_id === 'docs:F')?.flags).toEqual(['expedite-bound']);
    expect(recs.find((r) => r.ticket_id === 'docs:C')?.flags).toEqual([]);
    // One claim ends: the lane has a place again, and G (own) is offered before F (inherited).
    await release(w1, d);
    expect((await git.refresh()).status).toBe(200);
    const after = await order(w);
    expect(after.filter((id) => id === 'G' || id === 'F')).toEqual(['G', 'F']);
    expect((await recommended(w)).every((r) => r.flags.length === 0)).toBe(true);
  });

  it('a tagged ticket naming 40 targets runs at most two with an expedite place', async () => {
    const targets = Array.from({ length: 40 }, (_, i) => `B${String(i + 1).padStart(2, '0')}`);
    const git = new Git().add('A', { rank: 1, expedite: true, ...waitsOn(...targets) });
    for (const t of targets) git.add(t, { rank: 5 });
    const w = await start(git);
    const first = await recommended(w);
    expect(first.every((r) => r.flags.length === 0)).toBe(true);
    await claim(await grantedRunner(owner, 'docs', 'one', []), first[0].ticket_id.replace('docs:', ''));
    await claim(await grantedRunner(owner, 'docs', 'two', []), first[1].ticket_id.replace('docs:', ''));
    const rest = await recommended(w);
    expect(rest).toHaveLength(38);
    expect(rest.every((r) => r.flags.includes('expedite-bound'))).toBe(true);
  });

  it('orders a full lane by ordinary keys even when inherited expedites would fill the first page', async () => {
    const targets = Array.from({ length: 60 }, (_, i) => `T${100 + i}`);
    const git = new Git().add('Q', { rank: 1 }).add('E1', { expedite: true }).add('E2', { expedite: true });
    for (const [i, t] of targets.entries()) git.add(t, { rank: 100 + i });
    git.add('W1', { rank: 200, expedite: true, ...waitsOn(...targets.slice(0, 30)) });
    git.add('W2', { rank: 200, expedite: true, ...waitsOn(...targets.slice(30)) });
    const w = await start(git);
    expect(await order(w)).not.toContain('Q');
    await claim(await grantedRunner(owner, 'docs', 'one', []), 'E1');
    await claim(await grantedRunner(owner, 'docs', 'two', []), 'E2');
    expect((await w.call('/v1/runner/recommendations?limit=1')).json.recommendations).toMatchObject([{ ticket_id: 'docs:Q', flags: [] }]);
    expect((await w.call('/v1/runner/next')).json).toMatchObject({ ticket_id: 'docs:Q' });
    const all = (await w.call('/v1/runner/recommendations?all=1')).json.recommendations as Json[];
    expect(all.map((r) => r.ticket_id)).toEqual(['Q', ...targets].map((id) => `docs:${id}`));
    expect(all.slice(1).every((r) => r.flags.includes('expedite-bound'))).toBe(true);
  });

  it('an unrelated inherited expedite does not reorder unranked and maximum-rank tickets across full-lane pages', async () => {
    const pad = Array.from({ length: 49 }, (_, i) => `P${i + 10}`);
    const git = new Git().add('Early', { rank: null }).add('E1', { expedite: true }).add('E2', { expedite: true });
    for (const [rank, id] of pad.entries()) git.add(id, { rank });
    const w = await start(git);
    await claim(await grantedRunner(owner, 'docs', 'one', []), 'E1');
    await claim(await grantedRunner(owner, 'docs', 'two', []), 'E2');
    await setClock(T0 + 1_000);
    git.add('Later', { rank: Number.MAX_SAFE_INTEGER }).add('Target', { rank: null });
    expect((await git.post()).status).toBe(200);

    const all = async () => (await w.call('/v1/runner/recommendations?all=1')).json.recommendations as Json[];
    const ids = (recs: Json[]) => recs.map((r) => r.ticket_id);
    const expected = [...pad, 'Early', 'Later', 'Target'].map((id) => `docs:${id}`);
    expect(ids(await all())).toEqual(expected);

    git.add('Waiter', { rank: null, expedite: true, ...waitsOn('Target') });
    expect((await git.post()).status).toBe(200);
    expect(ids(await recommended(w))).toEqual(expected.slice(0, 50));
    const inherited = await all();
    expect(ids(inherited)).toEqual(expected);
    expect(inherited.at(-1)?.flags).toEqual(['expedite-bound']);

    await withCore((c) => { c.claims.reference = true; });
    try { expect(ids(await recommended(w))).toEqual(expected.slice(0, 50)); }
    finally { await withCore((c) => { c.claims.reference = false; }); }
  });

  it('keeps the short full-lane winner when an older unranked ticket ties a page of maximum ranks', async () => {
    const git = new Git().add('Early', { rank: null }).add('E1', { expedite: true }).add('E2', { expedite: true });
    const w = await start(git);
    await claim(await grantedRunner(owner, 'docs', 'one', []), 'E1');
    await claim(await grantedRunner(owner, 'docs', 'two', []), 'E2');
    await setClock(T0 + 1_000);
    for (let i = 10; i < 60; i++) git.add(`P${i}`, { rank: Number.MAX_SAFE_INTEGER });
    git.add('Target', { rank: null });
    expect((await git.post()).status).toBe(200);

    const expectWinner = async () => {
      for (const query of ['limit=1', 'all=1']) {
        const { json } = await w.call(`/v1/runner/recommendations?${query}`);
        expect(json.recommendations[0]).toMatchObject({ ticket_id: 'docs:Early', flags: [] });
      }
      expect((await w.call('/v1/runner/next')).json).toMatchObject({ ticket_id: 'docs:Early' });
    };
    await expectWinner();
    await withCore((c) => { c.claims.reference = true; });
    try { await expectWinner(); }
    finally { await withCore((c) => { c.claims.reference = false; }); }

    git.add('Waiter', { rank: null, expedite: true, ...waitsOn('Target') });
    expect((await git.post()).status).toBe(200);
    await expectWinner();
  });

  it('a full expedite lane removes priority but keeps the closed-intake exception for own and inherited expedite', async () => {
    const file = structuredClone(roadmapPr) as Json;
    file.legs.implement = { ...file.legs.implement, max_queue: 1 };
    const git = new Git().add('E1', { expedite: true }).add('E2', { expedite: true })
      .add('Q', { rank: 1 }).add('B', { rank: 2 })
      .add('C', { rank: 7, expedite: true }).add('D', { rank: 5, expedite: true })
      .add('A', { rank: 9, expedite: true, ...waitsOn('B', 'D') });
    git.registry = [course(3, 3, { course: file })];
    const w = await start(git);
    await claim(await grantedRunner(owner, 'docs', 'one', []), 'E1');
    // D keeps A's provenance even though its own expedite puts it alongside C, ahead of B.
    expect((await read('D')).inherited).toMatchObject({ expedite: 'docs:A' });
    expect((await order(w)).filter((id) => id !== 'E2')).toEqual(['D', 'C', 'B']);
    await claim(await grantedRunner(owner, 'docs', 'two', []), 'E2');
    // Rank puts D before C despite ticket ID order. Closed intake still excludes Q.
    expect((await read('D')).inherited).toMatchObject({ expedite: 'docs:A' });
    expect(await recommended(w)).toMatchObject([
      { ticket_id: 'docs:B', flags: ['expedite-bound'] },
      { ticket_id: 'docs:D', flags: ['expedite-bound'] },
      { ticket_id: 'docs:C', flags: ['expedite-bound'] },
    ]);
  });

  it('R-BTN-61’s merge puts an own expedite before an inherited one across courses; closed intake still offers an inheriting target', async () => {
    const other = structuredClone(roadmapPr) as Json;
    const file = structuredClone(roadmapPr) as Json;
    file.legs.implement = { ...file.legs.implement, max_queue: 1 };
    const git = new Git().add('D', { rank: 9 }).add('Q', { rank: 1 }).add('A', { rank: 8, expedite: true, ...waitsOn('D2', 'B3') })
      .add('D2', { rank: 9, course_id: 'second' }).add('B3', { rank: 9 });
    git.registry = [course(3, 3, { course: file }), course(3, 3, { id: 'second', course: other })];
    expect((await git.post()).status).toBe(200);
    await cutover(T0);
    const w = await grantedRunner(owner, 'docs', 'runner', []);
    await w.beat({ courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }, { repository: 'docs', course: 'second', version: 3 }] });
    await override('D', { expedite: true });
    // The intake of roadmap-pr is closed (implement over max_queue 1): Q is not offered, B3 is.
    const ids = await order(w);
    expect(ids.filter((id) => id === 'D' || id === 'D2')).toEqual(['D', 'D2']);
    expect(ids).toContain('B3');
    expect(ids).not.toContain('Q');
  });
});
