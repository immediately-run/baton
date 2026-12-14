-- B-291 / S-BTN-91: retire resource prerequisites, not the readings they used.
-- Keep the age of tickets still blocked by a row on their queued leg or whole ticket.
-- The migration writes no events or dispatches: a retired advice row is not an unblock.
UPDATE tickets AS t SET blocked_since = NULL
WHERE t.blocked_since IS NOT NULL
  AND EXISTS (SELECT 1 FROM ticket_blocks b WHERE b.ticket_id = t.id AND b.kind = 'resource')
  AND NOT EXISTS (
    SELECT 1 FROM ticket_blocks b JOIN ticket_stations s ON s.ticket_id = b.ticket_id
    WHERE b.ticket_id = t.id AND b.kind <> 'resource' AND b.leg IN ('', s.next_leg)
  );

DROP TRIGGER observe_resource_block_insert;
DROP TRIGGER observe_resource_block_delete;
DROP TRIGGER observe_resource_block_update;
DELETE FROM ticket_blocks WHERE kind = 'resource';

-- Keep the history, repo scope and candidate facts while removing the resource fields.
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
    AND (b.kind IN ('ticket', 'need') OR (b.kind = 'decision' AND NOT EXISTS (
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

DROP TABLE leg_needs;
DROP TABLE resource_fleet;
ALTER TABLE tickets DROP COLUMN answer_lost;

INSERT INTO refresh_queue_observation SELECT ticket_id FROM queue_observation_source;

-- The first alarm must not replay old resource exclusions as live refusals. Keep other
-- diagnoses (including passes), their batch counts, and the ordering of claim resets.
DELETE FROM queue_refusals WHERE code = 'resource';
DELETE FROM runner_starvation WHERE code = 'resource';
UPDATE queue_claim_observations AS o SET payload_json = json_set(o.payload_json,
  '$.refusal', NULLIF(o.payload_json->>'refusal', 'resource'),
  '$.diagnoses', json((SELECT json_group_array(json(d.value))
    FROM json_each(o.payload_json, '$.diagnoses') AS d WHERE d.value->>'code' IS NOT 'resource')))
WHERE o.payload_json->>'refusal' = 'resource' OR EXISTS (
  SELECT 1 FROM json_each(o.payload_json, '$.diagnoses') AS d WHERE d.value->>'code' = 'resource'
);
