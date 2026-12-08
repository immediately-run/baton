-- B-543 (R-BTN-370): a dependency target's inherited urgency, in a table of its own that the
-- candidate order reads, so a claim, a release or a rebuild of `ready_tickets` keeps it.
CREATE TABLE inherited_urgency (
  ticket_id TEXT PRIMARY KEY,
  expedite_from TEXT,                        -- the waiting ticket whose own expedite it inherits; null: none
  rank INTEGER,                              -- the lowest waiting rank, where lower than its own
  rank_from TEXT,
  truncated INTEGER NOT NULL DEFAULT 0       -- the walk stopped short (16 edges or 1,000 tickets)
);

-- The tickets whose waits, hold, expedite, rank, queued leg or open conditions changed since the
-- walk last ran: src/core/waits.ts drains it once per transaction, after the last row change, for
-- R-BTN-370's inheritance and R-BTN-163's `baton.dependents-on-hold`.
CREATE TABLE inherited_urgency_queue (ticket_id TEXT NOT NULL);

CREATE TRIGGER urgency_blocks_insert AFTER INSERT ON ticket_blocks WHEN NEW.kind = 'ticket' BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.ticket_id), (CASE WHEN instr(NEW.ref, '@') > 0 THEN substr(NEW.ref, 1, instr(NEW.ref, '@') - 1) ELSE NEW.ref END);
END;
CREATE TRIGGER urgency_blocks_delete AFTER DELETE ON ticket_blocks WHEN OLD.kind = 'ticket' BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id), (CASE WHEN instr(OLD.ref, '@') > 0 THEN substr(OLD.ref, 1, instr(OLD.ref, '@') - 1) ELSE OLD.ref END);
END;
CREATE TRIGGER urgency_blocks_update AFTER UPDATE OF ticket_id, kind, ref, leg ON ticket_blocks
WHEN OLD.kind = 'ticket' OR NEW.kind = 'ticket' BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id), (CASE WHEN instr(OLD.ref, '@') > 0 THEN substr(OLD.ref, 1, instr(OLD.ref, '@') - 1) ELSE OLD.ref END), (NEW.ticket_id), (CASE WHEN instr(NEW.ref, '@') > 0 THEN substr(NEW.ref, 1, instr(NEW.ref, '@') - 1) ELSE NEW.ref END);
END;
CREATE TRIGGER urgency_dependents_insert AFTER INSERT ON ticket_dependents BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.ticket_id), (NEW.on_ticket);
END;
CREATE TRIGGER urgency_dependents_delete AFTER DELETE ON ticket_dependents BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id), (OLD.on_ticket);
END;
CREATE TRIGGER urgency_dependents_update AFTER UPDATE OF ticket_id, leg, ref, on_ticket, selector ON ticket_dependents BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id), (OLD.on_ticket), (NEW.ticket_id), (NEW.on_ticket);
END;
CREATE TRIGGER urgency_overrides_insert AFTER INSERT ON ticket_overrides BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.ticket_id);
END;
CREATE TRIGGER urgency_overrides_delete AFTER DELETE ON ticket_overrides BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id);
END;
CREATE TRIGGER urgency_overrides_update AFTER UPDATE OF ticket_id, hold, expedite ON ticket_overrides
WHEN OLD.ticket_id IS NOT NEW.ticket_id OR OLD.hold IS NOT NEW.hold OR OLD.expedite IS NOT NEW.expedite BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id), (NEW.ticket_id);
END;
CREATE TRIGGER urgency_tickets_insert AFTER INSERT ON tickets BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.id);
END;
CREATE TRIGGER urgency_tickets_delete AFTER DELETE ON tickets BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.id);
  DELETE FROM inherited_urgency WHERE ticket_id = OLD.id;
END;
CREATE TRIGGER urgency_tickets_update AFTER UPDATE OF id, repository_id, expedite, rank ON tickets
WHEN OLD.id IS NOT NEW.id OR OLD.repository_id IS NOT NEW.repository_id OR OLD.expedite IS NOT NEW.expedite OR OLD.rank IS NOT NEW.rank BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.id), (NEW.id);
END;
CREATE TRIGGER urgency_stations_insert AFTER INSERT ON ticket_stations BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.ticket_id);
END;
CREATE TRIGGER urgency_stations_delete AFTER DELETE ON ticket_stations BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id);
END;
CREATE TRIGGER urgency_stations_update AFTER UPDATE OF ticket_id, next_leg ON ticket_stations
WHEN OLD.ticket_id IS NOT NEW.ticket_id OR OLD.next_leg IS NOT NEW.next_leg BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id), (NEW.ticket_id);
END;

CREATE TRIGGER urgency_conditions_insert AFTER INSERT ON conditions WHEN NEW.ticket_id IS NOT NULL BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.ticket_id);
END;
CREATE TRIGGER urgency_conditions_update AFTER UPDATE OF outcome ON conditions
WHEN NEW.ticket_id IS NOT NULL AND OLD.outcome IS NOT NEW.outcome BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.ticket_id);
END;
CREATE TRIGGER urgency_questions_insert AFTER INSERT ON ticket_questions BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.ticket_id);
END;
CREATE TRIGGER urgency_questions_delete AFTER DELETE ON ticket_questions BEGIN
  INSERT INTO inherited_urgency_queue VALUES (OLD.ticket_id);
END;
CREATE TRIGGER urgency_questions_update AFTER UPDATE OF leg, answered_at ON ticket_questions BEGIN
  INSERT INTO inherited_urgency_queue VALUES (NEW.ticket_id);
END;

-- The order's keys: `expedite` is 2 for an own expedite (a tag or the owner's override), 1 for an
-- inherited one, so an own expedite orders first within rule 2's lane; `rank` is the lower of the
-- ticket's own and the inherited one. Membership is unchanged.
DROP VIEW ready_ticket_source;
CREATE VIEW ready_ticket_source AS
SELECT t.id AS ticket_id, t.repository_id, t.course_id, s.next_leg AS leg,
  CASE WHEN COALESCE(o.expedite, 0) > 0 OR t.expedite > 0 THEN 2 WHEN u.expedite_from IS NOT NULL THEN 1 ELSE 0 END AS expedite,
  s.to_end, CASE WHEN u.rank IS NOT NULL AND (t.rank IS NULL OR u.rank < t.rank) THEN u.rank ELSE t.rank END AS rank,
  n.ready_since, o.retry_after,
  COALESCE((SELECT MAX(c.end_observation) FROM claims c WHERE c.ticket_id = t.id), -1) AS last_end_observation,
  COALESCE((SELECT r.required_caps FROM ready_ticket_requirements r WHERE r.ticket_id = t.id), '[]') AS required_caps
FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
JOIN ticket_next_legs n ON n.ticket_id = t.id AND n.leg = s.next_leg AND n.state = 'ready'
LEFT JOIN ticket_overrides o ON o.ticket_id = t.id
LEFT JOIN inherited_urgency u ON u.ticket_id = t.id
WHERE COALESCE(o.hold, 0) = 0
AND NOT EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = t.id AND
 (c.status = 'active' OR (c.status = 'completed' AND c.confirmed_at IS NULL) OR (c.status = 'reaped' AND c.fence_pending = 1)))
AND NOT EXISTS (SELECT 1 FROM ticket_blocks b WHERE b.ticket_id = t.id AND
 b.kind IN ('ticket', 'decision', 'need', 'condition') AND b.leg IN ('', s.next_leg));

CREATE TRIGGER ready_inherited_insert AFTER INSERT ON inherited_urgency BEGIN
  INSERT INTO ready_tickets SELECT * FROM ready_ticket_source WHERE ticket_id = NEW.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET repository_id = excluded.repository_id, course_id = excluded.course_id, leg = excluded.leg, expedite = excluded.expedite, to_end = excluded.to_end, rank = excluded.rank, ready_since = excluded.ready_since, retry_after = excluded.retry_after, last_end_observation = excluded.last_end_observation
    WHERE ready_tickets.repository_id IS NOT excluded.repository_id OR ready_tickets.course_id IS NOT excluded.course_id OR ready_tickets.leg IS NOT excluded.leg OR ready_tickets.expedite IS NOT excluded.expedite OR ready_tickets.to_end IS NOT excluded.to_end OR ready_tickets.rank IS NOT excluded.rank OR ready_tickets.ready_since IS NOT excluded.ready_since OR ready_tickets.retry_after IS NOT excluded.retry_after OR ready_tickets.last_end_observation IS NOT excluded.last_end_observation;
END;
CREATE TRIGGER ready_inherited_update AFTER UPDATE ON inherited_urgency BEGIN
  INSERT INTO ready_tickets SELECT * FROM ready_ticket_source WHERE ticket_id = NEW.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET repository_id = excluded.repository_id, course_id = excluded.course_id, leg = excluded.leg, expedite = excluded.expedite, to_end = excluded.to_end, rank = excluded.rank, ready_since = excluded.ready_since, retry_after = excluded.retry_after, last_end_observation = excluded.last_end_observation
    WHERE ready_tickets.repository_id IS NOT excluded.repository_id OR ready_tickets.course_id IS NOT excluded.course_id OR ready_tickets.leg IS NOT excluded.leg OR ready_tickets.expedite IS NOT excluded.expedite OR ready_tickets.to_end IS NOT excluded.to_end OR ready_tickets.rank IS NOT excluded.rank OR ready_tickets.ready_since IS NOT excluded.ready_since OR ready_tickets.retry_after IS NOT excluded.retry_after OR ready_tickets.last_end_observation IS NOT excluded.last_end_observation;
END;
CREATE TRIGGER ready_inherited_delete AFTER DELETE ON inherited_urgency BEGIN
  INSERT INTO ready_tickets SELECT * FROM ready_ticket_source WHERE ticket_id = OLD.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET repository_id = excluded.repository_id, course_id = excluded.course_id, leg = excluded.leg, expedite = excluded.expedite, to_end = excluded.to_end, rank = excluded.rank, ready_since = excluded.ready_since, retry_after = excluded.retry_after, last_end_observation = excluded.last_end_observation
    WHERE ready_tickets.repository_id IS NOT excluded.repository_id OR ready_tickets.course_id IS NOT excluded.course_id OR ready_tickets.leg IS NOT excluded.leg OR ready_tickets.expedite IS NOT excluded.expedite OR ready_tickets.to_end IS NOT excluded.to_end OR ready_tickets.rank IS NOT excluded.rank OR ready_tickets.ready_since IS NOT excluded.ready_since OR ready_tickets.retry_after IS NOT excluded.retry_after OR ready_tickets.last_end_observation IS NOT excluded.last_end_observation;
END;

DELETE FROM ready_tickets;
INSERT INTO ready_tickets SELECT * FROM ready_ticket_source;
-- The first walk computes every target.
INSERT INTO inherited_urgency_queue SELECT ticket_id FROM ticket_dependents UNION SELECT on_ticket FROM ticket_dependents WHERE on_ticket <> '';
