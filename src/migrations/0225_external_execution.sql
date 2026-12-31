-- R-BTN-12, R-BTN-199. Reservations can precede a source row indefinitely.
CREATE TABLE external_tickets (
  ticket_id TEXT PRIMARY KEY NOT NULL,
  reservation_id TEXT NOT NULL UNIQUE,
  set_by TEXT NOT NULL,
  set_at INTEGER NOT NULL
);

-- As in 0178, with the execution gate applied before paging the ready set.
DROP VIEW ready_ticket_source;
CREATE VIEW ready_ticket_source AS
SELECT t.id AS ticket_id, t.repository_id, t.course_id, s.next_leg AS leg,
  CASE WHEN COALESCE(o.expedite, 0) > t.expedite THEN o.expedite ELSE t.expedite END AS expedite,
  s.to_end, t.rank, n.ready_since, o.retry_after,
  COALESCE((SELECT MAX(c.end_observation) FROM claims c WHERE c.ticket_id = t.id), -1) AS last_end_observation,
  COALESCE((SELECT r.required_caps FROM ready_ticket_requirements r WHERE r.ticket_id = t.id), '[]') AS required_caps
FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
JOIN ticket_next_legs n ON n.ticket_id = t.id AND n.leg = s.next_leg AND n.state = 'ready'
LEFT JOIN ticket_overrides o ON o.ticket_id = t.id
WHERE COALESCE(o.hold, 0) = 0
AND NOT EXISTS (SELECT 1 FROM external_tickets e WHERE e.ticket_id = t.id)
AND NOT EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = t.id AND
 (c.status = 'active' OR (c.status = 'completed' AND c.confirmed_at IS NULL) OR (c.status = 'reaped' AND c.fence_pending = 1)))
AND NOT EXISTS (SELECT 1 FROM ticket_blocks b WHERE b.ticket_id = t.id AND
 b.kind IN ('ticket', 'decision', 'need', 'condition') AND b.leg IN ('', s.next_leg));

CREATE TRIGGER ready_external AFTER INSERT ON external_tickets BEGIN
  DELETE FROM ready_tickets WHERE ticket_id = NEW.ticket_id;
END;
CREATE TRIGGER ready_factory AFTER DELETE ON external_tickets BEGIN
  INSERT INTO ready_tickets SELECT * FROM ready_ticket_source WHERE ticket_id = OLD.ticket_id;
END;
