CREATE TABLE runner_cutover (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  collect_at INTEGER NOT NULL,
  frozen_at INTEGER,
  retired_at INTEGER
);

CREATE TABLE runner_cutover_activity (
  credential_id TEXT NOT NULL REFERENCES credentials(id),
  repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  -- Null for a courier-only scope: known for retirement, not evidence for a grant.
  last_seen INTEGER,
  retired_at INTEGER,
  PRIMARY KEY (credential_id, repository_id)
);

CREATE TABLE runner_cutover_capabilities (
  credential_id TEXT NOT NULL,
  repository_id TEXT NOT NULL,
  capability TEXT NOT NULL,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (credential_id, repository_id, capability),
  FOREIGN KEY (credential_id, repository_id) REFERENCES runner_cutover_activity ON DELETE CASCADE
);

CREATE TABLE runner_cutover_keys (
  legacy_id TEXT PRIMARY KEY REFERENCES credentials(id),
  successor_id TEXT UNIQUE REFERENCES credentials(id),
  retired_at INTEGER
);

CREATE TABLE runner_cutover_grants (
  legacy_id TEXT NOT NULL REFERENCES runner_cutover_keys(legacy_id),
  repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  capabilities TEXT NOT NULL,
  successor_seen_at INTEGER,
  reviewed_at INTEGER,
  retired_at INTEGER,
  PRIMARY KEY (legacy_id, repository_id)
);
