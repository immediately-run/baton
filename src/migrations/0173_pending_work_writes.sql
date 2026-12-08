CREATE TABLE attestations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repository_id TEXT NOT NULL REFERENCES repositories(id),
  ticket_id TEXT NOT NULL,
  type TEXT NOT NULL,
  subject_json TEXT NOT NULL,
  value_json TEXT NOT NULL,
  writer_class TEXT NOT NULL,
  writer_key TEXT NOT NULL,
  attested_key TEXT NOT NULL,
  nonce TEXT NOT NULL,
  lapses_at INTEGER,
  lapse_refreshed INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  revoked_at INTEGER,
  superseded_by INTEGER REFERENCES attestations(id),
  UNIQUE (repository_id, writer_class, writer_key, type, subject_json, nonce)
);
CREATE INDEX attestations_current ON attestations(ticket_id, type, subject_json, writer_class, attested_key)
  WHERE superseded_by IS NULL;
CREATE INDEX attestations_lapse ON attestations(lapses_at, ticket_id)
  WHERE lapses_at IS NOT NULL AND lapse_refreshed = 0 AND superseded_by IS NULL AND revoked_at IS NULL;

CREATE TABLE ticket_work_heads (
  ticket_id TEXT PRIMARY KEY REFERENCES tickets(id) ON DELETE CASCADE,
  head TEXT NOT NULL,
  observation INTEGER NOT NULL
);
ALTER TABLE claim_legs ADD COLUMN work_head TEXT;

ALTER TABLE ticket_work_heads ADD COLUMN is_base INTEGER NOT NULL DEFAULT 0;

CREATE TABLE pending_work_writes (
  ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  head TEXT NOT NULL,
  run_id TEXT NOT NULL,
  start TEXT NOT NULL,
  runner_key TEXT NOT NULL,
  PRIMARY KEY (ticket_id, head, run_id)
);

CREATE TABLE work_run_reservations (
  ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  leg TEXT NOT NULL,
  run_id TEXT NOT NULL UNIQUE,
  PRIMARY KEY (ticket_id, leg)
);

CREATE VIEW work_attestation_status AS
SELECT a.*, (a.revoked_at IS NOT NULL
  OR EXISTS (SELECT 1 FROM credentials c WHERE c.revoked_at IS NOT NULL AND c.id = CASE WHEN a.writer_class = 'baton' THEN json_extract(a.value_json, '$.runner_key') ELSE a.writer_key END)
  OR EXISTS (SELECT 1 FROM human_keys h WHERE h.fingerprint = a.writer_key AND h.revoked_at IS NOT NULL)
  OR (a.writer_class = 'owner' AND NOT EXISTS (SELECT 1 FROM repository_owners o WHERE o.repository_id = a.repository_id AND o.fingerprint = a.writer_key AND o.removed_at IS NULL))
  OR EXISTS (SELECT 1 FROM sync_keys s WHERE s.fingerprint = a.writer_key AND s.revoked_at IS NOT NULL)) AS revoked
FROM attestations a;
