-- S-BTN-289. No names, ticket ids or payloads. One row per changed queue per UTC hour.
CREATE TABLE queue_hours (
  repository_id TEXT NOT NULL,
  course_id TEXT NOT NULL,
  leg TEXT NOT NULL,
  hour INTEGER NOT NULL,
  arrivals INTEGER NOT NULL,
  departures INTEGER NOT NULL,
  returns INTEGER NOT NULL,
  PRIMARY KEY(repository_id, course_id, leg, hour)
);
CREATE INDEX queue_hours_age ON queue_hours(hour);
CREATE INDEX history_conditions_at ON ticket_history(repository_id, at DESC, id DESC) WHERE kind = 'condition';
CREATE INDEX history_routes ON ticket_history(repository_id, leg, at) WHERE kind = 'leg-finished' AND next_leg IS NOT NULL;
CREATE INDEX course_finishes ON claim_legs(leg, finished_at) WHERE finished_at IS NOT NULL;
