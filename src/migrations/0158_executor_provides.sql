-- B-429 (R-BTN-107, R-BTN-121; B-184 item 7's slice): what a runner's executor provides, beside
-- what the runner declares, and the capability types a repository's courses declare
-- `"from": "executor"`. A holding of such a type counts only when `provided`.
ALTER TABLE runner_capabilities ADD COLUMN provided INTEGER NOT NULL DEFAULT 0;
-- Derived from the course file in the statement that accepts it, as `leg_capabilities_json` is;
-- no file accepted before this migration could mean anything by `from`.
ALTER TABLE courses ADD COLUMN executor_types TEXT NOT NULL DEFAULT '[]';
