CREATE TABLE attestations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repository_id TEXT NOT NULL REFERENCES repositories(id),
  ticket_id TEXT NOT NULL,
  type TEXT NOT NULL,
  subject_json TEXT NOT NULL,
  value_json TEXT NOT NULL,
  writer_class TEXT NOT NULL,
  writer_key TEXT NOT NULL,
  attested_key TEXT NOT NULL,
  nonce TEXT NOT NULL,
  lapses_at INTEGER,
  lapse_refreshed INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  revoked_at INTEGER,
  superseded_by INTEGER REFERENCES attestations(id),
  UNIQUE (repository_id, writer_class, writer_key, type, subject_json, nonce)
);
CREATE INDEX attestations_current ON attestations(ticket_id, type, subject_json, writer_class, attested_key)
  WHERE superseded_by IS NULL;
CREATE INDEX attestations_lapse ON attestations(lapses_at, ticket_id)
  WHERE lapses_at IS NOT NULL AND lapse_refreshed = 0 AND superseded_by IS NULL AND revoked_at IS NULL;

-- Extend the block kind check without losing existing rows or the ready projection.
CREATE TABLE ticket_blocks_copy AS SELECT * FROM ticket_blocks;
DROP VIEW ready_ticket_source;
DROP TABLE ticket_blocks;
CREATE TABLE ticket_blocks (
  repository_id TEXT NOT NULL REFERENCES repositories(id),
  ticket_id    TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  leg          TEXT NOT NULL DEFAULT '',          -- '' for whole-ticket blocks: ticket, capability, a ticket's decision
  kind         TEXT NOT NULL CHECK (kind IN ('ticket','capability','resource','decision','need','attestation')),
  ref          TEXT NOT NULL,
  since        INTEGER NOT NULL,
  until        INTEGER,
  binds TEXT NOT NULL DEFAULT 'gate',
  why TEXT,
  PRIMARY KEY (ticket_id, kind, ref, leg)
);
INSERT INTO ticket_blocks (repository_id, ticket_id, leg, kind, ref, since, until) SELECT * FROM ticket_blocks_copy;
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
 (b.kind IN ('ticket', 'decision', 'need') OR (b.kind = 'attestation' AND b.binds = 'gate')) AND b.leg IN ('', s.next_leg));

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

CREATE TRIGGER observe_resource_block_insert AFTER INSERT ON ticket_blocks
WHEN NEW.kind = 'resource' BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;

CREATE TRIGGER observe_resource_block_delete AFTER DELETE ON ticket_blocks
WHEN OLD.kind = 'resource' BEGIN
  INSERT INTO refresh_queue_observation VALUES (OLD.ticket_id);
END;

CREATE TRIGGER observe_resource_block_update AFTER UPDATE OF ticket_id, kind, leg ON ticket_blocks
WHEN (NEW.kind = 'resource' OR OLD.kind = 'resource')
  AND (OLD.ticket_id IS NOT NEW.ticket_id OR OLD.kind IS NOT NEW.kind OR OLD.leg IS NOT NEW.leg) BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
  INSERT INTO refresh_queue_observation SELECT OLD.ticket_id WHERE OLD.ticket_id IS NOT NEW.ticket_id;
END;

CREATE TABLE ticket_work_heads (
  ticket_id TEXT PRIMARY KEY REFERENCES tickets(id) ON DELETE CASCADE,
  head TEXT NOT NULL,
  observation INTEGER NOT NULL
);
ALTER TABLE claim_legs ADD COLUMN work_head TEXT;
