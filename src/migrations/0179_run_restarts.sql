-- S-BTN-389: the offset also preserves the allowance on an export without history.
CREATE TABLE run_restarts (
  ticket_id TEXT NOT NULL,
  leg TEXT NOT NULL,
  history_id INTEGER NOT NULL,
  cause TEXT NOT NULL CHECK (cause IN ('route', 'adopt', 'grant')),
  at INTEGER NOT NULL,
  path_len INTEGER NOT NULL CHECK (path_len >= 0),
  PRIMARY KEY (ticket_id, leg)
);
CREATE INDEX run_restarts_history_id ON run_restarts (history_id);
