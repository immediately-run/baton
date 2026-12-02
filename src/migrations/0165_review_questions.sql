ALTER TABLE leg_outputs ADD COLUMN run_id TEXT;
CREATE INDEX leg_outputs_run_id ON leg_outputs(run_id) WHERE run_id IS NOT NULL AND value_json IS NOT NULL;
ALTER TABLE decision_answers ADD COLUMN answer_label TEXT;
