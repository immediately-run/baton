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
