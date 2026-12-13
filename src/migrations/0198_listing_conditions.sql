-- B-57: upgrade persisted causes without waiting for another sync.
CREATE VIEW course_changed_waits AS
SELECT t.repository_id, t.course_id AS course, n.leg, MIN(n.waiting_since) AS since
FROM ticket_next_legs n JOIN ticket_stations s ON s.ticket_id = n.ticket_id AND s.next_leg = n.leg
JOIN tickets t ON t.id = n.ticket_id
WHERE n.state = 'waiting' AND n.waiting_on = 'course-changed'
GROUP BY t.repository_id, t.course_id, n.leg;

INSERT INTO conditions (repository_id, type, ref, disposition, raised_at, detail_json)
SELECT f.repository_id, 'baton.course-refused', f.course_id, 'notify', f.refused_at,
       json_object('course', f.course_id, 'version', f.version)
FROM course_refusals f JOIN repositories r ON r.id = f.repository_id WHERE r.retired_at IS NULL;

INSERT INTO conditions (repository_id, type, ref, disposition, raised_at, detail_json)
SELECT q.repository_id, 'baton.queue-over', q.course_id || ':' || q.leg, 'notify',
       COALESCE((SELECT MAX(e.at) FROM events e WHERE e.kind = 'queue-over' AND e.repository_id = q.repository_id
                 AND e.detail_json->>'course' = q.course_id AND e.detail_json->>'leg' = q.leg), 0),
       json_object('course', q.course_id, 'leg', q.leg, 'depth', q.depth, 'max_queue', q.max_queue)
FROM leg_queues q JOIN repositories r ON r.id = q.repository_id
WHERE r.retired_at IS NULL AND q.depth > q.max_queue;

INSERT INTO conditions (repository_id, type, ref, disposition, raised_at, detail_json)
SELECT w.repository_id, 'baton.course-changed', w.course || ':' || w.leg, 'notify', COALESCE(w.since, 0),
       json_object('course', w.course, 'leg', w.leg)
FROM course_changed_waits w JOIN repositories r ON r.id = w.repository_id WHERE r.retired_at IS NULL;

UPDATE conditions SET ref = CAST(claim_id AS TEXT), detail_json = json_object('claim', claim_id)
WHERE type = 'baton.unconfirmed' AND claim_id IS NOT NULL AND ref IS NULL;
