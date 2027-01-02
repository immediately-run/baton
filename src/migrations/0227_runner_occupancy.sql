CREATE TABLE occupancy_keys (
  key TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  since INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  absent_at INTEGER,
  empty_at INTEGER,
  estimated INTEGER NOT NULL DEFAULT 0,
  rates TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE occupancy_scores (
  key TEXT NOT NULL,
  arena TEXT NOT NULL,
  weight INTEGER NOT NULL,
  balance TEXT NOT NULL,
  PRIMARY KEY (key, arena)
);
CREATE INDEX occupancy_scores_arena ON occupancy_scores (arena, key);

CREATE TABLE occupancy_samples (
  claim INTEGER PRIMARY KEY,
  sample TEXT NOT NULL
);

CREATE TABLE occupancy_hours (
  key TEXT NOT NULL,
  hour INTEGER NOT NULL,
  arena TEXT NOT NULL,
  actual INTEGER NOT NULL,
  target INTEGER NOT NULL,
  outside INTEGER NOT NULL,
  estimated INTEGER NOT NULL,
  unmeasured INTEGER NOT NULL,
  PRIMARY KEY (key, hour, arena)
);
CREATE INDEX occupancy_hours_expiry ON occupancy_hours (hour);
CREATE INDEX occupancy_hours_arena ON occupancy_hours (arena, key);

CREATE TABLE occupancy_changes (key TEXT PRIMARY KEY);
CREATE TABLE occupancy_exclusions (
  key TEXT NOT NULL,
  arena TEXT NOT NULL,
  PRIMARY KEY (key, arena)
);

CREATE TABLE occupancy_moved_runners (
  key TEXT NOT NULL,
  runner INTEGER NOT NULL,
  PRIMARY KEY (key, runner)
);

CREATE TRIGGER occupancy_claim_start AFTER INSERT ON claims WHEN NEW.status = 'active' AND NEW.runner_id IS NOT NULL BEGIN
  -- The first ordinary claim on an unobserved key has no prior interval, score,
  -- or enabled comparison. Seed its pinned rate without rereading the fleet.
  INSERT INTO occupancy_changes SELECT r.credential_id FROM runners r
    WHERE r.id = NEW.runner_id AND r.kind != 'legacy' AND (NEW.offered_leg IS NULL
      OR EXISTS (SELECT 1 FROM occupancy_keys k WHERE k.key = r.credential_id))
    ON CONFLICT DO NOTHING;
  INSERT INTO occupancy_keys (key, at, since, rates)
    SELECT credential_id, NEW.claimed_at, NEW.claimed_at,
      json_array(json_object('arena', substr(NEW.ticket_id, 1, instr(NEW.ticket_id, ':') - 1),
        'actual', 1, 'outside', 1, 'target', 1000000))
    FROM runners WHERE id = NEW.runner_id AND kind != 'legacy' AND NEW.offered_leg IS NOT NULL
    ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER occupancy_claim_change AFTER UPDATE OF status, runner_id ON claims
WHEN (OLD.status = 'active' OR NEW.status = 'active') AND (OLD.status != NEW.status OR OLD.runner_id IS NOT NEW.runner_id) BEGIN
  INSERT INTO occupancy_changes SELECT credential_id FROM runners WHERE id IN (OLD.runner_id, NEW.runner_id) AND kind != 'legacy' ON CONFLICT DO NOTHING;
  DELETE FROM occupancy_samples WHERE claim = OLD.id;
END;
CREATE TRIGGER occupancy_claim_delete AFTER DELETE ON claims WHEN OLD.status = 'active' AND OLD.runner_id IS NOT NULL BEGIN
  INSERT INTO occupancy_changes SELECT credential_id FROM runners WHERE id = OLD.runner_id AND kind != 'legacy' ON CONFLICT DO NOTHING;
  DELETE FROM occupancy_samples WHERE claim = OLD.id;
END;
CREATE TRIGGER occupancy_key_move AFTER UPDATE OF credential_id ON runners
WHEN OLD.credential_id != NEW.credential_id AND NEW.kind != 'legacy' BEGIN
  INSERT INTO occupancy_moved_runners SELECT key, NEW.id FROM occupancy_keys
    WHERE key = OLD.credential_id AND enabled = 1 ON CONFLICT DO NOTHING;
  INSERT INTO occupancy_changes SELECT key FROM occupancy_moved_runners
    WHERE key = OLD.credential_id AND runner = NEW.id ON CONFLICT DO NOTHING;
  INSERT INTO occupancy_changes SELECT OLD.credential_id
    WHERE EXISTS (SELECT 1 FROM claims WHERE runner_id = NEW.id AND status = 'active') ON CONFLICT DO NOTHING;
  INSERT INTO occupancy_changes SELECT NEW.credential_id
    WHERE EXISTS (SELECT 1 FROM claims WHERE runner_id = NEW.id AND status = 'active') ON CONFLICT DO NOTHING;
  DELETE FROM occupancy_samples WHERE claim IN (SELECT id FROM claims WHERE runner_id = NEW.id AND status = 'active');
END;

CREATE TRIGGER occupancy_repository_change AFTER UPDATE OF weight, retired_at ON repositories
WHEN OLD.weight != NEW.weight OR OLD.retired_at IS NOT NEW.retired_at BEGIN
  INSERT INTO occupancy_changes SELECT key FROM occupancy_scores WHERE arena = NEW.id ON CONFLICT DO NOTHING;
  INSERT INTO occupancy_exclusions SELECT key, arena FROM occupancy_scores WHERE arena = NEW.id AND NEW.retired_at IS NOT NULL ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER occupancy_grant_change AFTER UPDATE OF revoked_at, capabilities ON runner_grants
WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL) OR OLD.capabilities IS NOT NEW.capabilities BEGIN
  INSERT INTO occupancy_changes SELECT key FROM occupancy_scores WHERE key = NEW.credential_id AND arena = NEW.repository_id ON CONFLICT DO NOTHING;
  INSERT INTO occupancy_exclusions SELECT key, arena FROM occupancy_scores WHERE key = NEW.credential_id AND arena = NEW.repository_id ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER occupancy_grant_delete AFTER DELETE ON runner_grants WHEN OLD.revoked_at IS NULL BEGIN
  INSERT INTO occupancy_changes SELECT key FROM occupancy_scores WHERE key = OLD.credential_id AND arena = OLD.repository_id ON CONFLICT DO NOTHING;
  INSERT INTO occupancy_exclusions SELECT key, arena FROM occupancy_scores WHERE key = OLD.credential_id AND arena = OLD.repository_id ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER occupancy_credential_revoke AFTER UPDATE OF revoked_at ON credentials WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL BEGIN
  INSERT INTO occupancy_changes SELECT key FROM occupancy_keys WHERE key = NEW.id ON CONFLICT DO NOTHING;
  INSERT INTO occupancy_exclusions SELECT key, arena FROM occupancy_scores WHERE key = NEW.id ON CONFLICT DO NOTHING;
END;
