// S-BTN-450: read-only explanations of the existing capability match.
import { protocolCapabilityLabel } from '../shared/protocol.mjs';
import { groupBy } from './db';
import type { Store } from './ports';

// Every caller joins the arena as scope(repo) and the runner and key as w and c.
const RUNNER_ROSTER_SQL = `(g.credential_id IS NOT NULL
  OR ((c.created_by IS NULL OR (c.created_by NOT LIKE 'owner:%' AND c.created_by NOT LIKE 'admin:%'))
    AND EXISTS (SELECT 1 FROM runner_courses f WHERE f.runner_id = w.id AND f.repository_id = scope.repo)))`;
const RUNNER_GRANT_JOIN_SQL = `LEFT JOIN runner_grants g
  ON g.credential_id = w.credential_id AND g.repository_id = scope.repo AND g.revoked_at IS NULL`;
// Same live-claim-runner predicate as claimFleetSql, in static SQL for the dialect check.
const CLAIM_FLEET_SQL = `w.reaped_at IS NULL AND w.last_seen_at + w.lease_timeout_ms > ?
  AND w.kind != 'legacy' AND c.revoked_at IS NULL`;

export type RosterRunner = {
  id: number; hostname: string; session_name: string; harness: string; kind: string; isolation: string; lease_timeout_ms: number;
  last_seen_at: number; last_activity_at: number | null; reaped_at: number | null; profile_json: string | null;
  credential_kind: string; client_version: string | null; granted: string | null;
};

/** The visible arena roster, optionally narrowed to one runner (R-BTN-3). */
export function runnerRoster(store: Store, repo: string, only: number | null): RosterRunner[] {
  return store.exec<RosterRunner>(`
    WITH scope(repo) AS (VALUES (?))
    SELECT w.id, w.hostname, w.session_name, w.harness, w.kind, w.isolation, w.lease_timeout_ms,
           w.last_seen_at, w.last_activity_at, w.reaped_at, w.profile_json, w.client_version,
           c.kind AS credential_kind, g.capabilities AS granted
    FROM runners w JOIN credentials c ON c.id = w.credential_id CROSS JOIN scope
    ${RUNNER_GRANT_JOIN_SQL}
    WHERE c.revoked_at IS NULL AND (? IS NULL OR w.id = ?) AND ${RUNNER_ROSTER_SQL}
    ORDER BY w.hostname, w.session_name, w.id`, repo, only, only).toArray();
}

/** Cache per arena and capability for the lifetime of a single read. */
export function protocolBlockMessages(store: Store, now: number) {
  const cache = new Map<string, string>();
  return (repo: string, capability: string): string | undefined => {
    const message = protocolCapabilityLabel(capability);
    if (!message) return;
    const key = `${repo}\0${capability}`;
    const prior = cache.get(key);
    if (prior) return prior;
    const runners = store.exec<{ hostname: string; session_name: string; client_version: string | null }>(`
      WITH scope(repo) AS (VALUES (?))
      SELECT w.hostname, w.session_name, w.client_version FROM runners w JOIN credentials c ON c.id = w.credential_id CROSS JOIN scope
      ${RUNNER_GRANT_JOIN_SQL}
      WHERE ${CLAIM_FLEET_SQL} AND ${RUNNER_ROSTER_SQL}
        AND NOT EXISTS (SELECT 1 FROM runner_capabilities p WHERE p.runner_id = w.id AND p.capability = ?)
      ORDER BY w.hostname, w.session_name, w.id`, repo, now, capability).toArray();
    const list = runners.map((r) => `${r.hostname} / ${r.session_name} (${r.client_version ?? 'build not reported'})`).join(', ');
    const why = list
      ? `These live runner builds do not declare support for ${message}: ${list}. A runner operator can upgrade one to a build that supports it.`
      : `No visible live runner can supply ${message} for this block. A runner operator can bring a build that supports it online in this arena.`;
    cache.set(key, why);
    return why;
  };
}

/** One batch over queued ready legs, including those blocked only by a capability. A runner
 * can lack a message even when another runner already serves it, so do not read only blocks. */
export function missingProtocolByRunner(store: Store, now: number, repo: string | null = null) {
  const missing = store.exec<{ runner_id: number; capability: string }>(`
    WITH needs(repo, capability) AS (
      SELECT q.repository_id, r.name AS capability FROM ticket_requires r INDEXED BY requires_by_name
      CROSS JOIN queue_observation_facts q ON q.ticket_id = r.ticket_id
      WHERE r.name >= 'runner:' AND r.name < 'runner;' AND r.name GLOB 'runner:*:*.*'
      ${repo == null ? '' : 'AND q.repository_id = ?'}
      UNION
      SELECT l.repository_id, l.capability FROM course_leg_capabilities l
      WHERE l.capability GLOB 'runner:*:*.*'
      ${repo == null ? '' : 'AND l.repository_id = ?'}
        AND EXISTS (SELECT 1 FROM tickets t JOIN queue_observation_facts q ON q.ticket_id = t.id
          WHERE t.repository_id = l.repository_id AND t.course_id = l.course_id AND q.payload->>'leg' = l.leg)
    )
    SELECT DISTINCT w.id AS runner_id, scope.capability FROM needs scope
    CROSS JOIN runners w JOIN credentials c ON c.id = w.credential_id
    ${RUNNER_GRANT_JOIN_SQL}
    WHERE ${CLAIM_FLEET_SQL} AND ${RUNNER_ROSTER_SQL}
      AND NOT EXISTS (SELECT 1 FROM runner_capabilities p WHERE p.runner_id = w.id AND p.capability = scope.capability)
    ORDER BY scope.capability`, ...(repo == null ? [now] : [repo, repo, now])).toArray();
  return groupBy(missing, 'runner_id');
}

export function protocolStatus(declared: readonly { capability: string }[], missing: readonly { capability: string }[]) {
  const names = (caps: readonly { capability: string }[]) => [...new Set(caps.flatMap(({ capability }) => protocolCapabilityLabel(capability) ?? []))].sort();
  return { protocol_capabilities: names(declared), missing_protocol: names(missing) };
}
