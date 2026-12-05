ALTER TABLE ticket_work_heads ADD COLUMN is_base INTEGER NOT NULL DEFAULT 0;

CREATE TABLE pending_work_writes (
  ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  head TEXT NOT NULL,
  run_id TEXT NOT NULL,
  start TEXT NOT NULL,
  runner_key TEXT NOT NULL,
  PRIMARY KEY (ticket_id, head, run_id)
);

CREATE TABLE work_run_reservations (
  ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  leg TEXT NOT NULL,
  run_id TEXT NOT NULL UNIQUE,
  PRIMARY KEY (ticket_id, leg)
);
