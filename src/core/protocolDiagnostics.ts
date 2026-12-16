// S-BTN-450: read-only explanations of the existing capability match.
import { PROTOCOL, protocolCapability } from '../shared/protocol.mjs';
import { groupBy } from './db';
import type { Store } from './ports';
import { claimFleetSql } from './runnerLiveness';
import { grantedKeySql } from './validate';

const messages = new Map(Object.values(PROTOCOL).map((entry) => [protocolCapability(entry), entry.id]));

function messageOf(capability: string): string | undefined {
  // A course may name a message from a newer manifest. Its spelling is lossy for ctx names,
  // so prefer the manifest's exact id and use the capability spelling only as a fallback.
  const future = /^runner:((?:std|ctx|result|channel):[a-z0-9][a-z0-9-]*)\.([1-9][0-9]*)$/.exec(capability);
  return messages.get(capability) ?? (future ? `${future[1]}@${future[2]}` : undefined);
}

/** Same arena roster for runner cards and protocol explanations. Fixed SQL expressions only. */
export function runnerRosterSql(repo: '?' | 'scope.repo' | 'n.repository_id') {
  return `(EXISTS (SELECT 1 FROM runner_grants g WHERE g.credential_id = c.id AND g.repository_id = ${repo} AND g.revoked_at IS NULL)
    OR (NOT COALESCE(${grantedKeySql('c.created_by')}, 0) AND EXISTS (
      SELECT 1 FROM runner_courses f WHERE f.runner_id = w.id AND f.repository_id = ${repo})))`;
}

/** Cache per arena and capability for the lifetime of a single read or alarm. */
export function protocolBlockMessages(store: Store, now: number) {
  const cache = new Map<string, string>();
  return (repo: string, capability: string): string | undefined => {
    const message = messageOf(capability);
    if (!message) return;
    const key = `${repo}\0${capability}`;
    const prior = cache.get(key);
    if (prior) return prior;
    const runners = store.exec<{ hostname: string; session_name: string; client_version: string | null }>(`
      WITH scope(repo) AS (VALUES (?))
      SELECT w.hostname, w.session_name, w.client_version FROM runners w JOIN credentials c ON c.id = w.credential_id CROSS JOIN scope
      WHERE ${claimFleetSql()} AND ${runnerRosterSql('scope.repo')}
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
    WITH needs AS (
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
    SELECT DISTINCT w.id AS runner_id, n.capability FROM needs n
    CROSS JOIN runners w JOIN credentials c ON c.id = w.credential_id
    WHERE ${claimFleetSql()} AND ${runnerRosterSql('n.repository_id')}
      AND NOT EXISTS (SELECT 1 FROM runner_capabilities p WHERE p.runner_id = w.id AND p.capability = n.capability)
    ORDER BY n.capability`, ...(repo == null ? [now] : [repo, repo, now])).toArray();
  return groupBy(missing, 'runner_id');
}

export function protocolStatus(declared: readonly { capability: string }[], missing: readonly { capability: string }[]) {
  const names = (caps: readonly { capability: string }[]) => [...new Set(caps.flatMap(({ capability }) => messageOf(capability) ?? []))].sort();
  return { protocol_capabilities: names(declared), missing_protocol: names(missing) };
}
