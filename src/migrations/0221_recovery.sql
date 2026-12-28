-- S-BTN-289. Advisory facts expire with the work head; no PR list or text.
ALTER TABLE ticket_work_heads ADD COLUMN recovery TEXT;
ALTER TABLE leg_queues ADD COLUMN last_departure INTEGER;
CREATE INDEX recovery_pauses ON events(repository_id, seq DESC) WHERE kind = 'course-closed';
CREATE INDEX recovery_ends ON claims(course_id, ended_at DESC, ticket_id) WHERE ended_at IS NOT NULL;
