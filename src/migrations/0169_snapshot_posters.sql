-- R-BTN-102: old snapshots have no recorded credential; new posts take it from the verifier.
ALTER TABLE board_snapshots ADD COLUMN posted_by TEXT;
ALTER TABLE held_snapshots ADD COLUMN posted_by TEXT;
