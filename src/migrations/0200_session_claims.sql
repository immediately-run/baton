-- B-328 (R-BTN-372): a session claim — a claim a person holds from their own session, with no
-- runner. `runner_id` becomes nullable and `person` (the holder's key fingerprint until the
-- roster is built) names the holder instead; the lease is the claim's own (`lease_timeout_ms`
-- from `renewed_at`, renewed by every call on the claim and by claim.renew). Messages may be
-- addressed to a claim (`to_claim_id`) rather than a runner, so a release or a stop reaches one.
--
-- SQLite cannot drop a NOT NULL, so both tables are rebuilt, as 0061 rebuilds `credentials`
-- (docs/lessons.mdx, 2026-11-21): foreign-key checks are deferred to the end of the
-- migration's transaction; each table's rows are set aside, the table is dropped and created
-- again under its own name, and the rows are inserted back. The DROP counts every row that names
-- a dropped row (a claim's legs, events, conditions, transcripts, seats; a message's reply) as a
-- deferred violation, and only an INSERT of the parent row it names takes that count back off —
-- a RENAME of a scratch table into place never does, so the commit would fail and, on a Durable
-- Object, reset it with this migration unapplied. The DROP's implicit delete also cascades to the
-- two tables that name a claim `ON DELETE CASCADE` (`runner_fault_samples`, `soak_claim_order`),
-- so their rows are set aside and restored too. Dropping a table drops its indexes and triggers,
-- so each is created again below exactly as it stood after 0195, after the rows are back (no
-- trigger fires for the copy). `messages(in_reply_to)` has no index; one is made on the old
-- table for its DROP, whose implicit delete looks each row's replies up, and goes with it.
-- The deferral is never switched off here: switching it off zeroes the count of deferred
-- violations, so the commit would no longer judge them (it ends at the commit by itself).
PRAGMA defer_foreign_keys = ON;

CREATE TABLE claims_0200 AS SELECT * FROM claims;
CREATE TABLE runner_fault_samples_0200 AS SELECT * FROM runner_fault_samples;
CREATE TABLE soak_claim_order_0200 AS SELECT * FROM soak_claim_order;
DROP TABLE claims;
CREATE TABLE claims (
  id               INTEGER PRIMARY KEY,
  ticket_id        TEXT NOT NULL,
  runner_id        INTEGER REFERENCES "runners"(id),
  request_id       TEXT NOT NULL UNIQUE,         -- §6.2 idempotency key
  nonce            TEXT NOT NULL,                -- 6 hex: the mirror's `(claim <nonce>…)` note
  reap_after       INTEGER,                      -- legacy claims only (§13): claim-note date + 7 days
  snapshot_sha     TEXT NOT NULL,                -- the board the claim was decided on
  claimed_at       INTEGER NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('active','completed','released','reaped')),
  ended_at         INTEGER,
  end_reason       TEXT,                         -- §6.5 vocabulary
  ended_at_sha     TEXT,
  confirmed_at     INTEGER,                      -- §6.7
  fence_pending    INTEGER NOT NULL DEFAULT 0,   -- §6.6: reaped while its worker was alive
  failed_attempt   INTEGER NOT NULL DEFAULT 0,   -- §6.10: this end counts against the item
  resume_json      TEXT,                         -- §6.11: the resume record written at the end
  fence_incarnation INTEGER,
  claim_observation INTEGER NOT NULL DEFAULT 0,
  end_observation  INTEGER,
  station          TEXT NOT NULL DEFAULT '',
  course_id        TEXT,
  leg              TEXT,
  start_path       TEXT NOT NULL DEFAULT '[]',
  offered_leg      TEXT,
  regressed_since  INTEGER,
  ended_regressed  INTEGER NOT NULL DEFAULT 0,
  end_detail       TEXT,
  advice_json      TEXT,
  offered_ready_since INTEGER,
  control_json     TEXT,
  deadline_at      INTEGER,
  course_advance_json TEXT,
  fence_deadline   INTEGER,
  contract_course_json TEXT,
  contract_course_version INTEGER,
  lease_recovered_at INTEGER,
  course_source_json TEXT,
  api_lease_cap_at INTEGER,
  terminal_position TEXT,                        -- 0192: a coordinated closure's position
  person           TEXT,                         -- R-BTN-372: a session claim's holder; NULL for a runner's
  lease_timeout_ms INTEGER,                      -- R-BTN-372: a session claim's lease, clamped as R-BTN-9 clamps
  renewed_at       INTEGER,                      -- R-BTN-372: its last call or renewal
  CHECK ((status = 'active') = (ended_at IS NULL)),
  CHECK ((status = 'completed') = (ended_at_sha IS NOT NULL)),
  CHECK (confirmed_at IS NULL OR status = 'completed'),
  CHECK ((runner_id IS NULL) = (person IS NOT NULL)),
  CHECK (person IS NULL OR (lease_timeout_ms IS NOT NULL AND renewed_at IS NOT NULL))
);
INSERT INTO claims (id, ticket_id, runner_id, request_id, nonce, reap_after, snapshot_sha, claimed_at, status, ended_at, end_reason, ended_at_sha, confirmed_at, fence_pending, failed_attempt, resume_json, fence_incarnation, claim_observation, end_observation, station, course_id, leg, start_path, offered_leg, regressed_since, ended_regressed, end_detail, advice_json, offered_ready_since, control_json, deadline_at, course_advance_json, fence_deadline, contract_course_json, contract_course_version, lease_recovered_at, course_source_json, api_lease_cap_at, terminal_position)
  SELECT id, ticket_id, runner_id, request_id, nonce, reap_after, snapshot_sha, claimed_at, status, ended_at, end_reason, ended_at_sha, confirmed_at, fence_pending, failed_attempt, resume_json, fence_incarnation, claim_observation, end_observation, station, course_id, leg, start_path, offered_leg, regressed_since, ended_regressed, end_detail, advice_json, offered_ready_since, control_json, deadline_at, course_advance_json, fence_deadline, contract_course_json, contract_course_version, lease_recovered_at, course_source_json, api_lease_cap_at, terminal_position FROM claims_0200 ORDER BY id;
INSERT INTO runner_fault_samples SELECT * FROM runner_fault_samples_0200;
INSERT INTO soak_claim_order SELECT * FROM soak_claim_order_0200;
DROP TABLE claims_0200;
DROP TABLE runner_fault_samples_0200;
DROP TABLE soak_claim_order_0200;

-- In the order they were first created: with no statistics the planner breaks ties between
-- usable indexes by it, so the gates' reads keep their plans (S-BTN-243's cold claim).
CREATE INDEX claims_unconfirmed ON "claims"(ticket_id) WHERE status = 'completed' AND confirmed_at IS NULL;
CREATE UNIQUE INDEX one_active_claim_per_ticket ON claims(ticket_id) WHERE status = 'active';
CREATE INDEX claims_by_ticket ON claims(ticket_id, claimed_at, id);
CREATE INDEX claims_deadline ON claims(deadline_at) WHERE status = 'active' AND deadline_at IS NOT NULL;
CREATE INDEX claims_last_end ON claims(ticket_id, end_observation);
CREATE INDEX claims_holding ON claims(ticket_id)
  WHERE status = 'active' OR (status = 'completed' AND confirmed_at IS NULL) OR (status = 'reaped' AND fence_pending = 1);
CREATE INDEX claims_by_ended ON claims(ended_at);
CREATE INDEX claims_unconfirmed_by_end ON claims(ended_at) WHERE status = 'completed' AND confirmed_at IS NULL;
CREATE INDEX claims_fence_pending ON claims(ended_at) WHERE status = 'reaped' AND fence_pending = 1;
CREATE INDEX claims_active_by_runner ON claims(runner_id) WHERE status = 'active';
CREATE INDEX claims_end_observation ON claims(end_observation) WHERE end_observation IS NOT NULL;
CREATE TRIGGER runner_view_claims_insert AFTER INSERT ON claims BEGIN
  UPDATE board_head SET fleet_version = fleet_version + 1 WHERE repository_id = substr(NEW.ticket_id, 1, instr(NEW.ticket_id, ':') - 1);
END;
CREATE TRIGGER runner_view_claims_update AFTER UPDATE OF status, station, leg, course_advance_json, ticket_id ON claims
WHEN OLD.status IS NOT NEW.status OR OLD.station IS NOT NEW.station OR OLD.leg IS NOT NEW.leg
  OR OLD.course_advance_json IS NOT NEW.course_advance_json OR OLD.ticket_id IS NOT NEW.ticket_id BEGIN
  UPDATE board_head SET fleet_version = fleet_version + 1 WHERE repository_id = substr(NEW.ticket_id, 1, instr(NEW.ticket_id, ':') - 1);
END;
CREATE TRIGGER runner_view_seat_holder AFTER UPDATE OF status, leg, fence_pending, ticket_id ON claims
WHEN (OLD.status IS NOT NEW.status OR OLD.leg IS NOT NEW.leg OR OLD.fence_pending IS NOT NEW.fence_pending OR OLD.ticket_id IS NOT NEW.ticket_id)
 AND EXISTS (SELECT 1 FROM claim_seats WHERE claim_id = NEW.id) BEGIN
  UPDATE baton_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'instances_version';
END;
CREATE INDEX claims_pending_fence_deadline ON claims(fence_deadline)
  WHERE status = 'reaped' AND fence_pending = 1 AND fence_deadline IS NOT NULL;
CREATE TRIGGER ready_claims_insert AFTER INSERT ON claims BEGIN
  DELETE FROM ready_tickets WHERE ticket_id = NEW.ticket_id
    AND NOT EXISTS (SELECT 1 FROM ready_ticket_source WHERE ticket_id = NEW.ticket_id);
  INSERT INTO ready_tickets SELECT * FROM ready_ticket_source WHERE ticket_id = NEW.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET repository_id = excluded.repository_id, course_id = excluded.course_id, leg = excluded.leg, expedite = excluded.expedite, to_end = excluded.to_end, rank = excluded.rank, ready_since = excluded.ready_since, retry_after = excluded.retry_after, last_end_observation = excluded.last_end_observation
    WHERE ready_tickets.repository_id IS NOT excluded.repository_id OR ready_tickets.course_id IS NOT excluded.course_id OR ready_tickets.leg IS NOT excluded.leg OR ready_tickets.expedite IS NOT excluded.expedite OR ready_tickets.to_end IS NOT excluded.to_end OR ready_tickets.rank IS NOT excluded.rank OR ready_tickets.ready_since IS NOT excluded.ready_since OR ready_tickets.retry_after IS NOT excluded.retry_after OR ready_tickets.last_end_observation IS NOT excluded.last_end_observation;
END;
CREATE TRIGGER ready_claims_delete AFTER DELETE ON claims BEGIN
  DELETE FROM ready_tickets WHERE ticket_id = OLD.ticket_id
    AND NOT EXISTS (SELECT 1 FROM ready_ticket_source WHERE ticket_id = OLD.ticket_id);
  INSERT INTO ready_tickets SELECT * FROM ready_ticket_source WHERE ticket_id = OLD.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET repository_id = excluded.repository_id, course_id = excluded.course_id, leg = excluded.leg, expedite = excluded.expedite, to_end = excluded.to_end, rank = excluded.rank, ready_since = excluded.ready_since, retry_after = excluded.retry_after, last_end_observation = excluded.last_end_observation
    WHERE ready_tickets.repository_id IS NOT excluded.repository_id OR ready_tickets.course_id IS NOT excluded.course_id OR ready_tickets.leg IS NOT excluded.leg OR ready_tickets.expedite IS NOT excluded.expedite OR ready_tickets.to_end IS NOT excluded.to_end OR ready_tickets.rank IS NOT excluded.rank OR ready_tickets.ready_since IS NOT excluded.ready_since OR ready_tickets.retry_after IS NOT excluded.retry_after OR ready_tickets.last_end_observation IS NOT excluded.last_end_observation;
END;
CREATE TRIGGER ready_claims_update AFTER UPDATE OF ticket_id, status, confirmed_at, fence_pending, end_observation ON claims
WHEN OLD.ticket_id IS NOT NEW.ticket_id OR OLD.status IS NOT NEW.status OR OLD.confirmed_at IS NOT NEW.confirmed_at OR OLD.fence_pending IS NOT NEW.fence_pending OR OLD.end_observation IS NOT NEW.end_observation BEGIN
  DELETE FROM ready_tickets WHERE OLD.ticket_id IS NOT NEW.ticket_id AND ticket_id = OLD.ticket_id
    AND NOT EXISTS (SELECT 1 FROM ready_ticket_source WHERE OLD.ticket_id IS NOT NEW.ticket_id AND ticket_id = OLD.ticket_id);
  INSERT INTO ready_tickets SELECT * FROM ready_ticket_source WHERE OLD.ticket_id IS NOT NEW.ticket_id AND ticket_id = OLD.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET repository_id = excluded.repository_id, course_id = excluded.course_id, leg = excluded.leg, expedite = excluded.expedite, to_end = excluded.to_end, rank = excluded.rank, ready_since = excluded.ready_since, retry_after = excluded.retry_after, last_end_observation = excluded.last_end_observation
    WHERE ready_tickets.repository_id IS NOT excluded.repository_id OR ready_tickets.course_id IS NOT excluded.course_id OR ready_tickets.leg IS NOT excluded.leg OR ready_tickets.expedite IS NOT excluded.expedite OR ready_tickets.to_end IS NOT excluded.to_end OR ready_tickets.rank IS NOT excluded.rank OR ready_tickets.ready_since IS NOT excluded.ready_since OR ready_tickets.retry_after IS NOT excluded.retry_after OR ready_tickets.last_end_observation IS NOT excluded.last_end_observation;
  DELETE FROM ready_tickets WHERE ticket_id = NEW.ticket_id
    AND NOT EXISTS (SELECT 1 FROM ready_ticket_source WHERE ticket_id = NEW.ticket_id);
  INSERT INTO ready_tickets SELECT * FROM ready_ticket_source WHERE ticket_id = NEW.ticket_id
    ON CONFLICT(ticket_id) DO UPDATE SET repository_id = excluded.repository_id, course_id = excluded.course_id, leg = excluded.leg, expedite = excluded.expedite, to_end = excluded.to_end, rank = excluded.rank, ready_since = excluded.ready_since, retry_after = excluded.retry_after, last_end_observation = excluded.last_end_observation
    WHERE ready_tickets.repository_id IS NOT excluded.repository_id OR ready_tickets.course_id IS NOT excluded.course_id OR ready_tickets.leg IS NOT excluded.leg OR ready_tickets.expedite IS NOT excluded.expedite OR ready_tickets.to_end IS NOT excluded.to_end OR ready_tickets.rank IS NOT excluded.rank OR ready_tickets.ready_since IS NOT excluded.ready_since OR ready_tickets.retry_after IS NOT excluded.retry_after OR ready_tickets.last_end_observation IS NOT excluded.last_end_observation;
END;
CREATE INDEX claims_queue_end ON claims(ticket_id, ended_at) WHERE ended_at IS NOT NULL;
CREATE TRIGGER observe_claims_insert AFTER INSERT ON claims BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;
CREATE TRIGGER observe_claims_delete AFTER DELETE ON claims BEGIN
  INSERT INTO refresh_queue_observation VALUES (OLD.ticket_id);
END;
CREATE TRIGGER observe_claims_update AFTER UPDATE OF ticket_id, status, ended_at, end_observation, confirmed_at, fence_pending ON claims
WHEN OLD.ticket_id IS NOT NEW.ticket_id OR OLD.status IS NOT NEW.status OR OLD.ended_at IS NOT NEW.ended_at OR OLD.end_observation IS NOT NEW.end_observation OR OLD.confirmed_at IS NOT NEW.confirmed_at OR OLD.fence_pending IS NOT NEW.fence_pending BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
  INSERT INTO refresh_queue_observation SELECT OLD.ticket_id WHERE OLD.ticket_id IS NOT NEW.ticket_id;
END;
CREATE TRIGGER observe_chain_runner_update AFTER UPDATE OF runner_id ON claims
WHEN OLD.runner_id IS NOT NEW.runner_id BEGIN
  INSERT INTO refresh_queue_observation VALUES (NEW.ticket_id);
END;
-- R-BTN-372: a person's live session claims, for its ceiling and the holder query.
CREATE INDEX claims_active_by_person ON claims(person) WHERE status = 'active' AND person IS NOT NULL;
-- R-BTN-372: the live session claims by lease end, for the alarm's lapse query (B-236: a tick
-- scans no growing table). The expression is the core's SESSION_LEASE_END, unqualified.
CREATE INDEX claims_session_lease ON claims((CASE WHEN lease_recovered_at > renewed_at THEN lease_recovered_at ELSE renewed_at END) + lease_timeout_ms)
  WHERE status = 'active' AND person IS NOT NULL;

CREATE INDEX messages_in_reply_0200 ON messages(in_reply_to);
CREATE TABLE messages_0200 AS SELECT * FROM messages;
DROP TABLE messages;
CREATE TABLE messages (
  id              INTEGER PRIMARY KEY,
  kind            TEXT NOT NULL CHECK (kind IN ('release','status_request','status_report','unblocked','wind-down')),
  payload_json    TEXT,
  from_runner_id  INTEGER REFERENCES "runners"(id),
  from_principal  TEXT,
  to_runner_id    INTEGER REFERENCES "runners"(id),
  in_reply_to     INTEGER REFERENCES "messages"(id),
  sent_at         INTEGER NOT NULL,
  delivered_at    INTEGER,
  acknowledged_at INTEGER,
  status          TEXT NOT NULL CHECK (status IN ('pending','delivered','acknowledged','expired')),
  withdrawn       TEXT,
  to_claim_id     INTEGER REFERENCES claims(id),   -- R-BTN-372: a message to a session claim
  CHECK (from_runner_id IS NOT NULL OR from_principal IS NOT NULL),
  CHECK ((to_runner_id IS NULL) <> (to_claim_id IS NULL))
);
INSERT INTO messages (id, kind, payload_json, from_runner_id, from_principal, to_runner_id, in_reply_to, sent_at, delivered_at, acknowledged_at, status, withdrawn)
  SELECT id, kind, payload_json, from_runner_id, from_principal, to_runner_id, in_reply_to, sent_at, delivered_at, acknowledged_at, status, withdrawn FROM messages_0200 ORDER BY id;
DROP TABLE messages_0200;
CREATE INDEX messages_by_status ON messages(status, to_runner_id);
CREATE INDEX messages_reports ON messages(from_runner_id, id) WHERE kind = 'status_report';
CREATE INDEX messages_to_claim ON messages(to_claim_id, status) WHERE to_claim_id IS NOT NULL;
