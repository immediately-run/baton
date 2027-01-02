-- R-BTN-377, S-BTN-507. No ticket, claim or arena cascade releases a receipt.
CREATE TABLE publication_scopes (
  kind TEXT NOT NULL CHECK (kind IN ('ticket', 'arena')),
  subject TEXT NOT NULL,
  scope TEXT NOT NULL,
  PRIMARY KEY (kind, subject)
);

ALTER TABLE publication_operations ADD COLUMN settled_at INTEGER;

-- A write witness is inserted and removed in the same transaction, never persisted.
-- Old binaries do not know to present it, even when they ignore newer migration IDs.
CREATE TABLE publication_writer (version INTEGER PRIMARY KEY CHECK (version = 1));

CREATE TRIGGER publication_legacy_dispatch BEFORE UPDATE OF state ON publication_operations
WHEN NEW.state = 'outstanding' AND OLD.state = 'prepared' AND NOT EXISTS (SELECT 1 FROM publication_writer)
BEGIN SELECT RAISE(ABORT, 'publication writer upgrade required'); END;

CREATE TRIGGER publication_legacy_claim BEFORE INSERT ON claims
WHEN EXISTS (SELECT 1 FROM publication_operations WHERE state = 'outstanding') AND NOT EXISTS (SELECT 1 FROM publication_writer)
BEGIN SELECT RAISE(ABORT, 'publication writer upgrade required'); END;

CREATE TRIGGER publication_legacy_advance BEFORE INSERT ON claim_legs
WHEN EXISTS (SELECT 1 FROM publication_operations WHERE state = 'outstanding') AND NOT EXISTS (SELECT 1 FROM publication_writer)
BEGIN SELECT RAISE(ABORT, 'publication writer upgrade required'); END;

CREATE TRIGGER publication_legacy_adoption BEFORE UPDATE OF runner_id ON claims
WHEN OLD.runner_id IS NOT NEW.runner_id AND EXISTS (SELECT 1 FROM publication_operations WHERE state = 'outstanding') AND NOT EXISTS (SELECT 1 FROM publication_writer)
BEGIN SELECT RAISE(ABORT, 'publication writer upgrade required'); END;

CREATE TRIGGER publication_legacy_registration BEFORE INSERT ON repositories
WHEN EXISTS (SELECT 1 FROM publication_operations WHERE state = 'outstanding') AND NOT EXISTS (SELECT 1 FROM publication_writer)
BEGIN SELECT RAISE(ABORT, 'publication writer upgrade required'); END;

CREATE TRIGGER publication_legacy_reservation BEFORE INSERT ON external_tickets
WHEN EXISTS (SELECT 1 FROM publication_operations WHERE state = 'outstanding') AND NOT EXISTS (SELECT 1 FROM publication_writer)
BEGIN SELECT RAISE(ABORT, 'publication writer upgrade required'); END;

CREATE TRIGGER publication_legacy_return BEFORE DELETE ON external_tickets
WHEN EXISTS (SELECT 1 FROM publication_operations WHERE state = 'outstanding') AND NOT EXISTS (SELECT 1 FROM publication_writer)
BEGIN SELECT RAISE(ABORT, 'publication writer upgrade required'); END;

CREATE TRIGGER publication_legacy_unhold BEFORE UPDATE OF hold ON ticket_overrides
WHEN OLD.hold = 1 AND NEW.hold = 0 AND EXISTS (SELECT 1 FROM publication_operations WHERE state = 'outstanding') AND NOT EXISTS (SELECT 1 FROM publication_writer)
BEGIN SELECT RAISE(ABORT, 'publication writer upgrade required'); END;

CREATE TRIGGER publication_legacy_decision BEFORE UPDATE OF restart ON conditions
WHEN (NEW.restart IN ('retry', 'unhold', 'grant') OR NEW.restart LIKE 'queue:%') AND OLD.outcome = 'open' AND EXISTS (SELECT 1 FROM publication_operations WHERE state = 'outstanding') AND NOT EXISTS (SELECT 1 FROM publication_writer)
BEGIN SELECT RAISE(ABORT, 'publication writer upgrade required'); END;

CREATE TRIGGER publication_legacy_run_grant BEFORE UPDATE OF runs_json ON ticket_overrides
WHEN NEW.runs_json IS NOT OLD.runs_json AND EXISTS (SELECT 1 FROM publication_operations WHERE state = 'outstanding') AND NOT EXISTS (SELECT 1 FROM publication_writer)
BEGIN SELECT RAISE(ABORT, 'publication writer upgrade required'); END;

CREATE TRIGGER publication_legacy_reconcile BEFORE INSERT ON reconcile_displaced
WHEN EXISTS (SELECT 1 FROM publication_operations WHERE state = 'outstanding') AND NOT EXISTS (SELECT 1 FROM publication_writer)
BEGIN SELECT RAISE(ABORT, 'publication writer upgrade required'); END;

CREATE TRIGGER publication_legacy_seal BEFORE INSERT ON baton_settings
WHEN NEW.key = 'sealed_at' AND EXISTS (SELECT 1 FROM publication_operations WHERE state = 'outstanding')
BEGIN SELECT RAISE(ABORT, 'cannot seal with an outstanding publication'); END;
