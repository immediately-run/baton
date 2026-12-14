-- B-597 (S-BTN-190, S-BTN-197): derived state, rebuilt on import. The startup
-- backfill runs after owner seeding so it can check live credentials and hardware.
-- Neither a success nor a refusal changes the policy ledger.
CREATE TABLE policy_projections (
  repository_id TEXT PRIMARY KEY REFERENCES repositories(id),
  version INTEGER NOT NULL,
  policy_json TEXT,
  effective_hash TEXT,
  refusal TEXT,
  FOREIGN KEY (repository_id, version) REFERENCES repository_policies(repository_id, version),
  CHECK ((policy_json IS NULL) = (effective_hash IS NULL)),
  CHECK ((policy_json IS NULL) <> (refusal IS NULL))
);

-- Keep the claim and alarm checks off the full policy history when no floors exist.
CREATE INDEX repository_policies_with_floors ON repository_policies(repository_id, version)
  WHERE json_array_length(policy_json, '$.floors') > 0;
CREATE INDEX policy_projections_with_floors ON policy_projections(repository_id, version)
  WHERE json_array_length(policy_json, '$.floors') > 0;
