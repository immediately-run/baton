ALTER TABLE tickets ADD COLUMN outside_needs TEXT NOT NULL DEFAULT '[]';
CREATE TABLE person_needs_met (
  ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (ticket_id, idx)
);

-- Extend the block kind check without losing existing rows or the ready projection.
CREATE TABLE ticket_blocks_copy AS SELECT * FROM ticket_blocks;
DROP VIEW ready_ticket_source;
DROP TABLE ticket_blocks;
CREATE TABLE ticket_blocks (
  repository_id TEXT NOT NULL REFERENCES repositories(id),
  ticket_id    TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  leg          TEXT NOT NULL DEFAULT '',          -- '' for whole-ticket blocks: ticket, capability, a ticket's decision
  kind         TEXT NOT NULL CHECK (kind IN ('ticket','capability','resource','decision','need')),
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
 b.kind IN ('ticket', 'decision', 'need') AND b.leg IN ('', s.next_leg));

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

-- Imported acknowledgements wait for the first ticket post, like imported positions.
ALTER TABLE pending_owner_state RENAME TO pending_owner_state_previous;
CREATE TABLE pending_owner_state (
  repository_id TEXT NOT NULL,
  ticket_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('override','condition','timer','outbox','station','history','run','need')),
  key TEXT NOT NULL,
  row_json TEXT NOT NULL,
  PRIMARY KEY (repository_id, ticket_id, kind, key)
);
INSERT INTO pending_owner_state SELECT * FROM pending_owner_state_previous;
DROP TABLE pending_owner_state_previous;
