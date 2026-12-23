import { rows } from '../helpers';

/** Bulk seed historical sessions for alarm read-budget measurements, without registering claims or courier forms. */
export async function seedReapedRunnerSessions(runnerId: number, times: { count: number; reapedAt: number; lastSeenAt: number }) {
  const cols = (await rows<{ name: string; pk: number }>('PRAGMA table_info(runners)')).filter((c) => !c.pk).map((c) => c.name);
  const values = cols.map((c) => c === 'session_name' || c === 'secret_hash' ? `${c} || '-' || ?1 || '-' || i`
    : c === 'reaped_at' ? '?1' : c === 'last_seen_at' ? '?2 + i' : c);
  await rows(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM seq WHERE i < ?3)
    INSERT INTO runners (${cols.join(', ')}) SELECT ${values.join(', ')} FROM runners, seq WHERE runners.id = ?4`,
  times.reapedAt, times.lastSeenAt, times.count, runnerId);
}
