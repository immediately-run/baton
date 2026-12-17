DROP VIEW observed_queue;
CREATE VIEW observed_queue AS
SELECT t.repository_id, t.id AS ticket_id, n.leg,
       COALESCE((SELECT MAX(c.ended_at) FROM claims c WHERE c.ticket_id = t.id AND c.ended_at > n.ready_since), n.ready_since) AS queued_since
FROM tickets t
JOIN repositories p ON p.id = t.repository_id AND p.retired_at IS NULL
JOIN ticket_stations s ON s.ticket_id = t.id
JOIN ticket_next_legs n ON n.ticket_id = t.id AND n.leg = s.next_leg AND n.state = 'ready'
WHERE n.ready_since IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = t.id AND c.status = 'active');

DROP VIEW queue_health_episodes;
CREATE VIEW queue_health_episodes AS
SELECT f.repository_id, f.ticket_id, json_extract(f.payload, '$.leg') AS leg,
  json_extract(f.payload, '$.queued_since') AS queued_since
FROM queue_observation_facts f JOIN repositories r ON r.id = f.repository_id
WHERE r.retired_at IS NULL AND json_extract(f.payload, '$.queued_since') IS NOT NULL;
