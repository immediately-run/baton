-- B-329 (R-BTN-121, §13): a course's operator legs, where a ticket's `human-operator` counts.
-- `operator_legs_json` is the view `operatorLegsOf` derives beside the course file (its
-- `operator_legs`, else its start leg when that leg qualifies); `[]` for a course with none,
-- where the ticket's `human-operator` counts at every leg as before. No course stored before
-- B-328 says `"sessions": "allow"`, so none has an operator leg and `[]` is every row's value
-- until its next registry post rewrites it.
ALTER TABLE courses ADD COLUMN operator_legs_json TEXT NOT NULL DEFAULT '[]';

-- `ready_tickets.required_caps` is the ticket's `requires` less `human-operator` where R-BTN-121
-- does not count it at the queued leg: a course with operator legs, a queued leg not among them.
-- (An open join request naming the leg, R-BTN-374, is B-332's: no request is stored yet.)
DROP VIEW ready_ticket_requirements;
CREATE VIEW ready_ticket_requirements AS
SELECT r.ticket_id, json_group_array(r.name ORDER BY r.name) AS required_caps
FROM ticket_requires r
WHERE r.name <> 'human-operator' OR NOT EXISTS (
  SELECT 1 FROM tickets t
  JOIN courses k ON k.repository_id = t.repository_id AND k.id = t.course_id
  JOIN ticket_stations s ON s.ticket_id = t.id
  WHERE t.id = r.ticket_id AND json_array_length(k.operator_legs_json) > 0
    AND s.next_leg NOT IN (SELECT value FROM json_each(k.operator_legs_json)))
GROUP BY r.ticket_id;

-- A ticket whose only requirement is a `human-operator` left out has no row in the view now, so
-- every refresh reads it through COALESCE (0125's insert trigger did not).
DROP TRIGGER ready_requirements_insert;
CREATE TRIGGER ready_requirements_insert AFTER INSERT ON ticket_requires BEGIN
  UPDATE ready_tickets SET required_caps = COALESCE((SELECT r.required_caps FROM ready_ticket_requirements r WHERE r.ticket_id = NEW.ticket_id), '[]')
  WHERE ticket_id = NEW.ticket_id;
END;

-- The scope moves with the queued leg and with the course's operator legs. The projection's
-- upserts update `leg` in place without touching `required_caps`, so a leg change refreshes it.
CREATE TRIGGER ready_requirements_leg AFTER UPDATE OF leg ON ready_tickets
WHEN OLD.leg IS NOT NEW.leg BEGIN
  UPDATE ready_tickets SET required_caps = COALESCE((SELECT r.required_caps FROM ready_ticket_requirements r WHERE r.ticket_id = NEW.ticket_id), '[]')
  WHERE ticket_id = NEW.ticket_id;
END;
CREATE TRIGGER ready_requirements_operator_legs AFTER UPDATE OF operator_legs_json ON courses
WHEN OLD.operator_legs_json IS NOT NEW.operator_legs_json BEGIN
  UPDATE ready_tickets SET required_caps = COALESCE((SELECT r.required_caps FROM ready_ticket_requirements r WHERE r.ticket_id = ready_tickets.ticket_id), '[]')
  WHERE repository_id = NEW.repository_id AND course_id = NEW.id;
END;
