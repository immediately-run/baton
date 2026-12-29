export const applicationId = 0x4d424f58; // MBOX
export const schemaVersion = 1;

export const schema = `
  PRAGMA application_id = ${applicationId};
  PRAGMA user_version = ${schemaVersion};
  CREATE TABLE mailbox (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    limits TEXT NOT NULL,
    tail INTEGER NOT NULL DEFAULT 0 CHECK (tail >= 0),
    bytes INTEGER NOT NULL DEFAULT 0 CHECK (bytes >= 0),
    retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0, 1))
  ) STRICT;
  CREATE TABLE message (
    position INTEGER PRIMARY KEY CHECK (position > 0),
    author TEXT NOT NULL,
    retry_key TEXT NOT NULL,
    accepted_at INTEGER NOT NULL CHECK (accepted_at >= 0),
    text BLOB NOT NULL,
    bytes INTEGER NOT NULL CHECK (bytes > 0),
    UNIQUE (author, retry_key)
  ) STRICT;
`;
