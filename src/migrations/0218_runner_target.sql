ALTER TABLE repositories ADD COLUMN runner_target TEXT;
CREATE INDEX conditions_open_rollouts ON conditions (type, repository_id)
WHERE outcome = 'open' AND type = 'baton.runner-pin-stuck';

-- Close the old session's notice on reap rather than scanning conditions each tick.
CREATE TRIGGER runner_pin_notice_reap AFTER UPDATE OF reaped_at ON runners
WHEN OLD.reaped_at IS NULL AND NEW.reaped_at IS NOT NULL
BEGIN
  UPDATE conditions SET outcome = 'closed', closed_at = NEW.reaped_at, closed_how = 'cause-ended'
  WHERE type = 'baton.runner-pin-stuck' AND outcome = 'open' AND ref = CAST(NEW.id AS TEXT);
END;
