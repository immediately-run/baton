-- R-BTN-377, S-BTN-468. No cascades from arenas, tickets, reservations or claims.
CREATE TABLE publication_operations (
  arena TEXT NOT NULL,
  lineage TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  resource TEXT NOT NULL,
  request_json TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('prepared', 'outstanding', 'cancelled')),
  revision INTEGER NOT NULL,
  prepared_at INTEGER NOT NULL,
  changed_at INTEGER NOT NULL,
  PRIMARY KEY (arena, lineage, operation_id)
);

CREATE INDEX publication_resource ON publication_operations (resource);
CREATE UNIQUE INDEX publication_outstanding_resource ON publication_operations (resource)
  WHERE state = 'outstanding';

CREATE TABLE publication_lineages (
  arena TEXT NOT NULL,
  lineage TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  affected TEXT NOT NULL,
  PRIMARY KEY (affected, arena, lineage, operation_id),
  FOREIGN KEY (arena, lineage, operation_id)
    REFERENCES publication_operations (arena, lineage, operation_id)
);
