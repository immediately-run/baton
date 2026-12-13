-- S-BTN-131: old retry, contract and stall decisions become non-blocking conditions.
CREATE INDEX IF NOT EXISTS conditions_open_by_type ON conditions(type, ticket_id) WHERE outcome = 'open';
-- The alarm reconciles these together; do not visit unrelated open conditions on every tick.
CREATE INDEX IF NOT EXISTS conditions_open_queue_health ON conditions(id)
  WHERE outcome = 'open' AND type IN ('baton.unclaimable', 'baton.runner-starved', 'baton.no-runner');

INSERT INTO conditions (repository_id, ticket_id, type, disposition, severity, raised_at, detail_json, restarts_json)
SELECT t.repository_id, d.ticket_id, replace(d.decision_id, ':', '.'), 'suspend',
  CASE WHEN d.decision_id = 'baton.contract' THEN 'high' ELSE 'normal' END,
  COALESCE((SELECT MAX(h.at) FROM ticket_history h WHERE h.ticket_id = d.ticket_id
    AND h.kind = 'decision-opened' AND json_extract(h.detail_json, '$.decision') = d.decision_id),
    n.waiting_since, 0),
  CASE WHEN o.hold_reason IS NOT NULL THEN json_object('reason', o.hold_reason) END,
  CASE WHEN d.decision_id = 'baton:stalled' THEN '{"retry":"Restart the stall clock","park":"Hold the ticket"}'
    ELSE '{"retry":"Lift the hold and clear backoff","park":"Keep the hold"}' END
FROM ticket_decisions d JOIN tickets t ON t.id = d.ticket_id
LEFT JOIN ticket_overrides o ON o.ticket_id = d.ticket_id
LEFT JOIN ticket_stations s ON s.ticket_id = d.ticket_id
LEFT JOIN ticket_next_legs n ON n.ticket_id = s.ticket_id AND n.leg = s.next_leg
WHERE d.source = 'baton' AND d.decision_id IN ('baton:retries','baton:stalled','baton.contract')
ON CONFLICT DO NOTHING;

DELETE FROM ticket_blocks AS b WHERE kind = 'decision' AND EXISTS (
  SELECT 1 FROM ticket_decisions d WHERE d.ticket_id = b.ticket_id AND d.decision_id = b.ref
    AND d.source = 'baton' AND d.decision_id IN ('baton:retries','baton:stalled','baton.contract')
);
UPDATE tickets SET blocked_since = NULL WHERE blocked_since IS NOT NULL
  AND EXISTS (SELECT 1 FROM conditions c WHERE c.ticket_id = tickets.id AND c.outcome = 'open'
    AND c.type IN ('baton.retries','baton.stalled','baton.contract'))
  AND NOT EXISTS (SELECT 1 FROM ticket_blocks b JOIN ticket_stations s ON s.ticket_id = b.ticket_id
    WHERE b.ticket_id = tickets.id AND b.leg IN ('', s.next_leg));
UPDATE notices SET state = 'closed', not_before = updated_at + 604800000
WHERE kind = 'decision' AND state <> 'closed' AND EXISTS (
  SELECT 1 FROM ticket_decisions d WHERE d.ticket_id = notices.ticket_id AND d.decision_id = notices.ref
    AND d.source = 'baton' AND d.decision_id IN ('baton:retries','baton:stalled','baton.contract')
);
DELETE FROM ticket_decisions WHERE source = 'baton' AND decision_id IN ('baton:retries','baton:stalled','baton.contract');
