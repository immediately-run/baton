-- S-BTN-389: retain the path offset even on an export without history.
ALTER TABLE run_restarts ADD COLUMN path_len INTEGER NOT NULL DEFAULT 0 CHECK (path_len >= 0);
UPDATE run_restarts AS r SET path_len = COALESCE((
  SELECT h.detail_json->>'$.path_len' FROM ticket_history h WHERE h.id = r.history_id AND h.ticket_id = r.ticket_id
), 0);
CREATE INDEX run_restarts_history_id ON run_restarts (history_id);
