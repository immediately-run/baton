ALTER TABLE repositories ADD COLUMN mirror_pusher TEXT;
-- Older homes keep their path-based match until an administrator supplies the forge id.
ALTER TABLE repositories ADD COLUMN forge_repo_id TEXT;
