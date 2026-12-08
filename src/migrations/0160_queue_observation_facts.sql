-- B-361: one compact, runner-independent row per queued leg, including those
-- filtered out of ready_tickets. Observe it before a successful claim changes
-- the queue, so diagnosis never depends on changes made before the next alarm.
CREATE VIEW queue_observation_source AS
SELECT t.id AS ticket_id, t.repository_id, t.course_id, n.leg, s.station,
  json_array_length(s.path) = 0 AS at_start,
  CASE WHEN o.expedite > t.expedite THEN o.expedite ELSE t.expedite END AS expedite,
  COALESCE(o.hold, 0) AS hold, o.retry_after,
  COALESCE((SELECT MAX(c.ended_at) FROM claims c WHERE c.ticket_id = t.id AND c.ended_at > n.ready_since), n.ready_since) AS queued_since,
  COALESCE((SELECT MAX(c.end_observation) FROM claims c WHERE c.ticket_id = t.id), -1) AS last_end_observation,
  EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = t.id AND c.status = 'completed' AND c.confirmed_at IS NULL) AS unconfirmed,
  EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = t.id AND c.status = 'reaped' AND c.fence_pending = 1) AS unfenced,
  EXISTS (SELECT 1 FROM ticket_blocks b WHERE b.ticket_id = t.id AND b.leg IN ('', n.leg)
    AND (b.kind IN ('ticket', 'need') OR (b.kind = 'decision' AND NOT EXISTS (
      SELECT 1 FROM ticket_decisions d WHERE d.ticket_id = t.id AND d.decision_id = b.ref AND d.source = 'baton')))) AS blocked,
  CASE WHEN t.requires_clause = 'listed' THEN
    (SELECT json_group_array(r.name) FROM ticket_requires r WHERE r.ticket_id = t.id) END AS requires,
  (SELECT json_group_array(b.tag) FROM ticket_bars b WHERE b.ticket_id = t.id AND b.leg = n.leg) AS bars,
  EXISTS (SELECT 1 FROM leg_needs l WHERE l.ticket_id = t.id AND l.leg = n.leg) AS resource_needs
FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
JOIN ticket_next_legs n ON n.ticket_id = t.id AND n.leg = s.next_leg AND n.state = 'ready'
LEFT JOIN ticket_overrides o ON o.ticket_id = t.id
WHERE n.ready_since IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = t.id AND c.status = 'active');

-- Pack a small fixed number of facts per row. Even on a cold successful claim
-- the board-wide evidence is one page walk, not a read per ticket. The ticket
-- index lets source writes replace only their own fact; empty pages are removed.
CREATE VIEW queue_observation_payload AS
SELECT ticket_id, repository_id, json_object(
  'ticket_id', ticket_id, 'repository_id', repository_id, 'course_id', course_id,
  'leg', leg, 'station', station, 'at_start', at_start, 'expedite', expedite, 'hold', hold,
  'retry_after', retry_after, 'queued_since', queued_since, 'last_end_observation', last_end_observation,
  'unconfirmed', unconfirmed, 'unfenced', unfenced, 'blocked', blocked,
  'requires', json(requires), 'bars', json(bars), 'resource_needs', resource_needs
) AS payload FROM queue_observation_source;

CREATE TABLE queue_observation_pages (
  id INTEGER PRIMARY KEY,
  repository_id TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0 CHECK (used BETWEEN 0 AND 16),
  payload TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX queue_observation_pages_by_repo ON queue_observation_pages(repository_id, id);
CREATE INDEX queue_observation_pages_spare ON queue_observation_pages(repository_id, id) WHERE used < 16;

CREATE TABLE queue_observation_facts (
  ticket_id TEXT PRIMARY KEY,
  repository_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  page_id INTEGER
);

CREATE TRIGGER queue_observation_pack AFTER INSERT ON queue_observation_facts BEGIN
  INSERT INTO queue_observation_pages (repository_id)
    SELECT NEW.repository_id WHERE NOT EXISTS (
      SELECT 1 FROM queue_observation_pages WHERE repository_id = NEW.repository_id AND used < 16);
  UPDATE queue_observation_facts SET page_id = (
    SELECT id FROM queue_observation_pages WHERE repository_id = NEW.repository_id AND used < 16 ORDER BY id LIMIT 1)
    WHERE ticket_id = NEW.ticket_id;
  UPDATE queue_observation_pages SET used = used + 1, payload = json_set(payload, '$.' || json_quote(NEW.ticket_id), json(NEW.payload))
    WHERE id = (SELECT page_id FROM queue_observation_facts WHERE ticket_id = NEW.ticket_id);
END;
CREATE TRIGGER queue_observation_replace AFTER UPDATE OF payload ON queue_observation_facts BEGIN
  UPDATE queue_observation_pages SET payload = json_set(payload, '$.' || json_quote(NEW.ticket_id), json(NEW.payload)) WHERE id = NEW.page_id;
END;
CREATE TRIGGER queue_observation_unpack AFTER DELETE ON queue_observation_facts BEGIN
  DELETE FROM queue_observation_pages WHERE id = OLD.page_id AND used = 1;
  UPDATE queue_observation_pages SET used = used - 1, payload = json_remove(payload, '$.' || json_quote(OLD.ticket_id)) WHERE id = OLD.page_id;
END;
INSERT INTO queue_observation_facts (ticket_id, repository_id, payload) SELECT * FROM queue_observation_payload;

-- This command table stays empty and gives the source triggers one shared refresh operation.
CREATE TABLE refresh_queue_observation (ticket_id TEXT NOT NULL);
CREATE TRIGGER refresh_queue_observation_insert AFTER INSERT ON refresh_queue_observation BEGIN
  DELETE FROM queue_observation_facts WHERE ticket_id = NEW.ticket_id
    AND NOT EXISTS (SELECT 1 FROM queue_observation_source q WHERE q.ticket_id = NEW.ticket_id AND q.repository_id = queue_observation_facts.repository_id);
  INSERT INTO queue_observation_facts (ticket_id, repository_id, payload)
    SELECT * FROM queue_observation_payload WHERE ticket_id = NEW.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET payload = excluded.payload WHERE queue_observation_facts.payload IS NOT excluded.payload;
  DELETE FROM refresh_queue_observation WHERE ticket_id = NEW.ticket_id;
END;

CREATE TRIGGER observe_tickets_insert AFTER INSERT ON tickets BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.id);
END;

CREATE TRIGGER observe_tickets_delete AFTER DELETE ON tickets BEGIN
  INSERT INTO refresh_queue_observation VALUES (OLD.id);
END;

CREATE TRIGGER observe_tickets_update AFTER UPDATE OF id, repository_id, course_id, requires_clause, expedite ON tickets
WHEN OLD.id IS NOT NEW.id OR OLD.repository_id IS NOT NEW.repository_id OR OLD.course_id IS NOT NEW.course_id OR OLD.requires_clause IS NOT NEW.requires_clause OR OLD.expedite IS NOT NEW.expedite BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.id);
  INSERT INTO refresh_queue_observation SELECT OLD.id WHERE OLD.id IS NOT NEW.id;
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

CREATE TRIGGER observe_ticket_next_legs_insert AFTER INSERT ON ticket_next_legs BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;

CREATE TRIGGER observe_ticket_next_legs_delete AFTER DELETE ON ticket_next_legs BEGIN
  INSERT INTO refresh_queue_observation VALUES (OLD.ticket_id);
END;

CREATE TRIGGER observe_ticket_next_legs_update AFTER UPDATE OF ticket_id, leg, state, ready_since ON ticket_next_legs
WHEN OLD.ticket_id IS NOT NEW.ticket_id OR OLD.leg IS NOT NEW.leg OR OLD.state IS NOT NEW.state OR OLD.ready_since IS NOT NEW.ready_since BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
  INSERT INTO refresh_queue_observation SELECT OLD.ticket_id WHERE OLD.ticket_id IS NOT NEW.ticket_id;
END;

CREATE TRIGGER observe_ticket_overrides_insert AFTER INSERT ON ticket_overrides BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;

CREATE TRIGGER observe_ticket_overrides_delete AFTER DELETE ON ticket_overrides BEGIN
  INSERT INTO refresh_queue_observation VALUES (OLD.ticket_id);
END;

CREATE TRIGGER observe_ticket_overrides_update AFTER UPDATE OF ticket_id, hold, expedite, retry_after ON ticket_overrides
WHEN OLD.ticket_id IS NOT NEW.ticket_id OR OLD.hold IS NOT NEW.hold OR OLD.expedite IS NOT NEW.expedite OR OLD.retry_after IS NOT NEW.retry_after BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
  INSERT INTO refresh_queue_observation SELECT OLD.ticket_id WHERE OLD.ticket_id IS NOT NEW.ticket_id;
END;

CREATE TRIGGER observe_claims_insert AFTER INSERT ON claims BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;

CREATE TRIGGER observe_claims_delete AFTER DELETE ON claims BEGIN
  INSERT INTO refresh_queue_observation VALUES (OLD.ticket_id);
END;

CREATE TRIGGER observe_claims_update AFTER UPDATE OF ticket_id, status, ended_at, end_observation, confirmed_at, fence_pending ON claims
WHEN OLD.ticket_id IS NOT NEW.ticket_id OR OLD.status IS NOT NEW.status OR OLD.ended_at IS NOT NEW.ended_at OR OLD.end_observation IS NOT NEW.end_observation OR OLD.confirmed_at IS NOT NEW.confirmed_at OR OLD.fence_pending IS NOT NEW.fence_pending BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
  INSERT INTO refresh_queue_observation SELECT OLD.ticket_id WHERE OLD.ticket_id IS NOT NEW.ticket_id;
END;

CREATE TRIGGER observe_ticket_blocks_insert AFTER INSERT ON ticket_blocks
WHEN NEW.kind IN ('ticket', 'decision', 'need') BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;

CREATE TRIGGER observe_ticket_blocks_delete AFTER DELETE ON ticket_blocks
WHEN OLD.kind IN ('ticket', 'decision', 'need') BEGIN
  INSERT INTO refresh_queue_observation VALUES (OLD.ticket_id);
END;

CREATE TRIGGER observe_ticket_blocks_update AFTER UPDATE OF ticket_id, kind, ref, leg ON ticket_blocks
WHEN (NEW.kind IN ('ticket', 'decision', 'need') OR OLD.kind IN ('ticket', 'decision', 'need')) AND (OLD.ticket_id IS NOT NEW.ticket_id OR OLD.kind IS NOT NEW.kind OR OLD.ref IS NOT NEW.ref OR OLD.leg IS NOT NEW.leg) BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
  INSERT INTO refresh_queue_observation SELECT OLD.ticket_id WHERE OLD.ticket_id IS NOT NEW.ticket_id;
END;

CREATE TRIGGER observe_ticket_decisions_insert AFTER INSERT ON ticket_decisions BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;

CREATE TRIGGER observe_ticket_decisions_delete AFTER DELETE ON ticket_decisions BEGIN
  INSERT INTO refresh_queue_observation VALUES (OLD.ticket_id);
END;

CREATE TRIGGER observe_ticket_decisions_update AFTER UPDATE OF ticket_id, decision_id, source ON ticket_decisions
WHEN OLD.ticket_id IS NOT NEW.ticket_id OR OLD.decision_id IS NOT NEW.decision_id OR OLD.source IS NOT NEW.source BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
  INSERT INTO refresh_queue_observation SELECT OLD.ticket_id WHERE OLD.ticket_id IS NOT NEW.ticket_id;
END;

CREATE TRIGGER observe_ticket_requires_insert AFTER INSERT ON ticket_requires BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;

CREATE TRIGGER observe_ticket_requires_delete AFTER DELETE ON ticket_requires BEGIN
  INSERT INTO refresh_queue_observation VALUES (OLD.ticket_id);
END;

CREATE TRIGGER observe_ticket_requires_update AFTER UPDATE OF ticket_id, name ON ticket_requires
WHEN OLD.ticket_id IS NOT NEW.ticket_id OR OLD.name IS NOT NEW.name BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
  INSERT INTO refresh_queue_observation SELECT OLD.ticket_id WHERE OLD.ticket_id IS NOT NEW.ticket_id;
END;

CREATE TRIGGER observe_ticket_bars_insert AFTER INSERT ON ticket_bars BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;

CREATE TRIGGER observe_ticket_bars_delete AFTER DELETE ON ticket_bars BEGIN
  INSERT INTO refresh_queue_observation VALUES (OLD.ticket_id);
END;

CREATE TRIGGER observe_ticket_bars_update AFTER UPDATE OF ticket_id, leg, tag ON ticket_bars
WHEN OLD.ticket_id IS NOT NEW.ticket_id OR OLD.leg IS NOT NEW.leg OR OLD.tag IS NOT NEW.tag BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
  INSERT INTO refresh_queue_observation SELECT OLD.ticket_id WHERE OLD.ticket_id IS NOT NEW.ticket_id;
END;

CREATE TRIGGER observe_leg_needs_insert AFTER INSERT ON leg_needs BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;

CREATE TRIGGER observe_leg_needs_delete AFTER DELETE ON leg_needs BEGIN
  INSERT INTO refresh_queue_observation VALUES (OLD.ticket_id);
END;

CREATE TRIGGER observe_leg_needs_update AFTER UPDATE OF ticket_id, leg ON leg_needs
WHEN OLD.ticket_id IS NOT NEW.ticket_id OR OLD.leg IS NOT NEW.leg BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
  INSERT INTO refresh_queue_observation SELECT OLD.ticket_id WHERE OLD.ticket_id IS NOT NEW.ticket_id;
END;
