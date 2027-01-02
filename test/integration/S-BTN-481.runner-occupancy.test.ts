import { expect, it } from 'vitest';
import fc from 'fast-check';
import { HOST, restartForTenantAlarm } from '#host';
import { occupiedRates, PLACE_UNITS, type Opportunity, type Place } from '../../src/core/occupancyFlow';
import { observeOccupancy, occupancyTicketRef, occupancyView, pruneOccupancy, seedOccupancy } from '../../src/core/runnerOccupancy';
import { purgeRetiredRepository } from '../../src/core/repositoryPurge';
import { importLegacyClaim } from '../../src/core/cutover';
import { advance, claimItem, clearRepositoryDispatch, cutover, endClaim, Git, placed, register, rows, setClock, tick, withCore } from '../helpers';
import { clearOccupancyForUpgrade, releaseSeededClaim, retireOccupancyArena, revokeOccupancyGrant, runnerKey, seedAdoptedHolder, seedClaimDeadline,
  seedOccupancyArena, seedOccupancyGrant, seedOccupancyRunnerMove, seedOccupancyWeight, seedOccupiedClaim, seedPriorOccupancyEpoch,
  seedRunnerLeaseEnd } from '../lib/runnerOccupancyFixture';
import { wipeForImport } from '../lib/ownerStateFixture';

const T = Date.parse('2026-12-15T12:00:00Z');
const H = 3_600_000;
const U = PLACE_UNITS;
const arenas = ['docs', 'ops', 'lab'];

function sum(view: ReturnType<typeof occupancyView>, arena: string, field: 'actual' | 'outside' | 'target' | 'unmeasured') {
  return view.hours.filter(h => h.arena === arena).reduce((n, r) => n + r[field], 0);
}

function sample(runner: number, opts = arenas, cap = 1): Opportunity {
  return { runners: [{ id: runner, capacity: cap }], limits: Object.fromEntries(opts.map(a => [a, cap])),
    offers: opts.flatMap(arena => Array.from({ length: cap }, (_, i) => ({ runner, arena, ticket: occupancyTicketRef(`${arena}:available-${i}`) }))) };
}

// Exhaustive subset rank oracle for tiny traces where all places can reach
// one runner. The distinct-ticket constraint bounds each arena independently;
// sum of those bounds is clipped by the number of unpinned openings.
function reference(places: Place[], weights: number[]) {
  const pinned = arenas.map(a => places.filter(p => p.arena === a && !p.sample).length);
  const coordinated = places.filter(p => p.sample);
  const upper = arenas.map(a => {
    const observed = coordinated.flatMap(p => p.sample!.offers.filter(o => o.arena === a).map(o => o.ticket));
    const actual = coordinated.filter(p => p.arena === a).map(p => p.ticket);
    const limit = Math.max(0, ...coordinated.map(p => p.sample!.limits[a] ?? 0), places.filter(p => p.arena === a).length);
    return Math.max(0, Math.min(new Set([...observed, ...actual]).size, limit - pinned[arenas.indexOf(a)]));
  });
  let remaining = coordinated.length;
  const quotients = pinned.map(n => [n, 1]);
  for (const positive of [true, false]) {
    const w = weights.map(v => v || 1);
    const eligible = arenas.map((_, i) => i).filter(i => (weights[i] > 0) === positive);
    if (!eligible.length) continue;
    const points = eligible.flatMap(j => [[pinned[j], w[j]], [pinned[j] + upper[j], w[j]]])
      .sort(([a, b], [c, d]) => a * d - c * b);
    const clamp = (n: number, cap: number) => Math.min(cap, Math.max(0, n));
    const demand = (n: number, d: number) => eligible.reduce((x, j) => x + clamp(n * w[j] - pinned[j] * d, upper[j] * d), 0);
    let [num, den] = points.at(-1)!;
    for (let i = 1; i < points.length; i++) {
      const [hi, hd] = points[i];
      if (demand(hi, hd) <= remaining * hd) continue;
      const [lo, ld] = points[i - 1];
      const rising = eligible.filter(j => lo * w[j] >= pinned[j] * ld && lo * w[j] < (pinned[j] + upper[j]) * ld);
      den = rising.reduce((x, j) => x + w[j], 0);
      num = (lo * den + remaining * ld - demand(lo, ld)) / ld;
      break;
    }
    for (const j of eligible) quotients[j] = [pinned[j] * den + clamp(num * w[j] - pinned[j] * den, upper[j] * den), den];
    remaining -= Math.min(remaining, eligible.reduce((n, j) => n + upper[j], 0));
  }
  const rounded = quotients.map(([n, d]) => Math.floor(n * U / d));
  const left = places.length * U - rounded.reduce((n, r) => n + r, 0);
  const remainder = (i: number) => (quotients[i][0] * U) % quotients[i][1];
  for (const i of [0, 1, 2].sort((a, b) => remainder(b) * quotients[a][1] - remainder(a) * quotients[b][1]
    || (arenas[a] < arenas[b] ? -1 : 1)).slice(0, left)) rounded[i]++;
  return rounded;
}

it('S-BTN-481: generated starts, ends, weight changes and read projections agree with the trace reference', async () => {
  await setClock(T);
  const { id } = await register();
  await withCore(c => {
    const key = runnerKey(c, id);
    seedOccupancyArena(c, 'ops'); seedOccupancyArena(c, 'lab');
    let trace = 0;
    fc.assert(fc.property(fc.array(fc.tuple(fc.integer({ min: -2, max: 5 }), fc.integer({ min: 0, max: 6 }), fc.nat(7)), { minLength: 10, maxLength: 24 }), events => {
      let now = T, at = T;
      const held = new Map<number, Place>();
      const weights = [2, 1, 0], actual = [0, 0, 0], target = [0, 0, 0];
      const rollback = new Error('test trace rollback');
      expect(() => c.store.transaction(() => {
        // Force one before-commit flush per event as if each were a separate transaction.
        const flush = () => observeOccupancy(c.store, key, now, { offers: arenas, empty: [] });
        c.now = () => now;
        arenas.forEach((a, i) => seedOccupancyWeight(c, a, weights[i]));
        observeOccupancy(c.store, key, now, { offers: arenas, empty: [], sessionsPresent: true }, true);
        for (const [dt, event, flag] of events) {
          now += dt;
          const previous = [...held.values()];
          const rates = reference(previous, weights);
          const elapsed = Math.max(0, now - at);
          at = Math.max(at, now);
          arenas.forEach((a, j) => {
            target[j] += rates[j] * elapsed;
            actual[j] += previous.filter(p => p.arena === a).length * elapsed;
          });
          if (event < 3 && held.size < 2) {
            const arena = arenas[event], tag = `trace-${trace++}`;
            const s = flag === 0 ? undefined : sample(id, arenas.filter((_, j) => (flag >> j) & 1), 2);
            const claim = seedOccupiedClaim(c, id, tag, arena, s);
            held.set(claim, { arena, runner: id, ticket: occupancyTicketRef(`${arena}:${tag}`), sample: s });
          } else if (event < 5 && held.size) {
            const claim = [...held.keys()][flag % held.size];
            releaseSeededClaim(c, claim); held.delete(claim);
          } else if (event === 5) {
            weights[flag % 3] = flag % 5;
            seedOccupancyWeight(c, arenas[flag % 3], weights[flag % 3]);
          }
          flush();
          const view = occupancyView(c.store, key, now);
          expect(view.until).toBe(at);
          expect(arenas.map(a => sum(view, a, 'actual'))).toEqual(actual);
          expect(arenas.map(a => sum(view, a, 'target'))).toEqual(target);
          expect(view.scores.reduce((n, r) => n + BigInt(r.balance), 0n)).toBe(0n);
        }
        throw rollback;
      })).toThrow(rollback);
    }), { seed: 481, numRuns: 20 });
    c.now = () => T;
  });
});

it('S-BTN-481: two arenas cannot claim the same specialist place or duplicate ticket', () => {
  const offers = { runners: [{ id: 1, capacity: 1 }], limits: { lab: 2, ops: 2 }, offers: [
    { runner: 1, arena: 'ops', ticket: 'b' }, { runner: 1, arena: 'ops', ticket: 'b' }, { runner: 1, arena: 'lab', ticket: 'c' },
  ] };
  const a = { runners: [{ id: 2, capacity: 1 }], limits: { docs: 1 }, offers: [] };
  const rates = occupiedRates([{ arena: 'ops', ticket: 'b', runner: 1, sample: offers }, { arena: 'docs', ticket: 'a', runner: 2, sample: a }],
    new Map([['docs', 1], ['ops', 2], ['lab', 1]]));
  expect(rates.map(r => [r.arena, r.target])).toEqual([['docs', U], ['lab', 333_333], ['ops', 666_667]]);
});

it('S-BTN-481: exact remainder ties go to the first arena IDs', () => {
  const places = [{ arena: 'docs', runner: 1, ticket: 'actual', sample: sample(1) }];
  const weights = [1, 13, 1];
  const expected = reference(places, weights);
  expect(expected).toEqual([66_667, 866_666, 66_667]);
  const rates = occupiedRates(places, new Map(arenas.map((a, i) => [a, weights[i]])));
  expect(arenas.map(a => rates.find(r => r.arena === a)!.target)).toEqual(expected);
});

it.each([false, true])('S-BTN-481: a moved runner disappears from an old-key witness (occupied=%s)', async occupied => {
  await setClock(T);
  const holder = await register(), moving = await register('vm-b');
  await withCore(c => {
    const old = runnerKey(c, holder.id), next = runnerKey(c, moving.id);
    seedOccupancyRunnerMove(c, moving.id, old);
    seedOccupancyArena(c, 'ops');
    observeOccupancy(c.store, old, T, { offers: ['docs', 'ops'], empty: [] }, true);
    const witness = sample(moving.id, ['ops']);
    witness.runners.push({ id: holder.id, capacity: 1 });
    seedOccupiedClaim(c, holder.id, 'stays', 'docs', witness);
    if (occupied) seedOccupiedClaim(c, moving.id, 'moves', 'docs', witness);
    c.now = () => T + 10;
    const before = occupancyView(c.store, old, c.now());
    const previous = sum(before, 'ops', 'target');
    expect(previous).toBe(occupied ? 10 * U : 5 * U);
    seedOccupancyRunnerMove(c, moving.id, next);
    const after = occupancyView(c.store, old, T + 20);
    expect(after.rates).toEqual([{ arena: 'docs', actual: 1, target: U, outside: 0 }]);
    expect(sum(after, 'ops', 'target')).toBe(previous);
    expect(sum(occupancyView(c.store, next, T + 20), 'docs', 'outside')).toBe(occupied ? 10 : 0);
  });
});

it('S-BTN-481: a past mode-off interval is unmeasured even after coordination resumes', async () => {
  await setClock(T);
  const { id } = await register();
  await withCore(c => {
    const key = runnerKey(c, id), compare = { offers: ['docs'], empty: [] };
    observeOccupancy(c.store, key, T, compare, true);
    seedOccupiedClaim(c, id, 'outside', 'docs');
    observeOccupancy(c.store, key, T + 10, compare, false);
    expect(sum(occupancyView(c.store, key, T + 15), 'docs', 'unmeasured')).toBe(5);
    observeOccupancy(c.store, key, T + 20, compare, true);
    const report = occupancyView(c.store, key, T + 30);
    expect(report.enabled).toBe(true);
    expect(sum(report, 'docs', 'unmeasured')).toBe(10);
    expect(sum(report, 'docs', 'actual')).toBe(30);
    expect(sum(report, 'docs', 'outside')).toBe(30);
    expect(sum(report, 'docs', 'target')).toBe(30 * U);
  });
});

it('S-BTN-481: grant and reap seek by key even with unrelated active claims', async () => {
  await setClock(T);
  const git = new Git();
  git.add('A', {}, placed('filed', [], [['implement', 'ready']]));
  expect((await git.post()).status).toBe(200);
  await cutover();
  const worker = await register(), unrelated = await register('vm-b');
  await withCore(c => {
    observeOccupancy(c.store, runnerKey(c, worker.id), T, { offers: [], empty: [] }, true);
    c.store.transaction(() => {
      for (let i = 0; i < 64; i++) seedOccupiedClaim(c, unrelated.id, `unrelated-${i}`, 'docs');
    });
  });
  async function checkSeek<T>(f: () => Promise<T>) {
    const queries: { sql: string; args: unknown[]; cursor: { rowsRead?: number } }[] = [];
    const restore = await withCore(c => {
      const original = c.store.exec;
      c.store.exec = ((sql: string, ...args: unknown[]) => {
        const cursor = original.call(c.store, sql, ...args);
        if (sql.includes('LEFT JOIN occupancy_samples')) queries.push({ sql, args, cursor: cursor as typeof cursor & { rowsRead?: number } });
        return cursor;
      }) as typeof original;
      return () => { c.store.exec = original; };
    });
    try {
      const value = await f();
      const [query] = queries;
      expect(queries).toHaveLength(1);
      if (HOST === 'cloudflare') expect(await withCore(() => query.cursor.rowsRead)).toBeLessThanOrEqual(8);
      const plan = (await rows<{ detail: string }>(`EXPLAIN QUERY PLAN ${query.sql}`, ...query.args)).map(r => r.detail);
      expect(plan).toEqual(expect.arrayContaining([
        expect.stringMatching(/^SEARCH r USING (?:COVERING )?INDEX runners_by_secret \(credential_id=\?\)/),
        expect.stringMatching(/^SEARCH c USING INDEX claims_active_by_runner \(runner_id=\?\)/),
      ]));
      return value;
    } finally { restore(); }
  }
  const claimed = await checkSeek(() => claimItem('vm-a', worker.secret, { ticket_id: 'docs:A' }));
  expect(claimed.status).toBe(200);
  await withCore(c => seedRunnerLeaseEnd(c, worker.id, T + 1000));
  await setClock(T + 1000);
  await checkSeek(tick);
  expect(await rows('SELECT status FROM claims WHERE id = ?', claimed.json.claim_id)).toEqual([{ status: 'reaped' }]);
});

it('S-BTN-481: 100-hour service survives gaps; one-hour refills repay it or a newcomer starts neutral', async () => {
  await setClock(T);
  const { id } = await register();
  await withCore(c => {
    let now = T;
    c.now = () => now;
    const key = runnerKey(c, id);
    seedOccupancyArena(c, 'ops'); seedOccupancyArena(c, 'lab');
    observeOccupancy(c.store, key, now, { offers: ['docs', 'ops'], empty: [], sessionsPresent: true }, true);
    const s = sample(id, ['docs', 'ops']);
    const first = seedOccupiedClaim(c, id, 'long-a', 'docs', s);
    now += 100 * H;
    releaseSeededClaim(c, first);
    now += H;
    expect(occupancyView(c.store, key, now).scores.map(r => r.balance)).toEqual([String(-50 * H * U), String(50 * H * U)]);
    const rollback = new Error('discard replacement');
    expect(() => c.store.transaction(() => {
      observeOccupancy(c.store, key, now, { offers: ['docs', 'lab'], empty: ['ops'] });
      expect(occupancyView(c.store, key, now).scores.map(r => [r.arena, r.balance])).toEqual([['docs', '0'], ['lab', '0']]);
      throw rollback;
    })).toThrow(rollback);
    for (let i = 0; i < 100; i++) {
      const claim = seedOccupiedClaim(c, id, `short-${i}`, 'ops', s);
      now += H;
      releaseSeededClaim(c, claim);
    }
    // Seven-day reporting loses the oldest part, but comparison retains it.
    const view = occupancyView(c.store, key, now, 168);
    expect(view.scores.map(r => r.balance)).toEqual(['0', '0']);
    expect(sum(view, 'ops', 'actual')).toBe(100 * H);
    expect(sum(view, 'docs', 'actual')).toBe(67 * H);
    expect(sum(view, 'docs', 'target') + sum(view, 'ops', 'target')).toBe(167 * H * U);
    expect(pruneOccupancy(c.store, now, 2)).toBe(2);
    expect(occupancyView(c.store, key, now, 168)).toEqual(view);
  });
});

it('S-BTN-481: API grant replays, chained legs and abandonment survive a mid-interval restart', async () => {
  await setClock(T);
  const git = new Git();
  git.add('A', {}, placed('filed', [], [['implement', 'ready']]));
  git.add('B', {}, placed('filed', [], [['implement', 'ready']]));
  expect((await git.post()).status).toBe(200);
  await cutover();
  const a = await register(), b = await register('vm-b');
  const key = await withCore(c => runnerKey(c, a.id));
  const args = { ticket_id: 'docs:A', request_id: 'occupancy-a' };
  const first = await claimItem('vm-a', a.secret, args);
  expect(first.status).toBe(200);
  expect((await claimItem('vm-a', a.secret, args)).json.claim_id).toBe(first.json.claim_id);
  expect((await advance('vm-a', a.secret, first.json.claim_id, { leg: 'implement' })).status).toBe(200);
  const second = await claimItem('vm-b', b.secret, { ticket_id: 'docs:B' });
  expect(second.status).toBe(200);
  expect((await advance('vm-b', b.secret, second.json.claim_id, { leg: 'implement' })).status).toBe(200);
  await setClock(T + 2000);
  expect((await advance('vm-a', a.secret, first.json.claim_id, { leg: 'review', reached: 'pr-open' })).status).toBe(200);
  expect((await endClaim('vm-a', a.secret, first.json.claim_id, { end_reason: 'released:requested' })).status).toBe(200);
  const otherKey = await withCore(c => runnerKey(c, b.id));
  await clearRepositoryDispatch('docs');
  const reapAt = T + 10_000;
  await withCore(c => {
    seedRunnerLeaseEnd(c, b.id, reapAt);
    // Give the restarted local scheduler a persisted alarm deadline at the
    // lease boundary; it normally checks leases on its periodic tick.
    seedClaimDeadline(c, second.json.claim_id, reapAt);
  });
  const restart = await restartForTenantAlarm(reapAt, store => {
    const run = store.exec<{ abandoned_at: number | null }>('SELECT abandoned_at FROM claim_legs WHERE claim_id = ?', second.json.claim_id).one();
    const claim = store.exec<{ status: string }>('SELECT status FROM claims WHERE id = ?', second.json.claim_id).one();
    const settled = store.exec<{ actual: number }>('SELECT actual FROM occupancy_hours WHERE key = ?', otherKey).toArray()[0]?.actual ?? 0;
    return { run, claim, settled, chained: occupancyView(store, key, reapAt),
      atReap: occupancyView(store, otherKey, reapAt), later: occupancyView(store, otherKey, reapAt + 5000) };
  });
  expect(sum(restart.before.chained, 'docs', 'actual')).toBe(2000);
  expect(restart.before).toMatchObject({ claim: { status: 'active' }, run: { abandoned_at: null }, settled: 0 });
  expect(sum(restart.before.later, 'docs', 'actual')).toBe(15_000);
  expect(restart.after).toMatchObject({ claim: { status: 'reaped' }, run: { abandoned_at: reapAt }, settled: 10_000 });
  expect(restart.after.atReap.rates).toEqual([]);
  for (const view of [restart.after.atReap, restart.after.later]) {
    expect(sum(view, 'docs', 'actual')).toBe(10_000);
    expect(sum(view, 'docs', 'target')).toBe(10_000 * U);
  }
});

it('S-BTN-481: installation, mode, revoke, transfer and arena reuse preserve separate attribution', async () => {
  await setClock(T);
  const x = await register(), y = await register('vm-b');
  await withCore(c => {
    let now = T;
    c.now = () => now;
    const a = runnerKey(c, x.id), b = runnerKey(c, y.id);
    seedOccupancyArena(c, 'ops');
    const legacy = c.store.transaction(() => importLegacyClaim(c.store, now, { item: 'docs:A', preferred: null, nonce: 'aaaaaa', claimedAt: T - DAY, sha: '', requestId: 'legacy-a' }));
    now += 80;
    seedAdoptedHolder(c, legacy.claimId, x.id);
    // Seed as on upgrade: prior occupied time is unknown, not backfilled.
    clearOccupancyForUpgrade(c)
    now += 20;
    seedOccupancy(c.store, now);
    expect(occupancyView(c.store, a, now).since).toBe(T + 100);
    expect(sum(occupancyView(c.store, a, now), 'docs', 'actual')).toBe(0);
    now += 10;
    seedOccupancyRunnerMove(c, x.id, b);
    now += 10;
    expect(sum(occupancyView(c.store, a, now), 'docs', 'outside')).toBe(10);
    expect(sum(occupancyView(c.store, b, now), 'docs', 'outside')).toBe(10);
    releaseSeededClaim(c, legacy.claimId);
    seedOccupancyGrant(c, b, 'ops');
    observeOccupancy(c.store, b, now, { offers: ['docs', 'ops'], empty: [] }, true);
    const live = seedOccupiedClaim(c, x.id, 'sampled', 'docs', sample(x.id, ['docs', 'ops']));
    now += 20;
    revokeOccupancyGrant(c, b, 'ops');
    expect(occupancyView(c.store, b, now).rates.map(r => r.arena)).toEqual(['docs']);
    const frozen = sum(occupancyView(c.store, b, now), 'ops', 'target');
    expect(frozen).toBe(10 * U);
    observeOccupancy(c.store, b, now, { offers: [], empty: [] }, false);
    now += 20;
    expect(sum(occupancyView(c.store, b, now), 'ops', 'target')).toBe(frozen);
    releaseSeededClaim(c, live);
    retireOccupancyArena(c, 'ops');
    purgeRetiredRepository(c.store, 'ops', now);
    seedOccupancyArena(c, 'ops');
    expect(sum(occupancyView(c.store, b, now), 'ops', 'target')).toBe(0);
    expect(occupancyView(c.store, b, now).since).toBe(now);
  });
});

it('S-BTN-481: owner-state restore begins with no accounting history', async () => {
  await setClock(T);
  const { id } = await register();
  const { backup, key } = await withCore(c => {
    const key = runnerKey(c, id);
    const claim = seedOccupiedClaim(c, id, 'export', 'docs');
    c.now = () => T + 10;
    releaseSeededClaim(c, claim);
    expect(sum(occupancyView(c.store, key, c.now()), 'docs', 'actual')).toBe(10);
    c.ownerState.freeze('fixture'); c.ownerState.seal('fixture');
    const backup = c.ownerState.export(false);
    expect(Object.keys(backup.sections).some(k => k.startsWith('occupancy_'))).toBe(false);
    return { backup, key };
  });
  await wipeForImport();
  await setClock(T + H);
  await withCore(c => seedPriorOccupancyEpoch(c, key, T));
  await withCore(async c => {
    expect(await c.ownerState.import('fixture', backup, new Set())).toEqual({ ok: true });
    expect(occupancyView(c.store, key, c.now())).toMatchObject({ enabled: false, scores: [], hours: [] });
    expect(c.store.exec('SELECT key FROM occupancy_keys').toArray()).toEqual([]);
  });
});

const DAY = 24 * H;
