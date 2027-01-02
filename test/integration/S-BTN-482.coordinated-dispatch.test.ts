import { expect, it } from 'vitest';
import { cutover, Git, hbBody, keyCall, register, rows, runnerCall, seedRunnerGrant, setAdminKeys, setClock, sha256, signedCall, SSH_KEYS, syncToken, withCore } from '../helpers';
import { makeKey } from '../lib/sshKeys';
import { occupancyView } from '../../src/core/runnerOccupancy';
import { releaseSeededClaim, seedOccupancyWeight } from '../lib/runnerOccupancyFixture';
import { dispatchWitness, type DispatchOffer } from '../../src/core/dispatchChoice';

const T = Date.parse('2026-12-15T12:00:00Z');
const signer = 'vm-ed';
const key = SSH_KEYS[signer].fingerprint;
const courses = (arenas: string[]) => arenas.map(repository => ({ repository, course: 'roadmap-pr', version: 3 }));

async function action(name: string, body: Record<string, unknown>, secret?: string, who = signer) {
  const { res } = await signedCall(who, `/v1/runner/dispatch/${name}`, { body: { version: 1, ...body }, secret });
  return { status: res.status, data: await res.json() as { generation: string; winner: { runner: number; arena: string; ticket: string };
    result: { claim_id: number }; claim?: object; until: number; advice: string; considered: { status: string }[] } };
}
async function worker(name: string, arenas: string[], concurrency = 1) {
  const secret = `fixture-secret-${name}`;
  const body = hbBody('vm-a', { hostname: signer, session_name: name, courses: courses(arenas), concurrency, secret_hash: await sha256(secret) });
  const { res } = await signedCall(signer, '/v1/runner/heartbeat', { body });
  const data = await res.json() as { incarnation: number; runner_id: number };
  expect(res.status, JSON.stringify(data)).toBe(200);
  return { secret, runner: data.runner_id, incarnation: data.incarnation, arenas: arenas.map(arena => ({ arena, binding: `${name}-${arena}` })) };
}
type Worker = Awaited<ReturnType<typeof worker>>;
const scope = (room: number, ...workers: Worker[]) => ({ room, members: workers.map(({ runner, incarnation, arenas }) => ({ runner, incarnation, arenas })) });

async function fixture(ceiling: number, tickets = 12, opsWeight = 100, docsWeight = 100) {
  await setClock(T);
  const admin = await makeKey('ssh-ed25519', 'dispatch-admin');
  await setAdminKeys(admin);
  await rows(`UPDATE credentials SET created_by = 'admin:fixture' WHERE id = ?`, key);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'ops', github: 'immediately-run/ops', default_branch: 'main',
    sync_workflow: '.github/workflows/baton-sync.yml', owner_keys: [(await makeKey('ssh-ed25519', 'dispatch-owner')).publicKey] })).status).toBe(200);
  const ops = new Git(await syncToken({ repository: 'immediately-run/ops', job_workflow_ref: 'immediately-run/ops/.github/workflows/baton-sync.yml@refs/heads/main' }));
  const docs = new Git();
  for (const [arena, git] of [['docs', docs], ['ops', ops]] as const) {
    for (let i = 0; i < tickets; i++) git.add(`T${String(i).padStart(3, '0')}`);
    const posted = await git.post();
    expect(posted.status, `${arena}: ${JSON.stringify(posted)}`).toBe(200);
    await cutover(1, arena);
    await seedRunnerGrant({ credential_id: key, repository_id: arena, capabilities: '["agent-venue"]', max_claims: ceiling, granted_by: 'fixture', granted_at: T });
  }
  await withCore(c => { seedOccupancyWeight(c, 'docs', docsWeight); seedOccupancyWeight(c, 'ops', opsWeight); });
  const params = { generation: null, operation_id: crypto.randomUUID(), enabled: true };
  const opened = await action('open', params);
  expect(opened.status, JSON.stringify(opened.data)).toBe(200);
  expect((await action('open', params)).data).toEqual(opened.data);
  return { generation: opened.data.generation as string, docs, ops };
}

function controller(generation: string) {
  let round = 1;
  const compare = (s: ReturnType<typeof scope>) => action('advise', { generation, round, scope: s });
  const ack = async () => {
    expect((await action('ack', { generation, result_generation: generation, round })).status).toBe(200);
    round++;
  };
  const refill = async (room: number, ...workers: Worker[]) => {
    const s = scope(room, ...workers);
    const advise = await compare(s);
    expect(advise.status, JSON.stringify(advise.data)).toBe(200);
    const { winner, until, advice } = advise.data;
    expect(winner, JSON.stringify(advise.data)).not.toBeNull();
    const result = await action('commit', { generation, round, scope: s, request_id: crypto.randomUUID(), start_before: until, advice }, workers.find(w => w.runner === winner.runner)!.secret);
    expect(result.data).toMatchObject({ result: { outcome: 'committed' }, claim: { ticket_id: winner.ticket } });
    await ack();
    return { ...winner, claim: result.data.result.claim_id as number, considered: advise.data.considered };
  };
  return { compare, refill, ack };
}

it('S-BTN-482: four openings compare duplicate sessions as one weighted arena', async () => {
  const { generation } = await fixture(4);
  const a = await worker('a', ['docs'], 4), b = await worker('b', ['ops'], 4), copy = await worker('copy', ['docs'], 4);
  const d = controller(generation);
  const granted = [];
  for (let i = 4; i > 0; i--) granted.push(await d.refill(i, copy, a, b));
  expect(granted.map(w => w.arena)).toEqual(['docs', 'ops', 'docs', 'ops']);
  expect((await d.compare(scope(1, a, b, copy))).data.winner).toBeNull();
  expect(await rows('SELECT position FROM soak_claim_order')).toEqual([]);
  expect(await rows(`SELECT advice_json->>'method' AS method FROM claims`)).toEqual(Array(4).fill({ method: 'coordinated' }));
});

it.each([1, 2])('S-BTN-482: one place meets %i:1 occupied-time share despite unequal lengths', async weight => {
  const { generation } = await fixture(1, 12, 100, weight * 100);
  const a = await worker('a', ['docs']), b = await worker('b', ['ops']);
  const d = controller(generation);
  let at = T;
  const time: Record<string, number> = { docs: 0, ops: 0 };
  for (let i = 0; i < 12; i++) {
    const w = await d.refill(1, b, a);
    const dt = w.arena === 'docs' ? 12_000 : 3_000;
    time[w.arena] += dt;
    at += dt;
    await setClock(at);
    await withCore(c => releaseSeededClaim(c, w.claim));
  }
  expect(Math.abs(time.docs - weight * time.ops)).toBeLessThanOrEqual(12_000);
  expect(time.ops).toBeGreaterThan(0);
  const hours = await withCore(c => occupancyView(c.store, key, at).hours);
  expect(hours.map(h => [h.arena, h.actual])).toEqual(Object.entries(time));
});

it.each([false, true])('S-BTN-482: a flexible runner takes about half B at 3:1 after staggered cleanup (reversed ids=%s)', async reversal => {
  const { generation } = await fixture(2, 20, 100, 300);
  const yFirst = reversal ? await worker('y', ['docs']) : null;
  const x = await worker('x', ['docs', 'ops']);
  const y = yFirst ?? await worker('y', ['docs']);
  const d = controller(generation);
  let at = T;
  let yw = await d.refill(2, x, y);
  expect(yw.runner).toBe(y.runner);
  let b = 0;
  for (let i = 0; i < 8; i++) {
    await setClock(at + 1_000);
    const xw = await d.refill(1, x, y);
    if (xw.arena === 'ops') b++;
    expect(xw.runner).toBe(x.runner);
    at += 100_000;
    await setClock(at);
    await withCore(c => { releaseSeededClaim(c, yw.claim); releaseSeededClaim(c, xw.claim); });
    yw = await d.refill(1, y); // X is cleaning up; no witness about X is manufactured.
  }
  expect(b).toBeGreaterThanOrEqual(3);
  expect(b).toBeLessThanOrEqual(5);
});

it('S-BTN-482: wrong runner, cross-key roster, raced commit, lost reply and takeover', async () => {
  const { generation } = await fixture(1);
  const a = await worker('a', ['docs']), b = await worker('b', ['ops']);
  const stranger = await register('vm-b');
  const s = scope(1, a, b);
  const round = 1;
  expect((await runnerCall('/v1/runner/dispatch/status', { cred: 'vm-b', body: { version: 1, generation: null } })).status).toBe(403);
  const foreign = { ...s, members: [...s.members, { ...s.members[0], runner: stranger.id }] };
  const wrong = await action('advise', { generation, round, scope: foreign });
  expect(wrong).toMatchObject({ status: 403, data: { message: 'dispatch identity or scope unavailable' } });
  expect((await action('status', { generation }, undefined, 'vm-p256')).data.result).toBeNull();
  const { data: advised } = await action('advise', { generation, round, scope: s });
  expect(advised.considered.map((m: { status: string }) => m.status)).toEqual(['eligible', 'eligible']);
  const commit = { generation, round, scope: s, advice: advised.advice, start_before: advised.until, request_id: crypto.randomUUID() };
  expect((await action('commit', commit, b.secret)).status).toBe(403);
  expect((await action('commit', { ...commit, scope: scope(1, a) }, a.secret)).status).toBe(400);
  const race = await Promise.all([action('commit', commit, a.secret), action('commit', commit, a.secret)]);
  expect(race[0].data.result).toEqual(race[1].data.result);
  expect(race.filter(r => r.data.claim)).toHaveLength(1);
  expect(await rows('SELECT id FROM claims')).toEqual([{ id: race[0].data.result.claim_id }]);
  expect(await rows('SELECT claim FROM occupancy_samples')).toHaveLength(1);
  const takeover = await action('open', { generation, enabled: true, operation_id: crypto.randomUUID() });
  expect(takeover.data.result).toMatchObject({ generation, round, outcome: 'committed' });
  expect((await action('commit', commit, a.secret)).status).toBe(409);
  expect((await action('status', { generation: takeover.data.generation })).data.result).toEqual(takeover.data.result);
  expect((await action('ack', { generation: takeover.data.generation, result_generation: generation, round })).status).toBe(200);
  expect((await action('status', { generation: takeover.data.generation })).data.result).toBeNull();
});

it('S-BTN-482: stale hold closes without attempt, then close confirms each filtered empty member', async () => {
  const { generation } = await fixture(1);
  const a = await worker('a', ['docs']), b = await worker('b', ['ops']);
  const cv = controller(generation);
  const both = scope(1, a, b);
  const { data: d } = await cv.compare(both);
  await rows(`INSERT INTO ticket_overrides (ticket_id, hold, set_by, set_at) VALUES (?, 1, 'fixture', ?)`, d.winner.ticket, T);
  expect((await action('commit', { generation, round: 1, scope: both, advice: d.advice, start_before: d.until, request_id: crypto.randomUUID() }, a.secret)).data)
    .toMatchObject({ result: { outcome: 'stale' } });
  expect(await rows('SELECT id FROM claims')).toEqual([]);
  await cv.ack();
  const filtered = { ...both, members: both.members.map(m => ({ ...m, arenas: m.arenas.map(x => ({ ...x, legs: ['merge'] })) })) };
  const { data: empty } = await cv.compare(filtered);
  expect(empty.considered.map((m: { status: string }) => m.status)).toEqual(['empty', 'empty']);
  expect((await action('close', { generation, round: 2, scope: filtered, advice: empty.advice })).data).toMatchObject({ result: { outcome: 'empty' } });
  await cv.ack();
  const direct = await action('commit', { generation, round: 3, scope: scope(1, b), start_before: T + 30_000, request_id: crypto.randomUUID() }, b.secret);
  expect(direct.data).toMatchObject({ result: { outcome: 'committed' }, claim: { ticket_id: 'ops:T000' } });
});

it('S-BTN-482: 32 runners compare the same 32 distinct tickets, and a 33rd passes the truncation boundary', async () => {
  const { generation } = await fixture(32, 34);
  const cohort: Worker[] = [];
  for (let i = 0; i < 32; i++) cohort.push(await worker(`cohort-${i}`, ['docs']));
  const res = await controller(generation).compare(scope(32, ...cohort));
  expect(res.data).toMatchObject({ winner: { runner: cohort[0].runner, ticket: 'docs:T000' }, estimated: true, considered: expect.any(Array) });
  expect(res.data.considered).toHaveLength(32);
  expect((await controller(generation).compare(scope(32, ...cohort, { ...cohort[0], runner: 1000 }))).status).toBe(400);
});

it.each(['revoked', 'rekeyed', 'another claim', 'timed block'])('S-BTN-482: %s between advice and admission closes the round stale', async change => {
  const { generation } = await fixture(2, 1);
  const a = await worker('a', ['docs']), b = await worker('b', ['ops']);
  if (change === 'timed block') await rows(`INSERT INTO ticket_overrides (ticket_id, retry_after, set_by, set_at)
    VALUES ('docs:T000', ?, 'fixture', ?)`, T + 1_000, T);
  const s = scope(2, a, b);
  const { data: d } = await controller(generation).compare(s);
  const selected = change === 'timed block' ? b : a;
  expect(d.winner.runner).toBe(selected.runner);
  if (change === 'revoked') await rows(`UPDATE runner_grants SET revoked_at = ? WHERE credential_id = ? AND repository_id = 'docs'`, T, key);
  else if (change === 'rekeyed') await rows('UPDATE runners SET incarnation = incarnation + 1 WHERE id = ?', a.runner);
  else if (change === 'another claim') {
    const outsider = await register('vm-b');
    expect((await runnerCall('/v1/runner/claim', { cred: 'vm-b', secret: outsider.secret, body: { ticket_id: 'docs:T000', request_id: 'ordinary-fixture' } })).status).toBe(200);
  } else {
    await setClock(T + 1_000);
    expect((await controller(generation).compare(s)).data.winner.arena).toBe('docs');
  }
  const result = await action('commit', { generation, round: 1, scope: s, request_id: crypto.randomUUID(), advice: d.advice, start_before: d.until }, selected.secret);
  expect(result.data).toMatchObject({ result: { outcome: 'stale' } });
  expect(await rows('SELECT claim FROM occupancy_samples')).toEqual([]);
  expect(await rows(`SELECT id FROM claims WHERE request_id LIKE 'dispatch:%'`)).toEqual([]);
});

it('S-BTN-482: effective expedite outranks weight, a full lane demotes it, and mixed grants stop only coordination', async () => {
  const { generation } = await fixture(4, 8, 0);
  const a = await worker('a', ['docs'], 3), b = await worker('b', ['ops'], 3);
  await rows(`UPDATE tickets SET expedite = 1 WHERE id BETWEEN 'ops:T000' AND 'ops:T003'`);
  const d = controller(generation);
  expect((await d.refill(4, a, b)).arena).toBe('ops');
  expect((await d.refill(3, a, b)).arena).toBe('ops');
  expect((await d.compare(scope(2, a, b))).data.winner.arena).toBe('docs');
  await rows(`UPDATE runner_grants SET max_claims = 3 WHERE credential_id = ? AND repository_id = 'ops'`, key);
  expect((await d.compare(scope(2, a, b))).data).toMatchObject({ winner: null, diagnostic: 'mixed-ceilings' });
  const ordinary = await signedCall(signer, '/v1/runner/claim', { secret: a.secret, body: { ticket_id: 'docs:T000', request_id: 'ordinary-after-mismatch' } });
  expect(ordinary.res.status).toBe(200);
  const future = await action('status', { generation, version: 2 });
  expect(future).toMatchObject({ status: 400, data: { message: 'unsupported dispatch protocol version' } });
});

it('S-BTN-482: an empty cached prefix expires at the existing retry gate', async () => {
  const { generation } = await fixture(1, 1);
  const a = await worker('a', ['docs']);
  await rows(`INSERT INTO ticket_overrides (ticket_id, retry_after, set_by, set_at) VALUES ('docs:T000', ?, 'fixture', ?)`, T + 1_000, T);
  const d = controller(generation), request = scope(1, a);
  const prefixStatements = async () => {
    let queries = 0;
    const original = await withCore(c => {
      const original = c.store.exec;
      c.store.exec = ((sql: string, ...args: unknown[]) => {
        if (sql.includes('FROM ready_tickets q')) queries++;
        return original.call(c.store, sql, ...args);
      }) as typeof original;
      return original;
    });
    try { return { result: (await d.compare(request)).data, queries }; }
    finally { await withCore(c => { c.store.exec = original; }); }
  };
  expect(await prefixStatements()).toMatchObject({ result: { winner: null }, queries: 1 });
  expect(await prefixStatements()).toMatchObject({ result: { winner: null }, queries: 0 });
  await setClock(T + 1_000);
  expect(await prefixStatements()).toMatchObject({ result: { winner: { ticket: 'docs:T000' } }, queries: 1 });
});

it('S-BTN-482: bounded rematching agrees with an independent subset enumeration', () => {
  const room = new Map([[1, 2], [2, 1], [3, 1]]);
  const edge = (runner: number, t: number): DispatchOffer => ({ runner, arena: 'docs', ticket: `T${t}`, leg: 'implement', course: 'course',
    urgency: 0, place: t, toEnd: 1, ready: 0, limits: [] });
  for (let mask = 0; mask < 512; mask++) {
    const offers = Array.from({ length: 9 }, (_, i) => edge(Math.floor(i / 3) + 1, i % 3)).filter((_, i) => mask & (1 << i));
    let best = 0;
    for (let take = 0; take < 1 << offers.length; take++) {
      const subset = offers.filter((_, i) => take & (1 << i));
      if (new Set(subset.map(o => o.ticket)).size !== subset.length) continue;
      if ([...room].some(([r, n]) => subset.filter(o => o.runner === r).length > n)) continue;
      best = Math.max(best, subset.length);
    }
    expect(dispatchWitness(offers, room, 4).pairs).toHaveLength(best);
  }
  const constrained = [edge(1, 0), edge(1, 1), edge(2, 2)];
  constrained.slice(0, 2).forEach(o => { o.limits = [['seat', 1]]; });
  expect(dispatchWitness(constrained, room, 4)).toMatchObject({ estimated: true, pairs: [constrained[0], constrained[2]] });
});
