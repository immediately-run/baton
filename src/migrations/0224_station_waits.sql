-- S-BTN-289. Observe committed queue states, including holds which never
-- change queue membership. Closed intervals retain no ticket identifier.
CREATE TABLE station_waits (
  ticket_id TEXT UNIQUE,
  repository_id TEXT NOT NULL, course_id TEXT NOT NULL,
  station TEXT NOT NULL, leg TEXT NOT NULL, state TEXT NOT NULL,
  blocked_until INTEGER, retry_after INTEGER,
  arrived INTEGER NOT NULL, since INTEGER NOT NULL, ended INTEGER,
  entered INTEGER NOT NULL, departed INTEGER NOT NULL DEFAULT 0, seeded INTEGER NOT NULL
);
CREATE INDEX station_waits_window ON station_waits(repository_id, course_id, ended);
CREATE INDEX station_waits_age ON station_waits(ended) WHERE ended IS NOT NULL;
CREATE TABLE station_wait_changes (ticket_id TEXT PRIMARY KEY);
INSERT INTO station_wait_changes SELECT ticket_id FROM leg_queue_members;

CREATE TRIGGER wait_member_add AFTER INSERT ON leg_queue_members BEGIN
  INSERT INTO station_wait_changes VALUES (NEW.ticket_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER wait_member_remove AFTER DELETE ON leg_queue_members BEGIN
  INSERT INTO station_wait_changes VALUES (OLD.ticket_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER wait_member_move AFTER UPDATE ON leg_queue_members BEGIN
  INSERT INTO station_wait_changes VALUES (OLD.ticket_id), (NEW.ticket_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER wait_station_move AFTER UPDATE OF station, next_leg ON ticket_stations
WHEN OLD.station IS NOT NEW.station OR OLD.next_leg IS NOT NEW.next_leg BEGIN
  INSERT INTO station_wait_changes VALUES (NEW.ticket_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER wait_offer_add AFTER INSERT ON ticket_next_legs BEGIN
  INSERT INTO station_wait_changes VALUES (NEW.ticket_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER wait_offer_change AFTER UPDATE OF state, leg ON ticket_next_legs BEGIN
  INSERT INTO station_wait_changes VALUES (NEW.ticket_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER wait_offer_remove AFTER DELETE ON ticket_next_legs BEGIN
  INSERT INTO station_wait_changes VALUES (OLD.ticket_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER wait_block_add AFTER INSERT ON ticket_blocks WHEN NEW.binds = 'gate' BEGIN
  INSERT INTO station_wait_changes VALUES (NEW.ticket_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER wait_block_change AFTER UPDATE ON ticket_blocks WHEN OLD.binds = 'gate' OR NEW.binds = 'gate' BEGIN
  INSERT INTO station_wait_changes VALUES (OLD.ticket_id), (NEW.ticket_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER wait_block_remove AFTER DELETE ON ticket_blocks WHEN OLD.binds = 'gate' BEGIN
  INSERT INTO station_wait_changes VALUES (OLD.ticket_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER wait_override_add AFTER INSERT ON ticket_overrides BEGIN
  INSERT INTO station_wait_changes VALUES (NEW.ticket_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER wait_override_change AFTER UPDATE OF hold, retry_after ON ticket_overrides BEGIN
  INSERT INTO station_wait_changes VALUES (NEW.ticket_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER wait_override_remove AFTER DELETE ON ticket_overrides BEGIN
  INSERT INTO station_wait_changes VALUES (OLD.ticket_id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER wait_course_change AFTER UPDATE OF person_legs_json ON courses
WHEN NEW.person_legs_json IS NOT OLD.person_legs_json BEGIN
  INSERT INTO station_wait_changes SELECT ticket_id FROM leg_queue_members
    WHERE repository_id = NEW.repository_id AND course_id = NEW.id ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER wait_course_remove AFTER DELETE ON courses BEGIN
  DELETE FROM station_waits WHERE repository_id = OLD.repository_id AND course_id = OLD.id;
END;
