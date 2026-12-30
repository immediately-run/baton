// S-BTN-338: queue observations and the advisory report. No claim gate reads these counts.
import type { QueueRefusalCount, QueueReport, QueueRunner } from '../shared/queueHealth';
import type { Conditions } from './conditions';
import type { Store } from './ports';
import { groupBy } from './db';
import { protocolBlockMessages } from './protocolDiagnostics';
import { nonScheduling } from './stateVersion';

export const QUEUE_HEALTH = 'baton.queue-health';
const WAIT_MS = 15 * 60_000;
const granted = `(NOT COALESCE((c.created_by LIKE 'owner:%' OR c.created_by LIKE 'admin:%'), 0) OR EXISTS (
  SELECT 1 FROM runner_grants g WHERE g.credential_id = c.id AND g.repository_id = q.repository_id AND g.revoked_at IS NULL))`;

export type Queued = { repository_id: string; ticket_id: string; leg: string; queued_since: number };
export type Diagnosis = Queued & { code: string | null };

export class QueueHealth {
  constructor(private readonly store: Store) {}

  private rows<T>(sql: string, ...args: unknown[]): T[] {
    return this.store.exec<T>(sql, ...args).toArray();
  }

  queuedFor(runner: number, now: number, tickets?: readonly string[]): Queued[] {
    // Same live-claim-runner predicate as claimFleetSql, applied to this single runner.
    const query = `SELECT q.* FROM observed_queue q JOIN runners w ON w.id = ?
      JOIN credentials c ON c.id = w.credential_id
      WHERE w.reaped_at IS NULL AND w.last_seen_at + w.lease_timeout_ms > ?
        AND w.kind != 'legacy' AND c.revoked_at IS NULL AND ${granted}`;
    return tickets
      ? this.rows<Queued>(`${query} AND q.ticket_id IN (SELECT value FROM json_each(?))`, runner, now, JSON.stringify(tickets))
      : this.rows<Queued>(query, runner, now);
  }

  /** A cached refusal still counts, but one poll must not read/write the entire queue again. */
  remember(runner: number, diagnoses: readonly Diagnosis[]): number {
    return this.store.exec<{ id: number }>('INSERT INTO queue_claim_observations (payload_json) VALUES (?) RETURNING id',
      JSON.stringify({ runner, diagnoses })).one().id;
  }

  repeat(id: number): boolean {
    return this.rows('UPDATE queue_claim_observations SET count = count + 1 WHERE id = ? AND id = (SELECT MAX(id) FROM queue_claim_observations) RETURNING id', id).length > 0;
  }

  private flushObservations(): void {
    const batch = this.rows<{ id: number; payload_json: string; count: number }>('DELETE FROM queue_claim_observations RETURNING id, payload_json, count');
    for (const row of batch.sort((a, b) => a.id - b.id)) {
      const { runner, diagnoses, claimed, untargeted } = JSON.parse(row.payload_json) as {
        runner: number; diagnoses?: Diagnosis[]; claimed?: string; untargeted?: boolean;
      };
      if (claimed) this.store.exec('DELETE FROM queue_refusals WHERE ticket_id = ?', claimed);
      // Old targeted batches held the same refusal for every leg in scope, not just its subject.
      else if (untargeted !== false && diagnoses?.some((d) => d.code !== null)) this.store.exec(`INSERT INTO queue_refusals (repository_id, ticket_id, leg, queued_since, runner_id, code, count)
        SELECT value->>'repository_id', value->>'ticket_id', value->>'leg', value->>'queued_since', ?, value->>'code', ?
        FROM json_each(?) WHERE value->>'code' IS NOT NULL
        ON CONFLICT (ticket_id, leg, queued_since, runner_id, code) DO UPDATE SET count = count + excluded.count`,
      runner, row.count, JSON.stringify(diagnoses));
    }
  }

  claimed(runner: number, ticket: string, evidence: readonly Diagnosis[]) {
    // A claim can span many queue pages; keep each persisted payload below the SQL row limit.
    for (let i = 0; i < evidence.length; i += 256) this.remember(runner, evidence.slice(i, i + 256));
    // Order the reset after older batches without expanding them on the claim path.
    this.store.exec('INSERT INTO queue_claim_observations (payload_json) VALUES (?)', JSON.stringify({ claimed: ticket }));
  }

  report(repository: string, now: number, runners: readonly QueueRunner[]): QueueReport {
    const queued = this.rows<Queued>(`SELECT * FROM queue_health_episodes
      WHERE repository_id = ? AND queued_since <= ? ORDER BY queued_since, ticket_id`, repository, now - WAIT_MS);
    const explain = protocolBlockMessages(this.store, now);
    const protocolBlocks = groupBy(this.rows<{ ticket_id: string; ref: string }>(`SELECT DISTINCT q.ticket_id, b.ref
      FROM queue_health_episodes q JOIN ticket_blocks b ON b.ticket_id = q.ticket_id AND b.leg IN ('', q.leg)
      WHERE q.repository_id = ? AND q.queued_since <= ? AND b.kind = 'capability' AND b.ref GLOB 'runner:*:*.*'
      ORDER BY b.ref`, repository, now - WAIT_MS), 'ticket_id');
    const refusals = this.rows<QueueRefusalCount & { ticket_id: string; leg: string; runner_id: number }>(`SELECT r.ticket_id, r.leg, r.runner_id, r.code, r.count
      FROM queue_health_episodes q CROSS JOIN queue_refusals r
      WHERE q.repository_id = ? AND q.queued_since <= ? AND r.ticket_id = q.ticket_id
        AND r.leg = q.leg AND r.queued_since = q.queued_since ORDER BY r.ticket_id, r.runner_id, r.code`, repository, now - WAIT_MS);
    const visible = new Map(runners.map((r) => [r.runner_id, r]));
    const totals = new Map<string, Map<string, number>>();
    const groups = new Map<number | null, Map<string, QueueReport['by_runner'][number]['refusals'][number]>>();
    for (const { ticket_id, leg, runner_id, code, count } of refusals) {
      const codes = totals.get(ticket_id) ?? new Map<string, number>();
      codes.set(code, (codes.get(code) ?? 0) + count);
      totals.set(ticket_id, codes);
      const id = visible.has(runner_id) ? runner_id : null;
      const group = groups.get(id) ?? new Map();
      const key = JSON.stringify([ticket_id, code]);
      group.set(key, { ticket_id, leg, code, count: (group.get(key)?.count ?? 0) + count });
      groups.set(id, group);
    }
    return {
      repository,
      legs: queued.map(({ ticket_id, leg, queued_since }) => {
        const protocol_blocks = (protocolBlocks.get(ticket_id) ?? []).flatMap(({ ref }) => explain(repository, ref) ?? []);
        return { ticket_id, leg, queued_since, queued_ms: now - queued_since,
          ...(protocol_blocks.length && { protocol_blocks }),
          codes: [...(totals.get(ticket_id) ?? [])].map(([code, count]) => ({ code, count }))
            .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)) };
      }),
      live_runners: runners.filter((r) => r.alive),
      by_runner: [...groups].map(([id, group]) => ({ runner: id === null ? null : visible.get(id)!, refusals: [...group.values()] })),
    };
  }

  alarm(now: number, conditions: Pick<Conditions, 'notifyCore' | 'closeCore'>) {
    nonScheduling(this.store, () => {
      this.flushObservations();
      this.store.exec(`DELETE FROM queue_refusals AS r WHERE NOT EXISTS (
        SELECT 1 FROM queue_health_episodes q
        WHERE q.ticket_id = r.ticket_id AND q.leg = r.leg AND q.queued_since = r.queued_since)`);
      const open = new Set(this.rows<{ repository_id: string }>(`SELECT repository_id FROM conditions
        WHERE outcome = 'open' AND type = 'baton.queue-health'`).map((r) => r.repository_id));
      for (const { repository_id } of this.rows<{ repository_id: string }>(`SELECT p.id AS repository_id FROM repositories p
        WHERE p.cutover_at IS NOT NULL AND p.retired_at IS NULL AND EXISTS (
          SELECT 1 FROM queue_health_episodes q WHERE q.repository_id = p.id AND q.queued_since <= ?)`, now - WAIT_MS)) {
        // Like the old queue notices, this is a projection, not a new mirror event.
        if (!open.delete(repository_id)) conditions.notifyCore(repository_id, QUEUE_HEALTH, null, {}, { log: false });
      }
      for (const repo of open) conditions.closeCore(repo, QUEUE_HEALTH, null);
    });
  }
}
