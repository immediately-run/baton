ALTER TABLE tickets ADD COLUMN leg_needs_from TEXT NOT NULL DEFAULT '{}';
CREATE INDEX tickets_leg_needs ON tickets(repository_id) WHERE leg_needs_from != '{}';
