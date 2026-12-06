// blocks.test.ts — the one writer of ticket_blocks and blocked_since (BATON_SPEC §2g R-BTN-75–78;
// R3-1251): each cause added and removed and only its diff written; held versus blocked; a
// dependency reopened; a capability count crossing zero both ways; `transitive=1` over a chain; and the query plans
// G-BTN-70's cost claim rests on.
import { describe, it, expect, beforeEach } from 'vitest';
import {
  Git, armedAt, cutover, keyCall, placed, register, beat, claimItem, endClaim, rows, seedClaim, setAdminKeys,
  setClock, tick, withCore, runnerCall, adminSession, sessionCall, clearInstanceReadings, seedTicketOverride,
  seedUnblockedDispatchIn,
} from '../helpers';
import { makeKey, type TestKey } from '../lib/sshKeys';
import { grantedRunner, signed } from '../lib/fleet';
import type { Workflow } from '../../src/core/ports';
import { BLOCK_SQL, decisionOptionActions, STALLED_AFTER_MS } from '../../src/core/blocks';

const T0 = Date.parse('2026-10-16T12:00:00Z');
const MIN = 60_000;
const GO = 'opencode-go:go_plus';

let admin: TestKey;
let owner: TestKey;
let git: Git;

const blockRows = (local: string) => rows<{ kind: string; ref: string; leg: string; since: number }>(
  'SELECT kind, ref, leg, since FROM ticket_blocks WHERE ticket_id = ? ORDER BY kind, ref, leg', `docs:${local}`);
const since = async (local: string) => (await rows<{ b: number | null }>('SELECT blocked_since AS b FROM tickets WHERE id = ?', `docs:${local}`))[0]?.b ?? null;
const kinds = async (kind: string) => (await rows<{ ticket_id: string }>('SELECT ticket_id FROM events WHERE kind = ? ORDER BY seq', kind)).map((e) => e.ticket_id);
/** A state-changing `/v1/ui/*` call under an administrator's session (R-BTN-16: with
 *  `BATON_ADMIN_KEYS` configured, Access alone is no principal — this file sets admin keys). */
const ownerPost = (path: string, body: unknown) =>
  adminSession(admin).then((cookie) => sessionCall(cookie, path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));

beforeEach(async () => {
  await setClock(T0);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'docs-owner');
  await setAdminKeys(admin);
  await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] });
  git = new Git();
});

describe('R-BTN-75: each cause written with its diff', () => {
  it('a ticket block comes and goes with the posted blocked_by; an unchanged post writes nothing', async () => {
    git.add('B').add('A', { blocked_by: ['B'] });
    await git.post();
    const first = await blockRows('A');
    expect(first).toEqual([{ kind: 'ticket', ref: 'docs:B', leg: '', since: T0 }]);
    expect(await since('A')).toBe(T0);
    // A later post with the same causes leaves the row, its `since` and the event log alone.
    await setClock(T0 + MIN);
    git.add('C');
    await git.post();
    expect(await blockRows('A')).toEqual(first);
    expect(await kinds('blocked')).toEqual(['docs:A']);
    // The dependency closes: the row goes and A unblocks, naming what cleared.
    git.tickets.get('A')!.blocked_by = [];
    await git.post();
    expect(await blockRows('A')).toEqual([]);
    expect(await since('A')).toBeNull();
    expect(await kinds('unblocked')).toEqual(['docs:A']);
    // Reopened: posted again, the row returns with a new `since`.
    await setClock(T0 + 2 * MIN);
    git.tickets.get('A')!.blocked_by = ['B'];
    await git.post();
    expect(await blockRows('A')).toEqual([{ kind: 'ticket', ref: 'docs:B', leg: '', since: T0 + 2 * MIN }]);
    expect(await kinds('blocked')).toEqual(['docs:A', 'docs:A']);
  });

  it('a decision on a leg that is not queued keeps the ticket unblocked; queued, it blocks', async () => {
    git.add('G', {}, placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['fix', 'ready'], ['merge', 'waiting']], { decisions: [{ id: 'd1', leg: 'merge', asks: 'owner' }] }));
    await git.post();
    expect(await blockRows('G')).toEqual([{ kind: 'decision', ref: 'd1', leg: 'merge', since: T0 }]);
    expect(await since('G')).toBeNull();
    // The sync now queues merge: the same row blocks.
    git.place('G', placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['merge', 'ready']], { decisions: [{ id: 'd1', leg: 'merge', asks: 'owner' }] }));
    await git.post();
    expect(await since('G')).toBe(T0);
    // An end station has no queued leg: nothing waits, so even a whole-ticket decision leaves it
    // unblocked (R-BTN-75 — blocked means a queued leg cannot be claimed); the row is still kept.
    git.place('G', placed('merged', [['implement', 'pr-open'], ['review', 'reviewed'], ['merge', 'merged']], [], { decisions: [{ id: 'd2', asks: 'owner' }] }));
    await git.post();
    expect(await blockRows('G')).toEqual([{ kind: 'decision', ref: 'd2', leg: '', since: T0 }]);
    expect(await since('G')).toBeNull();
  });
});

describe('R-BTN-75 as amended by R3-1254, B-26: held versus blocked', () => {
  // A claim's start stays silent (R-BTN-77); its end is never an unblocking, and one that leaves
  // the ticket blocked logs `blocked` — which wakes no one: only `unblocked` sends a message or
  // a trigger. Every later `unblocked` then follows a `blocked`.
  it('an end that leaves the ticket blocked logs blocked; the claim that started it logged nothing', async () => {
    git.add('B').add('A', { blocked_by: ['B'] });
    await git.post();
    await cutover(T0);
    const w = await register('vm-a');
    git.tickets.get('A')!.blocked_by = [];
    await git.post();
    const c = await claimItem('vm-a', w.secret, { ticket_id: 'docs:A' });
    expect(c.status).toBe(200);
    // The dependency returns while A is held: the row is written, but a claimed ticket is not
    // waiting, so nothing is logged and blocked_since stays null.
    git.tickets.get('A')!.blocked_by = ['B'];
    await git.post();
    expect(await blockRows('A')).toHaveLength(1);
    expect(await since('A')).toBeNull(); // held
    expect(await kinds('blocked')).toEqual(['docs:A']); // neither the claim nor the post logged
    await endClaim('vm-a', w.secret, c.json.claim_id, { end_reason: 'released:cannot-finish:transient' });
    expect(await since('A')).not.toBeNull(); // the end: blocked again
    expect(await kinds('blocked')).toEqual(['docs:A', 'docs:A']); // …and logged (B-26)
  });

  it('an end that does not leave the ticket blocked logs nothing', async () => {
    git.add('B').add('A', { blocked_by: ['B'] });
    await git.post();
    await cutover(T0);
    const w = await register('vm-a');
    git.tickets.get('A')!.blocked_by = [];
    await git.post();
    const c = await claimItem('vm-a', w.secret, { ticket_id: 'docs:A' });
    expect(c.status).toBe(200);
    const events = await rows<{ kind: string }>(`SELECT kind FROM events WHERE kind IN ('blocked', 'unblocked') ORDER BY seq`);
    await endClaim('vm-a', w.secret, c.json.claim_id, { end_reason: 'released:cannot-finish:transient' });
    expect(await since('A')).toBeNull();
    expect(await rows<{ kind: string }>(`SELECT kind FROM events WHERE kind IN ('blocked', 'unblocked') ORDER BY seq`)).toEqual(events);
  });

  it('the unblocked that clears an end’s block follows its blocked', async () => {
    git.add('B').add('A', { blocked_by: ['B'] });
    await git.post();
    await cutover(T0);
    const w = await register('vm-a');
    git.tickets.get('A')!.blocked_by = [];
    await git.post();
    const c = await claimItem('vm-a', w.secret, { ticket_id: 'docs:A' });
    expect(c.status).toBe(200);
    git.tickets.get('A')!.blocked_by = ['B'];
    await git.post();
    await endClaim('vm-a', w.secret, c.json.claim_id, { end_reason: 'released:cannot-finish:transient' });
    expect(await kinds('blocked')).toEqual(['docs:A', 'docs:A']);
    // The dependency closes: the unblocked that clears the end’s block follows its blocked.
    git.tickets.get('A')!.blocked_by = [];
    await git.post();
    expect(await since('A')).toBeNull();
    const log = await rows<{ kind: string }>(`SELECT kind FROM events WHERE kind IN ('blocked', 'unblocked') ORDER BY seq`);
    expect(log.map((e) => e.kind)).toEqual(['blocked', 'unblocked', 'blocked', 'unblocked']);
  });

  it('the owner’s release of an unconfirmed completion is an end: it logs blocked the same', async () => {
    git.add('B').add('A', { blocked_by: ['B'] });
    await git.post();
    await cutover(T0);
    const w = await register('vm-a');
    git.tickets.get('A')!.blocked_by = [];
    await git.post();
    const c = await claimItem('vm-a', w.secret, { ticket_id: 'docs:A' });
    expect(c.status).toBe(200);
    // A done end whose evidence is nowhere on the board: an unconfirmed completion, which still
    // holds A (rule 3) — the end logged nothing because the hold did not end.
    expect((await endClaim('vm-a', w.secret, c.json.claim_id, { end_reason: 'done', ended_at_sha: 'c'.repeat(40) })).status).toBe(200);
    expect(await since('A')).toBeNull();
    // The dependency returns while the completion is unconfirmed: the row is written, nothing
    // logged — a held ticket is not waiting.
    git.tickets.get('A')!.blocked_by = ['B'];
    await git.post();
    expect(await blockRows('A')).toHaveLength(1);
    expect(await kinds('blocked')).toEqual(['docs:A']);
    // The owner releases the completion: that ends the hold, and the end logs its blocked (B-26).
    expect((await ownerPost(`/v1/ui/claims/${c.json.claim_id}/release`, { confirm: true })).status).toBe(200);
    expect(await since('A')).not.toBeNull();
    expect(await kinds('blocked')).toEqual(['docs:A', 'docs:A']);
    // The dependency closes: the unblocked follows the blocked the release logged.
    git.tickets.get('A')!.blocked_by = [];
    await git.post();
    expect(await since('A')).toBeNull();
    const log = await rows<{ kind: string }>(`SELECT kind FROM events WHERE kind IN ('blocked', 'unblocked') ORDER BY seq`);
    expect(log.map((e) => e.kind)).toEqual(['blocked', 'unblocked', 'blocked', 'unblocked']);
  });

  it('a shadow claim’s end is an end: it logs blocked; the claim that started it logged nothing', async () => {
    git.add('B').add('A', { blocked_by: ['B'] });
    await git.post();
    // No cutover: the repository takes shadow reports (§13 step 2).
    const w = await register('vm-a');
    git.tickets.get('A')!.blocked_by = [];
    await git.post();
    const report = (body: unknown) => runnerCall('/v1/runner/shadow-report', { cred: 'vm-a', secret: w.secret, body });
    // A shadow claim is a claim’s start: silent (R-BTN-77).
    expect((await report({ transition: 'claim', ticket_id: 'docs:A', status: 'in-progress', nonce: 'aaaaaa', at: T0 })).status).toBe(200);
    // The dependency returns while A is shadow-held: the row is written, nothing logged.
    git.tickets.get('A')!.blocked_by = ['B'];
    await git.post();
    expect(await blockRows('A')).toHaveLength(1);
    expect(await since('A')).toBeNull(); // held
    expect(await kinds('blocked')).toEqual(['docs:A']); // neither the shadow claim nor the post logged
    // The shadow claim ends (a releasing status): the end leaves A blocked — and logs it (B-26).
    expect((await report({ transition: 'set', ticket_id: 'docs:A', status: 'available', at: T0 + 1 })).status).toBe(200);
    expect(await rows<{ status: string; end_reason: string }>('SELECT status, end_reason FROM claims')).toEqual([{ status: 'released', end_reason: 'shadow:available' }]);
    expect(await since('A')).not.toBeNull(); // the end: blocked again
    expect(await kinds('blocked')).toEqual(['docs:A', 'docs:A']); // …and logged (B-26)
    // The dependency closes: the unblocked follows the blocked the shadow end logged.
    git.tickets.get('A')!.blocked_by = [];
    await git.post();
    expect(await since('A')).toBeNull();
    const log = await rows<{ kind: string }>(`SELECT kind FROM events WHERE kind IN ('blocked', 'unblocked') ORDER BY seq`);
    expect(log.map((e) => e.kind)).toEqual(['blocked', 'unblocked', 'blocked', 'unblocked']);
  });
});

describe('R-BTN-75: the counts crossing zero', () => {
  it('a capability block follows the live runners declaring it, both ways', async () => {
    git.add('C', { requires: ['mcp-chrome'] });
    await git.post();
    expect(await blockRows('C')).toEqual([{ kind: 'capability', ref: 'mcp-chrome', leg: '', since: T0 }]);
    const w = await register('vm-a', { capabilities: ['mcp-chrome'] });
    expect(await blockRows('C')).toEqual([]);
    expect(await rows('SELECT runners FROM fleet_capabilities WHERE repository_id = ? AND capability = ?', 'docs', 'mcp-chrome')).toEqual([{ runners: 1 }]);
    // A second runner moves the count, not the rows.
    await register('vm-b', { capabilities: ['mcp-chrome'] });
    expect(await rows('SELECT runners FROM fleet_capabilities WHERE capability = ?', 'mcp-chrome')).toEqual([{ runners: 2 }]);
    // Both stop declaring it: the count crosses zero and the row returns.
    await beat('vm-a', w.secret, { capabilities: ['agent-venue'] });
    expect(await blockRows('C')).toEqual([]);
    await setClock(T0 + 16 * MIN);
    await beat('vm-a', w.secret, { capabilities: ['agent-venue'] });
    await tick();
    expect(await blockRows('C')).toEqual([{ kind: 'capability', ref: 'mcp-chrome', leg: '', since: T0 + 16 * MIN }]);
  });

});

describe('R-BTN-75: a batch settles once', () => {
  it('a sync post evaluates once: closing baton:stalled and adding a dependency logs nothing for a ticket blocked throughout (B-49)', async () => {
    git.add('B', {}).add('S', {}, placed('pr-open', [['implement', 'pr-open']], [['review', 'waiting', 'ci']]));
    await git.post();
    await cutover(T0);
    await setClock(T0 + STALLED_AFTER_MS);
    await tick();
    expect(await blockRows('S')).toEqual([{ kind: 'decision', ref: 'baton:stalled', leg: '', since: T0 + STALLED_AFTER_MS }]);
    const [blocked, unblocked] = [await kinds('blocked'), await kinds('unblocked')];
    // One post: S's review is ready (baton:stalled closes, its row goes) and S is blocked by B (its
    // row comes in the post's own write).
    await setClock(T0 + STALLED_AFTER_MS + MIN);
    git.add('S', { blocked_by: ['B'] }, placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
    await git.post();
    expect(await blockRows('S')).toEqual([{ kind: 'ticket', ref: 'docs:B', leg: '', since: T0 + STALLED_AFTER_MS + MIN }]);
    expect(await since('S')).toBe(T0 + STALLED_AFTER_MS);
    expect(await kinds('blocked')).toEqual(blocked);
    expect(await kinds('unblocked')).toEqual(unblocked);
  });

});

describe('R-BTN-77: unblocking wakes work, bounded', () => {
  it('150 tickets unblocked in one window dispatch 100 entries and {truncated: 50}', async () => {
    const sent: Workflow[] = [];
    await withCore((c) => {
      c.dispatcher = async (wf) => {
        sent.push(wf);
        return true;
      };
    });
    expect((await keyCall(owner, '/v1/owner/docs/settings', { unblocked_trigger: { kind: 'github-app', workflow: '.github/workflows/baton-unblocked.yml' } }, 'PUT')).status).toBe(200);
    const idle = await grantedRunner(owner, 'docs', 'idle', ['agent-venue']);
    git.add('Z');
    const many = Array.from({ length: 150 }, (_, i) => `M-${String(i).padStart(3, '0')}`);
    for (const id of many) git.add(id, { blocked_by: ['Z'] });
    expect((await git.post()).status).toBe(200);
    expect((await rows<{ n: number }>('SELECT count(*) AS n FROM tickets WHERE blocked_since IS NOT NULL'))[0].n).toBe(150);
    for (const id of many) git.tickets.get(id)!.blocked_by = [];
    expect((await git.post()).status).toBe(200);
    const dispatches = sent.filter((s) => s.kind === 'unblocked');
    expect(dispatches).toHaveLength(1);
    const tickets = dispatches[0].tickets as Record<string, unknown>[];
    expect(tickets).toHaveLength(101);
    expect(tickets.at(-1)).toEqual({ truncated: 50 });
    expect(tickets[0]).toEqual({ ticket: 'docs:M-000', cleared: [{ kind: 'ticket', ref: 'docs:Z' }] });
    // The idle runner's one message names the 20 latest (R-BTN-77), and a newer message supersedes
    // a delivered one it never acknowledged, so nothing piles up.
    const first = (await idle.beat()).json.messages.filter((m: { kind: string }) => m.kind === 'unblocked');
    expect(first).toHaveLength(1);
    expect(first[0].payload.tickets.map((t: { ticket_id: string }) => t.ticket_id)).toEqual(many.slice(-20).map((id) => `docs:${id}`));
    git.tickets.get(many[0])!.blocked_by = ['Z'];
    await git.post();
    git.tickets.get(many[0])!.blocked_by = [];
    await git.post();
    const second = (await idle.beat()).json.messages.filter((m: { kind: string }) => m.kind === 'unblocked');
    expect(second.map((m: { payload: { tickets: { ticket_id: string }[] } }) => m.payload.tickets.map((t) => t.ticket_id))).toEqual([['docs:M-000']]);
  });

});

describe('R-BTN-76, R-BTN-77: the alarm after a restart', () => {
  it('start() arms the alarm by the next reading to lapse and the trailing unblocked dispatch still owed', async () => {
    // Times ahead of the real clock: an alarm armed in the past fires (and clears) at once.
    const B = Math.ceil(Date.now() / 1000) * 1000 + 600_000;
    const restart = () => withCore(async (c) => {
      await (c as unknown as { ports: { scheduler: { set(at: number): Promise<void> } } }).ports.scheduler.set(B + 60_000);
      await c.start();
    });
    await withCore((c) => {
      seedUnblockedDispatchIn(c.store, { repository_id: 'docs', last_sent_at: B - 30_000, pending_json: '[]', due_at: B + 20_000 });
      c.store.exec(`INSERT INTO instance_readings (instance, source, kind, available, observed_at, lapses_at, posted_by) VALUES (?, 'admin', 'state', 0, ?, ?, 'admin:x')`, GO, B - 30_000, B + 10_000);
    });
    await restart();
    expect(await armedAt()).toBe(B + 10_000);
    await clearInstanceReadings();
    await restart();
    expect(await armedAt()).toBe(B + 20_000);
  });
});

describe('R-BTN-75: asking', () => {
  it('transitive=1 follows ticket blocks along a chain, at most five levels', async () => {
    git.add('T0');
    let prev = 'T0';
    for (let i = 1; i <= 7; i++) {
      git.add(`T${i}`, { blocked_by: [prev] });
      prev = `T${i}`;
    }
    await git.post();
    const ask = async (q: string) => (await signed(owner, `/v1/repositories/docs/blocked?${q}`)).json;
    expect((await ask('on=ticket:T0')).tickets.map((t: { ticket_id: string }) => t.ticket_id)).toEqual(['docs:T1']);
    const deep = await ask('on=ticket:docs:T0&transitive=1');
    expect(deep.tickets.map((t: { ticket_id: string; level: number }) => [t.ticket_id, t.level])).toEqual([['docs:T1', 1], ['docs:T2', 2], ['docs:T3', 3], ['docs:T4', 4], ['docs:T5', 5]]);
    // With no `on`: every blocked ticket, grouped by kind and ref.
    const all = await ask('');
    expect(all.tickets).toHaveLength(7);
    expect(all.groups).toContainEqual({ kind: 'ticket', ref: 'docs:T0', tickets: ['docs:T1'] });
    expect(all.next_cursor).toBeUndefined();
    expect((await ask('on=nonsense')).code).toBe('invalid-params');
  });

  it('reads by index: blocks by primary key, blocked?on= through blocks_by_ref, the unfiltered page through tickets_blocked', async () => {
    // The very statements the queries run (BLOCK_SQL), so a change to one is planned here.
    const plan = (q: string, ...p: unknown[]) => withCore((c) => c.store.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, ...p).toArray().map((r) => r.detail).join(' | '));
    expect(await plan(BLOCK_SQL.rows, 'docs:A')).toMatch(/USING (PRIMARY KEY|INDEX sqlite_autoindex_ticket_blocks_1)/);
    expect(await plan(BLOCK_SQL.on, 'docs', 'resource', '[]')).toMatch(/USING (COVERING )?INDEX blocks_by_ref/);
    expect(await plan(BLOCK_SQL.onAny, 'docs', 'decision')).toMatch(/USING (COVERING )?INDEX blocks_by_ref/);
    expect(await plan(BLOCK_SQL.page, 'docs', '', 101)).toMatch(/USING INDEX tickets_blocked/);
    expect(await plan('SELECT ticket_id FROM ticket_requires WHERE name = ?', 'x')).toMatch(/requires_by_name/);
  });
  it('`other` names each thing that keeps a ticket from being offered and is not a block, and only the bars that apply', async () => {
    git.add('O', {}, { ...placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['fix', 'ready'], ['merge', 'waiting', 'ci']]),
      next: [{ leg: 'fix', state: 'ready' }, { leg: 'merge', state: 'waiting', waiting_on: 'ci' }] });
    await git.post();
    await cutover(T0);
    const other = async () => (await withCore((c) => c.blocks.blocksOf('docs:O', null))).other;
    // No live runner: no bar is reported (nobody to bar).
    expect(await other()).toEqual([{ kind: 'waiting_on', detail: { leg: 'merge', on: 'ci' } }]);

    const w = await register('vm-a');
    await rows(`INSERT INTO runner_tags (runner_id, tag) VALUES (?, 'night')`, w.id);
    const bar = (course: string, tag: string, legs: string[]) => rows(`INSERT INTO owner_bars (repository_id, course, tag, legs, applies, starts_at, reason, set_by)
      VALUES ('docs', ?, ?, ?, 'claim', 0, 'test', 'owner:test') RETURNING id`, course, tag, JSON.stringify(legs)).then((r) => (r[0] as { id: number }).id);
    const every = await bar('*', 'night', []);
    const onFix = await bar('roadmap-pr', 'night', ['fix']);
    await bar('another-course', 'night', []); // another course: not this ticket's
    await bar('roadmap-pr', 'night', ['merge']); // a leg that is not queued
    await bar('*', 'day', []); // a tag the live runner lacks
    await seedTicketOverride({ ticket_id: 'docs:O', hold: 1, hold_reason: 'owner', retry_after: T0 + MIN, set_by: 'owner:test', set_at: 0 });
    const active = await seedClaim(w.id, 'docs:O', T0);
    await seedClaim({
      ticket_id: 'docs:O', runner_id: w.id, request_id: 'seed:done', nonce: 'abc124', snapshot_sha: '',
      claimed_at: T0, status: 'completed', ended_at: T0, ended_at_sha: 'abc',
    });
    await seedClaim({
      ticket_id: 'docs:O', runner_id: w.id, request_id: 'seed:reaped', nonce: 'abc125', snapshot_sha: '',
      claimed_at: T0, status: 'reaped', fence_pending: 1, ended_at: T0,
    });
    const [done, reaped] = (await rows<{ id: number }>(`SELECT id FROM claims WHERE ticket_id = 'docs:O' AND status != 'active' ORDER BY id`)).map((r) => r.id);
    expect(await other()).toEqual([
      { kind: 'claimed', detail: { claim_id: active } },
      { kind: 'unconfirmed-end', detail: { claim_id: done } },
      { kind: 'fence-pending', detail: { claim_id: reaped } },
      { kind: 'hold', detail: { reason: 'owner' } },
      { kind: 'backoff', detail: { retry_after: T0 + MIN } },
      { kind: 'waiting_on', detail: { leg: 'merge', on: 'ci' } },
      { kind: 'bars', detail: { bar: every, tag: 'night' } },
      { kind: 'bars', detail: { bar: onFix, tag: 'night' } },
    ]);
    // The backoff passes: no longer listed.
    await setClock(T0 + MIN);
    expect((await other()).map((o) => o.kind)).not.toContain('backoff');
  });
});

describe('B-133: a decision shows its options’ computed actions', () => {
  it('Baton’s own decisions spell what retry and park each do; a posted one spells its options, grants included', () => {
    // The actions are what `resolveDecision` does — computed, so the dashboard, `baton decision
    // list` and this test cannot disagree with the answer’s effect.
    expect(decisionOptionActions('baton:retries', null)).toEqual([
      { id: 'retry', action: 'lifts the hold and clears its backoff — the failed-attempt count starts again and the ticket becomes claimable' },
      { id: 'park', action: 'keeps the hold — the ticket stays parked until an owner lifts the hold' },
    ]);
    expect(decisionOptionActions('baton:stalled', null)).toEqual([
      { id: 'retry', action: 'closes this decision and restarts the queued leg’s 72-hour stall clock from now' },
      { id: 'park', action: 'holds the ticket (parked) until an owner lifts the hold' },
    ]);
    expect(decisionOptionActions('review-rounds-3', [
      { id: 'merge' },
      { id: 'owner' },
      { id: 'round', grants: { leg: 'review', runs: 1 } },
    ])).toEqual([
      { id: 'merge', action: 'records this answer, closes the decision and its notices, and unblocks the ticket' },
      { id: 'owner', action: 'records this answer, closes the decision and its notices, and unblocks the ticket' },
      { id: 'round', action: 'records this answer, closes the decision and its notices, and unblocks the ticket, granting the leg ‘review’ 1 more run beyond the course’s max_runs' },
    ]);
  });

  it('the dashboard’s blocked view carries a decision block’s question and computed options beside the agent’s words', async () => {
    git.add('G', {}, placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['merge', 'waiting']], {
      decisions: [{
        id: 'review-rounds-3', leg: 'merge', asks: 'owner',
        question: 'Merge after three failed rounds?',
        options: [{ id: 'round', grants: { leg: 'review', runs: 1 } }],
      }],
    }));
    await git.post();
    const view = await withCore((core) => core.blocks.view());
    const g = view.find((t) => t.ticket_id === 'docs:G')!;
    expect(g.blocks).toEqual([expect.objectContaining({
      kind: 'decision', ref: 'review-rounds-3', leg: 'merge', asks: 'owner',
      question: 'Merge after three failed rounds?',
      options: [{ id: 'round', action: 'records this answer, closes the decision and its notices, and unblocks the ticket, granting the leg ‘review’ 1 more run beyond the course’s max_runs' }],
    })]);
    // A decision block with no stored options (Baton’s own carry none) still shows the actions
    // its fixed answers take: `raise` is what the alarm calls.
    await withCore((core) => {
      core.store.transaction(() => core.blocks.raise('docs:G', 'baton:stalled'));
    });
    const after = (await withCore((core) => core.blocks.view())).find((t) => t.ticket_id === 'docs:G')!;
    expect(after.blocks.find((b) => b.kind === 'decision' && b.ref === 'baton:stalled')).toEqual(expect.objectContaining({
      asks: 'owner',
      options: [
        { id: 'retry', action: 'closes this decision and restarts the queued leg’s 72-hour stall clock from now' },
        { id: 'park', action: 'holds the ticket (parked) until an owner lifts the hold' },
      ],
    }));
  });
});
