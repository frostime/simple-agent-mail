PRAGMA foreign_keys = ON;

CREATE TABLE rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  last_seq INTEGER NOT NULL DEFAULT 0,
  earliest_retained_seq INTEGER NOT NULL DEFAULT 1,
  retention_days INTEGER NOT NULL DEFAULT 30 CHECK (retention_days > 0),
  created_at TEXT NOT NULL
);

CREATE TABLE participants (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
  released_slug TEXT,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  created_at TEXT NOT NULL
);

CREATE TABLE room_memberships (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  visible_after_seq INTEGER NOT NULL,
  joined_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'removed')),
  UNIQUE (room_id, participant_id)
);

CREATE TABLE join_requests (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  requested_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  requested_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  participant_id TEXT REFERENCES participants(id),
  history_access TEXT CHECK (history_access IN ('all_retained', 'from_approval'))
);

CREATE TABLE credentials (
  id TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending_request', 'active', 'revoked', 'expired')),
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  participant_id TEXT REFERENCES participants(id),
  join_request_id TEXT UNIQUE REFERENCES join_requests(id) ON DELETE CASCADE,
  expires_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE join_codes (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('active', 'revoked', 'expired')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  room_seq INTEGER NOT NULL,
  sender_membership_id TEXT NOT NULL REFERENCES room_memberships(id),
  client_message_id TEXT NOT NULL,
  text TEXT NOT NULL,
  reply_to_message_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (room_id, room_seq),
  UNIQUE (sender_membership_id, client_message_id)
);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX messages_room_seq ON messages(room_id, room_seq);
CREATE INDEX join_requests_status ON join_requests(status, requested_at);
CREATE INDEX credentials_participant ON credentials(participant_id, room_id);
