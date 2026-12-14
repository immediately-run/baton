-- B-189: protection reports are no longer policy evidence. The backfill closes
-- conditions and records the policy transition on the core's migration clock.
DROP TABLE protection_reports;
