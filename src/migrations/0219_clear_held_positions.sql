-- S-BTN-389: remove the shell left by consuming a held position, but keep
-- every independent override field. set_by and set_at are only metadata.
CREATE TRIGGER prune_cleared_held_position AFTER UPDATE OF override_kind ON ticket_overrides
WHEN OLD.override_kind IS NOT NULL AND NEW.override_kind IS NULL BEGIN
  DELETE FROM ticket_overrides WHERE ticket_id = NEW.ticket_id
    AND route_station IS NULL AND route_leg IS NULL
    AND expedite = 0 AND hold = 0 AND hold_reason IS NULL AND hold_since IS NULL
    AND retry_after IS NULL AND runs_json IS NULL AND exhausted_retry_position IS NULL;
END;

-- 0206 already handles updates, including the exception for a graph rename.
CREATE TRIGGER clear_deleted_held_position AFTER DELETE ON ticket_stations BEGIN
  UPDATE ticket_overrides SET route_station = NULL, route_leg = NULL, override_kind = NULL
  WHERE ticket_id = OLD.ticket_id AND override_kind IS NOT NULL;
END;

CREATE TRIGGER clear_inserted_held_position AFTER INSERT ON ticket_stations BEGIN
  UPDATE ticket_overrides SET route_station = NULL, route_leg = NULL, override_kind = NULL
  WHERE ticket_id = NEW.ticket_id AND override_kind IS NOT NULL
    AND (route_station IS NOT NEW.station OR route_leg IS NOT NEW.next_leg);
END;

-- S-BTN-50: older imports could apply the override before placing its pending position.
-- Put matching pairs back beside that pending position before clearing live rows.
INSERT INTO pending_owner_state (repository_id, ticket_id, kind, key, row_json)
SELECT p.repository_id, p.ticket_id, 'override', 'held', json_object(
  'ticket_id', o.ticket_id, 'route_station', o.route_station, 'route_leg', o.route_leg,
  'override_kind', o.override_kind, 'set_by', o.set_by, 'set_at', o.set_at)
FROM pending_owner_state p JOIN ticket_overrides o ON o.ticket_id = p.ticket_id
WHERE p.kind = 'station' AND o.override_kind IS NOT NULL
  AND json_extract(p.row_json, '$.station') = o.route_station AND json_extract(p.row_json, '$.next_leg') = o.route_leg
ON CONFLICT DO NOTHING;

-- Repair stale live pairs left by 0206, and those now pending again.
UPDATE ticket_overrides SET route_station = NULL, route_leg = NULL, override_kind = NULL
WHERE override_kind IS NOT NULL AND (NOT EXISTS (
  SELECT 1 FROM ticket_stations s WHERE s.ticket_id = ticket_overrides.ticket_id
    AND s.station = route_station AND s.next_leg = route_leg
) OR EXISTS (
  SELECT 1 FROM pending_owner_state p WHERE p.ticket_id = ticket_overrides.ticket_id AND p.kind = 'station'
));
