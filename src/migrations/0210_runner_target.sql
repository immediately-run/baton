ALTER TABLE repositories ADD COLUMN runner_target TEXT;
CREATE INDEX conditions_open_rollouts ON conditions (type, repository_id)
WHERE outcome = 'open' AND type = 'baton.runner-pin-stuck';
