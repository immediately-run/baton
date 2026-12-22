-- Admission survives a failed first attempt and history retention. A non-empty
-- path also proves admission, including imported, person and fact arrivals.
ALTER TABLE ticket_stations ADD COLUMN admitted INTEGER NOT NULL DEFAULT 0;
UPDATE ticket_stations SET admitted = 1 WHERE path_len > 0 OR EXISTS (
  SELECT 1 FROM claims c JOIN tickets t ON t.id = c.ticket_id
   WHERE c.ticket_id = ticket_stations.ticket_id AND c.course_id = t.course_id
 ) OR EXISTS (
   SELECT 1 FROM claims c WHERE c.ticket_id = ticket_stations.ticket_id
     AND c.course_id = ticket_stations.detached_course_id
);

-- A fence retains the last assignment even though reap clears claims.leg.
ALTER TABLE claims ADD COLUMN slot_leg TEXT;
UPDATE claims SET slot_leg = CASE
  WHEN leg IS NOT NULL THEN leg
  WHEN NOT EXISTS (SELECT 1 FROM claim_legs l WHERE l.claim_id = claims.id) THEN offered_leg
  WHEN fence_pending = 1 THEN (SELECT CASE WHEN finished_at IS NULL THEN l.leg END
    FROM claim_legs l WHERE l.claim_id = claims.id ORDER BY seq DESC LIMIT 1)
  END WHERE status = 'active' OR fence_pending = 1;
CREATE INDEX claims_assigned ON claims(course_id, ticket_id)
  WHERE status = 'active' OR fence_pending = 1;

CREATE TABLE station_pressure (
  repository_id TEXT NOT NULL, course_id TEXT NOT NULL, station TEXT NOT NULL,
  high INTEGER NOT NULL, low INTEGER NOT NULL, occupancy INTEGER NOT NULL DEFAULT 0,
  paused INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(repository_id, course_id, station)
);

-- Only courses with watermarks have a row. Coalesce a whole post into one
-- sample per affected course, including detach/reattach and rerouting.
CREATE TABLE course_intake (
  repository_id TEXT NOT NULL, course_id TEXT NOT NULL,
  closed INTEGER NOT NULL, dirty INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(repository_id, course_id)
);
CREATE INDEX course_intake_dirty ON course_intake(repository_id, course_id) WHERE dirty = 1;
-- Course first: repository-only version reads keep their covering index.
CREATE INDEX tickets_flow ON tickets(course_id, repository_id, id);
CREATE TRIGGER flow_position_insert AFTER INSERT ON ticket_stations BEGIN
  UPDATE course_intake SET dirty = 1 WHERE dirty = 0 AND (repository_id, course_id) =
    (SELECT repository_id, course_id FROM tickets WHERE id = NEW.ticket_id);
END;
CREATE TRIGGER flow_position_delete AFTER DELETE ON ticket_stations BEGIN
  UPDATE course_intake SET dirty = 1 WHERE dirty = 0 AND (repository_id, course_id) =
    (SELECT repository_id, course_id FROM tickets WHERE id = OLD.ticket_id);
END;
CREATE TRIGGER flow_position_update AFTER UPDATE OF station, admitted, path_len, next_leg ON ticket_stations
WHEN OLD.station IS NOT NEW.station OR OLD.admitted IS NOT NEW.admitted
  OR OLD.path_len IS NOT NEW.path_len OR OLD.next_leg IS NOT NEW.next_leg BEGIN
  UPDATE course_intake SET dirty = 1 WHERE dirty = 0 AND (repository_id, course_id) =
    (SELECT repository_id, course_id FROM tickets WHERE id = NEW.ticket_id);
END;
CREATE TRIGGER flow_ticket_insert AFTER INSERT ON tickets BEGIN
  UPDATE course_intake SET dirty = 1 WHERE dirty = 0 AND repository_id = NEW.repository_id AND course_id = NEW.course_id;
END;
CREATE TRIGGER flow_ticket_delete AFTER DELETE ON tickets BEGIN
  UPDATE course_intake SET dirty = 1 WHERE dirty = 0 AND repository_id = OLD.repository_id AND course_id = OLD.course_id;
END;
CREATE TRIGGER flow_ticket_update AFTER UPDATE OF course_id ON tickets WHEN OLD.course_id IS NOT NEW.course_id BEGIN
  UPDATE course_intake SET dirty = 1 WHERE dirty = 0 AND repository_id = NEW.repository_id AND course_id IN (OLD.course_id, NEW.course_id);
  UPDATE ticket_stations SET admitted = 0 WHERE ticket_id = NEW.id;
END;
