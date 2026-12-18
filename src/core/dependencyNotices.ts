import { notifyCore } from './conditions';
import { DEPENDENCY_UNCONSENTED, lacksDependencyConsent, type Sql } from './dependencies';
import type { Store } from './ports';

export const DEPENDENCY_NOTICE_BACKFILL = 214;

interface UnconsentedPair {
  dependent: string;
  target: string;
  tickets: { count: number; ids: string[] };
}

const pairKey = (dependent: string, target: string) => `${dependent}:${target}`;

/** Use the accepted live boards, not a post being checked or the set of open notices. */
export function unconsentedPairs(sql: Sql, dependent?: string) {
  const pairs = new Map<string, UnconsentedPair>();
  const visible = new Set<string>();
  for (const row of sql<{ dependent: string; target: string; id: string }>(`
    SELECT DISTINCT t.repository_id AS dependent, target.id AS target, t.id
    FROM tickets t JOIN repositories source ON source.id = t.repository_id
    JOIN json_each(t.depends_on) d
    JOIN repositories target ON target.id = substr(d.value, 1, instr(d.value, ':') - 1)
    WHERE source.retired_at IS NULL AND target.retired_at IS NULL AND target.id <> source.id
    ${dependent === undefined ? '' : 'AND t.repository_id = ?'} ORDER BY dependent, target, t.id`,
  ...(dependent === undefined ? [] : [dependent]))) {
    const key = pairKey(row.dependent, row.target);
    if (visible.has(key)) continue;
    let pair = pairs.get(key);
    if (!pair) {
      if (!lacksDependencyConsent(sql, row.target, row.dependent)) {
        visible.add(key);
        continue;
      }
      pair = { dependent: row.dependent, target: row.target, tickets: { count: 0, ids: [] } };
      pairs.set(key, pair);
    }
    pair.tickets.count++;
    if (pair.tickets.ids.length < 50) pair.tickets.ids.push(row.id);
  }
  return pairs;
}

/** Called inside the mutation's transaction, including the upgrade. */
export function refreshDependencyNotices(store: Store, now: number, options: {
  dependent?: string; before?: ReadonlyMap<string, UnconsentedPair>;
} = {}) {
  const { dependent, before } = options;
  const sql: Sql = <T>(query: string, ...args: unknown[]) => store.exec<T>(query, ...args).toArray();
  const pairs = unconsentedPairs(sql, dependent);
  for (const { id, repository_id, ref } of sql<{ id: number; repository_id: string; ref: string }>(`
    SELECT id, repository_id, ref FROM conditions WHERE type = ? AND outcome = 'open' AND ticket_id IS NULL
    ${dependent === undefined ? '' : 'AND repository_id = ?'}`, DEPENDENCY_UNCONSENTED, ...(dependent === undefined ? [] : [dependent]))) {
    if (!pairs.has(pairKey(repository_id, ref))) {
      store.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended' WHERE id = ?`, now, id);
    }
  }
  for (const pair of pairs.values()) {
    notifyCore(store, now, { repo: pair.dependent, type: DEPENDENCY_UNCONSENTED, ref: pair.target,
      detail: { target: pair.target, count: pair.tickets.count } });
  }
  return before ? [...pairs].filter(([key]) => !before.has(key)).map(([, pair]) => pair) : [];
}
