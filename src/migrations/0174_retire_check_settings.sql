-- B-502: remove the retired settings, leaving policy versions and audit history intact.
ALTER TABLE repositories DROP COLUMN checks;
ALTER TABLE instance_settings DROP COLUMN check_app_id;
