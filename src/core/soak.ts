// R-BTN-368: a repository-scoped release report, over recorded facts and sampled claim gates.
import type { Store } from './ports';
import { graphOf, resolveLeg, type Graph } from './graph';
import { BatonError } from './http';

const DAY = 86_400_000;
const KEEP = 30 * DAY;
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
  max_stale_hours: number;
}

export function soakWindow(query: URLSearchParams, now: number): Window {
  const time = (name: string, fallback: number) => {
    const raw = query.get(name);
    if (raw == null) return fallback;
    // A local date/time without an offset would depend on the host's timezone.
    return /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(raw) ? Date.parse(raw) : NaN;
  };
  const to = time('to', now);
  const from = time('from', to - 3 * DAY);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to || to > now || from < now - KEEP) {
    throw new BatonError('invalid-params', 'from and to must delimit a non-empty window within the last 30 days');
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
  return { from, to, max_idle_share: threshold('max-idle-share', 5, 100) / 100,
    max_stale_hours: threshold('max-stale-hours', 24, Number.MAX_SAFE_INTEGER) };
}

type Intervention = { ticket_id: string | null; at: number; act: string; key: string | null };
type CourseIssue = { ticket_id: string; at: number; code: string; leg?: string };
type OrderRow = { ticket_id: string; at: number; position: number | null; skipped: string[]; overridden: boolean; inversion: boolean; measured: boolean };
type Sample = Omit<CapacitySample, 'repository' | 'refusals'> & { at: number; refusals_json: string };

const GOVERNANCE = new Set(['resolve', 'resolve-all', 'settings', 'instance-settings', 'policy-changed',
  'grant', 'grant-revoked', 'owner-added', 'owner-removed', 'courier-added', 'courier-revoked',
  'key-revoked', 'bar-set', 'bar-lifted', 'repository-changed']);

function summarizeCapacity(samples: Sample[], from: number, to: number) {
  const runners = new Map<number, { runner_id: number; key: string | null; live_minutes: number; slot_minutes: number; idle_slot_minutes: number; refusals: Record<string, number> }>();
  for (const s of samples) {
    const minutes = (Math.min(s.until, to) - Math.max(s.at, from)) / 60_000;
    if (minutes <= 0) continue;
    const r = runners.get(s.runner_id) ?? { runner_id: s.runner_id, key: s.key, live_minutes: 0, slot_minutes: 0, idle_slot_minutes: 0, refusals: {} };
    runners.set(s.runner_id, r);
    r.live_minutes += minutes;
    r.slot_minutes += s.slots * minutes;
    r.idle_slot_minutes += s.idle_slots * minutes;
    for (const [code, count] of Object.entries(JSON.parse(s.refusals_json) as Record<string, number>)) {
      r.refusals[code] = (r.refusals[code] ?? 0) + count;
    }
  }
  return [...runners.values()].sort((a, b) => a.runner_id - b.runner_id)
    .map((r) => ({ ...r, idle_share: r.idle_slot_minutes / r.slot_minutes }));
}

export class Soak {
  private prunedDay = -Infinity;

  constructor(private readonly store: Store, private readonly stations: { graph(repository: string, course: string): Graph | null }) {}

  private rows<T>(sql: string, ...args: unknown[]): T[] {
    return this.store.exec<T>(sql, ...args).toArray();
  }

  record(at: number, interval: number, samples: CapacitySample[]) {
    const day = Math.floor(at / DAY);
    if (this.prunedDay !== day) {
      this.store.exec('DELETE FROM soak_capacity WHERE at < ?', day * DAY - KEEP - interval);
      this.prunedDay = day;
    }
    for (const s of samples) {
      this.store.exec(`INSERT INTO soak_capacity VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (repository_id, at, runner_id) DO NOTHING`,
        s.repository, at, s.runner_id, s.key, Math.min(at + interval, s.until), s.slots, s.idle_slots, JSON.stringify(s.refusals));
    }
  }

  private interventions(repo: string, from: number, to: number): Intervention[] {
    const rows = this.rows<{ ticket_id: string | null; at: number; kind: string; actor: string; act: string | null;
      hold: number | null; expedite: number | null; unconfirmed: string | null; repository_id: string | null }>(`
      SELECT ticket_id, at, kind, actor, repository_id, json_extract(detail_json, '$.act') AS act,
        json_extract(detail_json, '$.hold') AS hold, json_extract(detail_json, '$.expedite') AS expedite,
        json_extract(detail_json, '$.unconfirmed.end_reason') AS unconfirmed
      FROM events WHERE at >= ? AND at < ? AND (repository_id = ? OR repository_id IS NULL)
        AND kind IN ('admin','override','reaped','fence-cleared','confirmed','released','scope-resolved')
      ORDER BY at, seq`, from, to, repo);
    return rows.flatMap((r) => {
      const key = /^(?:owner|admin|human):(SHA256:.+)$/.exec(r.actor)?.[1];
      if (!key) return [];
      const act = r.kind === 'admin' ? (r.act && GOVERNANCE.has(r.act) ? r.act : null)
        : r.kind === 'override' ? (r.hold != null ? (r.hold ? 'hold' : 'unhold') : r.expedite != null ? (r.expedite ? 'expedite' : 'unexpedite') : null)
        : r.kind === 'reaped' ? 'force-reap'
        : r.kind === 'released' ? (r.unconfirmed != null ? 'release-completion' : null)
        : r.kind;
      if (!act || (r.repository_id == null && act !== 'instance-settings')) return [];
      return [{ ticket_id: r.ticket_id, at: r.at, act, key }];
    });
  }

  private course(repo: string, { from, to, max_stale_hours }: Window) {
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
      SELECT h.ticket_id, h.at, h.kind, h.run, h.leg, h.reached, c.contract_course_json AS course_json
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
        AND COALESCE(a.head_sha,a.snapshot_sha) = COALESCE(b.ended_at_sha,b.head_sha,b.snapshot_sha)
      ORDER BY a.at,a.ticket_id,a.leg`, `${repo}:`, `${repo};`, to, from));

    // The live projection can verify waiting-person and declared prerequisites for positions
    // that still stand; do not guess those exceptions for superseded positions.
    for (const r of this.rows<{ ticket_id: string; course_id: string; station: string; next_leg: string | null; arrived: number }>(`
      SELECT t.id AS ticket_id, t.course_id, s.station, s.next_leg, s.changed_at AS arrived
      FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
      WHERE t.repository_id = ? AND s.changed_at > 0 AND s.changed_at < ?
        AND NOT EXISTS (SELECT 1 FROM closed_tickets c WHERE c.ticket_id = t.id)
        AND NOT EXISTS (SELECT 1 FROM ticket_blocks b WHERE b.ticket_id = t.id AND b.kind = 'ticket' AND (b.leg = '' OR b.leg = s.next_leg))
      ORDER BY t.id`, repo, to - max_stale_hours * 3_600_000)) {
      const g = this.stations.graph(repo, r.course_id);
      if (!g || g.ends.has(r.station) || (r.next_leg && g.legs.get(r.next_leg)?.person)) continue;
      issues.push({ ticket_id: r.ticket_id, at: to - 1, code: 'stale' });
    }
    return { issues, hand };
  }

  of(repository: string, window: Window) {
    const { from, to, max_idle_share } = window;
    const { issues, hand } = this.course(repository, window);
    const chronological = (a: { at: number }, b: { at: number }) => a.at - b.at;
    const interventions = [...this.interventions(repository, from, to), ...hand].sort(chronological);
    issues.sort(chronological);
    const order: OrderRow[] = this.rows<{ ticket_id: string; at: number; position: number | null; skipped_json: string | null; overridden: number | null }>(`
      SELECT c.ticket_id, c.claimed_at AS at, o.position, o.skipped_json, o.overridden FROM claims c
      LEFT JOIN soak_claim_order o ON o.claim_id = c.id
      WHERE c.ticket_id >= ? AND c.ticket_id < ? AND c.claimed_at >= ? AND c.claimed_at < ? AND c.start_path = '[]'
      ORDER BY c.claimed_at,c.id`, `${repository}:`, `${repository};`, from, to).map(({ skipped_json, overridden, ...r }) => {
      const skipped = JSON.parse(skipped_json ?? '[]') as string[];
      return { ...r, skipped, overridden: !!overridden, measured: skipped_json != null, inversion: !overridden && skipped.length > 0 };
    });
    const samples = this.rows<Sample>(`WITH samples AS (
      SELECT *, LEAD(at) OVER (PARTITION BY runner_id ORDER BY at) AS next_at
      FROM soak_capacity WHERE repository_id = ? AND at < ? AND until > ?
    ) SELECT at, runner_id, key_fingerprint AS key, min(until, COALESCE(next_at, until)) AS until, slots, idle_slots, refusals_json
      FROM samples ORDER BY at,runner_id`, repository, to, from);
    const bucket = (start: number, end: number) => {
      const inside = ({ at }: { at: number }) => start <= at && at < end;
      const claims = order.filter(inside);
      const course = issues.filter(inside);
      return { interventions: interventions.filter(inside), order: { claims, inversions: claims.filter((r) => r.inversion).length,
        unmeasured: claims.filter((r) => !r.measured).length }, course: { deviations: course.filter((r) => r.code !== 'stale'), stale: course.filter((r) => r.code === 'stale') },
        capacity: summarizeCapacity(samples, start, end) };
    };
    const total = bucket(from, to);
    const days = [];
    for (let day = Math.floor(from / DAY) * DAY; day < to; day += DAY) {
      days.push({ date: new Date(day).toISOString().slice(0, 10), ...bucket(Math.max(day, from), Math.min(day + DAY, to)) });
    }
    const failing = [
      ...(total.interventions.length ? ['interventions'] : []),
      ...(total.order.inversions ? ['order'] : []),
      ...(total.order.unmeasured ? ['order-coverage'] : []),
      ...(total.course.deviations.length ? ['course'] : []),
      ...(total.course.stale.length ? ['stale'] : []),
      ...(total.capacity.some((r) => r.idle_share > max_idle_share) ? ['capacity'] : []),
      ...(days.some((day) => !day.capacity.length) ? ['capacity-coverage'] : []),
    ];
    return { schema: 'baton.soak/v1', repository, ...window, capacity_source: SOAK_CAPACITY_SOURCE, total, days,
      verdict: failing.length ? 'FAIL' as const : 'PASS' as const, failing };
  }
}

export type SoakReport = ReturnType<Soak['of']>;
