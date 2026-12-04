-- B-379 / S-BTN-243: pack ready-index keys with the offer facts so a saturated
-- claim can continue reference paging without reading a row per rejected candidate.
-- A ready leg with no timestamp can be a candidate, but is not queue-health evidence.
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
    AND (b.kind IN ('ticket', 'need') OR (b.kind = 'decision' AND NOT EXISTS (
      SELECT 1 FROM ticket_decisions d WHERE d.ticket_id = t.id AND d.decision_id = b.ref AND d.source = 'baton')))) AS blocked,
  CASE WHEN t.requires_clause = 'listed' THEN
    (SELECT json_group_array(r.name) FROM ticket_requires r WHERE r.ticket_id = t.id) END AS requires,
  (SELECT json_group_array(b.tag) FROM ticket_bars b WHERE b.ticket_id = t.id AND b.leg = n.leg) AS bars,
  EXISTS (SELECT 1 FROM leg_needs l WHERE l.ticket_id = t.id AND l.leg = n.leg) AS resource_needs
FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
JOIN ticket_next_legs n ON n.ticket_id = t.id AND n.leg = s.next_leg AND n.state = 'ready'
LEFT JOIN ticket_overrides o ON o.ticket_id = t.id
WHERE NOT EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = t.id AND c.status = 'active');

CREATE VIEW queue_observation_with_candidate AS
SELECT q.ticket_id, q.repository_id, json_set(q.payload, '$.candidate', json(
  CASE WHEN r.ticket_id IS NOT NULL THEN json_object('to_end', r.to_end, 'rank', r.rank,
    'ready_since', r.ready_since, 'expedite', r.expedite, 'required_caps', json(r.required_caps)) END
)) AS payload FROM queue_observation_with_offer q LEFT JOIN ready_tickets r ON r.ticket_id = q.ticket_id;

DROP TRIGGER refresh_queue_observation_insert;
CREATE TRIGGER refresh_queue_observation_insert AFTER INSERT ON refresh_queue_observation BEGIN
  DELETE FROM queue_observation_facts WHERE ticket_id = NEW.ticket_id
    AND NOT EXISTS (SELECT 1 FROM queue_observation_source q WHERE q.ticket_id = NEW.ticket_id AND q.repository_id = queue_observation_facts.repository_id);
  INSERT INTO queue_observation_facts (ticket_id, repository_id, payload)
    SELECT * FROM queue_observation_with_candidate WHERE ticket_id = NEW.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET payload = excluded.payload WHERE queue_observation_facts.payload IS NOT excluded.payload;
  DELETE FROM refresh_queue_observation WHERE ticket_id = NEW.ticket_id;
END;

-- Source triggers may refresh either projection first. A ready-index change
-- refreshes the packed copy too, including order-only and membership changes.
CREATE TRIGGER observe_ready_candidate_insert AFTER INSERT ON ready_tickets BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;
CREATE TRIGGER observe_ready_candidate_update AFTER UPDATE ON ready_tickets BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
  INSERT INTO refresh_queue_observation SELECT OLD.ticket_id WHERE OLD.ticket_id IS NOT NEW.ticket_id;
END;
CREATE TRIGGER observe_ready_candidate_delete AFTER DELETE ON ready_tickets BEGIN
  INSERT INTO refresh_queue_observation VALUES (OLD.ticket_id);
END;

INSERT INTO refresh_queue_observation SELECT ticket_id FROM queue_observation_source;
