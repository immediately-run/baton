// S-BTN-336: attribute correlated retryable ends to a runner key.
import type { Store } from './ports';
import type { Conditions } from './conditions';
import { backoffMs, backoffSample } from './backoff';
import { MAX_FAULT_WINDOW_S } from './validate';

const FAULT_BACKOFF = { first_s: 300, factor: 2, cap_s: 3600 };
const DEFAULT_RUNNER_FAULTS = { tickets: 3, window_s: 900 };
const RUNNER_FAULT = 'baton.runner-faulting';
const FLEET_FAULT = 'baton.fleet-faulting';

interface Sample {
  claim_id: number;
  repository_id: string;
  ticket_id: string;
  reason: string;
  error_type: string | null;
  ended_at: number;
  burst: number | null;
}

interface Ending {
  claim: number;
  ticket: string;
  credential: string;
  repository: string;
  reason: string;
  errorType: string | null;
}

function summarize(samples: Sample[]) {
  const counts = new Map<string, { end_reason: string; error_type: string | null; count: number }>();
  for (const { reason, error_type } of samples) {
    const key = `${reason}:${error_type ?? ''}`;
    const row = counts.get(key);
    if (row) row.count++;
    else counts.set(key, { end_reason: reason, error_type, count: 1 });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.end_reason.localeCompare(b.end_reason)
    || (a.error_type ?? '').localeCompare(b.error_type ?? ''));
}

/** R-BTN-117: a re-key keeps the runner's faults, so a new key is not a way out of the backoff
 *  and the notice still closes on its next outcome. */
export function rekeyRunnerFaults(store: Store, from: string, to: string) {
  for (const table of ['runner_fault_backoff', 'runner_fault_episodes', 'runner_fault_samples']) {
    store.exec(`UPDATE ${table} SET credential_id = ? WHERE credential_id = ?`, to, from);
  }
  store.exec(`UPDATE conditions SET ref = ?, detail_json = json_set(detail_json, '$.runner', ?)
    WHERE type = ? AND ticket_id IS NULL AND ref = ? AND outcome = 'open'`, to, to, RUNNER_FAULT, from);
}

export class RunnerFaults {
  constructor(private store: Store, private now: () => number, private conditions: Pick<Conditions, 'notifyCore' | 'closeCore'>) {}

  until(runner: number | string): number | null {
    const key = typeof runner === 'number' ? '(SELECT credential_id FROM runners WHERE id = ?)' : '?';
    return this.store.exec<{ until_at: number }>(`SELECT until_at FROM runner_fault_backoff
      WHERE credential_id = ${key} AND until_at > ?`,
    runner, this.now()).toArray()[0]?.until_at ?? null;
  }

  private policy(repository: string): typeof DEFAULT_RUNNER_FAULTS {
    const setting = this.store.exec<{ runner_faults: string | null }>('SELECT runner_faults FROM repositories WHERE id = ?', repository).toArray()[0]?.runner_faults;
    return setting ? JSON.parse(setting) as typeof DEFAULT_RUNNER_FAULTS : DEFAULT_RUNNER_FAULTS;
  }

  /** Attribute only ends in a qualifying rolling window, independently of admission. */
  record(e: Ending, undo: (sample: Sample, burst: number) => void): boolean {
    const { claim, ticket, credential, repository, reason, errorType } = e;
    const now = this.now();
    const policy = this.policy(repository);
    const since = now - policy.window_s * 1000;
    const sql = this.store;
    const oldest = now - MAX_FAULT_WINDOW_S * 1000;
    sql.exec('DELETE FROM runner_fault_samples WHERE burst IS NULL AND ended_at < ?', oldest);
    sql.exec(`DELETE FROM runner_fault_samples WHERE credential_id = ? AND ended_at < ? AND burst NOT IN
      (SELECT burst FROM runner_fault_episodes WHERE credential_id = ?)`, credential, oldest, credential);
    sql.exec(`INSERT INTO runner_fault_samples (claim_id, repository_id, credential_id, ticket_id, ended_at, reason, error_type)
      VALUES (?, ?, ?, ?, ?, ?, ?)`, claim, repository, credential, ticket, now, reason, errorType);
    const window = sql.exec<Sample>(`SELECT * FROM runner_fault_samples
      WHERE credential_id = ? AND ended_at >= ?`, credential, since).toArray();
    if (new Set(window.map((s) => s.ticket_id)).size < policy.tickets) return false;
    const pending = window.filter((s) => s.burst == null);
    // Samples can outlive their episode. Choose the active burst by end order,
    // not claim acquisition order or timestamps that can tie.
    const current = sql.exec<{ burst: number }>(`SELECT ep.burst FROM runner_fault_episodes ep
      JOIN events e ON e.claim_id = ep.burst AND e.kind = 'released'
      WHERE ep.credential_id = ? ORDER BY e.seq DESC LIMIT 1`, credential).toArray()[0];
    const backoff = sql.exec<{ until_at: number; delay_ms: number }>('SELECT until_at, delay_ms FROM runner_fault_backoff WHERE credential_id = ?', credential).toArray()[0];
    const admitted = backoff && backoff.until_at <= now
      ? window.filter((s) => s.ended_at >= backoff.until_at) : [];
    const repeats = new Set(admitted.map((s) => s.ticket_id)).size >= policy.tickets;
    const existing = backoff && current && !repeats && window.some((s) => s.burst != null) ? current.burst : undefined;
    const fresh = existing === undefined;
    const burst = existing ?? claim;
    // Retain the nominal step, not the jittered delay: jitter must not compound across bursts.
    const policyForBurst = backoff ? { ...FAULT_BACKOFF, first_s: backoff.delay_ms / 1000 } : FAULT_BACKOFF;
    const step = backoff ? 2 : 1;
    const until = fresh ? now + backoffMs(policyForBurst, step, backoffSample(`fault:${claim}`)) : backoff.until_at;
    if (fresh) {
      sql.exec(`INSERT INTO runner_fault_backoff VALUES (?, ?, ?) ON CONFLICT (credential_id)
        DO UPDATE SET until_at = excluded.until_at, delay_ms = excluded.delay_ms`, credential, until, backoffMs(policyForBurst, step, 0.5));
    }
    for (const sample of pending) {
      sql.exec('UPDATE runner_fault_samples SET burst = ?, undo_json = NULL WHERE claim_id = ?', burst, sample.claim_id);
      undo(sample, burst);
    }
    if (repeats) {
      for (const sample of admitted) sql.exec('UPDATE runner_fault_samples SET burst = ? WHERE claim_id = ?', burst, sample.claim_id);
    }
    for (const repo of new Set([...pending, ...(repeats ? admitted : [])].map((s) => s.repository_id))) {
      sql.exec(`INSERT INTO runner_fault_episodes VALUES (?, ?, ?, ?) ON CONFLICT (repository_id, credential_id)
        DO UPDATE SET burst = excluded.burst, started_at = excluded.started_at
        WHERE runner_fault_episodes.burst != excluded.burst`, repo, credential, burst, now);
      const reasons = summarize(this.samples(repo, [burst]));
      this.conditions.notifyCore(repo, RUNNER_FAULT, credential, { runner: credential, burst, until, reasons });
      this.fleet(repo);
    }
    return true;
  }

  outcome(credential: string) {
    const sql = this.store;
    sql.exec('DELETE FROM runner_fault_backoff WHERE credential_id = ?', credential);
    // Recovery resets admission and notices, not the rolling evidence of failures.
    const episodes = sql.exec<{ repository_id: string }>('DELETE FROM runner_fault_episodes WHERE credential_id = ? RETURNING repository_id', credential).toArray();
    for (const { repository_id: repo } of episodes) {
      this.conditions.closeCore(repo, RUNNER_FAULT, credential);
      this.fleet(repo);
    }
  }

  private samples(repository: string, bursts: number[]) {
    return this.store.exec<Sample>(`SELECT * FROM runner_fault_samples
      WHERE repository_id = ? AND burst IN (SELECT value FROM json_each(?))`, repository, JSON.stringify(bursts)).toArray();
  }

  private fleet(repository: string) {
    const since = this.now() - this.policy(repository).window_s * 1000;
    const bursts = this.store.exec<{ burst: number }>(`SELECT burst FROM runner_fault_episodes
      WHERE repository_id = ? AND started_at >= ?`, repository, since).toArray().map((e) => e.burst);
    if (bursts.length < 2) this.conditions.closeCore(repository, FLEET_FAULT, null);
    else this.conditions.notifyCore(repository, FLEET_FAULT, null, { runners: bursts.length, reasons: summarize(this.samples(repository, bursts)) });
  }
}
