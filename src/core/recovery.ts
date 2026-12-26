// S-BTN-289. Read the actual queue membership, independently of ticket pagination,
// historical run windows and the (possibly different) leg that last failed.
import { claimIsStalled } from './claims';
import { isClaimLeaseLive } from './runnerLiveness';
import { largestExcesses } from './queues';
import type { BatonCore } from './baton';
import { withSignals } from './recoverySignals';
import type { Incident, Investigation, Observer, Store } from './ports';

type Hold = {
  ticket_id: string; reason: string; since: number; decision: number | null;
  last_leg: string | null; last_end: string | null; detail: string | null;
};
type Group = { reason: string; count: number; oldest: number; examples: Hold[] };

export function queueEvidence(store: Store, repo: string, course: string, leg: string, summary = false) {
  const notice = store.exec<{ id: number; raised_at: number; reraised: number }>(
    `SELECT id, raised_at, reraised FROM conditions WHERE repository_id = ? AND type = 'baton.queue-over'
     AND ref = ? AND outcome = 'open' ORDER BY id DESC LIMIT 1`, repo, `${course}:${leg}`).toArray()[0];
  const groups = new Map<string, Group>();
  const counts = store.exec<{ reason: string; oldest: number; count: number }>(
    `SELECT COALESCE(o.hold_reason,'unknown') AS reason, MIN(COALESCE(o.hold_since,o.set_at)) AS oldest, COUNT(*) AS count
     FROM leg_queue_members m JOIN ticket_overrides o ON o.ticket_id = m.ticket_id AND o.hold = 1
     WHERE m.repository_id = ? AND m.course_id = ? AND m.leg = ?
     GROUP BY reason ORDER BY count DESC, oldest, reason`, repo, course, leg).toArray();
  const held = counts.reduce((n, g) => n + g.count, 0);
  for (const g of counts) groups.set(g.reason, { ...g, examples: [] });
  const evidence = { notice: notice ?? null, held, groups: [...groups.values()] };
  if (summary || !held) return evidence;
  for (const row of store.exec<Hold>(
    `WITH members AS (
       SELECT m.ticket_id, m.course_id, COALESCE(o.hold_reason, 'unknown') AS reason, COALESCE(o.hold_since,o.set_at) AS since,
         (SELECT d.id FROM conditions d WHERE d.repository_id = m.repository_id AND d.ticket_id = m.ticket_id
          AND d.outcome = 'open' AND d.type = CASE WHEN o.hold_reason = 'non-retryable:contract-input' THEN 'baton.contract' ELSE 'baton.retries' END
          ORDER BY d.id DESC LIMIT 1) AS decision
       FROM leg_queue_members m JOIN ticket_overrides o ON o.ticket_id = m.ticket_id AND o.hold = 1
       WHERE m.repository_id = ? AND m.course_id = ? AND m.leg = ?
     ), ranked AS (
       SELECT *, ROW_NUMBER() OVER (PARTITION BY reason ORDER BY decision IS NULL, since, ticket_id) AS ordinal
       FROM members
     )
     SELECT m.ticket_id, m.reason, m.since, m.decision,
       COALESCE((SELECT l.leg FROM claim_legs l WHERE l.claim_id = k.id ORDER BY l.seq DESC LIMIT 1), k.offered_leg) AS last_leg,
       k.end_reason AS last_end, substr(k.end_detail,1,200) AS detail
     FROM ranked m
     LEFT JOIN claims k ON k.id = (SELECT MAX(p.id) FROM claims p WHERE p.ticket_id = m.ticket_id
       AND p.course_id = m.course_id AND p.ended_at IS NOT NULL)
     WHERE m.ordinal <= 50 ORDER BY m.ordinal`, repo, course, leg)) {
    groups.get(row.reason)!.examples.push(row);
  }
  return evidence;
}

export function stalledRuns(store: Store, repo: string, course: string, now: number) {
  return store.exec<{
    ticket_id: string; leg: string | null; hostname: string; claimed_at: number; kind: string; claim_id: number;
    last_seen_at: number; last_activity_at: number | null; lease_timeout_ms: number; api_lease_cap_at: number | null;
  }>(`SELECT c.ticket_id, c.id AS claim_id, c.claimed_at, c.api_lease_cap_at, l.leg, w.hostname, w.kind,
      w.last_seen_at, w.last_activity_at, w.lease_timeout_ms
    FROM claims c JOIN runners w ON w.id = c.runner_id LEFT JOIN claim_legs l ON l.claim_id = c.id
      AND l.finished_at IS NULL AND l.abandoned_at IS NULL
    WHERE c.status = 'active' AND c.course_id = ? AND c.ticket_id >= ? AND c.ticket_id < ?
    ORDER BY c.id`, course, `${repo}:`, `${repo};`).toArray()
    .filter(r => claimIsStalled(isClaimLeaseLive(r, now), now, r.claimed_at, r.last_activity_at))
    .map(r => ({ ticket_id: r.ticket_id, claim_id: r.claim_id, leg: r.leg, hostname: r.hostname }));
}

// Only this projection crosses the optional observer boundary. No ticket text,
// operator names, hostnames, raw errors, credentials, or model-selected actions.
export function incident(course: string, leg: string, depth: number, limit: number,
  evidence: ReturnType<typeof queueEvidence>, stalled: ReturnType<typeof stalledRuns>): Incident {
  const { notice, groups } = evidence;
  return {
    course, leg, depth, limit, occurrence: notice?.id, raised: notice?.raised_at, reraised: notice?.reraised,
    stalled: stalled.length, stalled_hosts: new Set(stalled.map(r => r.hostname)).size,
    groups: groups.map(g => ({
      reason: /^(owner|parked|attempts-exhausted|non-retryable:[a-z-]+)$/.test(g.reason) ? g.reason : 'other',
      count: g.count, oldest: g.oldest, sampled: g.examples.length,
      decisions: g.examples.filter(h => h.decision != null).length,
      other_leg: g.examples.filter(h => h.last_leg && h.last_leg !== leg).length,
      distinct_details: new Set(g.examples.flatMap(h => h.detail ? [h.detail] : [])).size,
    })),
  };
}

// The observer owns durable deduplication and spend. This ephemeral copy is
// display-only, keyed again by current evidence. A cold start loses no actions.
export class Recovery {
  private latest = new Map<string, { at: number; signals: Incident['signals']; result: Investigation | null }>();
  private pending = false;
  private next = 0;
  constructor(private readonly observer?: Observer) {}

  enabled(repo: string) { return repo === this.observer?.repository; }

  lookup(core: BatonCore, repo: string, packet: Incident, now: number) {
    if (repo !== this.observer?.repository) return undefined;
    const found = this.latest.get(JSON.stringify(packet));
    if (!found?.result || now < found.at || now - found.at > 180_000 || (found.result.expires != null && found.result.expires <= now)) return null;
    try {
      const current = this.observer.supportsSignals === false ? packet : withSignals(core, repo, packet, now);
      return JSON.stringify(current.signals) === JSON.stringify(found.signals) ? found.result : null;
    } catch {
      return null;
    }
  }

  async observe(core: BatonCore, now: number) {
    const observer = this.observer;
    if (!observer || this.pending || now < this.next) return;
    this.pending = true;
    this.next = now + 60_000;
    try {
      const repo = observer.repository;
      const { store } = core;
      const limit = 8;
      const extended = observer.supportsSignals !== false;
      const queues = largestExcesses(store, repo, limit);
      const stalls = new Map<string, ReturnType<typeof stalledRuns>>();
      const packets = queues.slice(0, limit).map(q => {
        const runs = stalls.get(q.course_id) ?? stalledRuns(store, repo, q.course_id, now);
        stalls.set(q.course_id, runs);
        const packet = incident(q.course_id, q.leg, q.depth, q.max_queue, queueEvidence(store, repo, q.course_id, q.leg), runs);
        return extended ? withSignals(core, repo, packet, now) : packet;
      });
      // Silence and a healthy empty snapshot must be distinguishable to the independent watchdog.
      await observer.snapshot?.(packets, queues.length > packets.length);
      // The receiver may have just upgraded. Wait for one consistent snapshot
      // before spending reservations on answers the read would discard.
      if (extended !== (observer.supportsSignals !== false)) {
        this.latest.clear();
        return;
      }
      const updated: typeof this.latest = new Map();
      await Promise.all(packets.map(async p => {
        if (!p.occurrence || (!p.signals && !p.stalled && !p.groups.some(g => g.count > 1 && g.decisions > 0 &&
          (g.reason === 'attempts-exhausted' || g.reason.startsWith('non-retryable:'))))) return;
        const result = await observer.diagnose(p).catch(() => null);
        const { signals, ...base } = p;
        updated.set(JSON.stringify(base), { at: now, signals, result });
      }));
      this.latest = updated;
    } catch {
      this.latest.clear();
    } finally {
      this.pending = false;
    }
  }
}
