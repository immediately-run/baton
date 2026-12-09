-- Retire the advisory trackers without changing recorded refusals or closed history.
DROP INDEX conditions_open_queue_health;
DROP INDEX runners_queue_reaped;
DROP TABLE runner_starvation;

CREATE INDEX queue_health_by_age ON queue_observation_facts(repository_id, json_extract(payload, '$.queued_since'))
  WHERE json_extract(payload, '$.queued_since') IS NOT NULL;
CREATE VIEW queue_health_episodes AS
SELECT f.repository_id, f.ticket_id, json_extract(f.payload, '$.leg') AS leg,
  json_extract(f.payload, '$.queued_since') AS queued_since
FROM queue_observation_facts f JOIN repositories r ON r.id = f.repository_id
WHERE r.cutover_at IS NOT NULL AND r.retired_at IS NULL AND json_extract(f.payload, '$.queued_since') IS NOT NULL;

CREATE UNIQUE INDEX conditions_open_queue_report ON conditions(repository_id)
  WHERE outcome = 'open' AND type = 'baton.queue-health';
