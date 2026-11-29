-- S-BTN-243 / S-BTN-338: carry distinct chain inputs in the existing queue pages
-- rather than reading claim history once per queued ticket during a successful claim.
-- Keep the recorded leg name; the gate resolves it against the course in force at the ask.
CREATE VIEW queue_observation_with_history AS
SELECT q.ticket_id, q.repository_id, json_set(q.payload, '$.history', (
  SELECT json_group_array(json_array(credential_id, leg)) FROM (
    SELECT DISTINCT w.credential_id, l.leg
    FROM claims c JOIN claim_legs l ON l.claim_id = c.id JOIN runners w ON w.id = c.runner_id
    WHERE c.ticket_id = q.ticket_id
  )
)) AS payload FROM queue_observation_payload q;

DROP TRIGGER refresh_queue_observation_insert;
CREATE TRIGGER refresh_queue_observation_insert AFTER INSERT ON refresh_queue_observation BEGIN
  DELETE FROM queue_observation_facts WHERE ticket_id = NEW.ticket_id
    AND NOT EXISTS (SELECT 1 FROM queue_observation_source q WHERE q.ticket_id = NEW.ticket_id AND q.repository_id = queue_observation_facts.repository_id);
  INSERT INTO queue_observation_facts (ticket_id, repository_id, payload)
    SELECT * FROM queue_observation_with_history WHERE ticket_id = NEW.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET payload = excluded.payload WHERE queue_observation_facts.payload IS NOT excluded.payload;
  DELETE FROM refresh_queue_observation WHERE ticket_id = NEW.ticket_id;
END;

INSERT INTO refresh_queue_observation SELECT ticket_id FROM queue_observation_payload;

CREATE TRIGGER observe_chain_leg_insert AFTER INSERT ON claim_legs BEGIN
  INSERT INTO refresh_queue_observation SELECT ticket_id FROM claims WHERE id = NEW.claim_id;
END;

CREATE TRIGGER observe_chain_leg_delete AFTER DELETE ON claim_legs BEGIN
  INSERT INTO refresh_queue_observation SELECT ticket_id FROM claims WHERE id = OLD.claim_id;
END;

CREATE TRIGGER observe_chain_leg_update AFTER UPDATE OF claim_id, leg ON claim_legs
WHEN OLD.claim_id IS NOT NEW.claim_id OR OLD.leg IS NOT NEW.leg BEGIN
  INSERT INTO refresh_queue_observation SELECT DISTINCT ticket_id FROM claims WHERE id IN (OLD.claim_id, NEW.claim_id);
END;

CREATE TRIGGER observe_chain_runner_update AFTER UPDATE OF runner_id ON claims
WHEN OLD.runner_id IS NOT NEW.runner_id BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;

-- A credential handover changes the key of the runner's historical claims too.
CREATE TRIGGER observe_chain_credential_update AFTER UPDATE OF credential_id ON runners
WHEN OLD.credential_id IS NOT NEW.credential_id BEGIN
  INSERT INTO refresh_queue_observation SELECT DISTINCT ticket_id FROM claims WHERE runner_id = NEW.id;
END;
