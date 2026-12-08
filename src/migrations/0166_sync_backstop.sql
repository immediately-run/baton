-- R-BTN-94: unlike the board snapshot's receive time, this advances on every accepted
-- reading, including a refresh or held post, but not on a failed read.
ALTER TABLE board_head ADD COLUMN last_posted_at INTEGER;
-- A newer failed result may have replaced the last accepted refresh. Its time is a
-- conservative upper bound; the last head-changing snapshot may be much older.
UPDATE board_head SET last_posted_at = COALESCE(
  (SELECT s.at FROM sync_results s WHERE s.repository_id = board_head.repository_id AND s.observation >= board_head.observation),
  (SELECT max(received_at) FROM board_snapshots b WHERE b.repository_id = board_head.repository_id),
  (SELECT max(received_at) FROM held_snapshots h WHERE h.repository_id = board_head.repository_id)
) WHERE observation > 0;

CREATE INDEX next_legs_sync_wait ON ticket_next_legs(ticket_id, leg, waiting_on) WHERE state = 'waiting';
CREATE INDEX repositories_sync_targets ON repositories(id, sync_wanted_at) WHERE retired_at IS NULL AND dispatch IS NOT NULL;
