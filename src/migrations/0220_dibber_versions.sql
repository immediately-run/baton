-- R-BTN-376: an instance recommendation and each arena's last Dibber declaration.
ALTER TABLE instance_settings ADD COLUMN recommended_dibber TEXT;
ALTER TABLE board_head ADD COLUMN source_dibber TEXT;
