CREATE TABLE scopes (
  name TEXT PRIMARY KEY COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE mailboxes (
  scope TEXT NOT NULL REFERENCES scopes(name),
  id INTEGER NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (scope, id),
  UNIQUE (scope, name)
);

CREATE TABLE mail (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL REFERENCES scopes(name),
  sender_id INTEGER NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  reply_to INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE (scope, id),
  FOREIGN KEY (scope, sender_id) REFERENCES mailboxes(scope, id),
  FOREIGN KEY (scope, reply_to) REFERENCES mail(scope, id)
);

CREATE TABLE deliveries (
  scope TEXT NOT NULL,
  mail_id INTEGER NOT NULL,
  mailbox_id INTEGER NOT NULL,
  read_at TEXT,
  PRIMARY KEY (mail_id, mailbox_id),
  FOREIGN KEY (scope, mail_id) REFERENCES mail(scope, id),
  FOREIGN KEY (scope, mailbox_id) REFERENCES mailboxes(scope, id)
);

CREATE INDEX mail_scope ON mail(scope, id);
CREATE INDEX mail_sender ON mail(scope, sender_id, id);
CREATE INDEX deliveries_inbox ON deliveries(scope, mailbox_id, mail_id);
