CREATE TABLE runner_receipts (
  claim_id INTEGER NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  operation_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  request_json TEXT NOT NULL,
  answer_json TEXT NOT NULL,
  PRIMARY KEY (claim_id, operation_id)
);
CREATE TRIGGER runner_receipts_retire AFTER UPDATE OF status ON claims
WHEN NEW.status <> 'active'
BEGIN
  DELETE FROM runner_receipts WHERE claim_id = NEW.id;
END;
