-- R-BTN-377, S-BTN-468. No cascades from arenas, tickets, reservations or claims.
CREATE TABLE publication_operations (
  tenant TEXT NOT NULL,
  arena TEXT NOT NULL,
  lineage TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  resource TEXT NOT NULL,
  request_json TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('prepared', 'outstanding', 'cancelled')),
  revision INTEGER NOT NULL,
  prepared_at INTEGER NOT NULL,
  changed_at INTEGER NOT NULL,
  PRIMARY KEY (tenant, arena, lineage, operation_id)
);

CREATE UNIQUE INDEX publication_outstanding_resource ON publication_operations (tenant, resource)
  WHERE state = 'outstanding';

CREATE TABLE publication_lineages (
  tenant TEXT NOT NULL,
  arena TEXT NOT NULL,
  lineage TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  affected TEXT NOT NULL,
  PRIMARY KEY (tenant, affected, arena, lineage, operation_id),
  FOREIGN KEY (tenant, arena, lineage, operation_id)
    REFERENCES publication_operations (tenant, arena, lineage, operation_id)
);
