// R-BTN-181: authenticated work records are keyed by subject, never consumed.
import type { Store } from './ports';
import { BatonError } from './http';

export interface WorkSubject { ticket: string; head?: string; ref?: string; run?: string }
export interface WorkAttestation { type: string; subject: WorkSubject; value: unknown; nonce: string; lapses_at?: number }
export interface AttestationWriter { kind: string; key: string }

export function subjectJson(s: WorkSubject): string {
  return JSON.stringify({ ticket: s.ticket, head: s.head, ref: s.ref, run: s.run });
}

export function writerAllowed(writers: readonly string[], writer: AttestationWriter): boolean {
  return writer.kind === 'service' ? writers.includes(`service:${writer.key}`) : writers.includes(writer.kind);
}

/** Effective revocation for an attestation row aliased as `a`. */
export const WORK_REVOKED = `(a.revoked_at IS NOT NULL
  OR EXISTS (SELECT 1 FROM credentials c WHERE c.revoked_at IS NOT NULL AND c.id = CASE WHEN a.writer_class = 'baton' THEN json_extract(a.value_json, '$.runner_key') ELSE a.writer_key END)
  OR EXISTS (SELECT 1 FROM human_keys h WHERE h.fingerprint = a.writer_key AND h.revoked_at IS NOT NULL)
  OR (a.writer_class = 'owner' AND NOT EXISTS (SELECT 1 FROM repository_owners o WHERE o.repository_id = a.repository_id AND o.fingerprint = a.writer_key AND o.removed_at IS NULL))
  OR EXISTS (SELECT 1 FROM sync_keys s WHERE s.fingerprint = a.writer_key AND s.revoked_at IS NOT NULL))`;

export class WorkAttestations {
  constructor(private readonly store: Store, private readonly now: () => number) {}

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
