// R-BTN-380 / S-BTN-481. Derived state, not part of the owner export.
import { MAX_SAMPLE_OFFERS, MAX_SAMPLE_RUNNERS, occupiedRates, PLACE_UNITS, type Opportunity, type Place, type Rate } from './occupancyFlow';
import type { Store } from './ports';
import { sha256HexSync } from './policy';
import { repositoryOf } from './validate';

export const OCCUPANCY_MIGRATION = 227;
export const occupancyTicketRef = (ticket: string) => sha256HexSync(ticket);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const hourOf = (at: number) => Math.floor(at / HOUR) * HOUR;
const earliestHour = (at: number) => hourOf(at) - 7 * DAY;
type KeyState = { at: number; since: number; enabled: number; absent_at: number | null; empty_at: number | null; estimated: number; rates: string };
type Score = { arena: string; weight: number; balance: string };
type Hour = { hour: number; arena: string; actual: number; target: number; outside: number; estimated: number; unmeasured: number };
type Comparison = {
  offers: readonly string[];
  // Only fully compared arenas with no work; unknown/paused/partial is not empty.
  empty: readonly string[];
  sessionsPresent?: boolean;
};

export const OCCUPANCY_SOURCES = ['claims', 'runners', 'runner_grants', 'repositories', 'credentials', 'occupancy_samples'];

// Match the input-changing writes, not liveness, leg chaining, or retention of
// ended claims. The triggers further discriminate by OLD/NEW row values.
export function changesOccupancy(table: string, sql: string): boolean {
  if (table === 'claims') return /^\s*INSERT\b/i.test(sql) || /\bSET\s+(?:status|runner_id)\s*=/i.test(sql);
  if (table === 'runners') return /\bSET\s+credential_id\s*=/i.test(sql);
  if (table === 'credentials') return /\bSET\s+revoked_at\s*=/i.test(sql);
  if (table === 'repositories') return /\bSET\s+(?:weight|retired_at)\s*=/i.test(sql);
  return true;
}

function state(store: Store, key: string, now: number): KeyState {
  return store.exec<KeyState>('SELECT * FROM occupancy_keys WHERE key = ?', key).toArray()[0]
    ?? { at: now, since: now, rates: '[]', enabled: 0, absent_at: null, empty_at: null, estimated: 0 };
}

function spans(s: KeyState, until: number): Hour[] {
  const rates: Rate[] = JSON.parse(s.rates);
  if (!rates.length || until <= s.at) return [];
  const out: Hour[] = [];
  for (let at = Math.max(s.at, earliestHour(until)); at < until;) {
    const hour = hourOf(at), end = Math.min(until, hour + HOUR), dt = end - at;
    for (const r of rates) if (r.actual || r.target) out.push({ hour, arena: r.arena,
      actual: r.actual * dt, target: r.target * dt, outside: r.outside * dt, estimated: s.estimated * (r.actual - r.outside) * dt, unmeasured: s.enabled ? 0 : r.actual * dt });
    at = end;
  }
  return out;
}

function projectedScores(store: Store, key: string, s: KeyState, at: number): Score[] {
  const rates = new Map((JSON.parse(s.rates) as Rate[]).map(r => [r.arena, r.target - r.actual * PLACE_UNITS]));
  const elapsed = BigInt(at - s.at);
  const reset = s.empty_at != null && s.absent_at != null && at - Math.max(s.empty_at, s.absent_at) >= DAY;
  return store.exec<Score>('SELECT arena, weight, balance FROM occupancy_scores WHERE key = ? ORDER BY arena', key).toArray()
    .map(r => ({ ...r, balance: reset ? '0' : String(BigInt(r.balance) + BigInt(rates.get(r.arena) ?? 0) * elapsed) }));
}

function center(scores: Score[]) {
  for (const positive of [true, false]) {
    const peers = scores.filter(r => (r.weight > 0) === positive);
    if (!peers.length) continue;
    const sum = peers.reduce((n, r) => n + BigInt(r.balance), 0n);
    const weights = peers.reduce((n, r) => n + BigInt(r.weight || 1), 0n);
    const shifts = peers.map(r => {
      const share = sum * BigInt(r.weight || 1);
      const remainder = (share % weights + weights) % weights;
      return { r, shift: (share - remainder) / weights, remainder };
    });
    shifts.sort((a, b) => a.remainder > b.remainder ? -1 : a.remainder < b.remainder ? 1 : 0);
    let remaining = sum - shifts.reduce((n, r) => n + r.shift, 0n);
    for (const { r, shift } of shifts) r.balance = String(BigInt(r.balance) - shift - (remaining-- > 0n ? 1n : 0n));
  }
}

function settleHours(store: Store, key: string, s: KeyState, at: number) {
  const rows = spans(s, at);
  if (!rows.length) return;
  store.exec(`INSERT INTO occupancy_hours (key, hour, arena, actual, target, outside, estimated, unmeasured)
    SELECT ?, value->>0, value->>1, value->>2, value->>3, value->>4, value->>5, value->>6 FROM json_each(?) WHERE 1
    ON CONFLICT (key, hour, arena) DO UPDATE SET actual = actual + excluded.actual,
      target = target + excluded.target, outside = outside + excluded.outside, estimated = estimated + excluded.estimated,
      unmeasured = unmeasured + excluded.unmeasured`,
  key, JSON.stringify(rows.map(r => [r.hour, r.arena, r.actual, r.target, r.outside, r.estimated, r.unmeasured])));
}

/** Refresh after the source writes, integrating the *previous* committed rates
 * first. The clock, rates, samples and history all commit/roll back with them. */
function refresh(store: Store, key: string, now: number, comparison?: Comparison, mode?: boolean) {
  const s = state(store, key, now), at = Math.max(s.at, now);
  settleHours(store, key, s, at);
  const scores = projectedScores(store, key, s, at);
  const enabled = mode ?? Boolean(s.enabled);
  const reset = enabled && !s.enabled;
  const excluded = new Set(store.exec<{ arena: string }>('SELECT arena FROM occupancy_exclusions WHERE key = ?', key).toArray().map(r => r.arena));
  const moved = new Set(store.exec<{ runner: number }>('SELECT runner FROM occupancy_moved_runners WHERE key = ?', key).toArray().map(r => r.runner));
  const active = store.exec<{ id: number; ticket_id: string; runner_id: number; sample: string | null }>(`
    SELECT c.id, c.ticket_id, c.runner_id, p.sample FROM runners r INDEXED BY runners_by_secret
    CROSS JOIN claims c INDEXED BY claims_active_by_runner ON c.runner_id = r.id LEFT JOIN occupancy_samples p ON p.claim = c.id
    WHERE c.status = 'active' AND r.credential_id = ? AND r.kind != 'legacy' ORDER BY c.id`, key).toArray();
  const lostAlternatives = new Set<string>();
  const participating = new Set(comparison?.offers ?? []);
  const witnessed = new Set<string>();
  const needsRefs = enabled && active.some(c => c.sample != null);
  const places: Place[] = active.map(c => {
    const arena = repositoryOf(c.ticket_id);
    const ticket = needsRefs ? occupancyTicketRef(c.ticket_id) : c.ticket_id;
    witnessed.add(arena);
    if (!c.sample) return { arena, runner: c.runner_id, ticket };
    if (!enabled) {
      store.exec('DELETE FROM occupancy_samples WHERE claim = ?', c.id);
      return { arena, runner: c.runner_id, ticket };
    }
    const sample = JSON.parse(c.sample) as Opportunity;
    if (excluded.size || moved.size) {
      const affected = new Set(sample.offers.filter(o => moved.has(o.runner)).map(o => o.arena));
      const before = sample.offers.length, runners = sample.runners.length;
      sample.runners = sample.runners.filter(r => !moved.has(r.id));
      sample.offers = sample.offers.filter(o => !excluded.has(o.arena) && !moved.has(o.runner));
      const surviving = new Set(sample.offers.map(o => o.arena));
      let changed = before !== sample.offers.length || runners !== sample.runners.length;
      for (const a of affected) if (!surviving.has(a)) lostAlternatives.add(a);
      for (const a of [...excluded, ...[...affected].filter(a => !surviving.has(a))]) {
        if (Object.hasOwn(sample.limits, a)) {
          delete sample.limits[a];
          changed = true;
        }
      }
      if (changed) store.exec('UPDATE occupancy_samples SET sample = ? WHERE claim = ?', JSON.stringify(sample), c.id);
    }
    for (const a of Object.keys(sample.limits)) witnessed.add(a);
    return { arena, runner: c.runner_id, ticket, sample };
  });
  for (const a of witnessed) participating.add(a);
  const candidates = [...new Set([...participating, ...scores.map(r => r.arena)])].sort();
  const registry = new Map(store.exec<{ id: string; weight: number; retired_at: number | null; binding: number; revoked: number }>(`
    SELECT r.id, r.weight, r.retired_at, (g.revoked_at IS NULL AND g.credential_id IS NOT NULL) AS binding,
      (c.revoked_at IS NOT NULL OR g.revoked_at IS NOT NULL) AS revoked
    FROM json_each(?) j JOIN repositories r ON r.id = j.value
    LEFT JOIN credentials c ON c.id = ? LEFT JOIN runner_grants g ON g.credential_id = c.id AND g.repository_id = r.id`,
  JSON.stringify(candidates), key).toArray().map(r => [r.id, r]));
  const previous = new Map(scores.map(r => [r.arena, r]));
  const empty = new Set(comparison?.empty);
  const next = candidates.flatMap(arena => {
    const repo = registry.get(arena);
    if (!repo) return [];
    const prior = previous.get(arena);
    if (!witnessed.has(arena) && (repo.retired_at != null || repo.revoked || ((excluded.has(arena) || lostAlternatives.has(arena)) && !repo.binding) || empty.has(arena))) return [];
    if (!participating.has(arena) && !prior) return [];
    return [{ arena, weight: repo.weight, balance: prior?.balance ?? '0' }];
  });
  const continuing = next.filter(r => previous.has(r.arena));
  if (reset || continuing.some(r => r.weight !== previous.get(r.arena)!.weight)) for (const r of next) r.balance = '0';
  else if (continuing.length !== scores.length || continuing.length !== next.length) center(continuing);
  if (scores.length || next.length) {
    store.exec('DELETE FROM occupancy_scores WHERE key = ?', key);
    if (next.length) store.exec(`INSERT INTO occupancy_scores (key, arena, weight, balance)
      SELECT ?, value->>0, value->>1, value->>2 FROM json_each(?)`, key, JSON.stringify(next.map(r => [r.arena, r.weight, r.balance])));
  }
  const rates = occupiedRates(places, new Map(next.map(r => [r.arena, r.weight])));
  const samples = places.filter(p => p.sample);
  const absent = comparison?.sessionsPresent === false ? s.absent_at ?? at
    : comparison?.sessionsPresent || samples.length ? null : s.absent_at;
  store.exec(`INSERT INTO occupancy_keys (key, at, since, enabled, absent_at, empty_at, estimated, rates) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (key) DO UPDATE SET at = excluded.at, enabled = excluded.enabled, absent_at = excluded.absent_at,
      empty_at = excluded.empty_at, estimated = excluded.estimated, rates = excluded.rates`,
  key, at, s.since, +enabled, absent, places.length ? null : s.empty_at ?? at,
  Number(samples.length > 1 || samples.some(p => p.sample!.estimated)), JSON.stringify(rates));
  if (excluded.size) store.exec('DELETE FROM occupancy_exclusions WHERE key = ?', key);
  if (moved.size) store.exec('DELETE FROM occupancy_moved_runners WHERE key = ?', key);
  store.exec('DELETE FROM occupancy_changes WHERE key = ?', key);
}

export function settleOccupancyChanges(store: Store, now: number) {
  for (const { key } of store.exec<{ key: string }>('SELECT key FROM occupancy_changes ORDER BY key').toArray()) refresh(store, key, now);
}

export function seedOccupancy(store: Store, now: number) {
  store.exec(`INSERT INTO occupancy_changes SELECT r.credential_id FROM claims c JOIN runners r ON r.id = c.runner_id
    WHERE c.status = 'active' AND r.kind != 'legacy' ON CONFLICT DO NOTHING`);
  settleOccupancyChanges(store, now);
}

/** Server-only seam for dispatch. Call inside the claim transaction, with the
 * observation made before consuming capacity. Idempotent claim replay never
 * invokes this seam. A mode-off or missing observation is outside work. */
export function recordOpportunity(store: Store, key: string, claim: number, sample: Opportunity) {
  if (!store.exec<{ enabled: number }>('SELECT enabled FROM occupancy_keys WHERE key = ?', key).toArray()[0]?.enabled) return;
  const runners = sample.runners.slice(0, MAX_SAMPLE_RUNNERS), present = new Set(runners.map(r => r.id));
  // The committed assignment is added independently, even if a bounded
  // prefix omitted its runner or ticket. Accounting never refuses the grant.
  const limits = Object.fromEntries(Object.entries(sample.limits).slice(0, MAX_SAMPLE_OFFERS));
  const offers = sample.offers.slice(0, MAX_SAMPLE_OFFERS).filter(o => present.has(o.runner) && Object.hasOwn(limits, o.arena));
  store.exec('INSERT INTO occupancy_samples (claim, sample) VALUES (?, ?)', claim, JSON.stringify({ runners, limits, offers,
    estimated: sample.estimated || runners.length !== sample.runners.length || offers.length !== sample.offers.length }));
}

/** No HTTP action here. The dispatch builder supplies server-confirmed scope
 * and mode changes, not a caller's assertion that an arena was ineligible. */
export function observeOccupancy(store: Store, key: string, now: number, comparison: Comparison, enabled?: boolean) {
  store.transaction(() => refresh(store, key, now, comparison, enabled));
}

/** Decision projection: no buckets, writes or retained claims are read. */
export function dispatchBalances(store: Store, key: string, now: number) {
  const s = state(store, key, now);
  return { scores: projectedScores(store, key, s, Math.max(s.at, now)), rates: JSON.parse(s.rates) as Rate[] };
}

/** One-key internal report projection; raw samples and ticket refs stay private. */
export function occupancyView(store: Store, key: string, now: number, hours = 24) {
  const s = state(store, key, now), until = Math.max(now, s.at);
  const from = Math.max(earliestHour(until), hourOf(until) - Math.max(1, Math.min(168, Math.floor(hours))) * HOUR);
  const rows = store.exec<Hour>(`SELECT hour, arena, actual, target, outside, estimated, unmeasured FROM occupancy_hours
    WHERE key = ? AND hour BETWEEN ? AND ? ORDER BY hour, arena`, key, from, hourOf(until)).toArray();
  const buckets = new Map(rows.map(r => [`${r.hour}/${r.arena}`, r]));
  for (const r of spans(s, until)) if (r.hour >= from) {
    const id = `${r.hour}/${r.arena}`, old = buckets.get(id);
    buckets.set(id, old ? { ...old, actual: old.actual + r.actual, target: old.target + r.target,
      outside: old.outside + r.outside, estimated: old.estimated + r.estimated, unmeasured: old.unmeasured + r.unmeasured } : r);
  }
  return { from, until, since: s.since, enabled: Boolean(s.enabled), estimated: Boolean(s.estimated),
    rates: JSON.parse(s.rates) as Rate[], scores: projectedScores(store, key, s, until),
    hours: [...buckets.values()].sort((a, b) => a.hour - b.hour || (a.arena < b.arena ? -1 : 1)) };
}

export function pruneOccupancy(store: Store, now: number, batch: number): number {
  const due = store.exec<{ key: string; hour: number; arena: string }>(
    'SELECT key, hour, arena FROM occupancy_hours WHERE hour < ? ORDER BY hour LIMIT ?', earliestHour(now), batch).toArray();
  if (due.length) store.exec(`DELETE FROM occupancy_hours WHERE (key, hour, arena) IN (
    SELECT value->>0, value->>1, value->>2 FROM json_each(?))`, JSON.stringify(due.map(r => [r.key, r.hour, r.arena])));
  return due.length;
}

export function clearOccupancy(store: Store) {
  store.exec('DELETE FROM occupancy_keys');
  store.exec('DELETE FROM occupancy_scores');
  store.exec('DELETE FROM occupancy_hours');
  store.exec('DELETE FROM occupancy_samples');
  store.exec('DELETE FROM occupancy_changes');
  store.exec('DELETE FROM occupancy_exclusions');
  store.exec('DELETE FROM occupancy_moved_runners');
}

/** Retirement has already ended active claims and removed live alternatives.
 * Erase the purged arena from history and the current comparison epoch. */
export function purgeOccupancy(store: Store, arena: string, now: number) {
  const keys = store.exec<{ key: string }>(`SELECT key FROM occupancy_scores WHERE arena = ? UNION
    SELECT key FROM occupancy_hours WHERE arena = ?`, arena, arena).toArray();
  for (const { key } of keys) {
    refresh(store, key, now, { offers: [], empty: [arena] });
    store.exec('UPDATE occupancy_keys SET since = at WHERE key = ?', key);
  }
  store.exec('DELETE FROM occupancy_hours WHERE arena = ?', arena);
}
