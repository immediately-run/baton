-- R-BTN-188's log stays append-only except when R-BTN-47 purges a retired arena.
DROP TRIGGER repository_policies_no_delete;
CREATE TRIGGER repository_policies_no_delete BEFORE DELETE ON repository_policies
  WHEN NOT EXISTS (SELECT 1 FROM repositories WHERE id = OLD.repository_id AND retired_at IS NOT NULL)
  BEGIN SELECT RAISE(ABORT, 'repository_policies is append-only (R-BTN-188)'); END;
