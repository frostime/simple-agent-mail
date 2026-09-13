import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAdminApp } from "../../src/server/admin-app.js";
import { createAgentApp } from "../../src/server/agent-app.js";
import { pruneExpiredMessages } from "../../src/server/rooms-messages/rooms-messages.js";
import { createJoinRequest, waitForJoinRequest } from "../../src/server/join-requests/join-requests.js";
import { openDatabase, type SqliteDatabase } from "../../src/server/storage/sqlite/database.js";

const adminHeaders = { host: "127.0.0.1:8788" };

describe("Agent Room lifecycle", () => {
  let database: SqliteDatabase;
  let admin: Awaited<ReturnType<typeof createAdminApp>>;
  let agent: Awaited<ReturnType<typeof createAgentApp>>;

  beforeEach(async () => {
    database = openDatabase(":memory:", path.resolve("migrations"));
    agent = await createAgentApp({ database, publicBaseUrl: "http://127.0.0.1:8787" });
    admin = await createAdminApp({
      database,
      serviceInfo: {
        protocol_version: "1.0",
        agent_base_url: "http://127.0.0.1:8787",
        agent_bind: "127.0.0.1:8787",
        admin_bind: "127.0.0.1:8788",
        transport_security: "none",
        insecure_lan_http: false,
      },
    });
  });

  afterEach(async () => {
    await Promise.all([agent.close(), admin.close()]);
    database.close();
  });

  it("rejects Admin API requests addressed through a non-loopback host", async () => {
    const response = await admin.inject({ method: "GET", url: "/admin/api/v1/overview", headers: { host: "room.example" } });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("admin_host_forbidden");
  });

  it("keeps a pending credential powerless, then activates and revokes it", async () => {
    const room = await createRoom(admin, "Review room");
    const joinCode = await createJoinCode(admin, room.id);
    const application = await startJoinRequest(agent, database, joinCode.secret, "review-agent");
    const approval = await admin.inject({
      method: "POST",
      url: `/admin/api/v1/join-requests/${application.request_id}/approve`,
      headers: adminHeaders,
      payload: { slug: "review-agent", history_access: "all_retained" },
    });
    expect(approval.statusCode, approval.body).toBe(200);
    expect(approval.json().credential.state).toBe("active");
    const approved = await application.response;
    expect(approved.statusCode).toBe(200);
    const authorization = { authorization: `Bearer ${approved.json().credential}` };
    const status = await agent.inject({
      method: "GET",
      url: `/api/v1/join-requests/${application.request_id}`,
      headers: authorization,
    });
    expect(status.json()).toMatchObject({ status: "approved", participant: { slug: "review-agent" } });

    const roomAccess = await agent.inject({ method: "GET", url: "/api/v1/rooms", headers: authorization });
    expect(roomAccess.statusCode).toBe(200);
    expect(roomAccess.json().rooms).toHaveLength(1);

    const credentialId = approval.json().credential.id as string;
    const revoked = await admin.inject({
      method: "POST",
      url: `/admin/api/v1/credentials/${credentialId}/revoke`,
      headers: adminHeaders,
    });
    expect(revoked.json().credential.state).toBe("revoked");
    expect((await agent.inject({ method: "GET", url: "/api/v1/rooms", headers: authorization })).statusCode).toBe(401);
  });

  it("rejects expired join codes and reports them as expired to the Admin UI", async () => {
    const room = await createRoom(admin, "Expiring access");
    const code = await createJoinCode(admin, room.id);
    const codeId = code.secret.slice(0, code.secret.indexOf("."));
    database.prepare("UPDATE join_codes SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(codeId);

    const application = await agent.inject({
      method: "POST",
      url: "/api/v1/join-requests",
      payload: { join_code: code.secret, requested_name: "late agent" },
    });
    expect(application.statusCode).toBe(401);
    expect(application.json().error.code).toBe("invalid_join_code");

    const detail = await admin.inject({
      method: "GET",
      url: `/admin/api/v1/rooms/${room.id}`,
      headers: adminHeaders,
    });
    expect(detail.json().join_codes).toContainEqual(expect.objectContaining({ id: codeId, state: "expired" }));
  });

  it("rolls back an approval when its service-wide slug conflicts", async () => {
    const room = await createRoom(admin, "Slug room");
    await approveInRoom(admin, agent, database, room.id, "shared-slug", "all_retained");
    const code = await createJoinCode(admin, room.id);
    const application = await startJoinRequest(agent, database, code.secret, "second agent");

    const conflict = await admin.inject({
      method: "POST",
      url: `/admin/api/v1/join-requests/${application.request_id}/approve`,
      headers: adminHeaders,
      payload: { slug: "shared-slug", history_access: "all_retained" },
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe("slug_conflict");

    const rejection = await admin.inject({
      method: "POST",
      url: `/admin/api/v1/join-requests/${application.request_id}/reject`,
      headers: adminHeaders,
    });
    expect(rejection.statusCode).toBe(200);
    const rejected = await application.response;
    expect(rejected.json().status).toBe("rejected");
  });

  it("expires a synchronous join request and keeps its credential unusable", async () => {
    const room = await createRoom(admin, "Timeout room");
    const joinCode = await createJoinCode(admin, room.id);
    const pending = createJoinRequest(database, { join_code: joinCode.secret, requested_name: "slow-agent" });
    const result = await waitForJoinRequest(database, pending.request_id, pending.credential, 5);
    expect(result.status).toBe("timeout");
    expect(database.prepare("SELECT status FROM join_requests WHERE id = ?").get(pending.request_id)).toEqual({ status: "expired" });
    expect(database.prepare("SELECT state FROM credentials WHERE join_request_id = ?").get(pending.request_id)).toEqual({ state: "expired" });
    const approval = await admin.inject({ method: "POST", url: `/admin/api/v1/join-requests/${pending.request_id}/approve`, headers: adminHeaders, payload: { slug: "slow-agent", history_access: "from_approval" } });
    expect(approval.statusCode).toBe(409);
  });

  it("removes a participant, preserves history, and permits slug reuse", async () => {
    const room = await createRoom(admin, "Removal room");
    const first = await approveInRoom(admin, agent, database, room.id, "reusable-agent", "all_retained");
    const sent = await agent.inject({ method: "POST", url: `/api/v1/rooms/${room.id}/messages`, headers: first.authorization, payload: { client_message_id: "before-remove", content: { type: "text", text: "history stays" } } });
    const removed = await admin.inject({ method: "POST", url: `/admin/api/v1/participants/${first.participantId}/remove`, headers: adminHeaders });
    expect(removed.statusCode).toBe(200);
    expect(removed.json().participant.status).toBe("removed");
    expect((await agent.inject({ method: "GET", url: `/api/v1/rooms/${room.id}`, headers: first.authorization })).statusCode).toBe(401);
    const second = await approveInRoom(admin, agent, database, room.id, "reusable-agent", "all_retained");
    const history = await agent.inject({ method: "GET", url: `/api/v1/rooms/${room.id}/messages`, headers: second.authorization });
    expect(history.statusCode).toBe(200);
    expect(history.json().messages[0]).toMatchObject({ id: sent.json().id, sender_slug: "reusable-agent" });
    expect(second.participantId).not.toBe(first.participantId);
  });

  it("allows the admin to send a room message", async () => {
    const room = await createRoom(admin, "Admin messages");
    const member = await approveInRoom(admin, agent, database, room.id, "reader", "all_retained");
    const sent = await admin.inject({ method: "POST", url: `/admin/api/v1/rooms/${room.id}/messages`, headers: adminHeaders, payload: { client_message_id: "admin-1", content: { type: "text", text: "message from the user" } } });
    expect(sent.statusCode).toBe(201);
    expect(sent.json()).toMatchObject({ room_seq: 1, sender_slug: "admin", content: { text: "message from the user" } });
    const read = await agent.inject({ method: "GET", url: `/api/v1/rooms/${room.id}/messages`, headers: member.authorization });
    expect(read.json().messages[0]).toMatchObject({ sender_slug: "admin", content: { text: "message from the user" } });
  });

  it("deduplicates retries and rejects reuse of an idempotency key with different content", async () => {
    const { roomId, authorization } = await approvedParticipant(admin, agent, database, "sender");
    const payload = {
      client_message_id: "client-message-1",
      content: { type: "text", text: "hello" },
    };

    const first = await agent.inject({
      method: "POST",
      url: `/api/v1/rooms/${roomId}/messages`,
      headers: authorization,
      payload,
    });
    const retry = await agent.inject({
      method: "POST",
      url: `/api/v1/rooms/${roomId}/messages`,
      headers: authorization,
      payload,
    });
    expect(first.statusCode).toBe(201);
    expect(retry.statusCode).toBe(201);
    expect(retry.json().id).toBe(first.json().id);

    const conflict = await agent.inject({
      method: "POST",
      url: `/api/v1/rooms/${roomId}/messages`,
      headers: authorization,
      payload: { ...payload, content: { type: "text", text: "different" } },
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe("idempotency_conflict");
  });

  it("returns the latest Admin message window in ascending display order", async () => {
    const { roomId, authorization } = await approvedParticipant(admin, agent, database, "tail-agent");
    for (const [index, text] of ["first", "second", "third"].entries()) {
      const response = await agent.inject({
        method: "POST",
        url: `/api/v1/rooms/${roomId}/messages`,
        headers: authorization,
        payload: { client_message_id: `tail-${index}`, content: { type: "text", text } },
      });
      expect(response.statusCode).toBe(201);
    }

    const tail = await admin.inject({
      method: "GET",
      url: `/admin/api/v1/rooms/${roomId}/messages?tail=true&limit=2`,
      headers: adminHeaders,
    });
    expect(tail.statusCode).toBe(200);
    expect(tail.json().messages.map((message: { room_seq: number }) => message.room_seq)).toEqual([2, 3]);
    expect(tail.json().has_more).toBe(true);

    const afterTail = await admin.inject({
      method: "GET",
      url: `/admin/api/v1/rooms/${roomId}/messages?after=${encodeURIComponent(tail.json().next_cursor)}`,
      headers: adminHeaders,
    });
    expect(afterTail.json().messages).toEqual([]);
  });

  it("enforces approval-time history visibility", async () => {
    const room = await createRoom(admin, "History room");
    const first = await approveInRoom(admin, agent, database, room.id, "first", "all_retained");
    await agent.inject({
      method: "POST",
      url: `/api/v1/rooms/${room.id}/messages`,
      headers: first.authorization,
      payload: { client_message_id: "old", content: { type: "text", text: "before approval" } },
    });

    const second = await approveInRoom(admin, agent, database, room.id, "second", "from_approval");
    const initialRead = await agent.inject({
      method: "GET",
      url: `/api/v1/rooms/${room.id}/messages`,
      headers: second.authorization,
    });
    expect(initialRead.json().messages).toEqual([]);

    await agent.inject({
      method: "POST",
      url: `/api/v1/rooms/${room.id}/messages`,
      headers: first.authorization,
      payload: { client_message_id: "new", content: { type: "text", text: "after approval" } },
    });
    const laterRead = await agent.inject({
      method: "GET",
      url: `/api/v1/rooms/${room.id}/messages`,
      headers: second.authorization,
    });
    expect(laterRead.json().messages.map((message: { content: { text: string } }) => message.content.text)).toEqual([
      "after approval",
    ]);
  });

  it("reports an explicit history gap when retention invalidates a cursor", async () => {
    const { roomId, authorization } = await approvedParticipant(admin, agent, database, "retention-agent", 1);
    const sent = await agent.inject({
      method: "POST",
      url: `/api/v1/rooms/${roomId}/messages`,
      headers: authorization,
      payload: { client_message_id: "expired", content: { type: "text", text: "old" } },
    });
    expect(sent.statusCode).toBe(201);
    const expiredMessageId = sent.json().id as string;
    const reply = await agent.inject({
      method: "POST",
      url: `/api/v1/rooms/${roomId}/messages`,
      headers: authorization,
      payload: {
        client_message_id: "reply",
        content: { type: "text", text: "newer reply" },
        reply_to_message_id: expiredMessageId,
      },
    });
    expect(reply.statusCode).toBe(201);

    database.prepare("UPDATE messages SET created_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(expiredMessageId);
    expect(pruneExpiredMessages(database)).toBe(1);
    expect(
      database.prepare("SELECT reply_to_message_id FROM messages WHERE id = ?").get(reply.json().id),
    ).toEqual({ reply_to_message_id: expiredMessageId });
    const rooms = await admin.inject({ method: "GET", url: "/admin/api/v1/rooms", headers: adminHeaders });
    expect(rooms.json().items).toContainEqual(
      expect.objectContaining({ id: roomId, last_seq: 2, retained_message_count: 1 }),
    );
    const zeroCursor = Buffer.from(JSON.stringify([roomId, 0]), "utf8").toString("base64url");
    const gap = await agent.inject({
      method: "GET",
      url: `/api/v1/rooms/${roomId}/messages?after=c1.${zeroCursor}`,
      headers: authorization,
    });
    expect(gap.statusCode).toBe(410);
    expect(gap.json().error).toMatchObject({ code: "cursor_expired", history_gap: true });
  });
});

async function createRoom(admin: Awaited<ReturnType<typeof createAdminApp>>, name: string, retentionDays = 30) {
  const response = await admin.inject({
    method: "POST",
    url: "/admin/api/v1/rooms",
    headers: adminHeaders,
    payload: { name, retention_days: retentionDays },
  });
  expect(response.statusCode).toBe(201);
  return response.json().room as { id: string; name: string };
}

async function createJoinCode(admin: Awaited<ReturnType<typeof createAdminApp>>, roomId: string) {
  const response = await admin.inject({
    method: "POST",
    url: `/admin/api/v1/rooms/${roomId}/join-codes`,
    headers: adminHeaders,
    payload: {},
  });
  expect(response.statusCode).toBe(201);
  return response.json() as { secret: string };
}

async function startJoinRequest(
  agent: Awaited<ReturnType<typeof createAgentApp>>,
  database: SqliteDatabase,
  joinCode: string,
  requestedName: string,
) {
  const response = agent.inject({
    method: "POST",
    url: "/api/v1/join-requests",
    payload: { join_code: joinCode, requested_name: requestedName },
  });
  let requestId: string | undefined;
  for (let attempt = 0; attempt < 100 && !requestId; attempt += 1) {
    requestId = (database.prepare("SELECT id FROM join_requests WHERE requested_name = ? AND status = 'pending' ORDER BY requested_at DESC, rowid DESC LIMIT 1").get(requestedName) as { id: string } | undefined)?.id;
    if (!requestId) await new Promise((resolve) => setTimeout(resolve, 1));
  }
  if (!requestId) throw new Error(`Join request was not created for ${requestedName}`);
  return { request_id: requestId, response };
}

async function approveInRoom(
  admin: Awaited<ReturnType<typeof createAdminApp>>,
  agent: Awaited<ReturnType<typeof createAgentApp>>,
  database: SqliteDatabase,
  roomId: string,
  slug: string,
  historyAccess: "all_retained" | "from_approval",
) {
  const joinCode = await createJoinCode(admin, roomId);
  const application = await startJoinRequest(agent, database, joinCode.secret, slug);
  const approval = await admin.inject({
    method: "POST",
    url: `/admin/api/v1/join-requests/${application.request_id}/approve`,
    headers: adminHeaders,
    payload: { slug, history_access: historyAccess },
  });
  expect(approval.statusCode, approval.body).toBe(200);
  const approved = await application.response;
  expect(approved.statusCode).toBe(200);
  return { authorization: { authorization: `Bearer ${approved.json().credential}` }, participantId: approval.json().participant.id as string };
}

async function approvedParticipant(
  admin: Awaited<ReturnType<typeof createAdminApp>>,
  agent: Awaited<ReturnType<typeof createAgentApp>>,
  database: SqliteDatabase,
  slug: string,
  retentionDays = 30,
) {
  const room = await createRoom(admin, `${slug} room`, retentionDays);
  return { roomId: room.id, ...(await approveInRoom(admin, agent, database, room.id, slug, "all_retained")) };
}
