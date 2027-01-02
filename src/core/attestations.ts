// R-BTN-181: authenticated work records are keyed by subject, never consumed.
import type { Store } from './ports';
import { BatonError } from './http';
import { ROSTER_TYPE } from '../shared/roster';
import { coverageCoordinate, COVERAGE_TYPE, type CoverageObservation, type CoverageValue } from '../shared/coverage';
import { ticketRepositoryReach } from './contracts';
import { sha256HexSync } from './policy';

export const ARRIVAL_TYPE = 'std:arrival@1';
export const SERVICE_ARRIVAL_MIGRATION = 215;

export interface WorkSubject { ticket: string; head?: string; ref?: string; run?: string }
export interface WorkAttestation { type: string; subject: WorkSubject; value: unknown; nonce: string; lapses_at?: number }
export interface AttestationWriter { kind: string; key: string }

export function subjectJson(s: WorkSubject): string {
  return JSON.stringify({ ticket: s.ticket, head: s.head, ref: s.ref, run: s.run });
}

export function writerAllowed(writers: readonly string[], writer: AttestationWriter): boolean {
  return writer.kind === 'service' ? writers.includes(`service:${writer.key}`) : writers.includes(writer.kind);
}

const internalTypes = new Set(['std:decision@1', 'std:wrote@1', 'std:review@1', ARRIVAL_TYPE, 'std:evidence@1', 'std:work-head@1', ROSTER_TYPE]);

/** Work-write admission; person answers and observer records have their own routes. */
export function mayWriteWork(type: string, policy: Record<string, readonly string[]> | undefined, writer: AttestationWriter): boolean {
  if (type === ARRIVAL_TYPE || type === COVERAGE_TYPE) return writer.kind === 'service' && writerAllowed(policy?.[type] ?? [], writer);
  return !internalTypes.has(type) && writerAllowed(policy?.[type] ?? (type === 'std:approval@1' ? ['human'] : []), writer);
}

export function coverageRegistration(store: Store, repo: string, ticket: string) {
  const row = store.exec<{ repos: string }>('SELECT repos FROM tickets WHERE repository_id = ? AND id = ?', repo, ticket).toArray()[0];
  const home = store.exec<{ github: string; forge: string; web_base: string | null; forge_repo_id: string | null }>(
    'SELECT github, forge, web_base, forge_repo_id FROM repositories WHERE id = ? AND retired_at IS NULL', repo).toArray()[0];
  if (!row || !home) return null;
  const reach = ticketRepositoryReach(store, repo, row.repos);
  // Reach filters out inaccessible paths; a missing ticket mapping is not a smaller scope.
  const namespace = home.github.slice(0, home.github.lastIndexOf('/'));
  const reachable = new Set(reach.git);
  const mapped = JSON.parse(row.repos) as string[];
  if (mapped.some((name) => !reachable.has((name.includes('/') ? name : `${namespace}/${name}`).toLowerCase()))) return null;
  const repositories = reach.git.sort();
  const bases = new Map(reach.web.map((base) => [new URL(base).pathname.slice(1).toLowerCase(), base]));
  // The reader addresses repositories by path; it cannot represent two forges at one path.
  if (bases.size !== reach.web.length) return null;
  const coordinates = repositories.map((path) => {
    if (path === home.github.toLowerCase()) return coverageCoordinate(path, home.forge, home.web_base, home.forge_repo_id);
    const base = bases.get(path)!;
    const entry = reach.repositories.find((r) => r.web_base === base);
    return coverageCoordinate(path, entry?.forge ?? home.forge, base, entry?.repo_id, entry?.owner_id);
  });
  return { repositories, revision: sha256HexSync(JSON.stringify(coordinates)) };
}

export function currentCoverage(store: Store, repo: string, ticket: string, now: number, admitted: (key: string) => boolean): CoverageObservation | null {
  const registration = coverageRegistration(store, repo, ticket);
  if (!registration) return null;
  const { repositories, revision } = registration;
  const rows = store.exec<{ value_json: string; writer_key: string; lapses_at: number }>(`SELECT value_json, writer_key, lapses_at
    FROM work_attestation_status WHERE repository_id = ? AND ticket_id = ? AND type = ? AND writer_class = 'service'
    AND NOT revoked AND superseded_by IS NULL AND lapses_at > ? ORDER BY at DESC, id DESC`, repo, ticket, COVERAGE_TYPE, now).toArray();
  let latest: CoverageObservation | null = null;
  for (const row of rows) {
    if (!admitted(row.writer_key)) continue;
    const value = JSON.parse(row.value_json) as CoverageValue;
    if (value.registration_revision !== revision || value.observed_at > now || value.covered.some((i) => i >= repositories.length)) return null;
    const covered = value.covered.map((i) => repositories[i]);
    if (latest && (latest.digest !== value.digest || latest.result !== value.result || latest.mapping_revision !== value.mapping_revision
      || latest.known_open !== value.known_open || latest.covered.length !== covered.length || latest.covered.some((path, i) => path !== covered[i]))) return null;
    latest ??= { ...value, covered, repositories, ticket, source: row.writer_key, lapses_at: row.lapses_at };
  }
  return latest?.result === 'unknown' && !latest.known_open ? null : latest;
}

export class WorkAttestations {
  constructor(private readonly store: Store, private readonly now: () => number) {}

  arrival(repo: string, subject: WorkSubject, key: string, nonce: string): { id: number } | undefined {
    // Same-nonce retries always return their record; a fresh nonce only reuses a live one.
    return this.store.exec<{ id: number }>(`SELECT id FROM work_attestation_status WHERE repository_id = ? AND writer_class = 'service'
      AND writer_key = ? AND type = ? AND subject_json = ?
      AND (nonce = ? OR (NOT revoked AND superseded_by IS NULL AND (lapses_at IS NULL OR lapses_at > ?)))
      ORDER BY (nonce = ?) DESC, id DESC LIMIT 1`, repo, key, ARRIVAL_TYPE, subjectJson(subject), nonce, this.now(), nonce).toArray()[0];
  }

  /** The caller authenticates and validates the envelope before opening its write transaction. */
  add(repo: string, a: WorkAttestation, writer: AttestationWriter, attestedKey = writer.key): { id: number } {
    const subject = subjectJson(a.subject);
    const previous = this.store.exec<{ id: number }>(`SELECT id FROM attestations
      WHERE repository_id = ? AND writer_class = ? AND writer_key = ? AND type = ? AND subject_json = ? AND nonce = ?`,
    repo, writer.kind, writer.key, a.type, subject, a.nonce).toArray()[0];
    if (previous) return previous;
    const row = this.store.exec<{ id: number }>(`INSERT INTO attestations
      (repository_id, ticket_id, type, subject_json, value_json, writer_class, writer_key, attested_key, nonce, lapses_at, at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`, repo, a.subject.ticket, a.type, subject,
    JSON.stringify(a.value), writer.kind, writer.key, writer.kind === 'sync' ? '' : attestedKey, a.nonce, a.lapses_at ?? null, this.now()).toArray()[0];
    this.store.exec(`UPDATE attestations SET superseded_by = ? WHERE ticket_id = ? AND type = ? AND subject_json = ?
      AND writer_class = ? AND attested_key = ? AND superseded_by IS NULL AND id <> ?`,
    row.id, a.subject.ticket, a.type, subject, writer.kind, writer.kind === 'sync' ? '' : attestedKey, row.id);
    return row;
  }

  revoke(repo: string, id: number, writer: AttestationWriter): string {
    const row = this.store.exec<{ writer_class: string; writer_key: string; ticket_id: string }>(
      'SELECT writer_class, writer_key, ticket_id FROM attestations WHERE repository_id = ? AND id = ?', repo, id).toArray()[0];
    if (!row) throw new BatonError('not-found', `no attestation ${id}`);
    if (row.writer_class === 'human' ? writer.kind !== 'human' : row.writer_class !== writer.kind || row.writer_key !== writer.key) {
      throw new BatonError('forbidden', 'only the writer (a human-only key for human records) may revoke this attestation');
    }
    this.store.exec('UPDATE attestations SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', this.now(), id);
    return row.ticket_id;
  }
}
