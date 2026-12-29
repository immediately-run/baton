// S-BTN-414 a session claim at the gates, and S-BTN-418 its lease (R-BTN-372, R-BTN-26, B-328):
// a person claims a named ticket with their own key — here an owner's key of its arena (members
// follow with B-338). Must hold: a claim on a leg with `sessions: allow` passes by admission and
// answers the brief and the lease; one on a leg without it, and an advance into one, are refused
// `sessions`; a runner key and an administrator's key are `forbidden`, a dashboard session too, and
// a key that owns no arena of the ticket; a third claim by one person is refused `max-claims`; a
// second claimant is refused rule 3; a delivered release ends the claim `released:requested`; the
// leg's deadline ends it `released:leg-timeout`, a failed attempt; it may raise a condition;
// `branch-holder` asked with the person's key answers the claim as theirs; a lapse reaps it
// `alarm:session` with no failed attempt, its leg requeued, the next claim's answer names the head
// the lapsed claim last reported, and the person's fence answer no longer holds the branch. Runs on
// both hosts.
import { describe, it, expect, beforeEach } from 'vitest';
import { makeKey, signedRequest, type TestKey } from '../lib/sshKeys';
import { call as hostCall } from '#host';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import { PROTECTED } from '../../src/core/policy';
import { matchAction } from '../../src/core/actions';
import { validate } from '../../src/shared/schema.mjs';
import type { Ports } from '../../src/core/ports';
import {
  ORIGIN, Git, SYNC_REPO_PATH, adminSession, claimItem, course, cutover, keyCall, placed, register, rows, seedRepositoryOwner, seedRepositoryPolicyIn, sessionCall,
  setAdminKeys, setClock, tick, withCore,
} from '../helpers';

const T0 = Date.parse('2026-12-08T12:00:00Z');
const HEAD = 'a'.repeat(40);

let admin: TestKey;
let owner: TestKey;
let stranger: TestKey;
let git: Git;
let n = 0;
const rid = () => `session-req-${++n}`;

const claim = (key: TestKey, ticket: string, over: Record<string, unknown> = {}) =>
  keyCall(key, '/v1/session/claims', { request_id: rid(), ticket_id: ticket, ...over });
const on = (key: TestKey, id: number, move: 'renew' | 'advance' | 'end' | 'conditions', body?: unknown) =>
  keyCall(key, `/v1/session/claims/${id}/${move}`, move === 'renew' ? {} : body);

beforeEach(async () => {
  await setClock(T0);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner');
  stranger = await makeKey('ssh-ed25519', 'stranger');
  await setAdminKeys(admin);
  await seedRepositoryOwner({ repository_id: 'docs', public_key: owner.publicKey, fingerprint: owner.fingerprint, added_by: `admin:${admin.fingerprint}`, added_at: T0 });
  await cutover();
  git = new Git();
  // `implement` admits session claims and has a 30-minute deadline; `review` does not admit them.
  git.registry = [course(3, 3, { course: {
    ...roadmapPr,
    legs: { ...roadmapPr.legs, implement: { ...roadmapPr.legs.implement, sessions: 'allow', max_duration: 1800 } },
  } })];
  git.add('T-1').add('T-2').add('T-3')
    .add('T-4', {}, placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
  // T-4's position past the start is Baton's own history, seeded as a fixture (postWithHistory).
  expect((await git.postWithHistory(['T-4'])).status).toBe(200);
});

describe('S-BTN-414 a session claim at the gates', () => {
  it('S-BTN-459: a session and runner compete for the same assignment', async () => {
    git.registry = [course(4, 3, { course: { ...roadmapPr, legs: { ...roadmapPr.legs,
      implement: { ...roadmapPr.legs.implement, sessions: 'allow', max_concurrency: 1 } } } })];
    expect((await git.post()).status).toBe(200);
    const w = await register('vm-a');
    const c = await claim(owner, 'docs:T-1');
    expect(c.status).toBe(200);
    expect((await claimItem('vm-a', w.secret, { ticket_id: 'docs:T-2' })).json.rule_code).toBe('leg-full');
    expect((await on(owner, c.json.claim_id, 'advance', { leg: 'implement' })).status).toBe(200);
    expect((await claim(owner, 'docs:T-3')).json.rule_code).toBe('leg-full');
  });
  it('S-BTN-181: a stale roster does not block owner-key claims or their renewal', async () => {
    const roster = await keyCall(owner, '/v1/owner/docs/grants');
    expect(roster.json.roster.state).toBe('baton.roster-stale');
    const c = await claim(owner, 'docs:T-1');
    expect(c.status).toBe(200);
    expect((await on(owner, c.json.claim_id, 'renew')).status).toBe(200);
  });
  it('passes by admission on a sessions leg, answering the brief and the lease', async () => {
    const c = await claim(owner, 'docs:T-1', { lease_timeout_s: 1200 });
    expect(c.status).toBe(200);
    expect(c.json).toMatchObject({ ticket_id: 'docs:T-1', status: 'active', lease_timeout_s: 1200, lease_ends_at: T0 + 1_200_000,
      brief: { ticket_id: 'docs:T-1', leg: 'implement', branch_pattern: 'claude/T-1-*', course_id: 'roadmap-pr' } });
    const row = (await rows<{ runner_id: number | null; person: string }>('SELECT runner_id, person FROM claims WHERE id = ?', c.json.claim_id))[0];
    expect(row).toEqual({ runner_id: null, person: owner.fingerprint });
    const ev = (await rows<{ actor: string }>(`SELECT actor FROM events WHERE kind = 'claimed' AND claim_id = ?`, c.json.claim_id))[0];
    expect(ev.actor).toBe(`session:${owner.fingerprint}`);
  });

  it('refuses a leg without sessions, and an advance into one', async () => {
    const r = await claim(owner, 'docs:T-4');
    expect(r.json).toMatchObject({ code: 'not-eligible', rule: 'sessions' });
    const c = (await claim(owner, 'docs:T-1')).json;
    expect((await on(owner, c.claim_id, 'advance', { leg: 'implement' })).status).toBe(200);
    const into = await on(owner, c.claim_id, 'advance', { reached: 'pr-open', leg: 'review', head_sha: HEAD });
    expect(into.json).toMatchObject({ code: 'not-eligible', rule: 'sessions' });
  });

  it('admits an owner of the arena alone: a runner key, an administrator, a dashboard session and a stranger are refused', async () => {
    const machine = await makeKey('ssh-ed25519', 'machine');
    expect((await keyCall(admin, '/v1/admin/grants', { repository: 'docs', public_key: machine.publicKey, hostname: 'vm-m', capabilities: [] })).status).toBe(200);
    expect((await claim(machine, 'docs:T-1')).status).toBe(403);
    expect((await claim(admin, 'docs:T-1')).status).toBe(403);
    const cookie = await adminSession(admin);
    expect((await sessionCall(cookie, '/v1/session/claims', { method: 'POST', body: JSON.stringify({ request_id: rid(), ticket_id: 'docs:T-1' }) })).status).toBe(403);
    // A key Baton does not know is no one's.
    expect((await claim(stranger, 'docs:T-1')).status).toBe(401);
  });

  it('S-BTN-100: the session claim registry distinguishes the arena owner from the holder', async () => {
    await seedRepositoryOwner({ repository_id: 'docs', public_key: stranger.publicKey, fingerprint: stranger.fingerprint,
      added_by: `admin:${admin.fingerprint}`, added_at: T0 });
    const c = await claim(owner, 'docs:T-1');
    expect(c.status).toBe(200);
    const path = `/v1/session/claims/${c.json.claim_id}`;
    const state = await keyCall(owner, path);
    expect(state.status).toBe(200);
    for (const [method, route, body] of [
      ['POST', '/v1/session/claims', c.json], ['GET', path, state.json],
    ] as const) {
      const { action } = matchAction(method, route)!;
      expect(action.output).toBeDefined();
      expect(validate(body, action.id, () => action.output ?? null)).toEqual([]);
    }
    expect((await keyCall(stranger, path)).json.code).toBe('not-holder');
    expect((await on(stranger, c.json.claim_id, 'renew')).json.code).toBe('not-holder');
    expect((await on(stranger, c.json.claim_id + 100, 'renew')).json.code).toBe('not-holder');
  });

  it('holds two claims a person at most; a second claimant is refused rule 3; a retried request answers the same claim', async () => {
    const first = await keyCall(owner, '/v1/session/claims', { request_id: 'same-request-1', ticket_id: 'docs:T-1' });
    const again = await keyCall(owner, '/v1/session/claims', { request_id: 'same-request-1', ticket_id: 'docs:T-1' });
    expect(again.json.claim_id).toBe(first.json.claim_id);
    expect((await claim(owner, 'docs:T-2')).status).toBe(200);
    expect((await claim(owner, 'docs:T-3')).json).toMatchObject({ code: 'not-eligible', rule: 'max-claims', max_claims: 2 });
    const w = await register('vm-a');
    const taken = await hostCall(new Request(`${ORIGIN}/v1/runner/claim`, { method: 'POST',
      headers: { Authorization: 'Bearer tok-vm-a', 'X-Runner-Secret': w.secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_id: rid(), ticket_id: 'docs:T-1' }) }));
    expect(((await taken.json()) as Record<string, unknown>).ticket_id).not.toBe('docs:T-1');
  });

  it('a delivered release ends the claim released:requested; its deadline ends it released:leg-timeout, a failed attempt', async () => {
    const c = (await claim(owner, 'docs:T-1')).json;
    const sent = await keyCall(admin, '/v1/admin/messages', { kind: 'release', confirm: true, to_claim_id: c.claim_id, payload: { ticket_id: 'docs:T-1', reason: 'requested' } });
    expect(sent.status).toBe(200);
    const renewed = await on(owner, c.claim_id, 'renew');
    expect(renewed.json).toMatchObject({ status: 'released', end_reason: 'released:requested', messages: [{ kind: 'release' }] });
    expect((await on(owner, c.claim_id, 'advance', { leg: 'implement' })).json.code).toBe('claim-ended');

    const d = (await claim(owner, 'docs:T-2')).json;
    expect((await on(owner, d.claim_id, 'advance', { leg: 'implement' })).status).toBe(200);
    // Kept alive past the deadline by renewals, the claim is ended by the deadline, not a lapse.
    for (const at of [T0 + 600_000, T0 + 1_200_000, T0 + 1_800_000]) {
      await setClock(at);
      await on(owner, d.claim_id, 'renew');
    }
    await setClock(T0 + 1_800_001);
    await tick();
    const ended = (await rows<{ status: string; end_reason: string }>('SELECT status, end_reason FROM claims WHERE id = ?', d.claim_id))[0];
    expect(ended).toEqual({ status: 'released', end_reason: 'released:leg-timeout' });
    const attempts = await rows<{ n: number }>(`SELECT count(*) AS n FROM claims WHERE ticket_id = 'docs:T-2' AND end_reason = 'released:leg-timeout'`);
    expect(attempts[0].n).toBe(1);
  });

  it('counts its arrival under the cooperative default, and a protected policy refuses it sessions', async () => {
    // The default (cooperative) names writer `session` for std:arrival@1: the claim passes.
    const c = (await claim(owner, 'docs:T-1')).json;
    expect(c.status).toBe('active');
    const cur = (await rows<{ version: number; hash: string }>('SELECT version, hash FROM repository_policies WHERE repository_id = ? ORDER BY version DESC LIMIT 1', 'docs'))[0];
    await withCore((core) => seedRepositoryPolicyIn(core.store, {
      repository_id: 'docs', version: cur.version + 1, policy_json: JSON.stringify(PROTECTED), hash: 'h', previous_hash: cur.hash,
      changed_by: 'test', approver: null, preset: 'protected', at: T0 }));
    expect((await claim(owner, 'docs:T-2')).json).toMatchObject({ code: 'not-eligible', rule: 'sessions' });
  });

  it('may raise a condition', async () => {
    const c = (await claim(owner, 'docs:T-1')).json;
    await on(owner, c.claim_id, 'advance', { leg: 'implement' });
    const raised = await on(owner, c.claim_id, 'conditions', { type: 'warning' });
    expect(raised.json).toMatchObject({ ok: true });
    expect(raised.json.condition_id).toEqual(expect.any(Number));
  });
});

describe('S-BTN-418 a session claim\'s lease', () => {
  async function holderAsked(key: TestKey, branch: string) {
    const created = Math.floor((await withCore((c) => c.now())) / 1000);
    const res = await hostCall(await signedRequest(key, `${ORIGIN}/v1/runner/branch-holder?repo=${SYNC_REPO_PATH}.git&branch=refs/heads/${branch}`, { created }));
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  }

  it('renews on every call, answers the fence as the person\'s, and a lapse reaps it with no failed attempt', async () => {
    const c = (await claim(owner, 'docs:T-1')).json;
    expect(c.lease_ends_at).toBe(T0 + 900_000);
    await setClock(T0 + 600_000);
    // The leg's start reports the head its checkout stands at (§13.5).
    expect((await on(owner, c.claim_id, 'advance', { leg: 'implement', head_sha: HEAD })).json.session.lease_ends_at).toBe(T0 + 1_500_000);
    await setClock(T0 + 800_000);
    expect((await on(owner, c.claim_id, 'renew')).json.lease_ends_at).toBe(T0 + 1_700_000);

    const mine = await holderAsked(owner, 'claude/T-1-work');
    expect(mine.json).toMatchObject({ tickets: ['docs:T-1'], held_by_other: false, fence_pending: false, held_by_you: true });

    // Ticks within the lease, so the lapse is no downtime the alarm would recover (R-BTN-9).
    for (const at of [T0 + 1_100_000, T0 + 1_500_000, T0 + 1_699_999]) {
      await setClock(at);
      await tick();
    }
    expect((await rows<{ status: string }>('SELECT status FROM claims WHERE id = ?', c.claim_id))[0].status).toBe('active');
    await setClock(T0 + 1_700_000);
    await tick();
    const reaped = (await rows<{ status: string; end_reason: string }>('SELECT status, end_reason FROM claims WHERE id = ?', c.claim_id))[0];
    expect(reaped).toEqual({ status: 'reaped', end_reason: 'reaped:session' });
    const ev = await rows<{ actor: string }>(`SELECT actor FROM events WHERE claim_id = ? AND kind = 'reaped'`, c.claim_id);
    expect(ev.map((e) => e.actor)).toContain('alarm:session');
    // The fence: the branch is no longer the person's.
    const after = await holderAsked(owner, 'claude/T-1-work');
    expect(after.json).toMatchObject({ held_by_other: false, fence_pending: false, held_by_you: false });
    // The leg is requeued: the next claim takes it, and its answer names the lapsed claim's head.
    expect((await git.refresh()).status).toBe(200);
    const next = await claim(owner, 'docs:T-1');
    expect(next.json).toMatchObject({ status: 'active' });
    expect(next.json.lapsed_head).toBe(HEAD);
  });
});

describe('S-BTN-414 a session claim\'s messages after it ends', () => {
  const DAY = 86_400_000;
  const messagesTo = (claim: number) => rows<{ status: string }>('SELECT status FROM messages WHERE to_claim_id = ?', claim);

  it('a release still pending when the claim lapses is expired, not left pending', async () => {
    const c = (await claim(owner, 'docs:T-3')).json;
    expect((await keyCall(admin, '/v1/admin/messages', { kind: 'release', confirm: true, to_claim_id: c.claim_id, payload: { ticket_id: 'docs:T-3', reason: 'requested' } })).status).toBe(200);
    expect(await messagesTo(c.claim_id)).toEqual([{ status: 'pending' }]);
    // Ticks within the lease, so the lapse is no downtime the alarm would recover (R-BTN-9).
    for (const at of [T0 + 300_000, T0 + 600_000, T0 + 850_000, T0 + 900_001]) {
      await setClock(at);
      await tick();
    }
    expect((await rows<{ end_reason: string }>('SELECT end_reason FROM claims WHERE id = ?', c.claim_id))[0].end_reason).toBe('reaped:session');
    expect(await messagesTo(c.claim_id)).toEqual([{ status: 'expired' }]);
  });

  it('R-BTN-149: retention removes a purged ticket\'s session claim with the release addressed to it', async () => {
    // The archive takes the purged events, so the claim is free once they are gone.
    await withCore((core) => { (core as unknown as { ports: Ports }).ports.archiveEvents = async () => {}; });
    const c = (await claim(owner, 'docs:T-1')).json;
    expect((await keyCall(admin, '/v1/admin/messages', { kind: 'release', confirm: true, to_claim_id: c.claim_id, payload: { ticket_id: 'docs:T-1', reason: 'requested' } })).status).toBe(200);
    expect((await on(owner, c.claim_id, 'renew')).json).toMatchObject({ status: 'released', end_reason: 'released:requested' });
    git.close('T-1', 'done');
    expect((await git.post()).status).toBe(200);
    // R-BTN-81 purges T-1's history and its events go; a day later the claim is due.
    for (const at of [T0 + 91 * DAY, T0 + 92 * DAY + 1, T0 + 93 * DAY + 2]) {
      await setClock(at);
      await tick();
    }
    expect(await rows('SELECT id FROM claims WHERE id = ?', c.claim_id)).toEqual([]);
    expect(await messagesTo(c.claim_id)).toEqual([]);
    expect(await rows(`SELECT ticket_id FROM closed_tickets WHERE ticket_id = 'docs:T-1' AND claims_due_at IS NOT NULL`)).toEqual([]);
  });
});
