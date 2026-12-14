-- S-BTN-394: whole-ticket condition blocks and an auditable per-leg restart.
CREATE TABLE run_restarts (
  ticket_id TEXT NOT NULL,
  leg TEXT NOT NULL,
  history_id INTEGER NOT NULL,
  cause TEXT NOT NULL CHECK (cause IN ('route', 'adopt', 'grant')),
  at INTEGER NOT NULL,
  PRIMARY KEY (ticket_id, leg)
);

-- Extend the block kind check without losing existing rows or the ready projection.
CREATE TABLE ticket_blocks_copy AS SELECT * FROM ticket_blocks;
DROP VIEW ready_ticket_source;
DROP TABLE ticket_blocks;
CREATE TABLE ticket_blocks (
  repository_id TEXT NOT NULL REFERENCES repositories(id),
  ticket_id    TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  leg          TEXT NOT NULL DEFAULT '',          -- '' for whole-ticket blocks: ticket, capability, a ticket's decision
  kind         TEXT NOT NULL CHECK (kind IN ('ticket','capability','resource','decision','need','condition')),
  ref          TEXT NOT NULL,
  since        INTEGER NOT NULL,
  until        INTEGER,
  PRIMARY KEY (ticket_id, kind, ref, leg)
);
INSERT INTO ticket_blocks SELECT * FROM ticket_blocks_copy;
DROP TABLE ticket_blocks_copy;
CREATE INDEX blocks_by_ref ON ticket_blocks(repository_id, kind, ref);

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
AND NOT EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = t.id AND
 (c.status = 'active' OR (c.status = 'completed' AND c.confirmed_at IS NULL) OR (c.status = 'reaped' AND c.fence_pending = 1)))
AND NOT EXISTS (SELECT 1 FROM ticket_blocks b WHERE b.ticket_id = t.id AND
 b.kind IN ('ticket', 'decision', 'need', 'condition') AND b.leg IN ('', s.next_leg));

CREATE TRIGGER ready_ticket_blocks_insert AFTER INSERT ON ticket_blocks BEGIN
  DELETE FROM ready_tickets WHERE ticket_id = NEW.ticket_id
    AND NOT EXISTS (SELECT 1 FROM ready_ticket_source WHERE ticket_id = NEW.ticket_id);
  INSERT INTO ready_tickets SELECT * FROM ready_ticket_source WHERE ticket_id = NEW.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET repository_id = excluded.repository_id, course_id = excluded.course_id, leg = excluded.leg, expedite = excluded.expedite, to_end = excluded.to_end, rank = excluded.rank, ready_since = excluded.ready_since, retry_after = excluded.retry_after, last_end_observation = excluded.last_end_observation
    WHERE ready_tickets.repository_id IS NOT excluded.repository_id OR ready_tickets.course_id IS NOT excluded.course_id OR ready_tickets.leg IS NOT excluded.leg OR ready_tickets.expedite IS NOT excluded.expedite OR ready_tickets.to_end IS NOT excluded.to_end OR ready_tickets.rank IS NOT excluded.rank OR ready_tickets.ready_since IS NOT excluded.ready_since OR ready_tickets.retry_after IS NOT excluded.retry_after OR ready_tickets.last_end_observation IS NOT excluded.last_end_observation;
END;
CREATE TRIGGER ready_ticket_blocks_delete AFTER DELETE ON ticket_blocks BEGIN
  DELETE FROM ready_tickets WHERE ticket_id = OLD.ticket_id
    AND NOT EXISTS (SELECT 1 FROM ready_ticket_source WHERE ticket_id = OLD.ticket_id);
  INSERT INTO ready_tickets SELECT * FROM ready_ticket_source WHERE ticket_id = OLD.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET repository_id = excluded.repository_id, course_id = excluded.course_id, leg = excluded.leg, expedite = excluded.expedite, to_end = excluded.to_end, rank = excluded.rank, ready_since = excluded.ready_since, retry_after = excluded.retry_after, last_end_observation = excluded.last_end_observation
    WHERE ready_tickets.repository_id IS NOT excluded.repository_id OR ready_tickets.course_id IS NOT excluded.course_id OR ready_tickets.leg IS NOT excluded.leg OR ready_tickets.expedite IS NOT excluded.expedite OR ready_tickets.to_end IS NOT excluded.to_end OR ready_tickets.rank IS NOT excluded.rank OR ready_tickets.ready_since IS NOT excluded.ready_since OR ready_tickets.retry_after IS NOT excluded.retry_after OR ready_tickets.last_end_observation IS NOT excluded.last_end_observation;
END;
CREATE TRIGGER ready_ticket_blocks_update AFTER UPDATE OF ticket_id, kind, leg ON ticket_blocks
WHEN OLD.ticket_id IS NOT NEW.ticket_id OR OLD.kind IS NOT NEW.kind OR OLD.leg IS NOT NEW.leg BEGIN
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

CREATE TRIGGER observe_ticket_blocks_insert AFTER INSERT ON ticket_blocks
WHEN NEW.kind IN ('ticket', 'decision', 'need', 'condition') BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;

CREATE TRIGGER observe_ticket_blocks_delete AFTER DELETE ON ticket_blocks
WHEN OLD.kind IN ('ticket', 'decision', 'need', 'condition') BEGIN
  INSERT INTO refresh_queue_observation VALUES (OLD.ticket_id);
END;

CREATE TRIGGER observe_ticket_blocks_update AFTER UPDATE OF ticket_id, kind, ref, leg ON ticket_blocks
WHEN (NEW.kind IN ('ticket', 'decision', 'need', 'condition') OR OLD.kind IN ('ticket', 'decision', 'need', 'condition')) AND (OLD.ticket_id IS NOT NEW.ticket_id OR OLD.kind IS NOT NEW.kind OR OLD.ref IS NOT NEW.ref OR OLD.leg IS NOT NEW.leg) BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
  INSERT INTO refresh_queue_observation SELECT OLD.ticket_id WHERE OLD.ticket_id IS NOT NEW.ticket_id;
END;

DROP VIEW queue_observation_with_offer;
DROP VIEW queue_observation_payload;
DROP VIEW queue_observation_source;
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
    AND (b.kind IN ('ticket', 'need', 'condition') OR (b.kind = 'decision' AND NOT EXISTS (
      SELECT 1 FROM ticket_decisions d WHERE d.ticket_id = t.id AND d.decision_id = b.ref AND d.source = 'baton')))) AS blocked,
  CASE WHEN t.requires_clause = 'listed' THEN
    (SELECT json_group_array(r.name) FROM ticket_requires r WHERE r.ticket_id = t.id) END AS requires,
  (SELECT json_group_array(b.tag) FROM ticket_bars b WHERE b.ticket_id = t.id AND b.leg = n.leg) AS bars
FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
JOIN ticket_next_legs n ON n.ticket_id = t.id AND n.leg = s.next_leg AND n.state = 'ready'
LEFT JOIN ticket_overrides o ON o.ticket_id = t.id
WHERE NOT EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = t.id AND c.status = 'active');

CREATE VIEW queue_observation_payload AS
SELECT ticket_id, repository_id, json_object(
  'ticket_id', ticket_id, 'repository_id', repository_id, 'course_id', course_id,
  'leg', leg, 'station', station, 'at_start', at_start, 'expedite', expedite, 'hold', hold,
  'retry_after', retry_after, 'queued_since', queued_since, 'last_end_observation', last_end_observation,
  'unconfirmed', unconfirmed, 'unfenced', unfenced, 'blocked', blocked,
  'requires', json(requires), 'bars', json(bars)
) AS payload FROM queue_observation_source;

CREATE VIEW queue_observation_with_offer AS
SELECT q.ticket_id, q.repository_id, json_set(q.payload, '$.repos', json(t.repos)) AS payload
FROM queue_observation_with_history q JOIN tickets t ON t.id = q.ticket_id;

-- Move both causes, retaining the original age and the already-declared restart choices.
INSERT INTO conditions (repository_id, ticket_id, type, ref, disposition, raised_at, detail_json, restarts_json)
SELECT t.repository_id, d.ticket_id,
  CASE WHEN d.decision_id = 'baton:no-progress' THEN 'baton.no-progress' ELSE 'baton.dependency' END,
  CASE WHEN d.decision_id <> 'baton:no-progress' THEN t.repository_id || ':' || substr(d.options_json->> '$[0].label', 5, length(d.options_json->>'$[0].label') - 18) END,
  'suspend', COALESCE(b.since, t.blocked_since, 0),
  json_object('reason', d.question, 'station', s.station, 'leg', COALESCE(d.options_json->>'$[0].grants.leg', s.next_leg)),
  (SELECT json_group_object(o.value->>'id', COALESCE(o.value->>'label', CASE o.value->>'id'
    WHEN 'grant' THEN 'Restart the leg count' WHEN 'retry' THEN 'Allow one more claim' ELSE 'Hold the ticket' END))
   FROM json_each(d.options_json) o)
FROM ticket_decisions d JOIN tickets t ON t.id = d.ticket_id
LEFT JOIN ticket_blocks b ON b.ticket_id = d.ticket_id AND b.kind = 'decision' AND b.ref = d.decision_id AND b.leg = ''
LEFT JOIN ticket_stations s ON s.ticket_id = d.ticket_id
WHERE d.source = 'baton' AND (d.decision_id = 'baton:no-progress' OR d.decision_id GLOB 'implement-dependency-*');

INSERT INTO ticket_blocks (repository_id, ticket_id, kind, ref, since)
SELECT repository_id, ticket_id, 'condition', CAST(id AS TEXT), raised_at FROM conditions
WHERE outcome = 'open' AND type IN ('baton.no-progress', 'baton.dependency');

DELETE FROM ticket_blocks AS b WHERE kind = 'decision' AND EXISTS (
  SELECT 1 FROM ticket_decisions d WHERE d.ticket_id = b.ticket_id AND d.decision_id = b.ref AND d.source = 'baton'
    AND (d.decision_id = 'baton:no-progress' OR d.decision_id GLOB 'implement-dependency-*')
);
UPDATE notices SET state = 'closed', not_before = updated_at + 604800000
WHERE kind = 'decision' AND state <> 'closed' AND EXISTS (
  SELECT 1 FROM ticket_decisions d WHERE d.ticket_id = notices.ticket_id AND d.decision_id = notices.ref AND d.source = 'baton'
    AND (d.decision_id = 'baton:no-progress' OR d.decision_id GLOB 'implement-dependency-*')
);
DELETE FROM ticket_decisions WHERE source = 'baton' AND (decision_id = 'baton:no-progress' OR decision_id GLOB 'implement-dependency-*');
DROP INDEX no_progress_decisions;

-- Keep an owner's previous go-on answer effective on the new condition path.
INSERT INTO conditions (repository_id, ticket_id, type, ref, disposition, raised_at, outcome, closed_at, closed_how, restart, answered_by)
SELECT t.repository_id, a.ticket_id, 'baton.dependency', t.repository_id || ':' || substr(a.answer_label, 15),
  'suspend', a.answered_at, 'closed', a.answered_at, 'resolved', 'go-on', 'owner:' || a.answered_by
FROM decision_answers a JOIN tickets t ON t.id = a.ticket_id
WHERE a.decision_id GLOB 'implement-dependency-*' AND a.answer = 'go-on' AND a.answer_label LIKE 'Go on without %';
DELETE FROM decision_answers WHERE decision_id GLOB 'implement-dependency-*';
