CREATE TABLE runner_installations (
  runner_id INTEGER PRIMARY KEY REFERENCES runners(id),
  installation TEXT NOT NULL,
  host_hash TEXT NOT NULL UNIQUE
);

CREATE TABLE runner_generations (
  runner_id INTEGER NOT NULL REFERENCES runner_installations(runner_id),
  generation INTEGER NOT NULL,
  proof_hash TEXT NOT NULL UNIQUE,
  PRIMARY KEY (runner_id, generation)
);
