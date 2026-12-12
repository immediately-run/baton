-- B-120 / R-BTN-39: the board cache may drop a ticket without dropping its course history.
-- Keep repository ownership and cascade only when the repository itself is removed.
CREATE TABLE baton_positions_copy AS SELECT * FROM ticket_stations;
DROP TRIGGER ready_ticket_stations_delete;
DROP TRIGGER observe_ticket_stations_delete;
DROP TABLE ticket_stations;
CREATE TABLE ticket_stations (
  ticket_id TEXT PRIMARY KEY,
  station TEXT NOT NULL,
  path TEXT NOT NULL,
  path_len INTEGER NOT NULL,
  to_end INTEGER NOT NULL,
  next_leg TEXT,
  next_source TEXT NOT NULL CHECK (next_source IN ('course','marker','inferred','holder','baton')),
  handoff_url TEXT,
  snapshot_sha TEXT NOT NULL,
  observation INTEGER NOT NULL,
  person_expires_at INTEGER,
  changed_at INTEGER NOT NULL DEFAULT 0,
  implied_station TEXT,
  repository_id TEXT GENERATED ALWAYS AS (substr(ticket_id, 1, instr(ticket_id, ':') - 1))
    REFERENCES repositories(id) ON DELETE CASCADE,
  detached_course_id TEXT,
  migrated_queue INTEGER NOT NULL DEFAULT 0
);
INSERT INTO ticket_stations (ticket_id, station, path, path_len, to_end, next_leg, next_source,
  handoff_url, snapshot_sha, observation, person_expires_at, changed_at, implied_station, migrated_queue)
SELECT ticket_id, station, path, path_len, to_end, next_leg, 'baton',
  handoff_url, snapshot_sha, observation, person_expires_at, changed_at, implied_station, next_leg IS NOT NULL FROM baton_positions_copy;
DROP TABLE baton_positions_copy;
CREATE INDEX person_expiry_due ON ticket_stations(person_expires_at) WHERE person_expires_at IS NOT NULL;
CREATE INDEX ticket_stations_repository ON ticket_stations(repository_id);

CREATE TRIGGER ready_ticket_stations_insert AFTER INSERT ON ticket_stations BEGIN
  DELETE FROM ready_tickets WHERE ticket_id = NEW.ticket_id
    AND NOT EXISTS (SELECT 1 FROM ready_ticket_source WHERE ticket_id = NEW.ticket_id);
  INSERT INTO ready_tickets SELECT * FROM ready_ticket_source WHERE ticket_id = NEW.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET repository_id = excluded.repository_id, course_id = excluded.course_id, leg = excluded.leg, expedite = excluded.expedite, to_end = excluded.to_end, rank = excluded.rank, ready_since = excluded.ready_since, retry_after = excluded.retry_after, last_end_observation = excluded.last_end_observation
    WHERE ready_tickets.repository_id IS NOT excluded.repository_id OR ready_tickets.course_id IS NOT excluded.course_id OR ready_tickets.leg IS NOT excluded.leg OR ready_tickets.expedite IS NOT excluded.expedite OR ready_tickets.to_end IS NOT excluded.to_end OR ready_tickets.rank IS NOT excluded.rank OR ready_tickets.ready_since IS NOT excluded.ready_since OR ready_tickets.retry_after IS NOT excluded.retry_after OR ready_tickets.last_end_observation IS NOT excluded.last_end_observation;
END;
CREATE TRIGGER ready_ticket_stations_delete AFTER DELETE ON ticket_stations BEGIN
  DELETE FROM ready_tickets WHERE ticket_id = OLD.ticket_id
    AND NOT EXISTS (SELECT 1 FROM ready_ticket_source WHERE ticket_id = OLD.ticket_id);
  INSERT INTO ready_tickets SELECT * FROM ready_ticket_source WHERE ticket_id = OLD.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET repository_id = excluded.repository_id, course_id = excluded.course_id, leg = excluded.leg, expedite = excluded.expedite, to_end = excluded.to_end, rank = excluded.rank, ready_since = excluded.ready_since, retry_after = excluded.retry_after, last_end_observation = excluded.last_end_observation
    WHERE ready_tickets.repository_id IS NOT excluded.repository_id OR ready_tickets.course_id IS NOT excluded.course_id OR ready_tickets.leg IS NOT excluded.leg OR ready_tickets.expedite IS NOT excluded.expedite OR ready_tickets.to_end IS NOT excluded.to_end OR ready_tickets.rank IS NOT excluded.rank OR ready_tickets.ready_since IS NOT excluded.ready_since OR ready_tickets.retry_after IS NOT excluded.retry_after OR ready_tickets.last_end_observation IS NOT excluded.last_end_observation;
END;
CREATE TRIGGER ready_ticket_stations_update AFTER UPDATE OF ticket_id, next_leg, to_end ON ticket_stations
WHEN OLD.ticket_id IS NOT NEW.ticket_id OR OLD.next_leg IS NOT NEW.next_leg OR OLD.to_end IS NOT NEW.to_end BEGIN
  DELETE FROM ready_tickets WHERE OLD.ticket_id IS NOT NEW.ticket_id AND ticket_id = OLD.ticket_id
    AND NOT EXISTS (SELECT 1 FROM ready_ticket_source WHERE OLD.ticket_id IS NOT NEW.ticket_id AND ticket_id = OLD.ticket_id);
  INSERT INTO ready_tickets SELECT * FROM ready_ticket_source WHERE OLD.ticket_id IS NOT NEW.ticket_id AND ticket_id = OLD.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET repository_id = excluded.repository_id, course_id = excluded.course_id, leg = excluded.leg, expedite = excluded.expedite, to_end = excluded.to_end, rank = excluded.rank, ready_since = excluded.ready_since, retry_after = excluded.retry_after, last_end_observation = excluded.last_end_observation
    WHERE ready_tickets.repository_id IS NOT excluded.repository_id OR ready_tickets.course_id IS NOT excluded.course_id OR ready_tickets.leg IS NOT excluded.leg OR ready_tickets.expedite IS NOT excluded.expedite OR ready_tickets.to_end IS NOT excluded.to_end OR ready_tickets.rank IS NOT excluded.rank OR ready_tickets.ready_since IS NOT excluded.ready_since OR ready_tickets.retry_after IS NOT excluded.retry_after OR ready_tickets.last_end_observation IS NOT excluded.last_end_observation;
  DELETE FROM ready_tickets WHERE ticket_id = NEW.ticket_id
    AND NOT EXISTS (SELECT 1 FROM ready_ticket_source WHERE ticket_id = NEW.ticket_id);
  INSERT INTO ready_tickets SELECT * FROM ready_ticket_source WHERE ticket_id = NEW.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET repository_id = excluded.repository_id, course_id = excluded.course_id, leg = excluded.leg, expedite = excluded.expedite, to_end = excluded.to_end, rank = excluded.rank, ready_since = excluded.ready_since, retry_after = excluded.retry_after, last_end_observation = excluded.last_end_observation
    WHERE ready_tickets.repository_id IS NOT excluded.repository_id OR ready_tickets.course_id IS NOT excluded.course_id OR ready_tickets.leg IS NOT excluded.leg OR ready_tickets.expedite IS NOT excluded.expedite OR ready_tickets.to_end IS NOT excluded.to_end OR ready_tickets.rank IS NOT excluded.rank OR ready_tickets.ready_since IS NOT excluded.ready_since OR ready_tickets.retry_after IS NOT excluded.retry_after OR ready_tickets.last_end_observation IS NOT excluded.last_end_observation;
END;

CREATE TRIGGER observe_ticket_stations_insert AFTER INSERT ON ticket_stations BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;

CREATE TRIGGER observe_ticket_stations_delete AFTER DELETE ON ticket_stations BEGIN
  INSERT INTO refresh_queue_observation VALUES (OLD.ticket_id);
END;

CREATE TRIGGER observe_ticket_stations_update AFTER UPDATE OF ticket_id, next_leg, station, path ON ticket_stations
WHEN OLD.ticket_id IS NOT NEW.ticket_id OR OLD.next_leg IS NOT NEW.next_leg OR OLD.station IS NOT NEW.station OR OLD.path IS NOT NEW.path BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
  INSERT INTO refresh_queue_observation SELECT OLD.ticket_id WHERE OLD.ticket_id IS NOT NEW.ticket_id;
END;

-- Recover the path from the claim's starting prefix and its completed runs. An end also
-- has a timestamp and can reaffirm that pair without finishing another leg.
WITH candidates AS (
  SELECT t.id AS ticket_id, t.snapshot_sha, c.id AS claim_id, c.start_path,
    l.seq, l.to_station AS station, l.finished_at AS at, l.started_observation AS observation, 0 AS is_end, NULL AS next_leg
  FROM tickets t JOIN claims c ON c.ticket_id = t.id AND c.course_id = t.course_id
  JOIN claim_legs l ON l.claim_id = c.id
  WHERE l.finished_at IS NOT NULL AND l.to_station IS NOT NULL
  UNION ALL
  SELECT t.id, t.snapshot_sha, c.id, c.start_path,
    NULL, c.station, c.ended_at, COALESCE(c.end_observation, 0), 1, json_extract(c.resume_json, '$.next')
  FROM tickets t JOIN claims c ON c.ticket_id = t.id AND c.course_id = t.course_id
  WHERE c.status = 'completed' AND c.confirmed_at IS NULL AND c.ended_at IS NOT NULL AND c.station <> ''
    AND c.station = COALESCE(
      (SELECT l.to_station FROM claim_legs l WHERE l.claim_id = c.id AND l.finished_at IS NOT NULL ORDER BY l.seq DESC LIMIT 1),
      json_extract(c.start_path, '$[#-1].reached'),
      (SELECT l.from_station FROM claim_legs l WHERE l.claim_id = c.id ORDER BY l.seq LIMIT 1), c.station)
), ranked AS (
  SELECT *, ROW_NUMBER() OVER (PARTITION BY ticket_id ORDER BY at DESC, claim_id DESC, is_end DESC, seq DESC) AS rank
  FROM candidates
), paths AS (
  SELECT r.*, (SELECT json_group_array(json(step) ORDER BY segment, seq) FROM (
    SELECT p.value AS step, 0 AS segment, p.key AS seq FROM json_each(r.start_path) p
    UNION ALL
    SELECT json_object('leg', l.leg, 'reached', l.to_station), 1, l.seq
    FROM claim_legs l WHERE l.claim_id = r.claim_id AND l.finished_at IS NOT NULL
      AND (r.seq IS NULL OR l.seq <= r.seq)
  )) AS path
  FROM ranked r WHERE r.rank = 1
)
INSERT INTO ticket_stations (ticket_id, station, path, path_len, to_end, next_leg, next_source, snapshot_sha, observation, changed_at, migrated_queue)
SELECT ticket_id, station, path, json_array_length(path), 0, next_leg, 'baton', snapshot_sha, observation, at, next_leg IS NOT NULL FROM paths WHERE true
ON CONFLICT(ticket_id) DO UPDATE SET station = excluded.station, path = excluded.path, path_len = excluded.path_len,
  changed_at = excluded.changed_at
WHERE excluded.changed_at > ticket_stations.changed_at;

-- A traversal to a different station releases the lock; a graph rename does not rewrite path.
CREATE TRIGGER release_migrated_queue AFTER UPDATE OF station ON ticket_stations
WHEN OLD.station <> NEW.station AND OLD.path <> NEW.path AND NEW.migrated_queue = 1 BEGIN
  UPDATE ticket_stations SET migrated_queue = 0 WHERE ticket_id = NEW.ticket_id;
END;

UPDATE claims SET regressed_since = NULL WHERE regressed_since IS NOT NULL;
DELETE FROM sync_fingerprints;
