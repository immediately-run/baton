ALTER TABLE repositories ADD COLUMN mirror_pusher TEXT;
-- Older homes keep their path-based match until an administrator supplies the forge id.
ALTER TABLE repositories ADD COLUMN forge_repo_id TEXT;
ALTER TABLE repositories ADD COLUMN legacy_webhook_path INTEGER NOT NULL DEFAULT 0;
UPDATE repositories SET legacy_webhook_path = 1 WHERE forge <> 'git';
