// B-287: mixed busy/idle polling, a cold indexed decision, unchanged snapshots and paged UI.
import { beforeEach, describe, expect, it } from 'vitest';
import { schedulingVersion } from '../../src/core/stateVersion';
import roadmap from '../fixtures/courses/roadmap-pr/course.json';
import {
  Git, HOST, adminSession, beat, call, captureDispatches, claimItem, course, cutover, endClaim, placed, register, rows, runnerCall, sessionCall, syncCall,
  setAdminKeys, setClock, tick, ticket, webhookCall, withCore, clearTicketRequirements, setTicketRankIn, seedClaim, seedMessage,
  seedTicketOverride, seedTicketOverrideIn, setCourseLegCapabilities, setCredentialAllowedCapabilities, putRunnerGrant,
  setCoursePersonLegs, setCredentialCreatedBy, revokeRunnerGrants, removeRunnerCapability, revokeCredentialIn, seedHistoricalChainRuns,
  seedCapabilityCapacity, seedPolicyFloor, seedHistoricalFixRuns, seedClaimLeg, seedSyncJournal, seedPosition,
} from '../helpers';
import { makeKey } from '../lib/sshKeys';

// The rows one poll, claim or recommendation may read. The owner raised it from 300 to 320 on
// 2026-12-11: main read 284-298 for a cold 50-expedited claim, so any change adding a read failed
// (#801 at 301, #696 at 305). R-BTN-87's budgets are unchanged; this is the test's own bound.
const ROWS_READ_BOUND = 320;

const T0 = Date.parse('2026-11-19T12:00:00Z');
beforeEach(() => setClock(T0));
type Entry = { sql: string; params: unknown[]; cursor: { rowsRead?: number; rowsWritten?: number } };
async function measure<T>(fn: () => Promise<T>) {
  const entries: Entry[] = [];
  let restore: () => void = () => {};
  await withCore((c) => {
    const original = c.store.exec;
    c.store.exec = ((sql: string, ...params: unknown[]) => {
      const cursor = original.call(c.store, sql, ...params);
      entries.push({ sql, params, cursor });
      return cursor;
    }) as typeof original;
    restore = () => { c.store.exec = original; };
  });
  try {
    const value = await fn();
    // Workerd's partially consumed cursors can only report counts inside the DO.
    const log: Entry[] = await withCore(() => entries.map(({ sql, params, cursor }) => ({
      sql, params, cursor: { rowsRead: cursor.rowsRead, rowsWritten: cursor.rowsWritten },
    })));
    return { value, log, read: log.reduce((n, e) => n + (e.cursor.rowsRead ?? 0), 0), written: log.reduce((n, e) => n + (e.cursor.rowsWritten ?? 0), 0) };
  } finally { restore(); }
}
const version = () => withCore((c) => schedulingVersion(c.store));
const observedCode = (ticketId: string) => rows(`SELECT d.value->>'code' AS code FROM queue_claim_observations o,
  json_each(o.payload_json, '$.diagnoses') d WHERE d.value->>'ticket_id' = ?`, ticketId);
const sameProjection = async () => {
  expect(await rows('SELECT * FROM ready_ticket_source EXCEPT SELECT * FROM ready_tickets')).toEqual([]);
  expect(await rows('SELECT * FROM ready_tickets EXCEPT SELECT * FROM ready_ticket_source')).toEqual([]);
  const packed = `SELECT f.value->>'ticket_id', f.value->>'repository_id', f.value->>'course_id', f.value->>'leg',
    f.value->>'$.candidate.expedite', f.value->>'$.candidate.to_end', f.value->>'$.candidate.rank',
    f.value->>'$.candidate.ready_since', f.value->>'retry_after', f.value->>'last_end_observation',
    f.value->>'$.candidate.required_caps'
    FROM queue_observation_pages p, json_each(p.payload) f WHERE json_type(f.value, '$.candidate') = 'object'`;
  expect(await rows(`${packed} EXCEPT SELECT * FROM ready_tickets`)).toEqual([]);
  expect(await rows(`SELECT * FROM ready_tickets EXCEPT ${packed}`)).toEqual([]);
};

async function busyBoard() {
  const git = new Git();
  for (let i = 1; i <= 180; i++) git.add(`T-${i}`, { rank: i, requires: ['human-operator'] });
  git.add('WORK', { rank: 0 });
  expect((await git.post()).status).toBe(200);
  await cutover();
  const idle = await register('vm-a');
  const busy = await register('vm-b');
  const held = (await claimItem('vm-b', busy.secret, { ticket_id: 'docs:WORK' })).json;
  expect(held.claim_id).toBeTypeOf('number');
  await rows(`WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM k WHERE i<600)
    INSERT INTO claims(ticket_id, runner_id, request_id, nonce, snapshot_sha, claimed_at, status, end_reason, ended_at, confirmed_at, ended_at_sha, end_observation)
    SELECT 'docs:T-' || (1+i%180), ?, 'old-' || i, 'n', '', ?, 'completed', 'suspended:reviewed', ?, ?, 'abc', 0 FROM k`, busy.id, T0-1000, T0-1000, T0-1000);
  await rows(`WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM k WHERE i<3000)
    INSERT INTO events(at, kind, actor, repository_id) SELECT ?, 'claimed', 'test', 'docs' FROM k`, T0-1000);
  // Prime the runner credential's first-use/client-version metadata, not its idle memo.
  await runnerCall('/v1/runner/state', { cred: 'vm-a', secret: idle.secret });
  // Settle source versions and the fingerprint after the seed's server-side changes.
  await git.refresh();
  await git.refresh();
  return { git, idle, busy, held };
}

describe('S-BTN-243 bounded reads without changing matching', { timeout: 120_000 }, () => {
  it('B-239 / S-BTN-32, S-BTN-67, S-BTN-73: row matching agrees with the JSON candidate query', async () => {
    const git = new Git().add('PLAIN').add('NEEDS', { requires: ['key:one'] })
      .add('RUNNER', { requires: ['runner:demo'] }).add('MISSES', { requires: ['key:other'] });
    expect((await git.post()).status).toBe(200);
    await cutover();
    await sameProjection();
    const w = await register('vm-a', { capabilities: ['key:one', 'runner:demo'] });
    const agreement = async (ids: string[]) => {
      await withCore((c) => {
        // Compare the coarse filter itself: the final gates could hide false positives.
        const facts = (c.claims as unknown as { runner(id: number): Parameters<typeof c.claims.candidates>[0] }).runner(w.id);
        const read = () => c.claims.candidates(facts).map((r) => r.id).sort();
        const projected = read();
        c.claims.reference = true;
        try {
          expect(projected).toEqual(read());
          expect(projected).toEqual(ids.map((id) => `docs:${id}`));
        } finally { c.claims.reference = false; }
      });
    };
    const courseCaps = (caps: string[]) => setCourseLegCapabilities('docs', 'roadmap-pr', { implement: caps });
    const allow = (caps: string[]) => setCredentialAllowedCapabilities('vm-a', caps);
    const grant = (caps: string[]) => putRunnerGrant({ credential_id: 'vm-a', repository_id: 'docs', capabilities: caps, granted_by: 'admin:test', granted_at: T0 });

    await agreement(['PLAIN', 'RUNNER']); // declaration without admission; runner: is exempt
    await allow(['key:one']);
    await agreement(['NEEDS', 'PLAIN', 'RUNNER']);
    // The original JSON reference (unlike the authoritative gate) only expanded
    // wildcards in repository grants. Check the interim wildcard at the API instead.
    await allow(['key:*']);
    const wildcard = await runnerCall('/v1/runner/recommendations', { secret: w.secret });
    expect(wildcard.status).toBe(200);
    expect((await wildcard.json() as { recommendations: { ticket_id: string }[] }).recommendations.map((r) => r.ticket_id)).toContain('docs:NEEDS');
    await allow(['key:one']);
    await courseCaps(['key:other']);
    await agreement([]); // a leg's own need is independent of the ticket clause
    await courseCaps(['key:one']);
    await agreement(['NEEDS', 'PLAIN', 'RUNNER']);
    await setCoursePersonLegs('docs', 'roadmap-pr', ['implement']);
    await agreement([]);
    await setCoursePersonLegs('docs', 'roadmap-pr', []);

    await setCredentialCreatedBy('vm-a', 'admin:test');
    await grant(['key:*']);
    await agreement(['NEEDS', 'PLAIN', 'RUNNER']); // a literal first-segment wildcard
    await grant(['key:other']);
    await agreement([]);
    await grant(['key:one']);
    await agreement(['NEEDS', 'PLAIN', 'RUNNER']);
    await revokeRunnerGrants('vm-a', T0);
    await agreement([]);
    await grant(['key:*']);
    await courseCaps([]);
    await removeRunnerCapability(w.id, 'key:one');
    await agreement(['PLAIN', 'RUNNER']); // a lost holding is removed without waiting for heartbeat

    await withCore((c) => {
      expect(() => c.store.transaction(() => {
        revokeCredentialIn(c.store, 'vm-a', T0);
        expect(c.store.exec('SELECT capability FROM runner_effective_caps WHERE runner_id = ?', w.id).toArray()).toEqual([]);
        throw new Error('rollback');
      })).toThrow('rollback');
    });
    await agreement(['PLAIN', 'RUNNER']);
  });

  it('B-239 / S-BTN-42, S-BTN-73: bounds cold claim, recommendations and push on a production-sized board', async () => {
    const { git, idle } = await busyBoard();
    // More than 50 matching repo rows, and a mixture of eligible and ineligible tickets.
    for (let i = 1; i <= 180; i++) git.add(`T-${i}`, { rank: i,
      requires: i % 2 ? ['agent-venue'] : ['human-operator'], repos: [...ticket('T-0').repos, 'sandbox'] });
    expect((await git.post()).status).toBe(200);
    const rec = await measure(() => runnerCall('/v1/runner/recommendations', { secret: idle.secret }));
    expect(rec.value.status).toBe(200);
    const body = await rec.value.json() as { recommendations: { ticket_id: string }[] };
    expect(body.recommendations.map((r) => r.ticket_id)).toEqual(Array.from({ length: 10 }, (_, i) => `docs:T-${2*i+1}`));
    const claim = await measure(() => claimItem('vm-a', idle.secret));
    expect(claim.value.json.ticket_id).toBe('docs:T-1');

    // R3-1263 (S-BTN-56): the post and the claim share one sync window, whose trailing dispatch
    // the alarm sends. Send it here, with the clock at or past the real one: on workerd an alarm
    // armed in the past runs in the background, and one landing among the pushes below would be
    // counted as theirs.
    const settled = Math.max(T0 + 60_000, Date.now());
    await setClock(settled);
    await tick();
    await setClock(settled + 60_000); // beyond the window that trailing dispatch opened
    const sent = await captureDispatches();
    const push = (repo: string) => webhookCall('push', { repository: { full_name: repo }, pusher: { name: 'alice' },
      head_commit: { author: { email: 'alice@example.com' } },
      ref: 'refs/heads/main', before: 'a'.repeat(40), after: 'b'.repeat(40), commits: [] });
    const unrelated = await push('other/sandbox');
    expect(unrelated.status).toBe(204);
    expect(sent).toEqual([]); // short names only apply under the home's owner
    const webhook = await measure(() => push('immediately-run/sandbox'));
    expect(webhook.value.status).toBe(204);
    expect(sent).toEqual(['docs:sync']);

    for (const [log, table, index] of [
      [rec.log, 'FROM runner_effective_caps', /SEARCH runner_effective_caps USING PRIMARY KEY/],
      [webhook.log, 'FROM ticket_repositories', /SEARCH ticket_repositories USING COVERING INDEX ticket_repositories_reverse/],
    ] as const) {
      const matches = log.filter((entry) => entry.sql.includes(table));
      expect(matches.length).toBeGreaterThan(0);
      for (const q of matches) {
        const plan = await rows<{ detail: string }>(`EXPLAIN QUERY PLAN ${q.sql}`, ...q.params);
        expect(plan.map((p) => p.detail)).toEqual(expect.arrayContaining([expect.stringMatching(index)]));
      }
    }
    if (HOST === 'cloudflare') {
      expect(rec.read, 'recommendations rows_read').toBeLessThanOrEqual(ROWS_READ_BOUND);
      expect(claim.read, 'claim rows_read').toBeLessThanOrEqual(ROWS_READ_BOUND);
      expect(webhook.read, 'push rows_read').toBeLessThan(50);
    }
  });

  it('S-BTN-92: a blocked end removes only the lost holding of a role, for named and automatic claims', async () => {
    const git = new Git().add('WORK').add('AUTH', { requires: ['authentication'] }).add('LLM', { requires: ['llm-call'] });
    expect((await git.post()).status).toBe(200);
    await cutover();
    const w = await register('vm-a', { capabilities: ['agent-venue'] });
    const recs = async () => {
      const res = await runnerCall('/v1/runner/recommendations', { secret: w.secret });
      expect(res.status).toBe(200);
      return (await res.json() as { recommendations: { ticket_id: string }[] }).recommendations.map((r) => r.ticket_id);
    };
    expect(await recs()).toContain('docs:AUTH');
    const held = await claimItem('vm-a', w.secret, { ticket_id: 'docs:WORK' });
    expect(held.status).toBe(200);
    expect(await endClaim('vm-a', w.secret, held.json.claim_id, {
      end_reason: 'released:blocked', prerequisite: { kind: 'capability', ref: 'authentication' },
    })).toMatchObject({ status: 200 });
    expect(await recs()).toEqual(['docs:LLM']);
    expect(await claimItem('vm-a', w.secret, { ticket_id: 'docs:AUTH' })).toMatchObject({ json: { rule: 4, rule_code: 'missing-capability' } });
    expect(await claimItem('vm-a', w.secret)).toMatchObject({ status: 200, json: { ticket_id: 'docs:LLM' } });
    expect((await beat('vm-a', w.secret, { capabilities: ['agent-venue'] })).status).toBe(200);
    expect(await rows("SELECT capability FROM runner_effective_caps WHERE runner_id = ? AND capability = 'authentication'", w.id)).toEqual([{ capability: 'authentication' }]);
  });

  it('records chain exclusions within the cold claim read budget on a history-populated queue', async () => {
    // workerd's scheduler uses real time; keep fixture alarms out of the request measurement.
    const now = Date.now() + 3_600_000;
    await setClock(now);
    const { git, idle } = await busyBoard();
    git.registry = [course(4, 3, { course: { ...roadmap, legs: { ...roadmap.legs,
      implement: { ...roadmap.legs.implement, no_chain_from: ['fix'] },
      fix: { ...roadmap.legs.fix, renamed_from: 'old-fix' },
    } } })];
    for (let i = 1; i <= 180; i++) git.add(`T-${i}`, { rank: i });
    expect((await git.post()).status).toBe(200);
    // Most legs were run by a different key. Only T-180 has also run under the asking key,
    // in a different session and under the leg's old name.
    const past = await register('vm-a', { session_name: 'previous' });
    await seedHistoricalChainRuns(past.id, 'docs:T-180', 'old-179');
    const claim = await measure(() => claimItem('vm-a', idle.secret));
    expect(claim.value).toMatchObject({ status: 200, json: { ticket_id: 'docs:T-1' } });
    if (HOST === 'cloudflare') expect(claim.read, 'history-populated claim rows_read').toBeLessThanOrEqual(ROWS_READ_BOUND);

    await setClock(now + 14 * 60_000);
    expect((await beat('vm-a', idle.secret)).status).toBe(200);
    await setClock(now + 15 * 60_000);
    await tick();
    const report = await withCore((c) => c.queueHealth.report('docs', c.now(), []));
    expect(report.legs.filter((leg) => leg.codes.length)).toMatchObject([
      { ticket_id: 'docs:T-180', codes: [{ code: 'chain', count: 1 }] },
    ]);
  });

  it('samples a seat-limited queue within the cold claim read budget', async () => {
    // As in the chain regression, keep workerd alarms out of the request measurement.
    const now = Date.now() + 3_600_000;
    await setClock(now);
    const { git, idle } = await busyBoard();
    for (let i = 1; i <= 180; i++) git.add(`T-${i}`, { rank: i, requires: ['authentication'] });
    git.add('SEATED', { requires: ['authentication'] });
    expect((await git.post()).status).toBe(200);
    await seedCapabilityCapacity('authentication', 2);
    const holder = await register('mac');
    expect(await claimItem('mac', holder.secret, { ticket_id: 'docs:SEATED' })).toMatchObject({ status: 200 });

    const claim = await measure(() => claimItem('vm-a', idle.secret));
    expect(claim.value).toMatchObject({ status: 200, json: { ticket_id: 'docs:T-1' } });
    if (HOST === 'cloudflare') expect(claim.read, 'seat-limited claim rows_read').toBeLessThanOrEqual(ROWS_READ_BOUND);

    // The later leg passed at claim time, before T-1 took the last free seat.
    expect(await observedCode('docs:T-180')).toEqual([{ code: null }]);
    const other = await register('test');
    expect(await claimItem('test', other.secret, { ticket_id: 'docs:T-180' }))
      .toMatchObject({ json: { code: 'capacity-full', capability: 'authentication' } });
  });

  it('reads only refused ticket IDs for queue evidence on a successful preferred claim', async () => {
    await setClock(Date.now() + 3_600_000);
    const { git, idle } = await busyBoard();
    git.add('FITS').place('FITS', placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
    expect((await git.post()).status).toBe(200);
    const claim = await measure(() => claimItem('vm-a', idle.secret, { prefer: [
      { ticket_id: 'docs:T-180' }, { ticket_id: 'docs:FITS' }, { ticket_id: 'docs:T-179' },
    ] }));
    expect(claim.value).toMatchObject({ status: 200, json: { ticket_id: 'docs:FITS' } });
    const reads = claim.log.filter((q) => q.sql.includes('FROM observed_queue'));
    expect(reads).toHaveLength(1);
    const [read] = reads;
    expect(read.params.at(-1)).toBe(JSON.stringify(['docs:T-180']));
    const plan = await rows<{ detail: string }>(`EXPLAIN QUERY PLAN ${read.sql}`, ...read.params);
    expect(plan.map((p) => p.detail)).toEqual(expect.arrayContaining([expect.stringMatching(/SEARCH t USING .*\(id=\?\)/)]));
    if (HOST === 'cloudflare') expect(read.cursor.rowsRead).toBeLessThan(30);
    expect(await observedCode('docs:T-180')).toEqual([{ code: 'missing-capability' }]);
    expect(await observedCode('docs:T-179')).toEqual([]);
  });

  it.each([false, true])('samples a floored tenant within budget (ticket reaches the floor: %s)', async (reachesFloor) => {
    const now = Date.now() + 3_600_000;
    await setClock(now);
    const { git, idle } = await busyBoard();
    for (let i = 1; i <= 180; i++) git.add(`T-${i}`, { rank: i });
    expect((await git.post()).status).toBe(200);
    if (reachesFloor) {
      for (let i = 2; i <= 180; i++) git.add(`T-${i}`, { rank: i, repos: ['immediately-run/BATON'] });
      expect((await git.post()).status).toBe(200);
    }
    // An existing floor whose guarantee is no longer held. No alarm or policy write runs
    // between setting up this state and sampling the queue.
    await seedPolicyFloor({ repository_id: 'baton', name: 'floor', guarantees: '["human-gates-hardware"]', remove_by: 'human', added_by: 'test', added_at: now });
    const claim = await measure(() => claimItem('vm-a', idle.secret));
    expect(claim.value).toMatchObject({ status: 200, json: { ticket_id: 'docs:T-1' } });
    if (HOST === 'cloudflare') expect(claim.read, 'floored tenant claim rows_read').toBeLessThanOrEqual(ROWS_READ_BOUND);
    expect(await observedCode('docs:T-180')).toEqual([{ code: reachesFloor ? 'floor-broken' : null }]);
  });

  it('S-BTN-243: the saturated expedite lane keeps the two runs in default rank order', async () => {
    // Keep alarms scheduled by fixture setup in the future too, not just the last one armed.
    await setClock(Date.now() + 3_600_000);
    const { git, idle } = await busyBoard();
    for (let i = 1; i <= 180; i++) git.add(`T-${i}`, { rank: i, expedite: i <= 6 && i % 2 === 0 });
    git.add('HOLD-1', { expedite: true }).add('HOLD-2', { expedite: true });
    expect((await git.post()).status).toBe(200);
    for (const [cred, id] of [['mac', 'HOLD-1'], ['test', 'HOLD-2']] as const) {
      const holder = await register(cred);
      expect(await claimItem(cred, holder.secret, { ticket_id: `docs:${id}` })).toMatchObject({ status: 200 });
    }
    const recommendation = () => runnerCall('/v1/runner/recommendations', { secret: idle.secret });
    const read = await measure(recommendation);
    expect(read.value.status).toBe(200);
    const body = await read.value.json() as { recommendations: { ticket_id: string; flags: string[] }[] };
    expect(body.recommendations.map((r) => r.ticket_id)).toEqual(Array.from({ length: 10 }, (_, i) => `docs:T-${i+1}`));
    expect(body.recommendations[1].flags).toEqual(['expedite-bound']);
    await withCore((c) => { c.claims.reference = true; });
    try { expect(await (await recommendation()).json()).toEqual(body); }
    finally { await withCore((c) => { c.claims.reference = false; }); }
    const claim = await measure(() => claimItem('vm-a', idle.secret));
    expect(claim.value).toMatchObject({ status: 200, json: { ticket_id: 'docs:T-1' } });
    if (HOST === 'cloudflare') {
      expect(read.read, 'full lane recommendation rows_read').toBeLessThanOrEqual(ROWS_READ_BOUND);
      expect(claim.read, 'full lane claim rows_read').toBeLessThanOrEqual(ROWS_READ_BOUND);
    }
  });

  it.each([
    { expedited: 49, blocked: [1], winner: 2 },
    { expedited: 50, blocked: [], winner: 131 },
    { expedited: 50, blocked: [180], winner: 1 },
    { expedited: 50, blocked: [180, 1], winner: 2 },
    { expedited: 50, blocked: [180, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], winner: 11 },
    { expedited: 50, blocked: [180, ...Array.from({ length: 20 }, (_, i) => i + 1)], winner: 21 },
    { expedited: 50, blocked: [180, ...Array.from({ length: 49 }, (_, i) => i + 1)], winner: 50 },
    { expedited: 50, blocked: [180, ...Array.from({ length: 50 }, (_, i) => i + 1)], winner: 51 },
    { expedited: 50, blocked: [180, ...Array.from({ length: 130 }, (_, i) => i + 1)], winner: 131 },
    { expedited: 100, blocked: [130], winner: 81 },
    { expedited: 51, blocked: [131, ...Array.from({ length: 49 }, (_, i) => i + 1)], expires: 130, winner: 50 },
  ])('S-BTN-243: cold full-lane claim matches the 50-result reference ($expedited expedited, chain exclusions $blocked)', async ({ expedited, blocked, winner, expires }) => {
    const now = Date.now() + 3_600_000;
    await setClock(now);
    const { git, idle } = await busyBoard();
    git.registry = [course(4, 3, { course: { ...roadmap, legs: { ...roadmap.legs,
      implement: { ...roadmap.legs.implement, no_chain_from: ['fix'] },
    } } })];
    for (let i = 1; i <= 180; i++) {
      git.add(`T-${i}`, { rank: i, expedite: i > 180 - expedited });
    }
    git.add('HOLD-1', { expedite: true }).add('HOLD-2', { expedite: true });
    expect((await git.post()).status).toBe(200);
    // Chain exclusions, unlike bars, still occupy a slot in the first candidate page.
    if (blocked.length) {
      const past = await register('vm-a', { session_name: 'previous' });
      await seedHistoricalFixRuns(past.id, blocked.map((rank) => `docs:T-${rank}`));
    }
    for (const [cred, id] of [['mac', 'HOLD-1'], ['test', 'HOLD-2']] as const) {
      const holder = await register(cred);
      expect(await claimItem(cred, holder.secret, { ticket_id: `docs:${id}` })).toMatchObject({ status: 200 });
    }
    if (expires) await seedTicketOverride({ ticket_id: `docs:T-${expires}`, hold: 0, retry_after: now + 1, set_by: 'test', set_at: now });
    const expected = `docs:T-${winner}`;
    await withCore((c) => { c.claims.reference = true; });
    try {
      // Reference /next uses the same 50-result selection as a reference automatic claim,
      // without changing the queue or memoizing a successful claim.
      const reference = await runnerCall('/v1/runner/next', { secret: idle.secret });
      expect(reference.status).toBe(200);
      expect(await reference.json()).toMatchObject({ ticket_id: expected });
    } finally { await withCore((c) => { c.claims.reference = false; }); }

    let advanceCount = 0;
    const restore = expires ? await withCore((c) => {
      const { candidates } = c.claims;
      const originalClock = c.now;
      c.claims.candidates = (...args) => {
        const page = candidates.call(c.claims, ...args);
        if (args[1] === 0 && advanceCount++ === 0) {
          expect(page).toHaveLength(50);
          expect(page.at(-1)?.id).toBe('docs:T-180');
          // T-130 is now ready, but sorts before the tail of the page already read.
          c.now = () => now + 1;
        }
        return page;
      };
      return () => { c.claims.candidates = candidates; c.now = originalClock; };
    }) : undefined;
    const claim = await (async () => {
      try { return await measure(() => claimItem('vm-a', idle.secret)); }
      finally { if (restore) await withCore(restore); }
    })();
    if (expires) expect(advanceCount).toBe(1);
    expect(claim.value).toMatchObject({ status: 200, json: { ticket_id: expected } });
    if (HOST === 'cloudflare' && (expedited === 50 || expires)) {
      // Allow the fixed receipt probes for the decision, evidence sample and write boundary.
      expect(claim.read, '50-expedited cold claim rows_read').toBeLessThanOrEqual(ROWS_READ_BOUND + 3);
    }
  });

  it('S-BTN-57: stops paging saturated runs in all-mode, even when the full lane merges two runs', async () => {
    const git = new Git().add('HOLD-1', { expedite: true }).add('HOLD-2', { expedite: true });
    for (let i = 1; i <= 650; i++) {
      git.add(`E-${i}`, { expedite: true, rank: 2 * i - 1 });
      git.add(`N-${i}`, { rank: 2 * i });
    }
    expect((await git.post()).status).toBe(200);
    await cutover();
    const runner = await register();
    for (const [cred, id] of [['vm-b', 'HOLD-1'], ['mac', 'HOLD-2']] as const) {
      const holder = await register(cred);
      expect(await claimItem(cred, holder.secret, { ticket_id: `docs:${id}` })).toMatchObject({ status: 200 });
    }
    const { value, log } = await measure(() => runnerCall('/v1/runner/recommendations?all=1', { secret: runner.secret }));
    expect(value.status).toBe(200);
    const body = await value.json() as { recommendations: { ticket_id: string }[]; truncated: boolean };
    expect(body.truncated).toBe(true);
    expect(body.recommendations.map((r) => r.ticket_id)).toEqual(Array.from({ length: 250 }, (_, i) => [`docs:E-${i + 1}`, `docs:N-${i + 1}`]).flat());
    // At most eleven pages per run to establish the first 501 passing entries.
    expect(log.filter((e) => e.sql.includes('FROM ready_tickets q INDEXED BY')).length).toBeLessThanOrEqual(22);
  });

  it('keeps an idle answer across busy activities and identical snapshots, and measures cold and warm reads', async () => {
    const { git, idle, busy, held } = await busyBoard();
    const idleReader = await register('mac');
    await runnerCall('/v1/runner/state', { cred: 'mac', secret: idleReader.secret });
    await git.refresh();
    await git.refresh();
    const rec = await measure(() => runnerCall('/v1/runner/recommendations', { cred: 'mac', secret: idleReader.secret }));
    expect(rec.value.status).toBe(200);
    expect(await rec.value.json()).toEqual({ recommendations: [] });
    const cold = await measure(() => claimItem('vm-a', idle.secret));
    expect(cold.value.json.code).toBe('no-eligible-ticket');
    const v = await version();
    await setClock(T0 + 120_000);
    expect((await runnerCall('/v1/runner/activities', { cred: 'vm-b', secret: busy.secret, body: { activities: [
      { id: 'working', claim_id: held.claim_id, kind: 'push', source: 'skill', started_at: T0, ended_at: T0 + 1000, outcome: 'succeeded', detail: { branch: 'work' } },
    ] } })).status).toBe(200);
    expect(await version()).toBe(v);
    const sync = await measure(() => git.refresh());
    expect(sync.value.status).toBe(200);
    expect(await version()).toBe(v);
    const warm = await measure(() => claimItem('vm-a', idle.secret));
    expect(warm.value.json.code).toBe('no-eligible-ticket');
    expect(warm.log.some((e) => e.sql.includes('FROM ready_tickets'))).toBe(false);
    const indexed = cold.log.find((e) => e.sql.includes('FROM ready_tickets q'))!;
    expect(indexed).toBeDefined();
    const plan = await rows<{ detail: string }>(`EXPLAIN QUERY PLAN ${indexed.sql}`, ...indexed.params);
    expect(plan.some((p) => p.detail.includes('COVERING INDEX ready_tickets_order'))).toBe(true);
    expect(plan.some((p) => p.detail.includes('TEMP B-TREE'))).toBe(false);
    if (HOST === 'cloudflare') {
      // Includes the observation response's mandatory 181 ticket versions, not just board POST.
      expect(rec.read, 'no-match recommendation rows_read').toBeLessThanOrEqual(ROWS_READ_BOUND);
      // Cold refusals now explain the whole visible ready set (181 legs), not just the indexed
      // candidates. The warm budget still guards against re-reading any of that set per beat.
      expect(cold.read).toBeLessThan(2900);
      expect(indexed.cursor.rowsRead, 'candidate query rows_read').toBeLessThanOrEqual(200);
      expect(warm.read).toBeLessThan(60);
      expect(sync.read).toBeLessThan(350);
      // R-BTN-102 adds one audit event (and its indexes) even for an identical post.
      const audit = sync.log.filter((e) => e.params[1] === 'snapshot-accepted' && e.params[2] === 'sync');
      expect(audit).toHaveLength(1);
      expect(sync.written - (audit[0].cursor.rowsWritten ?? 0)).toBeLessThan(20);
      expect(sync.log.some((e) => e.sql.includes('FROM tickets t LEFT JOIN ticket_stations'))).toBe(false);
    }
    // A declaration change is relevant even when the board has not moved.
    expect((await beat('vm-a', idle.secret, { tags: ['new-tag'] })).status).toBe(200);
    expect(await version()).toBeGreaterThan(v);
    await sameProjection();
    await clearTicketRequirements('docs:T-180');
    const accepted = await measure(() => claimItem('vm-a', idle.secret));
    expect(accepted.value.json.ticket_id).toBe('docs:T-180');
    if (HOST === 'cloudflare') {
      expect(accepted.read).toBeLessThan(800);
      expect(accepted.written).toBeLessThan(150);
    }
    await sameProjection();
  });

  it('invalidates idle answers when an identical observation crosses the last end', async () => {
    const git = new Git().add('A');
    await git.post(); await cutover();
    const w = await register('vm-a');
    await runnerCall('/v1/runner/state', { cred: 'vm-a', secret: w.secret });
    const h = (await rows<{ n: number }>("SELECT last_handed_out + 1 AS n FROM board_head WHERE repository_id='docs'"))[0];
    await seedClaim({
      ticket_id: 'docs:A', runner_id: w.id, request_id: 'previous', nonce: 'n', snapshot_sha: git.head,
      claimed_at: T0, status: 'completed', end_reason: 'suspended:reviewed', ended_at: T0, confirmed_at: T0,
      ended_at_sha: git.head, end_observation: h.n,
    });
    await git.refresh(); // observation equals the end: not fresh enough yet
    expect((await claimItem('vm-a', w.secret)).json.code).toBe('no-eligible-ticket');
    const v = await version();
    const fresh = await measure(() => git.refresh());
    expect(fresh.value.status).toBe(200);
    expect(fresh.log.some((e) => e.sql.includes('FROM tickets t LEFT JOIN ticket_stations'))).toBe(false);
    expect(await version()).toBeGreaterThan(v);
    expect((await claimItem('vm-a', w.secret)).json.ticket_id).toBe('docs:A');
    await sameProjection();
  });

  it('maintains candidates transactionally and does not retain a rolled-back version', async () => {
    const git = new Git().add('A').add('B', { rank: 3 });
    await git.post(); await cutover();
    await sameProjection();
    const before = await version();
    await withCore((c) => {
      expect(() => c.store.transaction(() => {
        setTicketRankIn(c.store, 'docs:B', -100);
        seedTicketOverrideIn(c.store, { ticket_id: 'docs:A', hold: 1, set_by: 'test', set_at: 0 });
        throw new Error('rollback');
      })).toThrow('rollback');
    });
    expect(await version()).toBe(before);
    await sameProjection();
    await seedTicketOverride({ ticket_id: 'docs:A', hold: 1, set_by: 'test', set_at: 0 });
    await sameProjection();
    expect(await rows("SELECT ticket_id FROM ready_tickets WHERE ticket_id='docs:A'")).toEqual([]);
    await rows("UPDATE ticket_overrides SET hold=0, retry_after=? WHERE ticket_id='docs:A'", T0+1000);
    await sameProjection();
    const w = await register('vm-a');
    const recs = async (reference: boolean) => {
      await withCore((c) => { c.claims.reference = reference; });
      return (await (await runnerCall('/v1/runner/recommendations', { secret: w.secret })).json()) as Record<string, unknown>;
    };
    expect(await recs(false)).toEqual(await recs(true));
    await setClock(T0+1001);
    expect(await recs(false)).toEqual(await recs(true));
    await withCore((c) => { c.claims.reference = false; });
    const claim = await measure(() => claimItem('vm-a', w.secret, { ticket_id: 'docs:A' }));
    expect(claim.value.status).toBe(200);
    if (HOST === 'cloudflare') { expect(claim.read).toBeLessThan(500); expect(claim.written).toBeLessThan(150); }
    await sameProjection();
  });

  it('does not confuse a same-head tracker edit with an unchanged snapshot', async () => {
    const git = new Git().add('A', { requires: ['human-operator'] });
    await git.post(); await cutover();
    await git.refresh(); await git.refresh();
    const w = await register('vm-a');
    expect((await claimItem('vm-a', w.secret)).json.code).toBe('no-eligible-ticket');
    // Changing the submitted placement at the same head must take the full validation path.
    git.stations.A = { ...(git.stations.A as Record<string, unknown>), next: [{ leg: 'implement', state: 'waiting', waiting_on: 'findings' }] };
    const changed = await measure(() => git.refresh());
    expect(changed.value.status).toBe(200);
    expect(changed.log.some((e) => e.sql.includes('FROM tickets t LEFT JOIN ticket_stations'))).toBe(true);
    await sameProjection();
    expect(await rows("SELECT ticket_id FROM ready_tickets WHERE ticket_id='docs:A'")).toEqual([]);
    git.add('NEW', { version: 'tracker-v2' });
    expect((await git.refresh()).status).toBe(200);
    expect(await rows("SELECT version FROM tickets WHERE id='docs:NEW'")).toEqual([{ version: 'tracker-v2' }]);
    await sameProjection();
  });

  it('B-678 / S-BTN-243: the sync record reads each ticket\'s own runs, never every run of a leg', async () => {
    const git = new Git().add('F').place('F', placed('fixed', [
      ['implement', 'pr-open'], ['run-tests', 'pr-open'], ['review', 'reviewed'], ['fix', 'fixed'],
    ], [['run-tests', 'ready']]));
    expect((await git.post()).status).toBe(200);
    const sync = await measure(() => syncCall('/v1/sync/observation', {}));
    expect(sync.value.status).toBe(200);
    const reads = sync.log.filter((q) => /JOIN claim_legs/.test(q.sql) && /'review-question'|fixed AS/.test(q.sql));
    expect(reads).toHaveLength(3); // the questions, the answers and the legs
    for (const q of reads) {
      const plan = await rows<{ detail: string }>(`EXPLAIN QUERY PLAN ${q.sql}`, ...q.params);
      expect(plan.map((p) => p.detail).filter((d) => /\(leg=\?/.test(d))).toEqual([]);
    }
  });

  it('S-BTN-309: keeps the current fix evidence without searching all course finishes for each ticket', async () => {
    await setClock(Date.now() + 3_600_000);
    const fixed = placed('fixed', [['implement', 'pr-open'], ['review', 'reviewed'], ['fix', 'fixed']], [['review', 'ready']]);
    const git = new Git().add('NEXT');
    for (let i = 1; i <= 12; i++) git.add('F-' + i);
    expect((await git.post()).status).toBe(200);
    await cutover();
    const runner = await register('vm-a');
    // Only the last test before the last review and the suffix from there
    // survive turnover. Interleave tickets so no ticket can borrow an anchor.
    const ids = [];
    for (let i = 1; i <= 12; i++) {
      await seedPosition('docs:F-' + i, fixed);
      ids.push(await seedClaim({ ticket_id: 'docs:F-' + i, runner_id: runner.id, request_id: 'past-' + i,
        nonce: 'past-' + i, snapshot_sha: '', claimed_at: T0, status: 'released', ended_at: T0 + 5 }));
    }
    for (const [seq, leg] of ['run-tests', 'run-tests', 'review', 'merge', 'fix'].entries()) {
      for (let i = 1; i <= ids.length; i++) {
        await seedClaimLeg({ claim_id: ids[i - 1], seq: seq + 1, leg, from_station: 'reviewed', to_station: 'fixed',
          started_at: T0 + seq, started_observation: 0, finished_at: T0 + seq + 1, evidence: i + '-' + leg + '-' + seq });
      }
    }
    const other = await seedClaim({ ticket_id: 'docs:NEXT', runner_id: runner.id, request_id: 'later',
      nonce: 'later', snapshot_sha: '', claimed_at: T0 + 6, status: 'released', ended_at: T0 + 7 });
    await seedSyncJournal('legs', other, 'docs:NEXT', T0 + 7, 2000);
    const result = await measure(() => withCore(c => c.claims.syncRecord('docs')));
    expect(result.value.legs).toHaveLength(2000 + 12 * 4);
    for (let i = 1; i <= 12; i++) {
      expect(result.value.legs.filter(l => l.ticket === 'F-' + i).map(l => l.evidence)).toEqual([
        i + '-fix-4', i + '-merge-3', i + '-review-2', i + '-run-tests-1',
      ]);
    }
    if (HOST === 'cloudflare') expect(result.read).toBeLessThan(60000);
  });

  it('isolates a session read’s ETag from activities, and reads latest pointers without history scans', async () => {
    const admin = await makeKey('ssh-ed25519', 'read-admin');
    await setAdminKeys(admin);
    const git = new Git();
    for (let i = 0; i < 30; i++) git.add(`A-${String(i).padStart(2, '0')}`);
    await git.post(); await cutover();
    const w = await register('vm-a');
    const cookie = await adminSession(admin);
    // V1's paged lists are retired with the rest of `/v1/ui/*`'s reads (B-203): a session reads
    // the entity reads, whose cursors are S-BTN-253's.
    const path = '/v1/repositories/docs/tickets';
    const first = await sessionCall(cookie, path);
    expect(((await first.json()) as { tickets: unknown[] }).tickets).toHaveLength(30);
    const tag = first.headers.get('ETag')!;
    await seedMessage({ kind: 'status_report', from_runner_id: w.id, to_runner_id: w.id, sent_at: T0, status: 'pending', payload_json: '{}' });
    expect((await sessionCall(cookie, path, { headers: { 'If-None-Match': tag } })).status).toBe(304);
    expect((await call(path, { headers: { 'If-None-Match': tag } })).status).toBe(401);
    await rows(`WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM k WHERE i<3000)
      INSERT INTO messages(kind, from_runner_id, to_runner_id, sent_at, status, payload_json) SELECT 'status_report', ?, ?, ?, 'pending', '{"text":"last"}' FROM k`, w.id, w.id, T0);
    await rows(`WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM k WHERE i<3000)
      INSERT INTO pending_transcripts(runner_id, repo, path, role, first_seen_at)
      SELECT ?, 'immediately-run/claude-sessions', 'log-' || i, 'session', ? + i FROM k`, w.id, T0);
    const read = await measure(() => sessionCall(cookie, '/v1/repositories/docs/runners'));
    expect(read.value.status).toBe(200);
    const body = await read.value.json() as { runners: { transcript_url: string; last_report: { payload: unknown } }[] };
    expect(body.runners).toHaveLength(1);
    expect(body.runners[0].transcript_url).toContain('log-3000');
    expect(body.runners[0].last_report.payload).toEqual({ text: 'last' });
    for (const entry of read.log.filter((e) => e.sql.includes('FROM pending_transcripts') || e.sql.includes('FROM messages'))) {
      const plan = await rows<{ detail: string }>(`EXPLAIN QUERY PLAN ${entry.sql}`, ...entry.params);
      expect(plan.some((p) => /pending_transcripts_latest|messages_reports/.test(p.detail))).toBe(true);
    }
    if (HOST === 'cloudflare') { expect(read.read).toBeLessThan(100); expect(read.written).toBeLessThan(5); }
  });
});
