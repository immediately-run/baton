ALTER TABLE ticket_questions ADD COLUMN source TEXT NOT NULL DEFAULT 'posted';
ALTER TABLE ticket_questions ADD COLUMN run_id TEXT;

CREATE TABLE person_queue_visits (
  ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  leg TEXT NOT NULL,
  visits INTEGER NOT NULL,
  PRIMARY KEY (ticket_id, leg)
);
