-- S-BTN-384 (R-BTN-107): the host executor reports readiness for each run.
ALTER TABLE claim_legs ADD COLUMN ready_at INTEGER;
