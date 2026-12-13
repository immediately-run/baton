CREATE TABLE soak_claim_order (
  claim_id INTEGER PRIMARY KEY REFERENCES claims(id) ON DELETE CASCADE,
  position INTEGER,
  skipped_json TEXT NOT NULL,
  overridden INTEGER NOT NULL
);

CREATE TABLE soak_capacity (
  repository_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  runner_id INTEGER NOT NULL,
  key_fingerprint TEXT,
  until INTEGER NOT NULL,
  slots INTEGER NOT NULL,
  idle_slots INTEGER NOT NULL,
  refusals_json TEXT NOT NULL,
  PRIMARY KEY (repository_id, at, runner_id)
);
CREATE INDEX soak_capacity_at ON soak_capacity(at);
