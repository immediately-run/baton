// S-BTN-44: stored blocks, runner-specific capability answers, and one wake per unblock.
import { describe, it, expect, beforeEach } from 'vitest';
import { Git, cutover, keyCall, placed, recommended, rows, seedTicketOverride, setAdminKeys, setClock, tick, withCore } from '../helpers';
import { makeKey, type TestKey } from '../lib/sshKeys';
import { grantedRunner, signed, type FleetRunner } from '../lib/fleet';
import type { Workflow } from '../../src/core/ports';
import { isBeatAnswer } from '../../src/runner/replies';

const T0 = Date.parse('2026-10-16T12:00:00Z');
const MIN = 60_000;
const CAPS = ['agent-venue'];

let admin: TestKey;
let owner: TestKey;
let git: Git;
let sent: Workflow[];

const blocksOf = async (local: string, as: { key: TestKey; secret?: string } = { key: owner }, me = false) =>
  (await signed(as.key, `/v1/repositories/docs/tickets/${local}/blocks${me ? '?runner=me' : ''}`, { secret: as.secret })).json;
const blockedOn = async (on: string) => (await signed(owner, `/v1/repositories/docs/blocked?on=${encodeURIComponent(on)}`)).json;
const events = async (kind: string) => (await rows<{ ticket_id: string; detail_json: string }>('SELECT ticket_id, detail_json FROM events WHERE kind = ? ORDER BY seq', kind))
  .map((e) => ({ ticket: e.ticket_id, ...JSON.parse(e.detail_json) }));
/** Move the clock to `to` the way time passes for live runners: they heartbeat every few minutes
 *  (§6.3), so none lapses on the way; each step's alarm runs. */
async function advance(from: number, to: number, alive: FleetRunner[]) {
  for (let t = Math.min(from + 5 * MIN, to); ; t = Math.min(t + 5 * MIN, to)) {
    await setClock(t);
    for (const w of alive) await w.beat();
    await tick();
    if (t === to) return;
  }
}

beforeEach(async () => {
  await setClock(T0);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'docs-owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  expect((await keyCall(owner, '/v1/owner/docs/settings', { unblocked_trigger: { kind: 'github-app', workflow: '.github/workflows/baton-unblocked.yml' } }, 'PUT')).status).toBe(200);
  git = new Git()
    .add('B')
    .add('A', { blocked_by: ['B'] })
    .add('C', { requires: ['real-iphone'] })
    .add('E', {}, placed('filed', [], [['implement', 'ready']], { decisions: [{ id: 'R3-E-1', asks: 'owner', url: 'https://github.com/immediately-run/docs/pull/7' }] }));
  expect((await git.post()).status).toBe(200);
  await cutover(T0);
  sent = [];
  await withCore((c) => {
    c.dispatcher = async (wf) => {
      sent.push(wf);
      return true;
    };
  });
});

describe('S-BTN-44 blocks and decisions', { timeout: 30_000 }, () => {
  it('raises once at 24 hours and closes in the heartbeat that clears the block', async () => {
    const notices = async () => (await signed(owner, '/v1/repositories/docs/conditions?type=baton.capability-missing')).json.conditions;
    await setClock(T0 + 24 * 60 * MIN - 1);
    await tick();
    expect(await notices()).toEqual([]);
    await setClock(T0 + 24 * 60 * MIN);
    await tick();
    await tick();
    expect(await notices()).toEqual([expect.objectContaining({ ticket_id: null, outcome: 'open', detail: { capability: 'real-iphone' } })]);
    await grantedRunner(owner, 'docs', 'phone', [...CAPS, 'real-iphone']);
    expect(await notices()).toEqual([expect.objectContaining({ outcome: 'closed', closed_at: T0 + 24 * 60 * MIN })]);
  });

  it('uses the same refusal reason for leg why, claim and idle reports without changing legacy fields', async () => {
    const w = await grantedRunner(owner, 'docs', 'why-runner', CAPS);
    const holder = await grantedRunner(owner, 'docs', 'why-holder', CAPS);
    // Remove the other unblocked ticket from the untargeted offer so the idle report is served.
    expect((await holder.call('/v1/runner/claim', { ticket_id: 'docs:B', request_id: 'why-hold-b' })).status).toBe(200);
    const why = () => w.call('/v1/repositories/docs/tickets/C/prerequisites?runner=me', undefined, 'GET');
    const claim = (request_id: string) => w.call('/v1/runner/claim', { request_id, ticket_id: 'docs:C' });
    for (const [legacy, kind, reason] of [
      ['not-declared', 'incompatible', 'missing-capability'],
      ['not-granted', 'policy', 'capability-not-granted'],
    ]) {
      if (legacy === 'not-granted') expect((await w.beat({ capabilities: [...CAPS, 'real-iphone'] })).status).toBe(200);
      expect((await why()).json).toMatchObject({ prerequisites: expect.arrayContaining([
        expect.objectContaining({ kind: 'capability', why: legacy, class: kind, reason }),
      ]) });
      expect((await claim(`why-${legacy}`)).json).toMatchObject({ code: 'not-eligible', rule_code: 'missing-capability', class: kind, reason });
      expect((await w.call('/v1/runner/next', undefined, 'GET')).json.detail?.repositories[0]?.gates).toEqual(expect.arrayContaining([
        expect.objectContaining({ gate: 'missing-capability', class: kind, reason }),
      ]));
    }
  });

  it('reports advance races and heartbeat entry failures while preserving legacy answers', async () => {
    const w = await grantedRunner(owner, 'docs', 'entry-runner', CAPS);
    const claimed = await w.call('/v1/runner/claim', { ticket_id: 'docs:B', request_id: 'entry-claim-b' });
    expect(claimed.status).toBe(200);
    const path = `/v1/runner/claims/${claimed.json.claim_id}`;
    expect((await w.call(`${path}/advance`, { leg: 'not-a-leg' })).json).toMatchObject({
      code: 'not-eligible', rule_code: 'off-graph', class: 'race', reason: 'off-graph',
    });
    const beat = await w.beat({ reports: [{ claim_id: 99999, payload: 0 }], transcripts: [{}], couriers: [{}] });
    expect(beat.status).toBe(200);
    expect(beat.json.reports_refused).toEqual([0]);
    expect(beat.json.report_refusals).toEqual([{ index: 0, class: 'race', reason: 'not-holder' }]);
    expect(beat.json).toMatchObject({
      transcripts_refused: [{ index: 0, code: 'invalid-params', class: 'invalid', reason: 'invalid-params' }],
      refused_couriers: [{ code: 'invalid-params', class: 'invalid', reason: 'invalid-params' }],
    });
  });

  it('carries the same absolute retry time on an advance, claim and why read', async () => {
    const w = await grantedRunner(owner, 'docs', 'backoff-runner', CAPS);
    const claim = (request_id: string) => w.call('/v1/runner/claim', { ticket_id: 'docs:B', request_id });
    const held = await claim('backoff-claim');
    expect(held.status).toBe(200);
    const path = `/v1/runner/claims/${held.json.claim_id}`;
    const retry_at = T0 + MIN;
    await seedTicketOverride({ ticket_id: 'docs:B', retry_after: retry_at, set_by: 'test', set_at: T0 });
    const expected = { class: 'waiting', reason: 'backing-off', retry_at };
    expect((await w.call(`${path}/advance`, { leg: 'implement' })).json).toMatchObject({ code: 'backing-off', rule: 10, rule_code: 'backing-off', ...expected });
    expect((await w.call(`${path}/end`, { end_reason: 'released:requested' })).status).toBe(200);
    expect((await claim('backoff-refused')).json).toMatchObject({ code: 'backing-off', rule: 10, rule_code: 'backing-off', ...expected });
    expect((await w.call('/v1/repositories/docs/tickets/B/prerequisites?runner=me', undefined, 'GET')).json.other)
      .toContainEqual({ kind: 'backoff', detail: { retry_after: retry_at }, ...expected });
    const preferred = await w.call('/v1/runner/claim', { request_id: 'backoff-preferred', prefer: [
      { ticket_id: 'docs:B', leg: 'implement' }, { ticket_id: 'docs:C', leg: 'implement' },
    ] });
    expect(preferred).toMatchObject({ status: 404, json: { code: 'no-eligible-ticket', class: 'race', reason: 'no-eligible-ticket' } });
    expect(preferred.json.refusals).toEqual([
      { ticket_id: 'docs:B', code: 'backing-off', rule: 10, ...expected },
      { ticket_id: 'docs:C', code: 'not-eligible', rule: 4, class: 'incompatible', reason: 'missing-capability' },
    ]);
  });

  it('names every source of a block, answers per runner, refuses, unblocks with what cleared', async () => {
    const w1 = await grantedRunner(owner, 'docs', 'w1', CAPS);
    const w2 = await grantedRunner(owner, 'docs', 'w2', CAPS);
    const w3 = await grantedRunner(owner, 'docs', 'w3', CAPS);
    const w4 = await grantedRunner(owner, 'docs', 'w4', CAPS);

    // The rows, as the owner reads them.
    expect(await blocksOf('A')).toMatchObject({ blocked: true, blocks: [{ kind: 'ticket', ref: 'docs:B' }] });
    expect(await blocksOf('C')).toMatchObject({ blocked: true, blocks: [{ kind: 'capability', ref: 'real-iphone' }] });
    expect(await blocksOf('E')).toMatchObject({ blocked: true, blocks: [{ kind: 'decision', ref: 'R3-E-1' }] });
    expect(await blocksOf('C', w1, true)).toMatchObject({ blocked: true, blocks: [{ kind: 'capability', ref: 'real-iphone' }] });
    expect((await blockedOn('decision:*')).tickets.map((t: { ticket_id: string }) => t.ticket_id)).toEqual(['docs:E']);
    expect((await blockedOn('ticket:docs:B')).tickets).toMatchObject([{ ticket_id: 'docs:A', blocked: true }]);

    expect((await w4.call('/v1/runner/claim', { request_id: 'req-claim-a', ticket_id: 'docs:A' })).json).toMatchObject({ code: 'blocked', rule: 1, rule_code: 'blocked' });
    expect((await w4.call('/v1/runner/claim', { request_id: 'req-claim-e', ticket_id: 'docs:E' })).json).toMatchObject({ code: 'blocked' });
    const held = await w4.call('/v1/runner/claim', { request_id: 'idle-fixture-b', ticket_id: 'docs:B' });
    expect(held.status).toBe(200);
    const report = await w2.call('/v1/runner/next', undefined, 'GET');
    expect(report.json.detail?.repositories[0]?.gates).toEqual(expect.arrayContaining([
      { gate: 'blocked', class: 'waiting', reason: 'blocked', count: 2, tickets: ['docs:A', 'docs:E'] },
      { gate: 'missing-capability', class: 'incompatible', reason: 'missing-capability', count: 1, tickets: ['docs:C'], capabilities: ['real-iphone'] },
    ]));
    expect((await w4.call(`/v1/runner/claims/${held.json.claim_id}/end`, { end_reason: 'released:requested' })).status).toBe(200);

    // B archived and E's packet answered in git, in one push: A and E unblock in one window.
    git.close('B', 'done');
    git.tickets.get('A')!.blocked_by = [];
    git.place('E', placed('filed', [], [['implement', 'ready']]));
    expect((await git.post()).status).toBe(200);
    expect((await events('unblocked')).map((e) => e.ticket)).toEqual(['docs:A', 'docs:E']);
    expect((await events('unblocked')).find((e) => e.ticket === 'docs:E')).toMatchObject({ cleared: [{ kind: 'decision', ref: 'R3-E-1' }] });
    await tick();
    const dispatches = sent.filter((s) => s.kind === 'unblocked');
    expect(dispatches).toHaveLength(1);
    expect((dispatches[0].tickets as { ticket: string }[]).map((t) => t.ticket)).toEqual(['docs:A', 'docs:E']);

    // W3 receives the coalesced wake and a fresh recommendation.
    const hb = await w3.beat();
    expect(isBeatAnswer(hb.json)).toBe(true);
    expect(hb.json.messages).toContainEqual(expect.objectContaining({
      kind: 'unblocked', payload: { tickets: expect.arrayContaining([expect.objectContaining({ ticket_id: 'docs:A', cleared: expect.any(Array) })]) },
    }));
    const toW3 = await rows<{ payload_json: string; status: string }>(`SELECT payload_json, status FROM messages WHERE to_runner_id = ? AND kind = 'unblocked' ORDER BY id`, w3.id);
    expect(toW3.filter((m) => m.status === 'pending')).toEqual([]);
    expect(toW3.flatMap((m) => (JSON.parse(m.payload_json) as { tickets: { ticket_id: string }[] }).tickets.map((t) => t.ticket_id))).toEqual(['docs:A', 'docs:E']);
    expect(await recommended(w3.id)).toEqual(expect.arrayContaining(['docs:A', 'docs:E']));

    // A runner declaring real-iphone registers: C unblocks; it stops heartbeating: C is blocked again.
    const phone = await grantedRunner(owner, 'docs', 'phone', [...CAPS, 'real-iphone']);
    expect(await blocksOf('C')).toMatchObject({ blocked: false, blocks: [] });
    expect((await events('unblocked')).at(-1)).toMatchObject({ ticket: 'docs:C', cleared: [{ kind: 'capability', ref: 'real-iphone' }] });
    await advance(T0, T0 + 20 * MIN, [w1, w2, w3, w4]);
    expect(await blocksOf('C')).toMatchObject({ blocked: true, blocks: [{ kind: 'capability', ref: 'real-iphone' }] });
    expect(phone.id).toBeGreaterThan(0);

  });

  it('a decision’s url outside the ticket’s repositories is dropped, the decision kept; a reserved id is dropped', async () => {
    git.place('E', placed('filed', [], [['implement', 'ready']], { decisions: [
      { id: 'R3-E-2', asks: 'owner', url: 'https://evil.example/x' },
      { id: 'baton:retries', asks: 'owner' },
    ] }));
    const res = (await git.post()) as Record<string, unknown>;
    expect(res.dropped).toEqual(['docs:E:decision:baton:retries']);
    expect(await rows('SELECT decision_id, leg, url, source FROM ticket_decisions WHERE ticket_id = ?', 'docs:E')).toEqual([{ decision_id: 'R3-E-2', leg: '', url: null, source: 'sync' }]);
  });
});
