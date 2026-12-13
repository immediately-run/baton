CREATE TABLE sync_attestation_parts (
  repository_id TEXT NOT NULL REFERENCES board_head(repository_id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  attestations TEXT NOT NULL,
  PRIMARY KEY (repository_id, part)
);

-- Release, expiry, consumption and sync-key revocation all clear the reservation.
CREATE TRIGGER clear_sync_attestation_parts AFTER UPDATE OF handed_out_at ON board_head
WHEN OLD.handed_out_at IS NOT NULL AND NEW.handed_out_at IS NULL
BEGIN
  DELETE FROM sync_attestation_parts WHERE repository_id = NEW.repository_id;
END;
