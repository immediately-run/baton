-- B-543 (R-BTN-370): a dependency target's inherited urgency, in a table of its own that the
-- candidate order reads, so a claim, a release or a rebuild of `ready_tickets` keeps it.
CREATE TABLE inherited_urgency (
  ticket_id TEXT PRIMARY KEY,
  expedite_from TEXT,                        -- the waiting ticket whose own expedite it inherits; null: none
  rank INTEGER,                              -- the lowest waiting rank, where lower than its own
  rank_from TEXT,
  truncated INTEGER NOT NULL DEFAULT 0       -- the walk stopped short (16 edges or 1,000 tickets)
);

-- The tickets whose waits, hold, expedite, rank, queued leg or open conditions changed since the
-- walk last ran: src/core/waits.ts drains it once per transaction, after the last row change, for
-- R-BTN-370's inheritance and R-BTN-163's `baton.dependents-on-hold`.
CREATE TABLE inherited_urgency_queue (ticket_id TEXT NOT NULL);

-- A full expedite lane ties missing ranks with the maximum safe integer. Detect groups
-- that can encounter this tie without scanning the ordinary ready projection.
CREATE INDEX ready_tickets_max_rank ON ready_tickets(repository_id, course_id)
  WHERE rank = 9007199254740991;

-- R-BTN-163: an expedite, retry delay or grant edit must not age out the hold's park.
ALTER TABLE ticket_overrides ADD COLUMN hold_since INTEGER;
UPDATE ticket_overrides
SET hold_since = COALESCE((SELECT e.at FROM events e WHERE e.ticket_id = ticket_overrides.ticket_id
  AND e.kind = 'held' AND json_extract(e.detail_json, '$.hold_reason') = ticket_overrides.hold_reason
  ORDER BY e.seq DESC LIMIT 1), set_at)
WHERE hold = 1;

CREATE TRIGGER urgency_blocks_insert AFTER INSERT ON ticket_blocks WHEN NEW.kind = 'ticket' BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.ticket_id), (CASE WHEN instr(NEW.ref, '@') > 0 THEN substr(NEW.ref, 1, instr(NEW.ref, '@') - 1) ELSE NEW.ref END);
END;
CREATE TRIGGER urgency_blocks_delete AFTER DELETE ON ticket_blocks WHEN OLD.kind = 'ticket' BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id), (CASE WHEN instr(OLD.ref, '@') > 0 THEN substr(OLD.ref, 1, instr(OLD.ref, '@') - 1) ELSE OLD.ref END);
END;
CREATE TRIGGER urgency_blocks_update AFTER UPDATE OF ticket_id, kind, ref, leg ON ticket_blocks
WHEN OLD.kind = 'ticket' OR NEW.kind = 'ticket' BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id), (CASE WHEN instr(OLD.ref, '@') > 0 THEN substr(OLD.ref, 1, instr(OLD.ref, '@') - 1) ELSE OLD.ref END), (NEW.ticket_id), (CASE WHEN instr(NEW.ref, '@') > 0 THEN substr(NEW.ref, 1, instr(NEW.ref, '@') - 1) ELSE NEW.ref END);
END;
CREATE TRIGGER urgency_dependents_insert AFTER INSERT ON ticket_dependents BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.ticket_id), (NEW.on_ticket);
END;
CREATE TRIGGER urgency_dependents_delete AFTER DELETE ON ticket_dependents BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id), (OLD.on_ticket);
END;
CREATE TRIGGER urgency_dependents_update AFTER UPDATE OF ticket_id, leg, ref, on_ticket, selector ON ticket_dependents BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id), (OLD.on_ticket), (NEW.ticket_id), (NEW.on_ticket);
END;
CREATE TRIGGER urgency_overrides_insert AFTER INSERT ON ticket_overrides BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.ticket_id);
END;
CREATE TRIGGER urgency_overrides_delete AFTER DELETE ON ticket_overrides BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id);
END;
CREATE TRIGGER urgency_overrides_update AFTER UPDATE OF ticket_id, hold, expedite, hold_since, hold_reason ON ticket_overrides
WHEN OLD.ticket_id IS NOT NEW.ticket_id OR OLD.hold IS NOT NEW.hold OR OLD.expedite IS NOT NEW.expedite
  OR OLD.hold_since IS NOT NEW.hold_since OR OLD.hold_reason IS NOT NEW.hold_reason BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id), (NEW.ticket_id);
END;
CREATE TRIGGER urgency_tickets_insert AFTER INSERT ON tickets BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.id);
END;
CREATE TRIGGER urgency_tickets_delete AFTER DELETE ON tickets BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.id);
  DELETE FROM inherited_urgency WHERE ticket_id = OLD.id;
END;
CREATE TRIGGER urgency_tickets_update AFTER UPDATE OF id, repository_id, expedite, rank ON tickets
WHEN OLD.id IS NOT NEW.id OR OLD.repository_id IS NOT NEW.repository_id OR OLD.expedite IS NOT NEW.expedite OR OLD.rank IS NOT NEW.rank BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.id), (NEW.id);
END;
CREATE TRIGGER urgency_stations_insert AFTER INSERT ON ticket_stations BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.ticket_id);
END;
CREATE TRIGGER urgency_stations_delete AFTER DELETE ON ticket_stations BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id);
END;
CREATE TRIGGER urgency_stations_update AFTER UPDATE OF ticket_id, next_leg ON ticket_stations
WHEN OLD.ticket_id IS NOT NEW.ticket_id OR OLD.next_leg IS NOT NEW.next_leg BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id), (NEW.ticket_id);
END;

CREATE TRIGGER urgency_conditions_insert AFTER INSERT ON conditions
WHEN NEW.ticket_id IS NOT NULL AND NEW.type <> 'baton.dependents-on-hold' BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.ticket_id);
END;
CREATE TRIGGER urgency_conditions_update AFTER UPDATE OF outcome ON conditions
WHEN NEW.ticket_id IS NOT NULL AND NEW.type <> 'baton.dependents-on-hold' AND OLD.outcome IS NOT NEW.outcome BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.ticket_id);
END;
CREATE TRIGGER urgency_conditions_delete AFTER DELETE ON conditions
WHEN OLD.ticket_id IS NOT NULL AND OLD.type <> 'baton.dependents-on-hold' AND OLD.outcome = 'open' BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id);
END;
CREATE TRIGGER urgency_questions_insert AFTER INSERT ON ticket_questions BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.ticket_id);
END;
CREATE TRIGGER urgency_questions_delete AFTER DELETE ON ticket_questions BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id);
END;
CREATE TRIGGER urgency_questions_update AFTER UPDATE OF leg, answered_at ON ticket_questions BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.ticket_id);
END;

-- The first walk computes every target.
INSERT INTO inherited_urgency_queue SELECT ticket_id FROM ticket_dependents UNION SELECT on_ticket FROM ticket_dependents WHERE on_ticket <> '';
