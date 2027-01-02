-- S-BTN-482: one live generation and one recoverable result per key.
CREATE TABLE coordinated_dispatch (
  key TEXT PRIMARY KEY,
  generation TEXT NOT NULL,
  seal_key TEXT NOT NULL,
  open_request TEXT NOT NULL,
  next_round INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL,
  receipt TEXT,
  host_report TEXT
);

CREATE TABLE coordinated_dispatch_grants (
  key TEXT NOT NULL,
  arena TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  last_claim INTEGER NOT NULL,
  PRIMARY KEY (key, arena)
);

-- A re-grant of the same fingerprint must not resurrect the controller.
CREATE TRIGGER coordinated_dispatch_revoke AFTER UPDATE OF revoked_at ON credentials
  WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
BEGIN
  UPDATE coordinated_dispatch SET enabled = 0, seal_key = lower(hex(randomblob(32))),
    generation = lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(6))),
    open_request = '', host_report = NULL WHERE key = NEW.id;
END;
