import type { ApproveJoinRequestBody, CreateJoinRequestBody } from "../../contracts/index.js";
import { ApiError, createSecret, futureIso, newId, nowIso, parseAndVerifySecret, secretLookupId } from "../core.js";
import { authenticateCredential } from "../credentials/credentials.js";
import type { SqliteDatabase } from "../storage/sqlite/database.js";

interface JoinCodeRow {
  id: string;
  room_id: string;
  code_hash: string;
  state: string;
  expires_at: string;
}

interface JoinRequestRow {
  id: string;
  room_id: string;
  room_name: string;
  requested_name: string;
  status: "pending" | "approved" | "rejected" | "expired";
  requested_at: string;
  expires_at: string;
  decided_at: string | null;
  participant_id: string | null;
  history_access: "all_retained" | "from_approval" | null;
}

const joinRequestWaiters = new Map<string, Set<() => void>>();

export async function waitForJoinRequest(
  database: SqliteDatabase,
  requestId: string,
  wireCredential: string,
  waitMs = 120_000,
) {
  const credential = authenticateCredential(database, wireCredential);
  if (credential.join_request_id !== requestId) {
    throw new ApiError(403, "request_scope_mismatch", "The credential does not grant access to this request.");
  }

  return new Promise<ReturnType<typeof joinRequestResult>>((resolve) => {
    let settled = false;
    let timer: NodeJS.Timeout;
    const wake = () => finish();
    const finish = (forcedStatus?: "timeout") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const waiters = joinRequestWaiters.get(requestId);
      waiters?.delete(wake);
      if (waiters?.size === 0) joinRequestWaiters.delete(requestId);
      resolve(joinRequestResult(database, requestId, wireCredential, forcedStatus));
    };
    timer = setTimeout(() => {
      const expired = expireWaitingRequest(database, requestId);
      finish(expired ? "timeout" : undefined);
    }, waitMs);
    const waiters = joinRequestWaiters.get(requestId) ?? new Set<() => void>();
    waiters.add(wake);
    joinRequestWaiters.set(requestId, waiters);

    if (getJoinRequest(database, requestId).status !== "pending") finish();
  });
}

export function createJoinRequest(database: SqliteDatabase, body: CreateJoinRequestBody) {
  refreshExpiredJoinState(database);
  const requestedName = body.requested_name.trim();
  if (!requestedName) throw new ApiError(400, "invalid_requested_name", "The requested name must not be blank.");

  const codeId = secretLookupId(body.join_code, "join");
  const joinCode = codeId
    ? (database.prepare("SELECT * FROM join_codes WHERE id = ?").get(codeId) as JoinCodeRow | undefined)
    : undefined;
  if (
    !joinCode ||
    joinCode.state !== "active" ||
    joinCode.expires_at <= nowIso() ||
    !parseAndVerifySecret(body.join_code, "join", joinCode.code_hash)
  ) {
    throw new ApiError(401, "invalid_join_code", "The join code is invalid, expired, or revoked.");
  }

  const requestId = newId("req");
  const credential = createSecret("cred");
  const requestedAt = nowIso();
  const expiresAt = new Date(Date.now() + 120_000).toISOString();
  const insert = database.transaction(() => {
    database.prepare(
      `INSERT INTO join_requests
       (id, room_id, requested_name, status, requested_at, expires_at)
       VALUES (?, ?, ?, 'pending', ?, ?)`,
    ).run(requestId, joinCode.room_id, requestedName, requestedAt, expiresAt);
    database.prepare(
      `INSERT INTO credentials
       (id, secret_hash, state, room_id, join_request_id, expires_at, created_at)
       VALUES (?, ?, 'pending_request', ?, ?, ?, ?)`,
    ).run(credential.id, credential.hash, joinCode.room_id, requestId, expiresAt, requestedAt);
  });
  insert();

  return { request_id: requestId, credential: credential.wire, status: "pending" as const, expires_at: expiresAt };
}

export function getJoinRequestStatus(database: SqliteDatabase, requestId: string, wireCredential: string) {
  const credential = authenticateCredential(database, wireCredential);
  if (credential.join_request_id !== requestId) {
    throw new ApiError(403, "request_scope_mismatch", "The credential does not grant access to this request.");
  }
  expirePendingRequest(database, requestId);
  const request = getJoinRequest(database, requestId);
  const participant = request.participant_id
    ? database.prepare("SELECT id, slug, display_name, created_at FROM participants WHERE id = ?").get(request.participant_id)
    : null;
  return { ...request, participant };
}

export function listJoinRequests(database: SqliteDatabase) {
  refreshExpiredJoinState(database);
  return database.prepare(joinRequestSelect + " ORDER BY jr.requested_at DESC").all() as JoinRequestRow[];
}

export function refreshExpiredJoinState(database: SqliteDatabase): void {
  const timestamp = nowIso();
  const refresh = database.transaction(() => {
    database
      .prepare("UPDATE join_codes SET state = 'expired' WHERE state = 'active' AND expires_at <= ?")
      .run(timestamp);
    database
      .prepare("UPDATE join_requests SET status = 'expired', decided_at = ? WHERE status = 'pending' AND expires_at <= ?")
      .run(timestamp, timestamp);
    database
      .prepare("UPDATE credentials SET state = 'expired' WHERE state = 'pending_request' AND expires_at <= ?")
      .run(timestamp);
  });
  refresh();
}

export function approveJoinRequest(database: SqliteDatabase, requestId: string, body: ApproveJoinRequestBody) {
  expirePendingRequest(database, requestId);
  const approve = database.transaction(() => {
    const request = getJoinRequest(database, requestId);
    if (request.status !== "pending") {
      throw new ApiError(409, "request_not_pending", "Only a pending, unexpired request can be approved.");
    }

    const room = database.prepare("SELECT last_seq FROM rooms WHERE id = ?").get(request.room_id) as
      | { last_seq: number }
      | undefined;
    if (!room) throw new ApiError(404, "room_not_found", "The room no longer exists.");

    if (body.slug === "admin") {
      throw new ApiError(409, "slug_reserved", "The admin slug is reserved for user messages.");
    }
    const participantId = newId("participant");
    const membershipId = newId("membership");
    const decidedAt = nowIso();
    const displayName = body.display_name?.trim() || request.requested_name;
    if (!displayName) throw new ApiError(400, "invalid_display_name", "The display name must not be blank.");
    const visibleAfterSeq = body.history_access === "from_approval" ? room.last_seq : 0;

    try {
      database
        .prepare("INSERT INTO participants(id, slug, display_name, created_at) VALUES (?, ?, ?, ?)")
        .run(participantId, body.slug, displayName, decidedAt);
    } catch (error) {
      if (String(error).includes("UNIQUE constraint failed: participants.slug")) {
        throw new ApiError(409, "slug_conflict", "That participant slug is already in use.");
      }
      throw error;
    }

    database.prepare(
      `INSERT INTO room_memberships
       (id, room_id, participant_id, visible_after_seq, joined_at, status)
       VALUES (?, ?, ?, ?, ?, 'active')`,
    ).run(membershipId, request.room_id, participantId, visibleAfterSeq, decidedAt);
    database.prepare(
      `UPDATE credentials SET state = 'active', participant_id = ?, expires_at = NULL
       WHERE join_request_id = ? AND state = 'pending_request'`,
    ).run(participantId, requestId);
    database.prepare(
      `UPDATE join_requests
       SET status = 'approved', decided_at = ?, participant_id = ?, history_access = ?
       WHERE id = ?`,
    ).run(decidedAt, participantId, body.history_access, requestId);
    recordAudit(database, "approve", "join_request", requestId, { participant_id: participantId });
  });

  approve();
  notifyJoinRequestWaiters(requestId);
  const request = getJoinRequest(database, requestId);
  const participant = database
    .prepare("SELECT id, slug, display_name, created_at FROM participants WHERE id = ?")
    .get(request.participant_id) as Record<string, unknown>;
  const credential = database
    .prepare("SELECT id, state, expires_at, revoked_at FROM credentials WHERE join_request_id = ?")
    .get(requestId);
  return { request, participant, credential };
}

export function rejectJoinRequest(database: SqliteDatabase, requestId: string) {
  expirePendingRequest(database, requestId);
  const reject = database.transaction(() => {
    const request = getJoinRequest(database, requestId);
    if (request.status !== "pending") {
      throw new ApiError(409, "request_not_pending", "Only a pending request can be rejected.");
    }
    const decidedAt = nowIso();
    database.prepare("UPDATE join_requests SET status = 'rejected', decided_at = ? WHERE id = ?").run(decidedAt, requestId);
    database.prepare("UPDATE credentials SET state = 'expired', expires_at = ? WHERE join_request_id = ?").run(
      decidedAt,
      requestId,
    );
    recordAudit(database, "reject", "join_request", requestId);
  });
  reject();
  notifyJoinRequestWaiters(requestId);
  return { request: getJoinRequest(database, requestId) };
}

export function createJoinCode(database: SqliteDatabase, roomId: string, expiresInHours = 24) {
  ensureRoom(database, roomId);
  const code = createSecret("join");
  const createdAt = nowIso();
  const expiresAt = futureIso(expiresInHours);
  database.prepare(
    `INSERT INTO join_codes(id, room_id, code_hash, state, expires_at, created_at)
     VALUES (?, ?, ?, 'active', ?, ?)`,
  ).run(code.id, roomId, code.hash, expiresAt, createdAt);
  recordAudit(database, "create", "join_code", code.id, { room_id: roomId });
  return {
    join_code: { id: code.id, room_id: roomId, state: "active", expires_at: expiresAt, created_at: createdAt },
    secret: code.wire,
  };
}

export function revokeJoinCode(database: SqliteDatabase, codeId: string) {
  const revokedAt = nowIso();
  const result = database
    .prepare("UPDATE join_codes SET state = 'revoked', revoked_at = ? WHERE id = ? AND state = 'active'")
    .run(revokedAt, codeId);
  if (!result.changes) throw new ApiError(404, "active_join_code_not_found", "No active join code was found.");
  recordAudit(database, "revoke", "join_code", codeId);
  return {
    join_code: database
      .prepare("SELECT id, room_id, state, expires_at, created_at FROM join_codes WHERE id = ?")
      .get(codeId),
  };
}

function joinRequestResult(
  database: SqliteDatabase,
  requestId: string,
  wireCredential: string,
  forcedStatus?: "timeout",
) {
  const request = getJoinRequest(database, requestId);
  const participant = request.participant_id
    ? database.prepare("SELECT id, slug, display_name, created_at FROM participants WHERE id = ?").get(request.participant_id)
    : null;
  return {
    request_id: requestId,
    credential: wireCredential,
    status: forcedStatus ?? (request.status === "approved" ? "approved" : request.status === "rejected" ? "rejected" : "timeout"),
    expires_at: request.expires_at,
    participant,
  };
}

function notifyJoinRequestWaiters(requestId: string): void {
  for (const wake of joinRequestWaiters.get(requestId) ?? []) wake();
}

const joinRequestSelect = `
  SELECT jr.id, jr.room_id, r.name AS room_name, jr.requested_name, jr.status,
         jr.requested_at, jr.expires_at, jr.decided_at, jr.participant_id, jr.history_access
  FROM join_requests jr JOIN rooms r ON r.id = jr.room_id`;

function getJoinRequest(database: SqliteDatabase, requestId: string): JoinRequestRow {
  const request = database.prepare(joinRequestSelect + " WHERE jr.id = ?").get(requestId) as JoinRequestRow | undefined;
  if (!request) throw new ApiError(404, "join_request_not_found", "The join request was not found.");
  return request;
}

function expireWaitingRequest(database: SqliteDatabase, requestId: string): boolean {
  const expire = database.transaction(() => {
    const timestamp = nowIso();
    const result = database.prepare("UPDATE join_requests SET status = 'expired', decided_at = ? WHERE id = ? AND status = 'pending'").run(timestamp, requestId);
    if (result.changes) {
      database.prepare("UPDATE credentials SET state = 'expired', expires_at = ? WHERE join_request_id = ? AND state = 'pending_request'").run(timestamp, requestId);
    }
    return result.changes > 0;
  });
  return expire();
}

function expirePendingRequest(database: SqliteDatabase, requestId: string): void {
  const timestamp = nowIso();
  database
    .prepare("UPDATE join_requests SET status = 'expired', decided_at = ? WHERE id = ? AND status = 'pending' AND expires_at <= ?")
    .run(timestamp, requestId, timestamp);
  database
    .prepare("UPDATE credentials SET state = 'expired' WHERE join_request_id = ? AND state = 'pending_request' AND expires_at <= ?")
    .run(requestId, timestamp);
}

function ensureRoom(database: SqliteDatabase, roomId: string): void {
  if (!database.prepare("SELECT 1 FROM rooms WHERE id = ?").get(roomId)) {
    throw new ApiError(404, "room_not_found", "The room was not found.");
  }
}

function recordAudit(
  database: SqliteDatabase,
  action: string,
  targetType: string,
  targetId: string,
  metadata: Record<string, unknown> = {},
): void {
  database
    .prepare("INSERT INTO audit_events(id, actor, action, target_type, target_id, metadata_json, created_at) VALUES (?, 'local_admin', ?, ?, ?, ?, ?)")
    .run(newId("audit"), action, targetType, targetId, JSON.stringify(metadata), nowIso());
}
