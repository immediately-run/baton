-- Admission survives a failed first attempt and history retention. A non-empty
-- path also proves admission, including imported, person and fact arrivals.
ALTER TABLE ticket_stations ADD COLUMN admitted INTEGER NOT NULL DEFAULT 0;
UPDATE ticket_stations SET admitted = 1 WHERE path_len > 0 OR EXISTS (
  SELECT 1 FROM claims c JOIN tickets t ON t.id = c.ticket_id
  WHERE c.ticket_id = ticket_stations.ticket_id AND c.course_id = t.course_id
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
