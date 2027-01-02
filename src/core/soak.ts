// R-BTN-368: a repository-scoped release report, over recorded facts and sampled claim gates.
import type { Store } from './ports';
import { graphOf, resolveLeg, type Graph } from './graph';
import { BatonError } from './http';
import { windowOf } from './reads/window';
import { schedulingVersion } from './stateVersion';
import { WAIT_HISTORY_MS } from './stationWaits';

const DAY = 86_400_000;
const HOUR_S = 3600;
const DEFAULT_MAX_STALE_S = DAY / 1000;
const KEEP = 30 * DAY;
export const SOAK_SAMPLE_JITTER_MS = 5_000;
export const SOAK_CAPACITY_SOURCE = 'Alarm samples of claims and the ready queue; historical refusal counters are not available (B-361).';

export interface CapacitySample {
  repository: string;
  runner_id: number;
  key: string | null;
  until: number;
  slots: number;
  idle_slots: number;
  refusals: Record<string, number>;
}

interface Window {
  from: number;
  to: number;
  max_idle_share: number;
  max_stale_s: number;
}

export function soakWindow(query: URLSearchParams, now: number): Window {
  const time = (name: string, fallback: number) => {
    const raw = query.get(name);
    if (raw == null) return fallback;
    // A local date/time without an offset would depend on the host's timezone.
    return /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(raw) ? Date.parse(raw) : NaN;
  };
  let to: number;
  let from: number;
  if (query.has('since') || query.has('until')) {
    if (query.has('from') || query.has('to')) throw new BatonError('invalid-params', 'send since/until or from/to, not both');
    const window = windowOf(query.get('since'), query.get('until'), now, { lookback: 3 * DAY, maxAge: KEEP });
    ({ since: from, until: to } = window);
  } else {
    to = time('to', now);
    from = time('from', to - 3 * DAY);
  }
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to || to > now || from < now - KEEP) {
    throw new BatonError('invalid-params', 'since and until must delimit a non-empty window within the last 30 days');
  }
  const threshold = (name: string, fallback: number, max: number) => {
    const raw = query.get(name);
    if (raw == null) return fallback;
    const n = Number(raw);
    if (!/^\d+(?:\.\d+)?$/.test(raw) || !Number.isFinite(n) || n > max) {
      throw new BatonError('invalid-params', `${name} must be a number between 0 and ${max}`);
    }
    return n;
  };
  // Keep old CLI requests effective while they are still admitted (R-BTN-197).
  const max_stale_s = query.has('max-stale-s')
    ? threshold('max-stale-s', DEFAULT_MAX_STALE_S, Number.MAX_SAFE_INTEGER)
    : threshold('max-stale-hours', DEFAULT_MAX_STALE_S / HOUR_S, Number.MAX_SAFE_INTEGER) * HOUR_S;
  return { from, to, max_idle_share: threshold('max-idle-share', 5, 100) / 100, max_stale_s };
}

type Intervention = { ticket_id: string | null; at: number; act: string; key: string | null };
type CourseIssue = { ticket_id: string; at: number; code: string; leg?: string };
type OrderRow = { ticket_id: string; at: number; position: number | null; skipped: string[]; skipped_outside: number; overridden: boolean; inversion: boolean; measured: boolean;
  method?: 'coordinated'; winner?: number };
type Sample = Omit<CapacitySample, 'repository' | 'refusals'> & { at: number; refusals_json: string };
type Arrival = { ticket_id: string; arrived: number; exempt?: true };

const GOVERNANCE = new Set(['resolve', 'resolve-all', 'settings', 'instance-settings', 'policy-changed',
  'grant', 'grant-revoked', 'owner-added', 'owner-removed', 'courier-added', 'courier-revoked',
  'key-revoked', 'bar-set', 'bar-lifted', 'repository-changed', 'floor-added', 'floor-removed', 'resync']);

function summarizeCapacity(samples: Sample[], from: number, to: number) {
  const runners = new Map<number, { runner_id: number; key: string | null; observed: number; slot_minutes: number; idle_slot_minutes: number; refusals: Record<string, number> }>();
  for (const s of samples) {
    const ms = Math.min(s.until, to) - Math.max(s.at, from);
    if (ms <= 0) continue;
    const minutes = ms / 60_000;
    const r = runners.get(s.runner_id) ?? { runner_id: s.runner_id, key: s.key, observed: 0, slot_minutes: 0, idle_slot_minutes: 0, refusals: {} };
    runners.set(s.runner_id, r);
    r.observed += ms;
    r.slot_minutes += s.slots * minutes;
    r.idle_slot_minutes += s.idle_slots * minutes;
    for (const [code, count] of Object.entries(JSON.parse(s.refusals_json) as Record<string, number>)) {
      r.refusals[code] = (r.refusals[code] ?? 0) + count;
    }
  }
  return [...runners.values()].sort((a, b) => a.runner_id - b.runner_id)
    .map(({ observed, ...r }) => ({ ...r, live_minutes: observed / 60_000,
      unknown_minutes: (to - from - observed) / 60_000, idle_share: r.idle_slot_minutes / r.slot_minutes }));
}

export class Soak {
  private prunedDay = -Infinity;
  private positionsMemo: { version: number; snapshots: Map<string, string> } | null = null;

  constructor(private readonly store: Store, private readonly stations: { graph(repository: string, course: string): Graph | null }) {}

  private rows<T>(sql: string, ...args: unknown[]): T[] {
    return this.store.exec<T>(sql, ...args).toArray();
  }

  record(at: number, interval: number, samples: CapacitySample[], version = schedulingVersion(this.store)) {
    const until = at + interval + SOAK_SAMPLE_JITTER_MS;
    const day = Math.floor(at / DAY);
    if (this.prunedDay !== day) {
      const cutoff = day * DAY - KEEP - interval - SOAK_SAMPLE_JITTER_MS;
      this.store.exec('DELETE FROM queue_hours WHERE hour < ?', day * DAY - 8 * DAY);
      this.store.exec('DELETE FROM station_waits WHERE ended < ?', day * DAY - WAIT_HISTORY_MS);
      this.store.exec('DELETE FROM soak_capacity WHERE at < ?', cutoff);
      this.store.exec('DELETE FROM soak_position_observations WHERE at < ?', cutoff);
      this.store.exec(`DELETE FROM soak_positions WHERE at < ? AND EXISTS (
        SELECT 1 FROM soak_positions newer WHERE newer.repository_id = soak_positions.repository_id AND newer.at > soak_positions.at AND newer.at <= ?
      )`, cutoff, cutoff);
      this.prunedDay = day;
    }
    for (const s of samples) {
      this.store.exec(`INSERT INTO soak_capacity VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (repository_id, at, runner_id) DO NOTHING`,
        s.repository, at, s.runner_id, s.key, Math.min(until, s.until), s.slots, s.idle_slots, JSON.stringify(s.refusals));
    }
    this.recordPositions(at, until, version);
  }

  private recordPositions(at: number, until: number, version: number) {
    const memo = this.positionsMemo;
    if (!version || memo?.version !== version) {
      const snapshots = this.positionSnapshots();
      const previous = memo?.snapshots ?? new Map(this.rows<{ repository_id: string; arrivals_json: string }>(`
        SELECT p.repository_id, p.arrivals_json FROM repositories r JOIN soak_positions p ON p.repository_id = r.id
          AND p.at = (SELECT max(at) FROM soak_positions WHERE repository_id = r.id AND at < ?)
        WHERE p.arrivals_json IS NOT NULL`, at).map((r) => [r.repository_id, r.arrivals_json]));
      for (const [repo, snapshot] of snapshots) {
        if (previous.get(repo) !== snapshot) this.store.exec(`INSERT INTO soak_positions VALUES (?, ?, ?) ON CONFLICT (repository_id, at) DO NOTHING`, repo, at, snapshot);
      }
      for (const repo of previous.keys()) {
        if (!snapshots.has(repo)) this.store.exec(`INSERT INTO soak_positions VALUES (?, ?, NULL) ON CONFLICT (repository_id, at) DO NOTHING`, repo, at);
      }
      this.positionsMemo = { version, snapshots };
    }
    this.store.exec('INSERT INTO soak_position_observations VALUES (?, ?)', at, until);
  }

  private positionSnapshots() {
    const arrivals = new Map(this.rows<{ id: string }>('SELECT id FROM repositories WHERE retired_at IS NULL AND cutover_at IS NOT NULL')
      .map(({ id }) => [id, [] as Arrival[]]));
    const graphs = new Map<string, Graph | null>();
    for (const r of this.rows<Omit<Arrival, 'exempt'> & { repository_id: string; course_id: string; station: string; next_leg: string | null; exempt: number }>(`
      SELECT t.id AS ticket_id, t.repository_id, t.course_id, s.station, s.next_leg, s.changed_at AS arrived,
        (EXISTS (SELECT 1 FROM closed_tickets c WHERE c.ticket_id = t.id)
          OR EXISTS (SELECT 1 FROM ticket_blocks b WHERE b.ticket_id = t.id AND b.kind = 'ticket' AND (b.leg = '' OR b.leg = s.next_leg))) AS exempt
      FROM tickets t CROSS JOIN ticket_stations s ON s.ticket_id = t.id
      WHERE s.changed_at > 0
      ORDER BY t.id`)) {
      const group = arrivals.get(r.repository_id);
      if (!group) continue;
      const key = `${r.repository_id}:${r.course_id}`;
      if (!graphs.has(key)) graphs.set(key, this.stations.graph(r.repository_id, r.course_id));
      const g = graphs.get(key);
      // Even an exempt position can end a preceding position at its arrival time.
      const exempt = r.exempt || !g || g.ends.has(r.station) || (r.next_leg && g.legs.get(r.next_leg)?.person);
      group.push({ ticket_id: r.ticket_id, arrived: r.arrived, ...(exempt ? { exempt: true } : {}) });
    }
    return new Map([...arrivals].map(([repo, group]) => [repo, JSON.stringify(group)]));
  }

  private staleness(repo: string, start: number, end: number, maxStaleS: number) {
    const observations = this.rows<{ at: number; until: number; position_at: number | null }>(`
      SELECT o.at, o.until, (SELECT p.at FROM soak_positions p WHERE p.repository_id = ? AND p.at <= o.at
        ORDER BY p.at DESC LIMIT 1) AS position_at
      FROM soak_position_observations o
      WHERE o.at >= COALESCE((SELECT max(at) FROM soak_position_observations WHERE at <= ?), ?) AND o.at < ?
      ORDER BY o.at`, repo, start, start, end);
    // Join adjacent observations of the same position before scanning the ticket list. A later
    // observation supersedes the previous one even where their jitter allowances overlap.
    const spans: { start: number; end: number; position: number }[] = [];
    for (const [i, o] of observations.entries()) {
      const until = Math.min(o.until, observations[i + 1]?.at ?? end);
      const since = Math.max(start, o.at);
      if (o.position_at == null || since >= until) continue;
      const previous = spans.at(-1);
      if (previous?.position === o.position_at && previous.end === since) previous.end = until;
      else spans.push({ start: since, end: until, position: o.position_at });
    }
    const stale = new Map<string, CourseIssue>();
    let stale_measured = false;
    let position: number | undefined;
    let arrivals: Arrival[] | null = null;
    let nextArrivals = new Map<string, number>();
    const decode = (snapshot: { arrivals_json: string | null } | undefined) =>
      snapshot?.arrivals_json == null ? null : JSON.parse(snapshot.arrivals_json) as Arrival[];
    for (const span of spans) {
      if (span.position !== position) {
        position = span.position;
        const [snapshot, next] = this.rows<{ arrivals_json: string | null }>(`
          SELECT arrivals_json FROM soak_positions WHERE repository_id = ? AND at >= ? ORDER BY at LIMIT 2`, repo, position);
        arrivals = decode(snapshot);
        nextArrivals = new Map(decode(next)?.map((r) => [r.ticket_id, r.arrived]));
      }
      if (!arrivals) continue;
      if (span.end === end) stale_measured = true;
      for (const r of arrivals) {
        if (r.exempt) continue;
        // A later sample can confirm an arrival inside this interval, even after the report ends.
        const nextArrival = nextArrivals.get(r.ticket_id);
        const until = nextArrival != null && nextArrival > r.arrived ? Math.min(span.end, nextArrival) : span.end;
        const at = Math.max(span.start, Math.floor(r.arrived + maxStaleS * 1000) + 1);
        if (at < until && !stale.has(r.ticket_id)) stale.set(r.ticket_id, { ticket_id: r.ticket_id, at, code: 'stale' });
      }
    }
    return { stale: [...stale.values()].sort((a, b) => a.at - b.at), stale_measured };
  }

  private interventions(repo: string, from: number, to: number): Intervention[] {
    const rows = this.rows<{ ticket_id: string | null; at: number; kind: string; actor: string; act: string | null;
      hold: number | null; expedite: number | null; unconfirmed: string | null }>(`
      SELECT ticket_id, at, kind, actor, json_extract(detail_json, '$.act') AS act,
        json_extract(detail_json, '$.hold') AS hold, json_extract(detail_json, '$.expedite') AS expedite,
        json_extract(detail_json, '$.unconfirmed.end_reason') AS unconfirmed
      FROM events WHERE at >= ? AND at < ? AND (repository_id = ? OR (repository_id IS NULL AND (
        json_extract(detail_json, '$.act') = 'instance-settings' OR (json_extract(detail_json, '$.act') = 'key-revoked'
          AND EXISTS (SELECT 1 FROM json_each(detail_json, '$.affected_repositories') WHERE value = ?)))))
        AND kind IN ('admin','override','reaped','fence-cleared','confirmed','released','scope-resolved','snapshot-accepted')
      ORDER BY at, seq`, from, to, repo, repo);
    return rows.flatMap((r) => {
      const key = /^(?:owner|admin|human):(SHA256:.+)$/.exec(r.actor)?.[1];
      if (!key) return [];
      const act = r.kind === 'admin' ? (r.act && GOVERNANCE.has(r.act) ? r.act : null)
        : r.kind === 'override' ? (r.hold != null ? (r.hold ? 'hold' : 'unhold') : r.expedite != null ? (r.expedite ? 'expedite' : 'unexpedite') : null)
        : r.kind === 'reaped' ? 'force-reap'
        : r.kind === 'released' ? (r.unconfirmed != null ? 'release-completion' : null)
        : r.kind;
      if (!act) return [];
      return [{ ticket_id: r.ticket_id, at: r.at, act, key }];
    });
  }

  private course(repo: string, { from, to }: Window) {
    const issues: CourseIssue[] = [];
    const hand: Intervention[] = [];
    for (const r of this.rows<{ ticket_id: string; at: number; kind: string; leg: string | null }>(`
      SELECT ticket_id, at, kind, leg FROM ticket_history WHERE repository_id = ? AND at >= ? AND at < ?
      AND (kind = 'git-moved' OR (kind = 'fact-arrival' AND json_extract(detail_json, '$.outside') = 1)) ORDER BY at, id`, repo, from, to)) {
      hand.push({ ticket_id: r.ticket_id, at: r.at, act: r.leg ?? r.kind, key: null });
      issues.push({ ticket_id: r.ticket_id, at: r.at, code: r.kind, ...(r.leg ? { leg: r.leg } : {}) });
    }
    for (const r of this.rows<{ ticket_id: string; at: number; course_id: string | null; final_station: string | null }>(`
      SELECT ticket_id, closed_at AS at, course_id, final_station FROM closed_tickets
      WHERE ticket_id >= ? AND ticket_id < ? AND closed_at >= ? AND closed_at < ? AND closed_as = 'done' ORDER BY at, ticket_id`, `${repo}:`, `${repo};`, from, to)) {
      const graph = r.course_id ? this.stations.graph(repo, r.course_id) : null;
      if (!graph || (r.final_station && graph.ends.has(r.final_station))) continue;
      hand.push({ ticket_id: r.ticket_id, at: r.at, act: 'closed-outside-course', key: null });
      issues.push({ ticket_id: r.ticket_id, at: r.at, code: 'closed-outside-course' });
    }
    issues.push(...this.rows<CourseIssue>(`SELECT ticket_id, at, 'off-graph' AS code FROM events
      WHERE repository_id = ? AND kind = 'off-graph' AND ticket_id IS NOT NULL AND at >= ? AND at < ? ORDER BY at, seq`, repo, from, to));

    const graphs = new Map<string, Graph>();
    const runs = this.rows<{ ticket_id: string; at: number; kind: string; run: number; leg: string; reached: string | null; course_json: string }>(`
      SELECT h.ticket_id, h.at, h.kind, COALESCE(json_extract(h.detail_json, '$.run_count'), h.run) AS run,
        h.leg, h.reached, c.contract_course_json AS course_json
      FROM ticket_history h JOIN claims c ON c.id = h.claim_id
      WHERE h.repository_id = ? AND h.at >= ? AND h.at < ? AND h.kind IN ('leg-started', 'leg-finished')
        AND c.contract_course_json IS NOT NULL ORDER BY h.at, h.id`, repo, from, to);
    for (const r of runs) {
      let g = graphs.get(r.course_json);
      if (!g) { g = graphOf(JSON.parse(r.course_json)); graphs.set(r.course_json, g); }
      const leg = g.legs.get(resolveLeg(g, r.leg) ?? '');
      const code = r.kind === 'leg-started' && leg?.maxRuns != null && r.run > leg.maxRuns ? 'max-runs'
        : r.kind === 'leg-finished' && leg?.reconciles && r.reached && !leg.from.includes(r.reached) ? 'reconcile-arrival' : null;
      if (code) issues.push({ ticket_id: r.ticket_id, at: r.at, code, leg: r.leg });
    }
    // Compare the last two ended runs as of the window end, not any pair from the ticket's past.
    issues.push(...this.rows<CourseIssue>(`WITH ended AS (
      SELECT c.ticket_id, c.course_id, l.leg, COALESCE(l.finished_at,l.abandoned_at) AS at,
        CASE WHEN l.finished_at IS NOT NULL THEN 'reached:' || l.to_station ELSE c.end_reason END AS outcome,
        l.head_sha, c.ended_at_sha, c.snapshot_sha,
        ROW_NUMBER() OVER (PARTITION BY c.ticket_id,c.course_id,l.leg ORDER BY l.started_at DESC,c.id DESC,l.seq DESC) AS nth
      FROM claims c JOIN claim_legs l ON l.claim_id = c.id
      WHERE c.ticket_id >= ? AND c.ticket_id < ? AND COALESCE(l.finished_at,l.abandoned_at) < ?
    ) SELECT a.ticket_id, a.leg, a.at, 'loop' AS code FROM ended a JOIN ended b
      ON a.ticket_id = b.ticket_id AND a.course_id = b.course_id AND a.leg = b.leg
      WHERE a.nth = 1 AND b.nth = 2 AND a.at >= ? AND a.outcome = b.outcome
        AND COALESCE(NULLIF(a.head_sha,''),NULLIF(a.snapshot_sha,'')) = COALESCE(NULLIF(b.ended_at_sha,''),NULLIF(b.head_sha,''),NULLIF(b.snapshot_sha,''))
      ORDER BY a.at,a.ticket_id,a.leg`, `${repo}:`, `${repo};`, to, from));

    return { issues, hand };
  }

  of(repository: string, window: Window) {
    const { from, to, max_idle_share } = window;
    const { issues, hand } = this.course(repository, window);
    const chronological = (a: { at: number }, b: { at: number }) => a.at - b.at;
    const interventions = [...this.interventions(repository, from, to), ...hand].sort(chronological);
    issues.sort(chronological);
    const order: OrderRow[] = this.rows<{ ticket_id: string; at: number; position: number | null; skipped_json: string | null; overridden: number | null; winner: number | null }>(`
      SELECT c.ticket_id, c.claimed_at AS at, o.position, o.skipped_json, o.overridden,
             CASE WHEN c.advice_json->>'method' = 'coordinated' THEN c.advice_json->>'winner' END AS winner FROM claims c
      LEFT JOIN soak_claim_order o ON o.claim_id = c.id
      WHERE c.ticket_id >= ? AND c.ticket_id < ? AND c.claimed_at >= ? AND c.claimed_at < ? AND c.start_path = '[]'
      ORDER BY c.claimed_at,c.id`, `${repository}:`, `${repository};`, from, to).map(({ skipped_json, overridden, winner, ...r }) => {
      const prefix = JSON.parse(skipped_json ?? '[]') as (string | null)[];
      const skipped = prefix.filter((id): id is string => id !== null);
      return { ...r, skipped, skipped_outside: prefix.length - skipped.length, overridden: !!overridden,
        measured: skipped_json != null, inversion: !overridden && prefix.length > 0,
        ...(winner == null ? {} : { method: 'coordinated' as const, winner }) };
    });
    const samples = this.rows<Sample>(`WITH samples AS (
      SELECT *, LEAD(at) OVER (PARTITION BY runner_id ORDER BY at) AS next_at
      FROM soak_capacity WHERE repository_id = ? AND at < ? AND until > ?
    ) SELECT at, runner_id, key_fingerprint AS key, min(until, COALESCE(next_at, until)) AS until, slots, idle_slots, refusals_json
      FROM samples ORDER BY at,runner_id`, repository, to, from);
    const bucket = (start: number, end: number) => {
      const inside = ({ at }: { at: number }) => start <= at && at < end;
      const claims = order.filter(inside);
      return { interventions: interventions.filter(inside), order: { claims, inversions: claims.filter((r) => r.inversion).length,
        unmeasured: claims.filter((r) => !r.measured && r.method !== 'coordinated').length }, course: { deviations: issues.filter(inside) },
        capacity: summarizeCapacity(samples, start, end) };
    };
    const total = bucket(from, to);
    const days = [];
    for (let day = Math.floor(from / DAY) * DAY; day < to; day += DAY) {
      const start = Math.max(day, from);
      const end = Math.min(day + DAY, to);
      const b = bucket(start, end);
      days.push({ date: new Date(day).toISOString().slice(0, 10), ...b,
        course: { ...b.course, ...this.staleness(repository, start, end, window.max_stale_s) } });
    }
    // Total staleness lists each ticket once, at its first stale bucket in the window.
    const stale = new Map<string, CourseIssue>();
    for (const day of days) for (const issue of day.course.stale) if (!stale.has(issue.ticket_id)) stale.set(issue.ticket_id, issue);
    const course = { ...total.course, stale: [...stale.values()], stale_measured: days.every((day) => day.course.stale_measured) };
    const failing = [
      ...(total.interventions.length ? ['interventions'] : []),
      ...(total.order.inversions ? ['order'] : []),
      ...(total.order.unmeasured ? ['order-coverage'] : []),
      ...(total.course.deviations.length ? ['course'] : []),
      ...(course.stale.length ? ['stale'] : []),
      ...(!course.stale_measured ? ['stale-coverage'] : []),
      ...(total.capacity.some((r) => r.idle_share > max_idle_share) ? ['capacity'] : []),
      ...(!total.capacity.length || total.capacity.some((r) => r.unknown_minutes > 0) ? ['capacity-coverage'] : []),
    ];
    // Keep the original field in the v1 JSON, but compute the verdict from seconds alone.
    return { schema: 'baton.soak/v1', repository, ...window, max_stale_hours: window.max_stale_s / HOUR_S,
      capacity_source: SOAK_CAPACITY_SOURCE, total: { ...total, course }, days,
      verdict: failing.length ? 'FAIL' as const : 'PASS' as const, failing };
  }
}

export type SoakReport = ReturnType<Soak['of']>;
