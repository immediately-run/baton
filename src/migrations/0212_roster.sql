ALTER TABLE repositories ADD COLUMN roster_source TEXT NOT NULL DEFAULT 'repo-writers'
  CHECK (roster_source IN ('repo-writers', 'org-members'));

-- R-BTN-66/181: one latest arena-subject std:roster@1 attestation, not a local membership list.
CREATE TABLE roster_attestations (
  repository_id TEXT PRIMARY KEY REFERENCES repositories(id) ON DELETE CASCADE,
  value_json TEXT NOT NULL,
  registration TEXT NOT NULL,
  writer_kind TEXT NOT NULL CHECK (writer_kind IN ('ci-identity', 'sync-key', 'service')),
  writer_key TEXT NOT NULL,
  at INTEGER NOT NULL
);
