-- B-466: preserve positions and the audit log; retire the live regression flag and old source labels.
UPDATE claims SET regressed_since = NULL, ended_regressed = 0
WHERE regressed_since IS NOT NULL OR ended_regressed != 0;
UPDATE ticket_stations SET next_source = 'course' WHERE next_source IN ('marker', 'inferred');
ALTER TABLE ticket_stations ADD COLUMN implied_station TEXT;
-- Refresh the hint even when a pinned sync repeats the pre-upgrade reading.
DELETE FROM sync_fingerprints;
