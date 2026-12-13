-- B-555: leg names already live in course_json; skill had no consumers.
ALTER TABLE courses DROP COLUMN skill;
ALTER TABLE courses DROP COLUMN step_kinds;
