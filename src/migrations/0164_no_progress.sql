-- B-435: last comparable suspension, independent of event-log retention.
CREATE TABLE suspension_samples (
  ticket_id TEXT PRIMARY KEY REFERENCES tickets(id) ON DELETE CASCADE,
  claim_id INTEGER NOT NULL,
  state TEXT NOT NULL
);
CREATE INDEX no_progress_decisions ON ticket_decisions(decision_id) WHERE decision_id = 'baton:no-progress';
