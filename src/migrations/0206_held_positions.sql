-- R-BTN-83: a held queue is separate from the ticket's hold/backoff. The kinds ('baton', 'owner')
-- and "all three set or all null" are enforced in code (src/core/heldPosition.ts, and the
-- owner-state import's validation), so a new kind needs no table rebuild.
ALTER TABLE ticket_overrides ADD COLUMN route_leg TEXT;
ALTER TABLE ticket_overrides ADD COLUMN route_station TEXT;
ALTER TABLE ticket_overrides ADD COLUMN override_kind TEXT;

-- Consume the held queue with the position it belonged to. A person's answer can
-- consume it even on a self-loop. Graph renames carry the override before moving the queue.
CREATE TRIGGER clear_held_position AFTER UPDATE OF station, next_leg ON ticket_stations
WHEN OLD.station IS NOT NEW.station OR OLD.next_leg IS NOT NEW.next_leg BEGIN
  UPDATE ticket_overrides SET route_leg = NULL, route_station = NULL, override_kind = NULL
  WHERE ticket_id = NEW.ticket_id AND override_kind IS NOT NULL
    AND (route_station IS NOT NEW.station OR route_leg IS NOT NEW.next_leg);
END;
