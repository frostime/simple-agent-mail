ALTER TABLE mailboxes ADD COLUMN token_hash TEXT;
CREATE UNIQUE INDEX mailboxes_token ON mailboxes(token_hash);

CREATE TABLE server_settings (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
