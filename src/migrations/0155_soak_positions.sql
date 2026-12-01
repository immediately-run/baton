CREATE TABLE soak_positions (
  repository_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  arrivals_json TEXT,
  PRIMARY KEY (repository_id, at)
);

CREATE TABLE soak_position_observations (
  at INTEGER NOT NULL,
  until INTEGER NOT NULL
);
CREATE INDEX soak_position_observations_at ON soak_position_observations(at);

CREATE INDEX soak_posted_ready_legs ON ticket_next_legs(ticket_id, leg) WHERE state = 'ready';
