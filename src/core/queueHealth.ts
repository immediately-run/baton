// B-361: claim outcomes and the alarm's queue diagnoses. No claim gate reads these tables.
import type { Store } from './ports';
import { claimFleetSql } from './runnerLiveness';
import { nonScheduling } from './stateVersion';
import { grantedKeySql } from './validate';

const WAIT_MS = 15 * 60_000;
const granted = `(NOT COALESCE(${grantedKeySql('c.created_by')}, 0) OR EXISTS (
  SELECT 1 FROM runner_grants g WHERE g.credential_id = c.id AND g.repository_id = q.repository_id AND g.revoked_at IS NULL))`;

export type Queued = { repository_id: string; ticket_id: string; leg: string; queued_since: number };
export type Diagnosis = Queued & { code: string | null };
type Count = { code: string; count: number };
type Notice = { repository_id: string; type: string; ticket_id?: string; leg?: string; ref?: string; codes?: Count[] };

export class QueueHealth {
  constructor(private readonly store: Store) {}

  private rows<T>(sql: string, ...args: unknown[]): T[] {
    return this.store.exec<T>(sql, ...args).toArray();
  }

  queuedFor(runner: number, now: number): Queued[] {
    return this.rows<Queued>(`SELECT q.* FROM observed_queue q JOIN runners w ON w.id = ?
      JOIN credentials c ON c.id = w.credential_id WHERE ${claimFleetSql()} AND ${granted}`, runner, now);
  }

  /** On a new successful claim (before inserting the holder) or after a refused claim rolls back. */
  record(runner: number, now: number, diagnoses: readonly Diagnosis[], refusal: string | null, untargeted: boolean, count = 1) {
    if (!diagnoses.length) return;
    nonScheduling(this.store, () => {
      if (untargeted) {
        const passes = diagnoses.filter((d) => d.code === null).map((d) => d.ticket_id);
        if (passes.length) {
          const ids = JSON.stringify(passes);
          this.store.exec('DELETE FROM queue_refusals WHERE ticket_id IN (SELECT value FROM json_each(?))', ids);
          this.store.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended'
            WHERE outcome = 'open' AND type = 'baton.unclaimable' AND ticket_id IN (SELECT value FROM json_each(?))`, now, ids);
        }
        const failures = diagnoses.filter((d) => d.code !== null);
        if (failures.length) this.store.exec(`INSERT INTO queue_refusals (repository_id, ticket_id, leg, queued_since, runner_id, code, count)
          SELECT value->>'repository_id', value->>'ticket_id', value->>'leg', value->>'queued_since', ?, value->>'code', ? FROM json_each(?) WHERE true
          ON CONFLICT (ticket_id, leg, queued_since, runner_id, code) DO UPDATE SET count = count + excluded.count`, runner, count, JSON.stringify(failures));
      }
      if (refusal !== null) {
        const byRepo = new Map<string, Set<string>>();
        for (const d of diagnoses) {
          const codes = byRepo.get(d.repository_id) ?? new Set<string>();
          codes.add(d.code ?? refusal);
          byRepo.set(d.repository_id, codes);
        }
        const counts = [...byRepo].flatMap(([repository, codes]) => [...codes].map((code) => [repository, code]));
        this.store.exec(`INSERT INTO runner_starvation (runner_id, repository_id, since, code, count)
          SELECT ?, value->>0, ?, value->>1, ? FROM json_each(?) WHERE true
          ON CONFLICT (runner_id, repository_id, code) DO UPDATE SET count = count + excluded.count`, runner, now, count, JSON.stringify(counts));
      }
    });
  }

  /** A cached refusal still counts, but one poll must not read/write the entire queue again. */
  remember(runner: number, at: number, diagnoses: readonly Diagnosis[], refusal: string | null, untargeted = true): number {
    return this.store.exec<{ id: number }>('INSERT INTO queue_claim_observations (payload_json) VALUES (?) RETURNING id',
      JSON.stringify({ runner, at, diagnoses, refusal, untargeted })).one().id;
  }

  repeat(id: number): boolean {
    return this.rows('UPDATE queue_claim_observations SET count = count + 1 WHERE id = ? AND id = (SELECT MAX(id) FROM queue_claim_observations) RETURNING id', id).length > 0;
  }

  private flushObservations(): void {
    const batch = this.rows<{ id: number; payload_json: string; count: number }>('DELETE FROM queue_claim_observations RETURNING id, payload_json, count');
    for (const row of batch.sort((a, b) => a.id - b.id)) {
      const { runner, at, diagnoses, refusal, untargeted, claimed } = JSON.parse(row.payload_json) as {
        runner: number; at: number; diagnoses: Diagnosis[]; refusal: string | null; untargeted: boolean; claimed?: string;
      };
      if (claimed) {
        this.store.exec('DELETE FROM queue_refusals WHERE ticket_id = ?', claimed);
        this.store.exec('DELETE FROM runner_starvation WHERE runner_id = ?', runner);
      } else {
        this.record(runner, at, diagnoses, refusal, untargeted, row.count);
      }
    }
  }

  claimed(runner: number, ticket: string, now: number, excluded: ReadonlyMap<string, string>) {
    if (excluded.size) {
      const candidates = this.rows<Queued>(`SELECT q.* FROM json_each(?) ids CROSS JOIN observed_queue q ON q.ticket_id = ids.value`,
        JSON.stringify([...excluded.keys()].filter((id) => id !== ticket)));
      if (candidates.length) this.remember(runner, now, candidates.map((q) => ({ ...q, code: excluded.get(q.ticket_id)! })), null);
    }
    // Order the reset after older batches without expanding them on the claim path.
    this.store.exec('INSERT INTO queue_claim_observations (payload_json) VALUES (?)', JSON.stringify({ runner, claimed: ticket }));
    this.store.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended'
      WHERE outcome = 'open' AND ((type = 'baton.unclaimable' AND ticket_id = ?)
        OR (type = 'baton.runner-starved' AND ref = ?))`, now, ticket, String(runner));
  }

  alarm(now: number) {
    nonScheduling(this.store, () => {
      this.flushObservations();
      this.store.exec(`DELETE FROM queue_refusals AS r WHERE NOT EXISTS (
        SELECT 1 FROM observed_queue q
        WHERE q.ticket_id = r.ticket_id AND q.leg = r.leg AND q.queued_since = r.queued_since)`);
      this.store.exec(`DELETE FROM runner_starvation AS s WHERE NOT EXISTS (
        SELECT 1 FROM observed_queue q JOIN runners w ON w.id = s.runner_id JOIN credentials c ON c.id = w.credential_id
        WHERE q.repository_id = s.repository_id AND ${claimFleetSql()} AND ${granted})`, now);
      const due = now - WAIT_MS;
      // Measure absence from the latest lease, reap or revocation, not from the age of the queue
      // alone. A runner that just went offline cannot make an old queue immediately unattended.
      const recentlyServed = (index: string, filter: string) => `SELECT 1 FROM runners w INDEXED BY ${index} JOIN credentials c ON c.id = w.credential_id
          LEFT JOIN runner_grants g ON g.credential_id = c.id AND g.repository_id = q.id
          WHERE w.kind != 'legacy' AND ${filter} AND w.last_seen_at + w.lease_timeout_ms > :due
            AND (NOT COALESCE(${grantedKeySql('c.created_by')}, 0) OR g.credential_id IS NOT NULL)
            AND COALESCE(c.revoked_at, :now) > :due AND COALESCE(g.revoked_at, :now) > :due`;
      const times: number[] = [];
      const sql = `SELECT q.id AS repository_id, 'baton.no-runner' AS type
        FROM repositories q WHERE q.cutover_at IS NOT NULL AND q.retired_at IS NULL AND CASE
          WHEN EXISTS (${recentlyServed('runners_live', 'w.reaped_at IS NULL')}) THEN 0
          WHEN EXISTS (${recentlyServed('runners_queue_reaped', 'w.reaped_at > :due')}) THEN 0
          ELSE EXISTS (SELECT 1 FROM observed_queue o WHERE o.repository_id = q.id AND o.queued_since <= :due) END`;
      const notices = this.rows<Notice>(sql.replace(/:(due|now)/g, (_, name) => { times.push(name === 'due' ? due : now); return '?'; }), ...times);
      const collect = (rows: (Notice & Count)[]) => {
        const grouped = new Map<string, { subject: Notice; counts: Map<string, number> }>();
        for (const { code, count, ...subject } of rows) {
          const key = this.key(subject);
          const entry = grouped.get(key) ?? { subject, counts: new Map<string, number>() };
          entry.counts.set(code, (entry.counts.get(code) ?? 0) + count);
          grouped.set(key, entry);
        }
        for (const { subject, counts } of grouped.values()) {
          const codes = [...counts].map(([code, count]) => ({ code, count }))
            .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
          notices.push({ ...subject, codes });
        }
      };
      // Liveness qualifies the episode for reporting, not the historical counts in its detail.
      collect(this.rows<Notice & Count>(`WITH live_episodes AS MATERIALIZED (
          SELECT DISTINCT q.ticket_id, q.leg, q.queued_since
          FROM queue_refusals q JOIN runners w ON w.id = q.runner_id JOIN credentials c ON c.id = w.credential_id
          WHERE q.queued_since <= ? AND ${claimFleetSql()} AND ${granted}
        )
        SELECT r.repository_id, r.ticket_id, r.leg, 'baton.unclaimable' AS type, r.code, r.count
        FROM live_episodes q CROSS JOIN queue_refusals r
        WHERE r.ticket_id = q.ticket_id AND r.leg = q.leg AND r.queued_since = q.queued_since`, due, now));
      collect(this.rows<Notice & Count>(`SELECT repository_id, CAST(runner_id AS TEXT) AS ref, 'baton.runner-starved' AS type, code, count
        FROM runner_starvation s WHERE EXISTS (SELECT 1 FROM runner_starvation first
          WHERE first.runner_id = s.runner_id AND first.repository_id = s.repository_id AND first.since <= ?) ORDER BY count DESC, code`, due));
      this.reconcile(notices, now);
    });
  }

  private reconcile(notices: readonly Notice[], now: number) {
    const pending = new Map(notices.map((n) => [this.key(n), n]));
    for (const row of this.rows<Notice & { id: number; detail_json: string | null }>(`SELECT id, repository_id, type, ticket_id, leg, ref, detail_json
      FROM conditions WHERE outcome = 'open' AND type IN ('baton.unclaimable', 'baton.runner-starved', 'baton.no-runner')`)) {
      const next = pending.get(this.key(row));
      if (!next) this.store.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended' WHERE id = ?`, now, row.id);
      else {
        pending.delete(this.key(row));
        const detail = next.codes ? JSON.stringify({ codes: next.codes }) : null;
        if (detail !== row.detail_json) this.store.exec('UPDATE conditions SET detail_json = ? WHERE id = ?', detail, row.id);
      }
    }
    for (const n of pending.values()) {
      const args = [n.repository_id, n.type, n.ticket_id ?? null, n.leg ?? null, n.ref ?? null];
      const detail = n.codes ? JSON.stringify({ codes: n.codes }) : null;
      const recent = this.rows<{ id: number }>(`SELECT id FROM conditions WHERE repository_id = ? AND type = ?
        AND COALESCE(ticket_id, '') = COALESCE(?, '') AND COALESCE(leg, '') = COALESCE(?, '') AND COALESCE(ref, '') = COALESCE(?, '')
        AND outcome = 'closed' AND closed_at >= ? ORDER BY closed_at DESC, id DESC LIMIT 1`, ...args, now - 3_600_000)[0];
      if (recent) this.store.exec(`UPDATE conditions SET outcome = 'open', raised_at = ?, closed_at = NULL, closed_how = NULL,
        detail_json = ?, reraised = reraised + 1 WHERE id = ?`, now, detail, recent.id);
      else this.store.exec(`INSERT INTO conditions (repository_id, type, ticket_id, leg, ref, disposition, raised_at, detail_json)
        VALUES (?, ?, ?, ?, ?, 'notify', ?, ?)`, ...args, now, detail);
    }
  }

  private key(n: Notice) {
    return JSON.stringify([n.repository_id, n.type, n.ticket_id ?? null, n.leg ?? null, n.ref ?? null]);
  }
}
