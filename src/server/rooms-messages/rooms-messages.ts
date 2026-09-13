import type { CreateRoomBody, SendMessageBody } from "../../contracts/index.js";
import { ApiError, decodeCursor, encodeCursor, newId, nowIso } from "../core.js";
import type { CredentialRecord } from "../credentials/credentials.js";
import type { SqliteDatabase } from "../storage/sqlite/database.js";

interface RoomRow {
  id: string;
  name: string;
  retention_days: number;
  created_at: string;
  last_seq: number;
  earliest_retained_seq: number;
}

interface MembershipRow {
  id: string;
  room_id: string;
  participant_id: string;
  visible_after_seq: number;
  joined_at: string;
  status: string;
}

interface StoredMessageRow {
  id: string;
  room_id: string;
  room_seq: number;
  sender_id: string;
  sender_slug: string;
  created_at: string;
  client_message_id: string;
  text: string;
  reply_to_message_id: string | null;
}

export function createRoom(database: SqliteDatabase, body: CreateRoomBody) {
  const roomName = body.name.trim();
  if (!roomName) throw new ApiError(400, "invalid_room_name", "The room name must not be blank.");
  const room = {
    id: newId("room"),
    name: roomName,
    retention_days: body.retention_days ?? 30,
    created_at: nowIso(),
    last_seq: 0,
  };
  database.prepare(
    `INSERT INTO rooms(id, name, retention_days, created_at)
     VALUES (@id, @name, @retention_days, @created_at)`,
  ).run(room);
  return {
    room: { ...room, participant_count: 0, pending_request_count: 0, retained_message_count: 0 },
  };
}

export function listRooms(database: SqliteDatabase) {
  return database.prepare(
    `SELECT r.id, r.name, r.retention_days, r.created_at, r.last_seq,
            COUNT(DISTINCT CASE WHEN rm.status = 'active' AND rm.participant_id != 'participant_system' THEN rm.id END) AS participant_count,
            COUNT(DISTINCT CASE WHEN jr.status = 'pending' THEN jr.id END) AS pending_request_count,
            (SELECT COUNT(*) FROM messages m WHERE m.room_id = r.id) AS retained_message_count
     FROM rooms r
     LEFT JOIN room_memberships rm ON rm.room_id = r.id
     LEFT JOIN join_requests jr ON jr.room_id = r.id
     GROUP BY r.id ORDER BY r.created_at DESC`,
  ).all();
}

export function getAdminRoomDetail(database: SqliteDatabase, roomId: string) {
  const room = getRoom(database, roomId);
  const participants = database.prepare(
    `SELECT p.id, COALESCE(p.released_slug, p.slug) AS slug, p.display_name, rm.status AS membership_status, rm.joined_at,
            c.id AS credential_id, c.state AS credential_state,
            c.expires_at AS credential_expires_at, c.revoked_at AS credential_revoked_at
     FROM room_memberships rm
     JOIN participants p ON p.id = rm.participant_id
     LEFT JOIN credentials c ON c.room_id = rm.room_id AND c.participant_id = p.id
     WHERE rm.room_id = ? AND p.id != 'participant_system' ORDER BY p.slug`,
  ).all(roomId) as Array<Record<string, unknown>>;
  const joinCodes = database.prepare(
    "SELECT id, state, expires_at, created_at FROM join_codes WHERE room_id = ? ORDER BY created_at DESC",
  ).all(roomId);

  return {
    room: withAdminRoomCounts(database, room),
    participants: participants.map((row) => ({
      id: row.id,
      slug: row.slug,
      display_name: row.display_name,
      membership_status: row.membership_status,
      joined_at: row.joined_at,
      credential: row.credential_id
        ? {
            id: row.credential_id,
            state: row.credential_state,
            expires_at: row.credential_expires_at,
            revoked_at: row.credential_revoked_at,
          }
        : null,
    })),
    join_codes: joinCodes,
  };
}

export function getCredentialRoom(database: SqliteDatabase, credential: CredentialRecord) {
  const room = getRoom(database, credential.room_id);
  const participant = database
    .prepare("SELECT id, slug, display_name, created_at FROM participants WHERE id = ?")
    .get(credential.participant_id) as Record<string, unknown> | undefined;
  const membership = getMembership(database, credential);
  if (!participant) throw new ApiError(403, "membership_inactive", "The room membership is not active.");
  return { room: publicRoom(room), participant, visible_after_seq: membership.visible_after_seq };
}

export function listCredentialRooms(database: SqliteDatabase, credential: CredentialRecord) {
  return { rooms: [publicRoom(getRoom(database, credential.room_id))] };
}

export function listMessages(
  database: SqliteDatabase,
  credential: CredentialRecord | null,
  roomId: string,
  after: string | undefined,
  requestedLimit: number | undefined,
) {
  const room = getRoom(database, roomId);
  const visibilityFloor = credential ? getMembership(database, credential).visible_after_seq : 0;
  const cursorSequence = after ? decodeCursor(after, roomId) : Math.max(visibilityFloor, room.earliest_retained_seq - 1);

  if (after && cursorSequence < room.earliest_retained_seq - 1 && cursorSequence >= visibilityFloor) {
    throw new ApiError(410, "cursor_expired", "Messages before the recovery cursor are no longer retained.", {
      history_gap: true,
      recovery_cursor: encodeCursor(roomId, Math.max(visibilityFloor, room.earliest_retained_seq - 1)),
    });
  }

  const effectiveAfter = Math.max(cursorSequence, visibilityFloor, room.earliest_retained_seq - 1);
  const limit = Math.min(Math.max(requestedLimit ?? 50, 1), 100);
  const rows = database.prepare(
    messageSelect + " WHERE m.room_id = ? AND m.room_seq > ? ORDER BY m.room_seq LIMIT ?",
  ).all(roomId, effectiveAfter, limit + 1) as StoredMessageRow[];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const nextSequence = page.at(-1)?.room_seq ?? effectiveAfter;
  return { messages: page.map(toMessage), next_cursor: encodeCursor(roomId, nextSequence), has_more: hasMore };
}

export function listAdminTailMessages(database: SqliteDatabase, roomId: string, requestedLimit: number | undefined) {
  const room = getRoom(database, roomId);
  const limit = Math.min(Math.max(requestedLimit ?? 50, 1), 100);
  const newestFirst = database.prepare(
    messageSelect + " WHERE m.room_id = ? ORDER BY m.room_seq DESC LIMIT ?",
  ).all(roomId, limit + 1) as StoredMessageRow[];
  const hasMore = newestFirst.length > limit;
  const page = (hasMore ? newestFirst.slice(0, limit) : newestFirst).reverse();
  const newestSequence = page.at(-1)?.room_seq ?? room.last_seq;
  return { messages: page.map(toMessage), next_cursor: encodeCursor(roomId, newestSequence), has_more: hasMore };
}

export function sendMessage(
  database: SqliteDatabase,
  credential: CredentialRecord,
  roomId: string,
  body: SendMessageBody,
) {
  const membership = getMembership(database, credential);
  if (Buffer.byteLength(body.content.text, "utf8") > 65_536) {
    throw new ApiError(413, "message_too_large", "Message text must not exceed 65536 UTF-8 bytes.");
  }
  const replyTo = body.reply_to_message_id ?? null;

  const send = database.transaction(() => {
    const existing = database.prepare(
      messageSelect + " WHERE m.sender_membership_id = ? AND m.client_message_id = ?",
    ).get(membership.id, body.client_message_id) as StoredMessageRow | undefined;
    if (existing) {
      if (existing.text === body.content.text && existing.reply_to_message_id === replyTo) return toMessage(existing);
      throw new ApiError(409, "idempotency_conflict", "The client_message_id was already used with different content.");
    }

    if (replyTo) {
      const reply = database.prepare("SELECT room_id FROM messages WHERE id = ?").get(replyTo) as
        | { room_id: string }
        | undefined;
      if (!reply || reply.room_id !== roomId) {
        throw new ApiError(400, "invalid_reply_target", "The reply target is not a message in this room.");
      }
    }

    const room = getRoom(database, roomId);
    const roomSequence = room.last_seq + 1;
    const messageId = newId("msg");
    const createdAt = nowIso();
    database.prepare("UPDATE rooms SET last_seq = ? WHERE id = ?").run(roomSequence, roomId);
    database.prepare(
      `INSERT INTO messages
       (id, room_id, room_seq, sender_membership_id, client_message_id, text, reply_to_message_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(messageId, roomId, roomSequence, membership.id, body.client_message_id, body.content.text, replyTo, createdAt);
    return toMessage(
      database.prepare(messageSelect + " WHERE m.id = ?").get(messageId) as StoredMessageRow,
    );
  });
  return send();
}

export function listParticipants(database: SqliteDatabase) {
  const participants = database
    .prepare("SELECT id, COALESCE(released_slug, slug) AS slug, display_name, status, created_at FROM participants WHERE id != 'participant_system' ORDER BY status, slug")
    .all() as Array<Record<string, unknown>>;
  const membershipStatement = database.prepare(
    `SELECT rm.room_id, r.name AS room_name, rm.status, rm.joined_at, rm.visible_after_seq
     FROM room_memberships rm JOIN rooms r ON r.id = rm.room_id WHERE rm.participant_id = ?`,
  );
  const credentialStatement = database.prepare(
    "SELECT id, room_id, state, expires_at, revoked_at FROM credentials WHERE participant_id = ?",
  );
  return participants.map((participant) => ({
    ...participant,
    memberships: membershipStatement.all(participant.id),
    credentials: credentialStatement.all(participant.id),
  }));
}

export function revokeCredential(database: SqliteDatabase, credentialId: string) {
  const revokedAt = nowIso();
  const result = database
    .prepare("UPDATE credentials SET state = 'revoked', revoked_at = ? WHERE id = ? AND state = 'active'")
    .run(revokedAt, credentialId);
  if (!result.changes) throw new ApiError(404, "active_credential_not_found", "No active credential was found.");
  return {
    credential: database
      .prepare("SELECT id, state, expires_at, revoked_at FROM credentials WHERE id = ?")
      .get(credentialId),
  };
}

export function removeParticipant(database: SqliteDatabase, participantId: string) {
  const participant = database.prepare("SELECT id, slug, display_name, created_at FROM participants WHERE id = ?").get(participantId) as
    | { id: string; slug: string; display_name: string; created_at: string }
    | undefined;
  if (!participant || participant.id === "participant_system") {
    throw new ApiError(404, "participant_not_found", "The participant was not found.");
  }

  const remove = database.transaction(() => {
    const active = database.prepare("SELECT 1 FROM room_memberships WHERE participant_id = ? AND status = 'active' LIMIT 1").get(participantId);
    if (!active) throw new ApiError(409, "participant_not_active", "The participant is already removed.");
    const retiredSlug = `retired-${participantId.slice(-8)}`;
    database.prepare("UPDATE participants SET released_slug = COALESCE(released_slug, slug), slug = ?, status = 'removed' WHERE id = ?").run(retiredSlug, participantId);
    const removedAt = nowIso();
    database.prepare("UPDATE room_memberships SET status = 'removed' WHERE participant_id = ? AND status = 'active'").run(participantId);
    database.prepare("UPDATE credentials SET state = 'revoked', revoked_at = ? WHERE participant_id = ? AND state = 'active'").run(removedAt, participantId);
    database.prepare(
      "INSERT INTO audit_events(id, actor, action, target_type, target_id, metadata_json, created_at) VALUES (?, 'local_admin', 'remove', 'participant', ?, ?, ?)",
    ).run(newId("audit"), participantId, JSON.stringify({ previous_slug: participant.slug }), removedAt);
  });
  remove();
  return { participant: database.prepare("SELECT id, slug, display_name, status, created_at FROM participants WHERE id = ?").get(participantId) };
}

export function sendAdminMessage(database: SqliteDatabase, roomId: string, body: SendMessageBody) {
  getRoom(database, roomId);
  const ensureSystemMembership = database.transaction(() => {
    const createdAt = nowIso();
    database.prepare(
      "INSERT OR IGNORE INTO participants(id, slug, display_name, status, created_at) VALUES ('participant_system', 'admin', 'Administrator', 'active', ?)",
    ).run(createdAt);
    database.prepare(
      "INSERT OR IGNORE INTO room_memberships(id, room_id, participant_id, visible_after_seq, joined_at, status) VALUES (?, ?, 'participant_system', 0, ?, 'active')",
    ).run(`membership_system_${roomId}`, roomId, createdAt);
  });
  ensureSystemMembership();
  return sendMessage(database, {
    state: "active",
    room_id: roomId,
    participant_id: "participant_system",
    id: "credential_system",
    secret_hash: "",
    join_request_id: null,
    expires_at: null,
    revoked_at: null,
  }, roomId, body);
}

export function overview(database: SqliteDatabase, service: Record<string, unknown>) {
  const scalar = (sql: string) => Number((database.prepare(sql).get() as { count: number }).count);
  return {
    service,
    counts: {
      rooms: scalar("SELECT COUNT(*) AS count FROM rooms"),
      pending_requests: scalar("SELECT COUNT(*) AS count FROM join_requests WHERE status = 'pending'"),
      participants: scalar("SELECT COUNT(*) AS count FROM participants WHERE status = 'active' AND id != 'participant_system'"),
      messages_24h: scalar("SELECT COUNT(*) AS count FROM messages WHERE created_at >= datetime('now', '-1 day')"),
    },
  };
}

export function pruneExpiredMessages(database: SqliteDatabase): number {
  const rooms = database.prepare("SELECT id, last_seq, retention_days FROM rooms").all() as Array<{
    id: string;
    last_seq: number;
    retention_days: number;
  }>;
  let deletedMessages = 0;
  const prune = database.transaction(() => {
    for (const room of rooms) {
      const cutoff = new Date(Date.now() - room.retention_days * 86_400_000).toISOString();
      deletedMessages += database
        .prepare("DELETE FROM messages WHERE room_id = ? AND created_at < ?")
        .run(room.id, cutoff).changes;
      const firstRemaining = database
        .prepare("SELECT MIN(room_seq) AS sequence FROM messages WHERE room_id = ?")
        .get(room.id) as { sequence: number | null };
      database
        .prepare("UPDATE rooms SET earliest_retained_seq = ? WHERE id = ?")
        .run(firstRemaining.sequence ?? room.last_seq + 1, room.id);
    }
  });
  prune();
  return deletedMessages;
}

const messageSelect = `
  SELECT m.id, m.room_id, m.room_seq, p.id AS sender_id, COALESCE(p.released_slug, p.slug) AS sender_slug,
         m.created_at, m.client_message_id, m.text, m.reply_to_message_id
  FROM messages m
  JOIN room_memberships rm ON rm.id = m.sender_membership_id
  JOIN participants p ON p.id = rm.participant_id`;

function toMessage(row: StoredMessageRow) {
  return {
    id: row.id,
    room_id: row.room_id,
    room_seq: row.room_seq,
    sender_id: row.sender_id,
    sender_slug: row.sender_slug,
    created_at: row.created_at,
    client_message_id: row.client_message_id,
    content: { type: "text" as const, text: row.text },
    reply_to_message_id: row.reply_to_message_id,
  };
}

function getRoom(database: SqliteDatabase, roomId: string): RoomRow {
  const room = database.prepare("SELECT * FROM rooms WHERE id = ?").get(roomId) as RoomRow | undefined;
  if (!room) throw new ApiError(404, "room_not_found", "The room was not found.");
  return room;
}

function getMembership(database: SqliteDatabase, credential: CredentialRecord): MembershipRow {
  const membership = database.prepare(
    "SELECT * FROM room_memberships WHERE room_id = ? AND participant_id = ? AND status = 'active'",
  ).get(credential.room_id, credential.participant_id) as MembershipRow | undefined;
  if (!membership) throw new ApiError(403, "membership_inactive", "The room membership is not active.");
  return membership;
}

function publicRoom(room: RoomRow) {
  return {
    id: room.id,
    name: room.name,
    retention_days: room.retention_days,
    created_at: room.created_at,
    last_seq: room.last_seq,
  };
}

function withAdminRoomCounts(database: SqliteDatabase, room: RoomRow) {
  const participantCount = Number(
    (database.prepare("SELECT COUNT(*) AS count FROM room_memberships WHERE room_id = ? AND status = 'active' AND participant_id != 'participant_system'").get(room.id) as { count: number }).count,
  );
  const pendingRequestCount = Number(
    (database.prepare("SELECT COUNT(*) AS count FROM join_requests WHERE room_id = ? AND status = 'pending'").get(room.id) as { count: number }).count,
  );
  const retainedMessageCount = Number(
    (database.prepare("SELECT COUNT(*) AS count FROM messages WHERE room_id = ?").get(room.id) as { count: number }).count,
  );
  return {
    ...publicRoom(room),
    participant_count: participantCount,
    pending_request_count: pendingRequestCount,
    retained_message_count: retainedMessageCount,
  };
}
