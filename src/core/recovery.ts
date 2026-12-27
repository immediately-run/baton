// S-BTN-289. Read the actual queue membership, independently of ticket pagination,
// historical run windows and the (possibly different) leg that last failed.
import { claimIsStalled, STALLED_MS } from './claims';
import { isClaimLeaseLive } from './runnerLiveness';
import { largestExcesses } from './queues';
import type { Gate, Incident, Investigation, Observer, Store } from './ports';
import { detection, examine, type Hold } from './recoveryEvidence';
import type { Focus } from '../shared/recovery';
import { InvestigationFailure } from './investigationFailure';
import { BatonError } from './http';
import { withSignals, type RecoveryCore } from './recoverySignals';

type Group = { reason: string; count: number; oldest: number; examples: Hold[] };

export function queueEvidence(store: Store, repo: string, course: string, leg: string, now: number, summary = false) {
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
  const evidence = { notice: notice ?? null, held, groups: [...groups.values()], findings: [] as ReturnType<typeof examine> };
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
     WHERE m.ordinal <= 50 ORDER BY m.ordinal, m.reason`, repo, course, leg)) {
    groups.get(row.reason)!.examples.push(row);
  }
  evidence.findings = examine(store, repo, course, leg, evidence.groups.flatMap(g => g.examples), now);
  return evidence;
}

export function stalledRuns(store: Store, repo: string, course: string, now: number) {
  return store.exec<{
    ticket_id: string; leg: string | null; hostname: string; claimed_at: number; kind: string; claim_id: number;
    last_seen_at: number; last_activity_at: number | null; lease_timeout_ms: number; api_lease_cap_at: number | null;
  }>(`SELECT c.ticket_id, c.id AS claim_id, c.claimed_at, c.api_lease_cap_at, COALESCE(l.leg,c.leg,c.offered_leg) AS leg, w.hostname, w.kind,
      w.last_seen_at, w.last_activity_at, w.lease_timeout_ms
    FROM claims c JOIN runners w ON w.id = c.runner_id LEFT JOIN claim_legs l ON l.claim_id = c.id
      AND l.finished_at IS NULL AND l.abandoned_at IS NULL
    WHERE c.status = 'active' AND c.course_id = ? AND c.ticket_id >= ? AND c.ticket_id < ?
    ORDER BY c.id`, course, `${repo}:`, `${repo};`).toArray()
    .filter(r => claimIsStalled(isClaimLeaseLive(r, now), now, r.claimed_at, r.last_activity_at))
    .map(r => ({ ticket_id: r.ticket_id, claim_id: r.claim_id, leg: r.leg, hostname: r.hostname, claimed_at: r.claimed_at }));
}

// Spare alarm slots cover incidents without a queue warning, including
// station-controlled admission. No synthetic warning grants a batch action.
function watchQueues(store: Store, repo: string, now: number) {
  return store.exec<{ course_id: string; leg: string; depth: number; max_queue: number | null }>(`
    WITH candidates AS (
      SELECT course_id, COALESCE(leg, offered_leg) AS leg, 0 AS priority FROM claims
        WHERE status = 'active' AND ticket_id >= ? AND ticket_id < ? AND course_id IS NOT NULL AND claimed_at < ?
      UNION ALL
      SELECT m.course_id, m.leg, 1 FROM leg_queue_members m JOIN ticket_overrides o ON o.ticket_id = m.ticket_id
        WHERE m.repository_id = ? AND o.hold = 1 AND (o.hold_reason LIKE 'non-retryable:%' OR o.hold_reason = 'attempts-exhausted')
      UNION ALL
      SELECT q.course_id, q.leg, 2 FROM leg_queues q JOIN course_intake i USING (repository_id,course_id)
        WHERE q.repository_id = ? AND i.closed AND q.depth > 0
    )
    SELECT c.course_id, c.leg, COALESCE(q.depth,0) AS depth, q.max_queue FROM candidates c
    LEFT JOIN leg_queues q ON q.repository_id = ? AND q.course_id = c.course_id AND q.leg = c.leg
    WHERE c.leg IS NOT NULL AND (q.max_queue IS NULL OR q.depth <= q.max_queue)
    GROUP BY c.course_id,c.leg ORDER BY MIN(priority), depth DESC, c.course_id,c.leg LIMIT 33`,
    repo + ':', repo + ';', now - STALLED_MS, repo, repo, repo).toArray();
}

export function watchedIncident(store: Store, repo: string, course: string, leg: string, depth: number, limit: number | null,
  evidence: ReturnType<typeof queueEvidence>, stalls: ReturnType<typeof stalledRuns>, now: number) {
  const runs = stalls.filter(s => s.leg === leg);
  const p = incident(course, leg, depth, depth ? limit ?? 0 : 0, evidence, stalls);
  p.watch = true;
  p.occurrence = 0;
  p.reraised = 0;
  p.raised = Math.min(...runs.map(s => s.claimed_at), ...p.groups.map(g => g.oldest), now);
  return detection(store, repo, p, now);
}

// Only this projection crosses the optional observer boundary. No ticket text,
// operator names, hostnames, raw errors, credentials, or model-selected actions.
export function incident(course: string, leg: string, depth: number, limit: number,
  evidence: ReturnType<typeof queueEvidence>, courseStalls: ReturnType<typeof stalledRuns>): Incident {
  const { notice, groups } = evidence;
  // The dashboard lists course-wide stalls. Charge for the affected leg only.
  const stalled = courseStalls.filter(s => s.leg === leg);
  return {
    course, leg, depth, limit, occurrence: notice?.id, raised: notice?.raised_at, reraised: notice?.reraised,
    stalled: stalled.length, stalled_hosts: new Set(stalled.map(r => r.hostname)).size,
    findings: evidence.findings.slice(0, 20),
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
  private latest = new Map<string, { at: number; base: string; result: Investigation | null }>();
  private pending = false;
  private next = 0;
  private manual = new Set<string>();
  constructor(private readonly observer?: Observer) {}

  enabled(repo: string) { return repo === this.observer?.repository; }

  async budget(core: Gate, repo: string) {
    const observer = this.observer;
    if (!observer || observer.repository !== repo) throw new BatonError('not-found', 'No private observer is enrolled for this arena.');
    return core.outside(async () => await observer.budget?.() ?? null).catch(() => null);
  }

  async investigate(core: RecoveryCore & Gate, repo: string, input: { course: string; leg: string; notice: number; reraised: number; focus: Focus }, now: number) {
    const { store } = core;
    const observer = this.observer;
    if (!observer || repo !== observer.repository) throw new BatonError('forbidden', 'No private observer is enrolled for this arena.');
    const { course, leg, focus } = input;
    const q = store.exec<{ depth: number; max_queue: number | null }>(
      `SELECT depth, max_queue FROM leg_queues WHERE repository_id = ? AND course_id = ? AND leg = ?`, repo, course, leg).toArray()[0];
    const evidence = queueEvidence(store, repo, course, leg, now);
    const stalls = stalledRuns(store, repo, course, now);
    const p = q?.max_queue != null && q.depth > q.max_queue
      ? detection(store, repo, incident(course, leg, q.depth, q.max_queue, evidence, stalls), now)
      : watchedIncident(store, repo, course, leg, q?.depth ?? 0, q?.max_queue ?? null, evidence, stalls, now);
    if (p.occurrence !== input.notice || (p.watch ? !p.trigger || p.raised !== input.reraised : p.reraised !== input.reraised)) {
      throw new BatonError('invalid-params', 'This queue warning changed. Refresh the course before investigating.');
    }
    if (focus !== 'priority' && !p.findings?.length) throw new BatonError('invalid-params', 'No held groups remain for this question. Refresh the course.');
    const key = JSON.stringify(p);
    if (this.manual.has(key)) throw new BatonError('conflict', 'An investigation is already running for this queue.');
    this.manual.add(key);
    try {
      const packet = p.watch ? p : withSignals(core, repo, p, now);
      const result = await core.outside(async () => {
        const legacy = packet.signals && observer.supportsSignals && !await observer.supportsSignals();
        return observer.diagnose(legacy ? p : packet, focus);
      }).catch(error => {
        if (error instanceof InvestigationFailure) throw error;
        throw new BatonError('unavailable', 'Could not complete the request to the private observer. Check its availability.');
      });
      if (!result) throw new BatonError('unavailable', 'The observer returned no usable assessment for this evidence.');
      this.latest.set(JSON.stringify(packet), { at: now, base: key, result });
      return { created: result.created };
    } finally {
      this.manual.delete(key);
    }
  }

  lookup(core: RecoveryCore, repo: string, packet: Incident, now: number) {
    if (repo !== this.observer?.repository) return undefined;
    const base = JSON.stringify(packet);
    if (![...this.latest.values()].some(entry => entry.base === base && entry.result)) return null;
    try {
      const current = packet.watch ? packet : withSignals(core, repo, packet, now);
      const found = this.latest.get(JSON.stringify(current));
      if (!found?.result || now < found.at || now - found.at > 180_000 || (found.result.expires != null && found.result.expires <= now)) return null;
      return found.result;
    } catch {
      return null;
    }
  }

  async observe(core: RecoveryCore, now: number) {
    const observer = this.observer;
    if (!observer || this.pending || now < this.next) return;
    this.pending = true;
    this.next = now + 60_000;
    const prior = new Map(this.latest);
    try {
      const repo = observer.repository;
      const { store } = core;
      const limit = 8;
      const queues = largestExcesses(store, repo, limit);
      const stalls = new Map<string, ReturnType<typeof stalledRuns>>();
      const packets = queues.slice(0, limit).map(q => {
        const runs = stalls.get(q.course_id) ?? stalledRuns(store, repo, q.course_id, now);
        stalls.set(q.course_id, runs);
        const packet = detection(store, repo, incident(q.course_id, q.leg, q.depth, q.max_queue,
          queueEvidence(store, repo, q.course_id, q.leg, now), runs), now);
        return withSignals(core, repo, packet, now);
      });
      const candidates = watchQueues(store, repo, now);
      let examined = 0;
      for (const q of candidates) {
        if (packets.length === limit || examined === 32) break;
        examined++;
        const runs = stalls.get(q.course_id) ?? stalledRuns(store, repo, q.course_id, now);
        stalls.set(q.course_id, runs);
        const p = watchedIncident(store, repo, q.course_id, q.leg, q.depth, q.max_queue,
          queueEvidence(store, repo, q.course_id, q.leg, now), runs, now);
        if (p.trigger) packets.push(p);
      }
      // Silence and a healthy empty snapshot must be distinguishable to the independent watchdog.
      // Pin the wire format for this batch. Always retain the full local evidence
      // for comparison, even if an older receiver needs a smaller projection.
      const legacy = packets.some(p => p.signals) && observer.supportsSignals && !await observer.supportsSignals();
      const batch = packets.map(packet => {
        const { signals, ...base } = packet;
        const wire: Incident = legacy && signals ? base : packet;
        return { base, packet, wire };
      });
      await observer.snapshot?.(batch.map(b => b.wire), queues.length > limit || examined < candidates.length);
      const updated: typeof this.latest = new Map();
      await Promise.all(batch.map(async ({ wire: p, base, packet }) => {
        if (!p.occurrence && !p.watch) return;
        // The journal can also return a prior manual assessment. Without a
        // trigger this is a cache-only read, never an inference reservation.
        const result = await (p.trigger || p.signals ? observer.diagnose(p) : observer.cached?.(p))?.catch(() => null) ?? null;
        updated.set(JSON.stringify(packet), { at: now, base: JSON.stringify(base), result });
      }));
      // An operator may have finished a fresh investigation while the alarm
      // awaited its snapshot or another queue's slower response.
      for (const [key, current] of this.latest) {
        if (current !== prior.get(key) || (!updated.has(key) && now - current.at < 180_000 && current.result?.trigger === 'manual')) {
          updated.set(key, current);
        }
      }
      this.latest = updated;
    } catch {
      // Invalidate only the entries this failed refresh set out to replace.
      // A manual answer may have arrived during negotiation or delivery.
      for (const [key, entry] of prior) {
        if (this.latest.get(key) === entry) this.latest.delete(key);
      }
    } finally {
      this.pending = false;
    }
  }
}
