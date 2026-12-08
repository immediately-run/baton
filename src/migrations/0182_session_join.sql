-- B-459 / R-BTN-113: the running leg's Spotter target a heartbeat reports beside its session
-- link — the multiplexer's id and the run's nonce, filter fields (R-BTN-33) Baton signs a join
-- against. Latest wins while the run runs, as `session_url` does.
ALTER TABLE claim_legs ADD COLUMN session_mux TEXT;
ALTER TABLE claim_legs ADD COLUMN session_aud TEXT;

-- R-BTN-195: the join record — who was handed a join to which run, in which mode, and when.
-- Nothing said, and no part of the join itself: a join minted is not a connection made.
CREATE TABLE leg_joins (
  id            INTEGER PRIMARY KEY,
  repository_id TEXT NOT NULL,
  ticket_id     TEXT NOT NULL,
  claim_id      INTEGER NOT NULL,
  seq           INTEGER NOT NULL,             -- the run's claim_legs.seq
  run_id        TEXT,
  leg           TEXT NOT NULL,
  person        TEXT NOT NULL,                -- the join's sub: the caller's Baton identity
  mode          TEXT NOT NULL CHECK (mode IN ('view', 'steer')),
  minted_at     INTEGER NOT NULL
);
CREATE INDEX leg_joins_by_claim ON leg_joins(claim_id, minted_at);
