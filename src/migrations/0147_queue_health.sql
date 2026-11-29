CREATE INDEX claims_queue_end ON claims(ticket_id, ended_at) WHERE ended_at IS NOT NULL;

CREATE VIEW observed_queue AS
SELECT t.repository_id, t.id AS ticket_id, n.leg,
       COALESCE((SELECT MAX(c.ended_at) FROM claims c WHERE c.ticket_id = t.id AND c.ended_at > n.ready_since), n.ready_since) AS queued_since
FROM tickets t
JOIN repositories p ON p.id = t.repository_id AND p.retired_at IS NULL AND p.cutover_at IS NOT NULL
JOIN ticket_stations s ON s.ticket_id = t.id
JOIN ticket_next_legs n ON n.ticket_id = t.id AND n.leg = s.next_leg AND n.state = 'ready'
WHERE n.ready_since IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM claims c WHERE c.ticket_id = t.id AND c.status = 'active');

CREATE TABLE queue_refusals (
  repository_id TEXT NOT NULL,
  ticket_id TEXT NOT NULL,
  leg TEXT NOT NULL,
  queued_since INTEGER NOT NULL,
  runner_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (ticket_id, leg, queued_since, runner_id, code)
);

CREATE TABLE runner_starvation (
  runner_id INTEGER NOT NULL,
  repository_id TEXT NOT NULL,
  since INTEGER NOT NULL,
  code TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (runner_id, repository_id, code)
);

CREATE TABLE queue_claim_observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payload_json TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE sync_results (
  repository_id TEXT PRIMARY KEY,
  observation INTEGER NOT NULL,
  at INTEGER NOT NULL,
  failure TEXT
);

CREATE INDEX runners_queue_reaped ON runners(reaped_at) WHERE reaped_at IS NOT NULL AND kind != 'legacy';
