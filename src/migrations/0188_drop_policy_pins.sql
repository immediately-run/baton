-- B-565 (S-BTN-190): policy enforcement no longer reads runner pins. Migration 0070
-- retained them only for rollback to the server that preceded that change.
DROP TABLE policy_pins;
