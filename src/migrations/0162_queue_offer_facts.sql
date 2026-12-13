-- S-BTN-243 / S-BTN-338: project ticket-local offer inputs; tenant state is
-- read once at the ask, not copied to each ticket or read once per queued leg.
CREATE VIEW queue_observation_with_offer AS
SELECT q.ticket_id, q.repository_id, json_set(q.payload,
  '$.repos', json(t.repos),
  '$.resource_needs', json((SELECT json_group_array(l.resource) FROM leg_needs l
    WHERE l.ticket_id = q.ticket_id AND l.leg = q.payload->>'leg')),
  '$.resource_blocked', EXISTS (SELECT 1 FROM ticket_blocks b WHERE b.ticket_id = q.ticket_id
    AND b.kind = 'resource' AND b.leg = q.payload->>'leg')) AS payload
FROM queue_observation_with_history q JOIN tickets t ON t.id = q.ticket_id;

DROP TRIGGER refresh_queue_observation_insert;
CREATE TRIGGER refresh_queue_observation_insert AFTER INSERT ON refresh_queue_observation BEGIN
  DELETE FROM queue_observation_facts WHERE ticket_id = NEW.ticket_id
    AND NOT EXISTS (SELECT 1 FROM queue_observation_source q WHERE q.ticket_id = NEW.ticket_id AND q.repository_id = queue_observation_facts.repository_id);
  INSERT INTO queue_observation_facts (ticket_id, repository_id, payload)
    SELECT * FROM queue_observation_with_offer WHERE ticket_id = NEW.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET payload = excluded.payload WHERE queue_observation_facts.payload IS NOT excluded.payload;
  DELETE FROM refresh_queue_observation WHERE ticket_id = NEW.ticket_id;
END;

INSERT INTO refresh_queue_observation SELECT ticket_id FROM queue_observation_payload;

CREATE TRIGGER observe_ticket_repos_update AFTER UPDATE OF repos ON tickets
WHEN OLD.repos IS NOT NEW.repos BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.id);
END;

CREATE TRIGGER observe_need_resource_update AFTER UPDATE OF resource ON leg_needs
WHEN OLD.resource IS NOT NEW.resource AND OLD.ticket_id = NEW.ticket_id AND OLD.leg = NEW.leg BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;

CREATE TRIGGER observe_resource_block_insert AFTER INSERT ON ticket_blocks
WHEN NEW.kind = 'resource' BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;

CREATE TRIGGER observe_resource_block_delete AFTER DELETE ON ticket_blocks
WHEN OLD.kind = 'resource' BEGIN
  INSERT INTO refresh_queue_observation VALUES (OLD.ticket_id);
END;

CREATE TRIGGER observe_resource_block_update AFTER UPDATE OF ticket_id, kind, leg ON ticket_blocks
WHEN (NEW.kind = 'resource' OR OLD.kind = 'resource')
  AND (OLD.ticket_id IS NOT NEW.ticket_id OR OLD.kind IS NOT NEW.kind OR OLD.leg IS NOT NEW.leg) BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
  INSERT INTO refresh_queue_observation SELECT OLD.ticket_id WHERE OLD.ticket_id IS NOT NEW.ticket_id;
END;
