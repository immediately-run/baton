-- B-552: retire required bars and holder bars without rewriting audit history.
ALTER TABLE repositories DROP COLUMN required_bars;
DROP INDEX claim_legs_unjudged;
ALTER TABLE claim_legs DROP COLUMN bars;
ALTER TABLE claim_legs DROP COLUMN bars_judged;
ALTER TABLE claim_legs DROP COLUMN started_observation;

ALTER TABLE runner_tags RENAME TO runner_labels;
-- `kind = 'legacy'` still distinguishes imported leases from heartbeat-managed leases.
INSERT OR IGNORE INTO runner_labels (runner_id, tag)
  SELECT id, 'kind:' || kind FROM runners WHERE kind <> 'legacy';
INSERT OR IGNORE INTO runner_labels (runner_id, tag)
  SELECT id, 'model:' || model_id FROM runners WHERE model_id IS NOT NULL AND kind <> 'legacy';
ALTER TABLE runners DROP COLUMN model_id;

-- Keep open no-progress decisions stable when the removed setting was empty.
-- `facts` is a serialized tuple; slot 6 was the repository's required-bar row.
UPDATE suspension_samples
SET state = json_set(state, '$.facts', json_remove(state ->> '$.facts', '$[6]') || '')
WHERE json_type(state ->> '$.facts', '$[6][0].required_bars') = 'text';
