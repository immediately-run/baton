ALTER TABLE conditions ADD COLUMN unranked_json TEXT;
-- Let the first unchanged Markdown reading reconcile the new notice.
DELETE FROM sync_fingerprints WHERE repository_id IN (SELECT repository_id FROM board_head WHERE source_kind = 'markdown');
