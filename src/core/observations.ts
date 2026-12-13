// observations.ts — the per-repository counter that orders what each sync saw (BATON_SPEC
// R-BTN-62). `POST /v1/sync/observation` hands out the next number before the sync reads anything;
// its board post carries the number back, and is accepted or refused whole. A number is used
// once — posted or refused — and at most one is outstanding per repository at a time, so two
// overlapping sync runs can never post an older reading under a higher number.
import { BatonError } from './http';
import { nonScheduling } from './stateVersion';
import type { Store } from './ports';
import type { PostedAttestation } from './board';

/** An outstanding number older than this is void (R-BTN-62). */
export const OBSERVATION_TTL_MS = 10 * 60_000;
export const SYNC_HOURLY_LIMIT = 60;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

interface HeadRow { sha: string | null; observation: number; last_handed_out: number; handed_out_at: number | null; observation_issuer: string | null; observation_expects_evidence: number }

export class Observations {
  constructor(private readonly c: { store: Store; now: () => number }) {}

  private row(repo: string): HeadRow {
    const r = this.c.store.exec<HeadRow>('SELECT sha, observation, last_handed_out, handed_out_at, observation_issuer, observation_expects_evidence FROM board_head WHERE repository_id = ?', repo).toArray()[0];
    if (!r) throw new BatonError('forbidden', `${repo} has no board`);
    return r;
  }

  /** `POST /v1/sync/observation`: the head and the next number — refused `sync-busy` while the
   *  last one is outstanding and under 10 minutes old; an older one is voided by handing out the
   *  next. `bars` are the owner bars in force (R-BTN-67): none until Baton keeps owner bars. */
  // @model syncNumber sha256:a9e29cc595d1
  // @model syncVoid sha256:bbefd8bd6337
  observe(repo: string, issuer: string | null = null): { sha: string | null; observation: number; bars: unknown[] } {
    return this.c.store.transaction(() => {
      const now = this.c.now();
      const h = this.row(repo);
      if (h.handed_out_at != null && now - h.handed_out_at < OBSERVATION_TTL_MS) {
        throw new BatonError('sync-busy', `observation ${h.last_handed_out} is still outstanding; one reading at a time per repository (R-BTN-62)`);
      }
      if (issuer !== null) this.charge(issuer, 'observation');
      this.expire(repo, h, now);
      const n = h.last_handed_out + 1;
      nonScheduling(this.c.store, () => this.c.store.exec('UPDATE board_head SET last_handed_out = ?, handed_out_at = ?, observation_issuer = ?, observation_expects_evidence = 0 WHERE repository_id = ?', n, now, issuer, repo));
      return { sha: h.sha, observation: n, bars: [] };
    });
  }

  /** Record the evidence requirement (§9.6) before sending this observation's reply. */
  expectEvidence(repo: string, n: number): void {
    nonScheduling(this.c.store, () => this.c.store.exec('UPDATE board_head SET observation_expects_evidence = 1 WHERE repository_id = ? AND last_handed_out = ? AND handed_out_at IS NOT NULL', repo, n));
  }

  /** Use the number a board post carries, whatever becomes of the post: it must be the
   *  outstanding one, under 10 minutes old, and above the last accepted reading's — else the
   *  post is refused `stale-observation`. Committed before the post is judged, so a number is
   *  used once even when the post is then refused (head-moved, held, invalid). */
  // @model syncPost sha256:52603d19a386
  // @model syncVoid sha256:bbefd8bd6337
  use(repo: string, n: number, issuer: string | null = null): { expectsEvidence: boolean } {
    const verdict = this.c.store.transaction(() => {
      const now = this.c.now();
      const h = this.row(repo);
      const outstanding = h.handed_out_at != null && n === h.last_handed_out && h.observation_issuer === issuer;
      if (n <= h.observation) return `observation ${n} is not above the last accepted reading's (${h.observation})`;
      if (!outstanding) return `observation ${n} is not outstanding for this credential`;
      if (this.expire(repo, h, now)) return `observation ${n} was handed out over 10 minutes ago and is void`;
      this.clear(repo);
      return { expectsEvidence: !!h.observation_expects_evidence };
    });
    if (typeof verdict === 'string') throw new BatonError('stale-observation', `${verdict}; take a new number and retry (R-BTN-62)`);
    return verdict;
  }

  /** A refused post's number, used without judging it: it is no longer outstanding. */
  release(repo: string, n: number, issuer: string | null = null, failed = false): void {
    this.c.store.transaction(() => {
      const h = this.row(repo);
      if (h.last_handed_out !== n || h.observation_issuer !== issuer || h.handed_out_at === null) return;
      const now = this.c.now();
      if (!this.expire(repo, h, now)) {
        this.clear(repo);
        if (failed) this.result(repo, n, 'read-failed');
      }
    });
  }

  /** Whether a refused post from this issuer might carry the outstanding number. */
  heldBy(repo: string, issuer: string): boolean {
    const h = this.row(repo);
    return h.handed_out_at !== null && h.observation_issuer === issuer;
  }

  /** S-BTN-309: bounded fragments belong to the outstanding observation, never to the board. */
  stageAttestations(repo: string, n: number, issuer: string, part: number, attestations: PostedAttestation[]): void {
    this.c.store.transaction(() => {
      this.requireAttestationObservation(repo, n, issuer);
      const body = JSON.stringify(attestations);
      const prior = this.c.store.exec<{ attestations: string }>(
        'SELECT attestations FROM sync_attestation_parts WHERE repository_id = ? AND part = ?', repo, part).toArray()[0];
      if (prior?.attestations === body) return; // a retry after a lost acknowledgement
      if (prior || (part > 1 && !this.c.store.exec(
        'SELECT 1 FROM sync_attestation_parts WHERE repository_id = ? AND part = ?', repo, part - 1).toArray().length)) {
        throw new BatonError('invalid-params', 'attestation parts must be posted in sequence and not changed');
      }
      nonScheduling(this.c.store, () => this.c.store.exec('INSERT INTO sync_attestation_parts VALUES (?, ?, ?)', repo, part, body));
    });
  }

  stagedAttestations(repo: string, n: number, issuer: string, count: number): PostedAttestation[] {
    this.requireAttestationObservation(repo, n, issuer);
    const parts = this.c.store.exec<{ attestations: string }>(
      'SELECT attestations FROM sync_attestation_parts WHERE repository_id = ? ORDER BY part', repo).toArray();
    if (parts.length !== count) throw new BatonError('invalid-params', 'board does not name exactly the staged attestation parts');
    return parts.flatMap((p) => JSON.parse(p.attestations) as PostedAttestation[]);
  }

  private requireAttestationObservation(repo: string, n: number, issuer: string) {
    const h = this.row(repo);
    if (h.handed_out_at === null || this.c.now() - h.handed_out_at >= OBSERVATION_TTL_MS || h.last_handed_out !== n || h.observation_issuer !== issuer || h.observation >= n) {
      throw new BatonError('stale-observation', `observation ${n} is not outstanding for this credential`);
    }
  }

  /** Debit a request before interpreting it, including posts that are ultimately refused. */
  charge(issuer: string, kind: 'observation' | 'board'): void {
    const hour = Math.floor(this.c.now() / HOUR_MS);
    const used = this.c.store.exec<{ used: number }>(`INSERT INTO sync_quota (issuer, kind, hour, used) VALUES (?, ?, ?, 1)
      ON CONFLICT (issuer, kind) DO UPDATE SET hour = excluded.hour,
        used = CASE WHEN sync_quota.hour = excluded.hour THEN sync_quota.used + 1 ELSE 1 END
      WHERE sync_quota.hour != excluded.hour OR sync_quota.used < ? RETURNING used`, issuer, kind, hour, SYNC_HOURLY_LIMIT).toArray();
    if (!used.length) throw new BatonError('rate-limited', `${kind} quota exhausted for this sync credential (R-BTN-187)`, { retry_at: (hour + 1) * HOUR_MS });
  }

  private clear(repo: string) {
    nonScheduling(this.c.store, () => this.c.store.exec('UPDATE board_head SET handed_out_at = NULL, observation_issuer = NULL WHERE repository_id = ?', repo));
  }

  private expire(repo: string, h: HeadRow, now: number): boolean {
    if (h.handed_out_at == null || now - h.handed_out_at < OBSERVATION_TTL_MS) return false;
    this.clear(repo);
    if (h.observation_issuer !== null) {
      const at = h.handed_out_at + OBSERVATION_TTL_MS;
      nonScheduling(this.c.store, () => this.c.store.exec(`INSERT INTO sync_lapses (repository_id, issuer, day, lapses, at)
        VALUES (?, ?, ?, 1, ?) ON CONFLICT (repository_id, issuer) DO UPDATE SET day = excluded.day, at = excluded.at,
          lapses = CASE WHEN sync_lapses.day = excluded.day THEN sync_lapses.lapses + 1 ELSE 1 END`,
      repo, h.observation_issuer, Math.floor(at / DAY_MS), at));
    }
    return true;
  }

  alarm(): void {
    const now = this.c.now();
    for (const h of this.c.store.exec<HeadRow & { repository_id: string }>('SELECT * FROM board_head WHERE handed_out_at <= ?', now - OBSERVATION_TTL_MS).toArray()) {
      this.expire(h.repository_id, h, now);
    }
    this.c.store.exec('DELETE FROM sync_quota WHERE hour < ?', Math.floor(now / HOUR_MS));
    nonScheduling(this.c.store, () => this.c.store.exec('DELETE FROM sync_lapses WHERE day < ?', Math.floor(now / DAY_MS)));
  }

  recentLapses(now: number, repo?: string) {
    return this.c.store.exec<{ repository_id: string; issuer: string; lapses: number; at: number }>(`SELECT repository_id, issuer, lapses, at FROM sync_lapses
      WHERE day = ? AND lapses >= 2 AND (? IS NULL OR repository_id = ?) ORDER BY at DESC, repository_id, issuer`, Math.floor(now / DAY_MS), repo ?? null, repo ?? null).toArray();
  }

  /** Whether `n` is still above the last accepted reading's: re-checked in a post's writing
   *  transaction, after its awaits. */
  newest(repo: string, n: number): boolean {
    return this.row(repo).observation < n;
  }

  /** Record an accepted reading's number (the post's own transaction). */
  accept(repo: string, n: number, sync: { version: string | null; missingEvidence: boolean }, failure: 'snapshot-rejected' | null = null): void {
    const prior = this.row(repo).observation;
    // Only a crossing of an ended claim's observation can change the freshness gate. Check
    // all ends, including tickets currently held/blocked: those may be reoffered in this sync.
    const changed = this.c.store.exec(`SELECT 1 FROM claims INDEXED BY claims_end_observation WHERE end_observation >= ? AND end_observation < ?
      AND ticket_id >= ? || ':' AND ticket_id < ? || ';' LIMIT 1`, prior, n, repo, repo).toArray().length > 0;
    const write = () => this.c.store.exec('UPDATE board_head SET observation = ?, sync_cli_version = ?, sync_missing_evidence = ? WHERE repository_id = ? AND observation < ?',
      n, sync.version, Number(sync.missingEvidence), repo, n);
    if (changed) write(); else nonScheduling(this.c.store, write);
    this.result(repo, n, failure);
  }

  /** One outcome per repository, ordered by the observation rather than wall clock ties. */
  private result(repo: string, n: number, failure: 'snapshot-rejected' | 'read-failed' | null) {
    nonScheduling(this.c.store, () => this.c.store.exec(`INSERT INTO sync_results (repository_id, observation, at, failure) VALUES (?, ?, ?, ?)
      ON CONFLICT (repository_id) DO UPDATE SET observation = excluded.observation, at = excluded.at, failure = excluded.failure
      WHERE excluded.observation > sync_results.observation`, repo, n, this.c.now(), failure));
  }
}
