-- Keep each service candidate so retiring one record does not retire the fact.
ALTER TABLE pending_fact_arrivals RENAME TO pending_fact_arrivals_legacy;
CREATE TABLE pending_fact_arrivals (
  ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  ref TEXT NOT NULL,
  leg TEXT NOT NULL,
  reached TEXT NOT NULL,
  next_leg TEXT,
  found_at INTEGER NOT NULL,
  attestation_id INTEGER
);
CREATE UNIQUE INDEX pending_fact_arrivals_candidate ON pending_fact_arrivals(ticket_id, ref, COALESCE(attestation_id, 0));
INSERT INTO pending_fact_arrivals (ticket_id, ref, leg, reached, next_leg, found_at)
  SELECT ticket_id, ref, leg, reached, next_leg, found_at FROM pending_fact_arrivals_legacy;
DROP TABLE pending_fact_arrivals_legacy;
