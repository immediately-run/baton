import { expect, it } from 'vitest';
import fc from 'fast-check';
import { restartForTenantAlarm } from '#host';
import type { BatonCore } from '../../src/core/baton';
import { occupiedRates, PLACE_UNITS, type Opportunity, type Place } from '../../src/core/occupancyFlow';
import { observeOccupancy, occupancyTicketRef, occupancyView, pruneOccupancy, recordOpportunity, seedOccupancy } from '../../src/core/runnerOccupancy';
import { purgeRetiredRepository } from '../../src/core/repositoryPurge';
import { importLegacyClaim } from '../../src/core/cutover';
import { advance, claimItem, clearRepositoryDispatch, cutover, endClaim, Git, placed, register, rows, setClock, withCore } from '../helpers';
import { wipeForImport } from '../lib/ownerStateFixture';

const T = Date.parse('2026-12-15T12:00:00Z');
const H = 3_600_000;
const U = PLACE_UNITS;
const arenas = ['docs', 'ops', 'lab'];

function keyOf(c: BatonCore, id: number) {
  return c.store.exec<{ credential_id: string }>('SELECT credential_id FROM runners WHERE id = ?', id).one().credential_id;
}

function addArena(c: BatonCore, id: string, weight = 100) {
  c.store.exec(`INSERT INTO repositories (id, github, weight, cutover_at, default_branch, sync_workflow) VALUES (?, ?, ?, 1, 'main', '')`, id, `example/${id}`, weight);
}

function start(c: BatonCore, runner: number, tag: string, repo: string, sample?: Opportunity) {
  return c.store.transaction(() => {
    const { id } = c.store.exec<{ id: number }>(`INSERT INTO claims (ticket_id, runner_id, request_id, nonce, snapshot_sha, claimed_at, status)
      VALUES (?, ?, ?, 'abcdef', '', ?, 'active') RETURNING id`, `${repo}:${tag}`, runner, tag, c.now()).one();
    if (sample) recordOpportunity(c.store, keyOf(c, runner), id, sample);
    return id;
  });
}

function stop(c: BatonCore, id: number) {
  c.store.exec(`UPDATE claims SET status = 'released', ended_at = ? WHERE id = ?`, c.now(), id);
}

function sum(view: ReturnType<typeof occupancyView>, arena: string, field: 'actual' | 'outside' | 'target') {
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
  const x = [...pinned];
  for (const positive of [true, false]) {
    const w = weights.map(v => v || 1);
    const eligible = arenas.map((_, i) => i).filter(i => (weights[i] > 0) === positive);
    for (let i = 0; i < eligible.length; i++) {
      // Exactly solve the integral over the piecewise-linear demand curve by
      // sweeping ordered baseline and cap breakpoints.
      const points = eligible.flatMap(j => [pinned[j] / w[j], (pinned[j] + upper[j]) / w[j]]).sort((a, b) => a - b);
      let level = points.at(-1)!;
      const remaining = coordinated.length - x.reduce((n, v, j) => n + v - pinned[j], 0);
      const demand = (p: number) => eligible.reduce((n, j) => n + Math.max(0, Math.min(upper[j], p * w[j] - pinned[j])), 0);
      for (let j = 1; j < points.length; j++) if (demand(points[j]) > remaining + 1e-10) {
        const lo = points[j - 1], hi = points[j], before = demand(lo);
        level = lo + (hi - lo) * (remaining - before) / (demand(hi) - before);
        break;
      }
      for (const j of eligible) x[j] += Math.max(0, Math.min(upper[j], level * w[j] - pinned[j]));
      break;
    }
  }
  const scaled = x.map(n => n * U), rounded = scaled.map(n => Math.floor(n + 1e-8));
  const left = places.length * U - rounded.reduce((n, r) => n + r, 0);
  for (const i of [0, 1, 2].sort((a, b) => (scaled[b] - rounded[b]) - (scaled[a] - rounded[a]) || (arenas[a] < arenas[b] ? -1 : 1)).slice(0, left)) rounded[i]++;
  return rounded;
}

it('S-BTN-481: generated starts, ends, weight changes and read projections agree with the trace reference', async () => {
  await setClock(T);
  const { id } = await register();
  await withCore(c => {
    const key = keyOf(c, id);
    addArena(c, 'ops'); addArena(c, 'lab');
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
        arenas.forEach((a, i) => c.store.exec('UPDATE repositories SET weight = ? WHERE id = ?', weights[i], a));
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
            const claim = start(c, id, tag, arena, s);
            held.set(claim, { arena, runner: id, ticket: occupancyTicketRef(`${arena}:${tag}`), sample: s });
          } else if (event < 5 && held.size) {
            const claim = [...held.keys()][flag % held.size];
            stop(c, claim); held.delete(claim);
          } else if (event === 5) {
            weights[flag % 3] = flag % 5;
            c.store.exec('UPDATE repositories SET weight = ? WHERE id = ?', weights[flag % 3], arenas[flag % 3]);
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

it('S-BTN-481: 100-hour service survives gaps; one-hour refills repay it or a newcomer starts neutral', async () => {
  await setClock(T);
  const { id } = await register();
  await withCore(c => {
    let now = T;
    c.now = () => now;
    const key = keyOf(c, id);
    addArena(c, 'ops'); addArena(c, 'lab');
    observeOccupancy(c.store, key, now, { offers: ['docs', 'ops'], empty: [], sessionsPresent: true }, true);
    const s = sample(id, ['docs', 'ops']);
    const first = start(c, id, 'long-a', 'docs', s);
    now += 100 * H;
    stop(c, first);
    now += H;
    expect(occupancyView(c.store, key, now).scores.map(r => r.balance)).toEqual([String(-50 * H * U), String(50 * H * U)]);
    const rollback = new Error('discard replacement');
    expect(() => c.store.transaction(() => {
      observeOccupancy(c.store, key, now, { offers: ['docs', 'lab'], empty: ['ops'] });
      expect(occupancyView(c.store, key, now).scores.map(r => [r.arena, r.balance])).toEqual([['docs', '0'], ['lab', '0']]);
      throw rollback;
    })).toThrow(rollback);
    for (let i = 0; i < 100; i++) {
      const claim = start(c, id, `short-${i}`, 'ops', s);
      now += H;
      stop(c, claim);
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
  const key = await withCore(c => keyOf(c, a.id));
  const args = { ticket_id: 'docs:A', request_id: 'occupancy-a' };
  const first = await claimItem('vm-a', a.secret, args);
  expect(first.status).toBe(200);
  expect((await claimItem('vm-a', a.secret, args)).json.claim_id).toBe(first.json.claim_id);
  expect((await advance('vm-a', a.secret, first.json.claim_id, { leg: 'implement' })).status).toBe(200);
  const second = await claimItem('vm-b', b.secret, { ticket_id: 'docs:B' });
  expect(second.status).toBe(200);
  await setClock(T + 2000);
  expect((await advance('vm-a', a.secret, first.json.claim_id, { leg: 'review', reached: 'pr-open' })).status).toBe(200);
  expect((await endClaim('vm-b', b.secret, second.json.claim_id, { end_reason: 'released:requested' })).status).toBe(200);
  const before = await withCore(c => occupancyView(c.store, key, T + 2000));
  expect(sum(before, 'docs', 'actual')).toBe(2000);
  await clearRepositoryDispatch('docs');
  await rows('UPDATE claims SET deadline_at = ? WHERE id = ?', T + 10_000, first.json.claim_id);
  const restart = await restartForTenantAlarm(T + 10_000, store => occupancyView(store, key, T + 6000));
  expect(sum(restart.before, 'docs', 'actual')).toBe(6000);
  expect(sum(restart.before, 'docs', 'target')).toBe(6000 * U);
});

it('S-BTN-481: installation, mode, revoke, transfer and arena reuse preserve separate attribution', async () => {
  await setClock(T);
  const x = await register(), y = await register('vm-b');
  await withCore(c => {
    let now = T;
    c.now = () => now;
    const a = keyOf(c, x.id), b = keyOf(c, y.id);
    addArena(c, 'ops');
    const legacy = c.store.transaction(() => importLegacyClaim(c.store, now, { item: 'docs:A', preferred: null, nonce: 'aaaaaa', claimedAt: T - DAY, sha: '', requestId: 'legacy-a' }));
    now += 80;
    c.store.exec('UPDATE claims SET runner_id = ? WHERE id = ?', x.id, legacy.claimId);
    // Seed as on upgrade: prior occupied time is unknown, not backfilled.
    c.store.exec('DELETE FROM occupancy_scores');
    c.store.exec('DELETE FROM occupancy_keys');
    now += 20;
    seedOccupancy(c.store, now);
    expect(occupancyView(c.store, a, now).since).toBe(T + 100);
    expect(sum(occupancyView(c.store, a, now), 'docs', 'actual')).toBe(0);
    now += 10;
    c.store.exec('UPDATE runners SET credential_id = ? WHERE id = ?', b, x.id);
    now += 10;
    expect(sum(occupancyView(c.store, a, now), 'docs', 'outside')).toBe(10);
    expect(sum(occupancyView(c.store, b, now), 'docs', 'outside')).toBe(10);
    stop(c, legacy.claimId);
    c.store.exec(`INSERT INTO runner_grants (credential_id, repository_id, capabilities, max_claims, granted_by, granted_at)
      VALUES (?, 'ops', '[]', 1, 'fixture', ?)`, b, now);
    observeOccupancy(c.store, b, now, { offers: ['docs', 'ops'], empty: [] }, true);
    const live = start(c, x.id, 'sampled', 'docs', sample(x.id, ['docs', 'ops']));
    now += 20;
    c.store.exec('UPDATE runner_grants SET revoked_at = ? WHERE credential_id = ? AND repository_id = ?', now, b, 'ops');
    expect(occupancyView(c.store, b, now).rates.map(r => r.arena)).toEqual(['docs']);
    const frozen = sum(occupancyView(c.store, b, now), 'ops', 'target');
    expect(frozen).toBe(10 * U);
    observeOccupancy(c.store, b, now, { offers: [], empty: [] }, false);
    now += 20;
    expect(sum(occupancyView(c.store, b, now), 'ops', 'target')).toBe(frozen);
    stop(c, live);
    c.store.exec('UPDATE repositories SET retired_at = ? WHERE id = ?', now, 'ops');
    purgeRetiredRepository(c.store, 'ops', now);
    addArena(c, 'ops');
    expect(sum(occupancyView(c.store, b, now), 'ops', 'target')).toBe(0);
    expect(occupancyView(c.store, b, now).since).toBe(now);
  });
});

it('S-BTN-481: owner-state restore begins with no accounting history', async () => {
  await setClock(T);
  const { id } = await register();
  const { backup, key } = await withCore(c => {
    const key = keyOf(c, id);
    const claim = start(c, id, 'export', 'docs');
    c.now = () => T + 10;
    stop(c, claim);
    expect(sum(occupancyView(c.store, key, c.now()), 'docs', 'actual')).toBe(10);
    c.ownerState.freeze('fixture'); c.ownerState.seal('fixture');
    const backup = c.ownerState.export(false);
    expect(Object.keys(backup.sections).some(k => k.startsWith('occupancy_'))).toBe(false);
    return { backup, key };
  });
  await wipeForImport();
  await setClock(T + H);
  await rows('INSERT INTO occupancy_keys (key, at, since, enabled) VALUES (?, ?, ?, 1)', key, T, T);
  await withCore(async c => {
    expect(await c.ownerState.import('fixture', backup, new Set())).toEqual({ ok: true });
    expect(occupancyView(c.store, key, c.now())).toMatchObject({ enabled: false, scores: [], hours: [] });
    expect(c.store.exec('SELECT key FROM occupancy_keys').toArray()).toEqual([]);
  });
});

const DAY = 24 * H;
