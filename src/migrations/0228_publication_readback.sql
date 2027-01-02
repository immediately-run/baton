-- R-BTN-381. Keep the original dispatch record even after settlement.
ALTER TABLE publication_operations ADD COLUMN disposition TEXT CHECK (disposition IN ('delivered', 'rejected', 'frozen'));
ALTER TABLE publication_operations ADD COLUMN recovery_repository TEXT;
ALTER TABLE publication_operations ADD COLUMN recovery_ref TEXT;
ALTER TABLE publication_operations ADD COLUMN responder TEXT;
ALTER TABLE publication_operations ADD COLUMN dispatched_at INTEGER;
ALTER TABLE publication_operations ADD COLUMN deadline INTEGER;
ALTER TABLE publication_operations ADD COLUMN next_check INTEGER;
ALTER TABLE publication_operations ADD COLUMN checks INTEGER NOT NULL DEFAULT 0;
ALTER TABLE publication_operations ADD COLUMN escalated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE publication_operations ADD COLUMN reply_lost INTEGER NOT NULL DEFAULT 0;

DROP INDEX publication_outstanding_resource;
CREATE UNIQUE INDEX publication_outstanding_resource ON publication_operations (resource)
  WHERE state = 'outstanding' AND disposition IS NULL;
CREATE UNIQUE INDEX publication_recovery_repository ON publication_operations (recovery_repository, dispatched_at, recovery_ref);
CREATE INDEX publication_recovery_deadline ON publication_operations (deadline) WHERE escalated = 0 AND disposition IS NULL;
CREATE INDEX publication_recovery_due ON publication_operations (arena, lineage, next_check)
  WHERE state = 'outstanding' AND disposition IS NULL AND next_check IS NOT NULL;

CREATE TABLE publication_observations (
  arena TEXT NOT NULL,
  lineage TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  actor TEXT NOT NULL,
  reader TEXT NOT NULL,
  observed_at INTEGER NOT NULL,
  recorded_at INTEGER NOT NULL,
  result TEXT NOT NULL,
  evidence_ref TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  accepted_ref TEXT,
  fenced_ref TEXT,
  exact_history INTEGER NOT NULL,
  PRIMARY KEY (arena, lineage, operation_id, revision),
  UNIQUE (arena, lineage, operation_id, attempt_id),
  FOREIGN KEY (arena, lineage, operation_id) REFERENCES publication_operations (arena, lineage, operation_id)
);
