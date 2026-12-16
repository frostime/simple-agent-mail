import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Mail, Mailbox, MailPage, RegisteredMailbox } from "../../src/contracts/index.js";
import { createApp } from "../../src/server/app.js";
import { loadAdminToken } from "../../src/server/auth.js";
import { openDatabase } from "../../src/server/storage/sqlite/database.js";

const migrations = path.resolve("migrations");
const baseUrl = "http://192.168.1.20:8787";
const adminToken = "test-admin-token";
const root = "/api/scopes/project";
const adminRoot = "/api/admin/scopes/project";
let database: ReturnType<typeof openDatabase>;
let app: Awaited<ReturnType<typeof createApp>>;

function post(url: string, payload: object, token?: string) {
  return app.inject({ method: "POST", url, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
}
function remove(url: string, token?: string) {
  return app.inject({ method: "DELETE", url, headers: token ? { authorization: `Bearer ${token}` } : {} });
}
function get(url: string, token?: string) {
  return app.inject({ method: "GET", url, headers: token ? { authorization: `Bearer ${token}` } : {} });
}
async function createScope(name: string) {
  expect((await post("/api/admin/scopes", { name, description: "Daily work" }, adminToken)).statusCode).toBe(201);
}
async function register(name: string, scope = "project") {
  const response = await post(`/api/scopes/${scope}/mailboxes`, { name, description: `Role of ${name}` });
  expect(response.statusCode).toBe(201);
  return response.json<RegisteredMailbox>();
}
async function inbox(box: RegisteredMailbox, query = "") {
  const response = await get(`/api/scopes/${box.scope}/me/inbox${query}`, box.token);
  expect(response.statusCode).toBe(200);
  return response.json<MailPage>();
}
async function send(sender: RegisteredMailbox, body: object) {
  const response = await post(`/api/scopes/${sender.scope}/mail`, body, sender.token);
  expect(response.statusCode).toBe(201);
  return response.json<Mail>();
}
async function sendAsUser(body: object) {
  const response = await post(`${adminRoot}/mail`, body, adminToken);
  expect(response.statusCode).toBe(201);
  return response.json<Mail>();
}

beforeEach(async () => {
  database = openDatabase(":memory:", migrations);
  app = await createApp({ database, publicBaseUrl: baseUrl, adminToken });
  await createScope("project");
});
afterEach(async () => {
  await app.close();
  database.close();
});

describe("mailbox identity and workflow", () => {
  it("registers short addresses with private tokens and exposes only directory metadata", async () => {
    const coder = await register("coder");
    const reviewer = await register("reviewer");
    expect([coder.id, reviewer.id]).toEqual([2, 3]);
    expect(coder.token).not.toBe(reviewer.token);
    expect(coder.token).toMatch(/^[2-9][a-z0-9]{4}$/);
    expect(loadAdminToken(database).length).toBeGreaterThanOrEqual(24);
    const directory = await get(`${root}/mailboxes`);
    expect(directory.json().items).toEqual([
      expect.objectContaining({ id: 1, name: "user" }),
      expect.objectContaining({ id: 2, name: "coder", description: "Role of coder" }),
      expect.objectContaining({ id: 3, name: "reviewer" }),
    ]);
    for (const box of directory.json().items) {
      expect(Object.keys(box).sort()).toEqual(["created_at", "description", "id", "name", "scope"]);
    }
    expect(directory.body).not.toContain(coder.token);
    const own = (await get(`${root}/me`, coder.token)).json<Mailbox>();
    expect(own).toMatchObject({ id: 2, name: "coder", unread_count: 0 });
    expect(Object.keys(own)).not.toContain("token");
    const duplicate = await post(`${root}/mailboxes`, { name: "coder" });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.message).toContain("ID 2");
    expect(duplicate.body).not.toContain(coder.token);
    expect((await post("/api/scopes/unknown/mailboxes", { name: "coder" })).statusCode).toBe(404);
    expect((await post("/api/admin/scopes", { name: "nested/scope" }, adminToken)).statusCode).toBe(400);
    await createScope("other");
    expect((await register("coder", "other")).id).toBe(2);
    expect((await get("/api/scopes/other/me", coder.token)).statusCode).toBe(401);
    const instructions = await get(`${root}/instructions`);
    expect(instructions.body).toContain(`${baseUrl}${root}/mailboxes`);
    expect(instructions.body).toContain("Authorization: Bearer YOUR_TOKEN");
    expect(instructions.body).toContain(`${baseUrl}/join/project`);
    expect(instructions.body).toContain("Daily work");
    expect(instructions.body).toContain("Do not supply a from field");
    expect(instructions.body).not.toContain(coder.token);
    const privateInstructions = await get(`${root}/instructions`, coder.token);
    expect(privateInstructions.statusCode).toBe(200);
    expect(privateInstructions.body).toContain(`work as "coder"`);
    expect(privateInstructions.body).toContain(`sam join ${baseUrl}/m/project/${coder.token}`);
    expect(privateInstructions.body).toContain(`sam -m ${coder.token} me`);
    expect((await get(`${root}/instructions`, "wrong-token")).statusCode).toBe(401);
  });

  it("infers sender identity and blocks impersonation and management bypasses", async () => {
    const coder = await register("coder");
    const reviewer = await register("reviewer");
    const body = { to: ["reviewer"], body: "Work" };
    expect((await post(`${root}/mail`, body)).statusCode).toBe(401);
    expect((await post(`${root}/mail`, body, "wrong-token")).statusCode).toBe(401);
    expect((await post(`${root}/mail`, { ...body, from: "user" }, coder.token)).statusCode).toBe(400);
    expect((await send(coder, body)).from).toEqual({ id: coder.id, name: "coder" });
    const userMail = await sendAsUser({ to: [reviewer.id], body: "User instruction" });
    expect(userMail.from).toEqual({ id: 1, name: "user" });
    expect((await post(`${adminRoot}/mail`, { ...body, from: coder.id }, adminToken)).statusCode).toBe(400);
    for (const token of [undefined, coder.token]) {
      expect((await get("/api/admin/scopes", token)).statusCode).toBe(401);
      expect((await post("/api/admin/scopes", { name: "hijacked" }, token)).statusCode).toBe(401);
      expect((await get(`${adminRoot}/mailboxes/reviewer/inbox`, token)).statusCode).toBe(401);
      expect((await post(`${adminRoot}/mailboxes/reviewer/token`, {}, token)).statusCode).toBe(401);
    }
    expect((await get(`${root}/mail`, coder.token)).statusCode).toBe(404);
    expect((await post(`${root}/mailboxes`, { name: "user" })).statusCode).toBe(409);
    expect((await post(`${adminRoot}/mailboxes/user/token`, {}, adminToken)).statusCode).toBe(400);
  });

  it("delivers to multiple peers and isolates inbox, sent and read access", async () => {
    const coder = await register("coder");
    const reviewer = await register("reviewer");
    const observer = await register("observer");
    const mail = await send(coder, { to: ["reviewer", reviewer.id, "USER"], subject: "Review", body: "  Details\n<not-html>  " });
    expect(mail.to).toEqual([{ id: 1, name: "user" }, { id: 3, name: "reviewer" }]);
    expect(mail.body).toBe("  Details\n<not-html>  ");
    expect((await inbox(reviewer, "?unread=true")).items).toEqual([{ ...mail, read_at: null }]);
    expect((await inbox(reviewer, "?unread=true")).items).toHaveLength(1);
    expect((await get(`${root}/me/inbox`, coder.token)).json().items).toEqual([]);
    expect((await post(`${root}/me/read`, { mail_ids: [mail.id] }, coder.token)).statusCode).toBe(404);
    expect((await get(adminRoot, adminToken)).json()).toMatchObject({ unread_count: 2, user_unread_count: 1 });
    expect((await get(`${root}/mail/${mail.id}`, observer.token)).statusCode).toBe(403);
    expect((await get(`${root}/mail/${mail.id}`, coder.token)).json().body).toBe(mail.body);
    expect((await get(`${root}/mail/${mail.id}`, reviewer.token)).json().body).toBe(mail.body);
    expect((await get(`${root}/me/sent`, coder.token)).json<MailPage>().items).toEqual([mail]);
    expect((await post(`${root}/me/read`, { mail_ids: [mail.id] }, reviewer.token)).json()).toEqual({ marked: 1 });
    expect((await inbox(reviewer, "?unread=true")).items).toHaveLength(0);
    expect((await inbox(reviewer)).items[0].read_at).toEqual(expect.any(String));
    expect((await get(`${adminRoot}/mailboxes/user/inbox?unread=true`, adminToken)).json<MailPage>().items).toHaveLength(1);
    expect((await post(`${root}/me/read`, { mail_ids: [mail.id] }, reviewer.token)).json()).toEqual({ marked: 0 });
  });

  it("limits reply references to accessible mail and rejects partial sends or read batches", async () => {
    const coder = await register("coder");
    const reviewer = await register("reviewer");
    const observer = await register("observer");
    const original = await send(coder, { to: [reviewer.id], body: "Please check" });
    expect((await post(`${root}/mail`, { to: [coder.id], body: "Not my conversation", reply_to: original.id }, observer.token)).statusCode).toBe(403);
    const reply = await send(reviewer, { to: [coder.id], body: "Checked", reply_to: original.id });
    expect(reply.reply_to).toBe(original.id);
    // A new recipient may read a reply, but that doesn't grant access to its parent.
    const forwardedReply = await send(reviewer, { to: [observer.id], body: "FYI", reply_to: original.id });
    expect((await get(`${root}/mail/${forwardedReply.id}`, observer.token)).statusCode).toBe(200);
    expect((await get(`${root}/mail/${original.id}`, observer.token)).statusCode).toBe(403);
    await createScope("other");
    const other = await register("coder", "other");
    expect((await post("/api/scopes/other/mail", { to: [1], body: "Wrong scope", reply_to: original.id }, other.token)).statusCode).toBe(404);
    expect((await post(`${root}/mail`, { to: [reviewer.id, "missing"], body: "Should not deliver" }, coder.token)).statusCode).toBe(404);
    expect((await inbox(reviewer)).items.map((mail) => mail.id)).toEqual([original.id]);
    expect((await post(`${root}/me/read`, { mail_ids: [original.id, reply.id] }, reviewer.token)).statusCode).toBe(404);
    expect((await inbox(reviewer, "?unread=true")).items).toHaveLength(1);
    expect((await post(`${root}/mail`, { to: [], body: "No recipients" }, coder.token)).statusCode).toBe(400);
    expect((await post(`${root}/mail`, { to: [1], body: " \n " }, coder.token)).statusCode).toBe(400);
  });

  it("infers reply recipients and filters the conversation per viewer even after deleting its root", async () => {
    const a = await register("alice");
    const b = await register("bob");
    const c = await register("carol");
    const original = await send(a, { to: [b.id, c.id], subject: "Review", body: "Please check" });
    const replyUrl = `${root}/mail/${original.id}/reply`;
    const direct = (await post(replyUrl, { body: "Private answer" }, b.token)).json<Mail>();
    expect(direct).toMatchObject({ to: [{ id: a.id }], subject: "Re: Review", reply_to: original.id });
    expect((await inbox(b, "?unread=true")).items).toEqual([]);
    expect((await inbox(c, "?unread=true")).items).toHaveLength(1);
    const all = (await post(replyUrl, { body: "Shared answer", reply_all: true }, c.token)).json<Mail>();
    expect(all.to.map((peer) => peer.id)).toEqual([a.id, b.id]);
    const thread = (id: number, token: string) => get(`${root}/mail/${id}/thread`, token);
    expect((await thread(direct.id, c.token)).statusCode).toBe(403);
    expect((await post(`${root}/mail/${direct.id}/reply`, { body: "Not mine" }, c.token)).statusCode).toBe(403);
    expect((await thread(all.id, c.token)).json().items.map((m: Mail) => m.id)).toEqual([original.id, all.id]);
    expect((await thread(direct.id, a.token)).json().items.map((m: Mail) => m.id)).toEqual([original.id, direct.id, all.id]);
    await remove(`${adminRoot}/mail/${original.id}`, adminToken);
    expect((await thread(all.id, b.token)).json().items.map((m: Mail) => m.id)).toEqual([direct.id, all.id]);
  });

  it("waits only for this mailbox and leaves both pending and newly arrived mail unread", async () => {
    const box = await register("listener");
    const other = await register("other");
    const wait = () => get(`${root}/me/wait?seconds=2`, box.token).then((response) => response.json<MailPage>());
    const waiting = wait();
    await sendAsUser({ to: [other.id], body: "Unrelated" });
    const mail = await sendAsUser({ to: [box.id], body: "Wake up" });
    expect((await waiting).items).toEqual([mail]);
    expect((await wait()).items).toEqual([mail]);
    expect((await get(`${root}/me/wait?seconds=600`, box.token)).statusCode).toBe(200);
    expect((await inbox(box, "?unread=true")).items).toEqual([mail]);
    await post(`${root}/me/read`, { mail_ids: [mail.id] }, box.token);
    expect((await get(`${root}/me/wait?seconds=1`, box.token)).json().items).toEqual([]);
    expect((await get(`${root}/me/wait?seconds=601`, box.token)).statusCode).toBe(400);
  });

  it("paginates authenticated inbox polling and recent history", async () => {
    const coder = await register("coder");
    const ids: number[] = [];
    for (let n = 0; n < 5; n++) ids.push((await sendAsUser({ to: [coder.id], body: `Task ${n}` })).id);
    const first = await inbox(coder, "?unread=true&limit=2");
    expect(first.items.map((mail) => mail.id)).toEqual(ids.slice(0, 2));
    expect(first.has_more).toBe(true);
    const second = await inbox(coder, `?unread=true&limit=2&after=${first.next_cursor}`);
    expect(second.items.map((mail) => mail.id)).toEqual(ids.slice(2, 4));
    await post(`${root}/me/read`, { mail_ids: ids.slice(0, 4) }, coder.token);
    expect((await inbox(coder, "?unread=true")).items.map((mail) => mail.id)).toEqual([ids[4]]);
    const newest = await inbox(coder, "?order=desc&limit=2");
    expect(newest.items.map((mail) => mail.id)).toEqual([ids[4], ids[3]]);
    expect((await inbox(coder, `?order=desc&limit=2&before=${newest.next_cursor}`)).items.map((mail) => mail.id)).toEqual([ids[2], ids[1]]);
    expect(await inbox(coder, `?after=${ids[4]}`)).toEqual({ items: [], next_cursor: null, has_more: false });
  });

  it("only lets the user reissue a private invitation, and revokes it on reset without losing mail", async () => {
    const coder = await register("coder");
    const invite = adminRoot + "/mailboxes/coder/invite";
    expect((await get(invite, coder.token)).statusCode).toBe(401);
    const invitation = (await get(invite, adminToken)).json();
    expect(invitation.url).toBe(baseUrl + "/m/project/" + coder.token);
    expect(invitation.prompt).toContain("sam join " + invitation.url);
    expect(invitation.prompt).not.toContain("/join/project");
    expect(invitation.prompt).toContain("user's authorization");
    expect(invitation.prompt).not.toContain("## When to wait");
    expect((await get(adminRoot + "/mailboxes/user/invite", adminToken)).statusCode).toBe(400);
    expect((await get(root + "/instructions")).body).not.toContain(coder.token);
    const mail = await sendAsUser({ to: [coder.id], body: "Keep this" });
    const reset = await post(`${adminRoot}/mailboxes/coder/token`, {}, adminToken);
    expect(reset.statusCode).toBe(200);
    const replacement = { ...coder, token: reset.json<{ token: string }>().token };
    expect(replacement.token).not.toBe(coder.token);
    const refreshed = (await get(invite, adminToken)).json();
    expect(refreshed.url).toBe(baseUrl + "/m/project/" + replacement.token);
    expect(refreshed.prompt).not.toContain(invitation.url);
    expect((await get(`${root}/me`, coder.token)).statusCode).toBe(401);
    expect((await get(`${root}/me`, replacement.token)).json()).toMatchObject({ id: coder.id, name: coder.name });
    expect((await inbox(replacement)).items.map((item) => item.id)).toEqual([mail.id]);
    const directory = await get(`${adminRoot}/mailboxes`, adminToken);
    expect(directory.body).not.toContain(replacement.token);
    expect(directory.body).not.toContain("token");
  });

  it("lets only the user delete whole mail while retaining its replies and other scopes", async () => {
    const coder = await register("coder");
    const reviewer = await register("reviewer");
    const original = await send(coder, { to: [reviewer.id, "user"], body: "Delete this" });
    const reply = await send(reviewer, { to: [coder.id], body: "Keep my reply", reply_to: original.id });
    await createScope("other");
    const other = await register("coder", "other");
    const untouched = await send(other, { to: [1], body: "Other scope" });
    const url = `${adminRoot}/mail/${original.id}`;
    expect((await remove(url)).statusCode).toBe(401);
    expect((await remove(url, coder.token)).statusCode).toBe(401);
    expect((await remove(`${root}/mail/${original.id}`, coder.token)).statusCode).toBe(404);
    expect((await remove(`/api/admin/scopes/other/mail/${original.id}`, adminToken)).statusCode).toBe(404);
    expect((await get(`${root}/mail/${original.id}`, coder.token)).statusCode).toBe(200);
    const deleted = await remove(url, adminToken);
    expect(deleted.statusCode).toBe(204);
    expect(deleted.body).toBe("");
    expect((await get(`${root}/mail/${original.id}`, reviewer.token)).statusCode).toBe(404);
    expect((await inbox(reviewer)).items).toEqual([]);
    expect((await get(`${root}/me/sent`, coder.token)).json<MailPage>().items).toEqual([]);
    expect((await get(`${adminRoot}/mailboxes/user/inbox`, adminToken)).json<MailPage>().items).toEqual([]);
    expect((await inbox(coder)).items).toEqual([{ ...reply, reply_to: null }]);
    expect((await get(`${adminRoot}/mailboxes`, adminToken)).json<{ items: Mailbox[] }>().items.map((box) => box.unread_count)).toEqual([0, 1, 0]);
    expect((await get(`/api/scopes/other/mail/${untouched.id}`, other.token)).json().body).toBe("Other scope");
    expect((await remove(url, adminToken)).statusCode).toBe(404);
  });

  it("lets only the user delete a mailbox, removes its shared mail and retires its address", async () => {
    const coder = await register("coder");
    const reviewer = await register("reviewer");
    const helper = await register("helper");
    const outgoing = await send(coder, { to: [reviewer.id, "user"], body: "Sent by the deleted mailbox" });
    const incoming = await send(reviewer, { to: [coder.id, "user"], body: "Received by the deleted mailbox" });
    const survivingReply = await send(reviewer, { to: [1], body: "Keep this separate reply", reply_to: outgoing.id });
    const untouched = await send(helper, { to: [reviewer.id], body: "Independent history" });
    await createScope("other");
    const other = await register("coder", "other");
    const otherMail = await send(other, { to: [1], body: "Different scope" });
    const url = `${adminRoot}/mailboxes/coder`;
    expect((await remove(url)).statusCode).toBe(401);
    expect((await remove(url, coder.token)).statusCode).toBe(401);
    expect((await remove(`${root}/mailboxes/coder`, coder.token)).statusCode).toBe(404);
    expect((await remove(`${adminRoot}/mailboxes/user`, adminToken)).statusCode).toBe(400);
    expect((await remove(url, adminToken)).statusCode).toBe(204);
    expect((await get(`${root}/me`, coder.token)).statusCode).toBe(401);
    const directory = (await get(`${adminRoot}/mailboxes`, adminToken)).json<{ items: Mailbox[] }>().items;
    expect(directory.map((mailbox) => mailbox.id)).toEqual([1, 3, 4]);
    expect(directory.map((mailbox) => mailbox.unread_count)).toEqual([1, 1, 0]);
    expect((await get(`${adminRoot}`, adminToken)).json().mailbox_count).toBe(3);
    expect((await get(`${root}/mailboxes`)).json().items.map((mailbox: Mailbox) => mailbox.name)).toEqual(["user", "reviewer", "helper"]);
    for (const id of [outgoing.id, incoming.id]) expect((await get(`${adminRoot}/mail/${id}`, adminToken)).statusCode).toBe(404);
    expect((await get(`${adminRoot}/mail/${survivingReply.id}`, adminToken)).json()).toMatchObject({ body: "Keep this separate reply", reply_to: null });
    expect((await inbox(reviewer)).items.map((mail) => mail.id)).toEqual([untouched.id]);
    for (const address of ["coder", coder.id]) {
      const failed = await post(`${root}/mail`, { to: [1, address], body: "Must not deliver" }, reviewer.token);
      expect(failed.statusCode).toBe(410);
      expect(failed.json().error).toEqual({ code: "mailbox_deleted", message: "Mailbox 'coder' (#2) has been deleted." });
    }
    expect((await post(`${adminRoot}/mail`, { to: [coder.id], body: "User cannot send to it either" }, adminToken)).statusCode).toBe(410);
    expect((await post(`${root}/mailboxes`, { name: "coder" })).statusCode).toBe(410);
    expect((await post(`${adminRoot}/mailboxes/coder/token`, {}, adminToken)).statusCode).toBe(410);
    expect((await get(`${adminRoot}/mailboxes/coder/inbox`, adminToken)).statusCode).toBe(410);
    expect((await remove(url, adminToken)).statusCode).toBe(410);
    expect((await get(`${adminRoot}/mail`, adminToken)).json<MailPage>().items.map((mail) => mail.id)).toEqual([survivingReply.id, untouched.id]);
    expect((await get("/api/scopes/other/me", other.token)).statusCode).toBe(200);
    expect((await get(`/api/scopes/other/mail/${otherMail.id}`, other.token)).json().body).toBe("Different scope");
  });

  it("remembers deleted empty-mailbox addresses after restart and never reuses their IDs", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "agent-mail-retired-"));
    const filename = path.join(directory, "mail.sqlite");
    await app.close();
    database.close();
    try {
      database = openDatabase(filename, migrations);
      app = await createApp({ database, publicBaseUrl: baseUrl, adminToken });
      await createScope("project");
      const coder = await register("coder");
      expect((await remove(`${adminRoot}/mailboxes/${coder.id}`, adminToken)).statusCode).toBe(204);
      const replacement = await register("replacement");
      expect(replacement.id).toBe(3);
      await app.close();
      database.close();
      database = openDatabase(filename, migrations);
      app = await createApp({ database, publicBaseUrl: baseUrl, adminToken });
      for (const address of ["coder", coder.id]) {
        expect((await post(`${root}/mail`, { to: [address], body: "Still retired" }, replacement.token)).statusCode).toBe(410);
      }
      expect((await post(`${root}/mail`, { to: ["unknown"], body: "Never existed" }, replacement.token)).statusCode).toBe(404);
      expect((await post(`${root}/mailboxes`, { name: "coder" })).statusCode).toBe(410);
      expect((await get(`${root}/me`, coder.token)).statusCode).toBe(401);
      expect((await remove(adminRoot, adminToken)).statusCode).toBe(204);
      await createScope("project");
      expect((await register("coder")).id).toBe(2);
    } finally {
      await app.close();
      database.close();
      rmSync(directory, { recursive: true, force: true });
      database = openDatabase(":memory:", migrations);
      app = await createApp({ database, publicBaseUrl: baseUrl, adminToken });
    }
  });

  it("lets only the user delete a scope and removes mailboxes, mail and tokens only there", async () => {
    const coder = await register("coder");
    const reviewer = await register("reviewer");
    const original = await send(coder, { to: [reviewer.id], body: "Parent" });
    await send(reviewer, { to: [coder.id], body: "Reply", reply_to: original.id });
    await createScope("other");
    const other = await register("coder", "other");
    const untouched = await send(other, { to: [1], body: "Keep this scope" });
    expect((await remove(adminRoot)).statusCode).toBe(401);
    expect((await remove(adminRoot, coder.token)).statusCode).toBe(401);
    expect((await remove(root, coder.token)).statusCode).toBe(404);
    expect((await remove(adminRoot, adminToken)).statusCode).toBe(204);
    expect((await get("/api/admin/scopes", adminToken)).json().items.map((scope: { name: string }) => scope.name)).toEqual(["other"]);
    for (const suffix of ["mailboxes", "instructions", "me", `mail/${original.id}`]) {
      expect((await get(`${root}/${suffix}`, coder.token)).statusCode).toBe(404);
    }
    expect((await post(`${root}/mail`, { to: [1], body: "No longer a scope" }, coder.token)).statusCode).toBe(404);
    expect((await get(`/api/scopes/other/mail/${untouched.id}`, other.token)).json().body).toBe("Keep this scope");
    await createScope("project");
    expect((await register("coder")).id).toBe(2);
    expect((await get(`${root}/me`, coder.token)).statusCode).toBe(401);
    expect((await get(`${adminRoot}/mail`, adminToken)).json<MailPage>().items).toEqual([]);
  });

  it("reports malformed JSON and unknown API routes as request errors", async () => {
    const malformed = await app.inject({ method: "POST", url: `${root}/mail`, headers: { "content-type": "application/json" }, payload: '{"body":' });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json().error.code).toBe("invalid_request");
    expect((await get("/api/missing")).statusCode).toBe(404);
  });

  it("upgrades existing mail without losing IDs and preserves credentials across restarts", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "agent-mail-identity-"));
    const filename = path.join(directory, "mail.sqlite");
    copyFileSync(path.join(migrations, "001_mailboxes.sql"), path.join(directory, "001_mailboxes.sql"));
    await app.close();
    database.close();
    try {
      database = openDatabase(filename, directory);
      database.exec(`
        INSERT INTO scopes VALUES ('project', 'Existing scope', '2026-01-01T00:00:00Z');
        INSERT INTO mailboxes VALUES ('project', 1, 'user', '', '2026-01-01T00:00:00Z');
        INSERT INTO mailboxes VALUES ('project', 2, 'coder', 'Existing agent', '2026-01-01T00:00:00Z');
        INSERT INTO mail VALUES (7, 'project', 1, 'Existing task', 'Keep the history', NULL, '2026-01-01T00:00:00Z');
        INSERT INTO deliveries VALUES ('project', 7, 2, NULL);
      `);
      database.close();
      database = openDatabase(filename, migrations);
      expect(loadAdminToken(database, adminToken)).toBe(adminToken);
      app = await createApp({ database, publicBaseUrl: baseUrl, adminToken });
      expect((await get(`${adminRoot}/mailboxes/coder/inbox`, adminToken)).json<MailPage>().items[0]).toMatchObject({ id: 7, body: "Keep the history" });
      const reset = await post(`${adminRoot}/mailboxes/coder/token`, {}, adminToken);
      const coder = { ...(await get(`${adminRoot}/mailboxes`, adminToken)).json<{ items: Mailbox[] }>().items[1]!, token: reset.json().token };
      const reply = await send(coder, { to: [1], body: "Done", reply_to: 7 });
      await post(`${root}/me/read`, { mail_ids: [7] }, coder.token);
      const reviewer = await register("reviewer");
      expect(reviewer.id).toBe(3);
      await app.close();
      database.close();
      database = openDatabase(filename, migrations);
      const persistedAdmin = loadAdminToken(database);
      expect(persistedAdmin).toBe(adminToken);
      app = await createApp({ database, publicBaseUrl: baseUrl, adminToken: persistedAdmin });
      expect((await inbox(coder)).items[0]).toMatchObject({ id: 7, read_at: expect.any(String) });
      expect((await get(`${root}/me`, reviewer.token)).json()).toMatchObject({ id: 3, name: "reviewer" });
      expect((await get(`${adminRoot}/mailboxes/user/inbox`, persistedAdmin)).json<MailPage>().items[0]).toMatchObject({ id: reply.id, reply_to: 7, body: "Done" });
    } finally {
      await app.close();
      database.close();
      rmSync(directory, { recursive: true, force: true });
      database = openDatabase(":memory:", migrations);
      app = await createApp({ database, publicBaseUrl: baseUrl, adminToken });
    }
  });
});
