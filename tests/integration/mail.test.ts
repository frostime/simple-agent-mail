import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Mail, Mailbox, MailPage } from "../../src/contracts/index.js";
import { createApp } from "../../src/server/app.js";
import { openDatabase } from "../../src/server/storage/sqlite/database.js";

const migrations = path.resolve("migrations");
const baseUrl = "http://192.168.1.20:8787";
let database: ReturnType<typeof openDatabase>;
let app: Awaited<ReturnType<typeof createApp>>;

async function post(url: string, payload: object) {
  return app.inject({ method: "POST", url, payload });
}
async function inbox(name: string, query = "") {
  const response = await app.inject(`/api/scopes/project/mailboxes/${name}/inbox${query}`);
  expect(response.statusCode).toBe(200);
  return response.json<MailPage>();
}
async function register(scope: string, name: string) {
  const response = await post(`/api/scopes/${scope}/mailboxes`, { name, description: `Role of ${name}` });
  expect(response.statusCode).toBe(201);
  return response.json<Mailbox>();
}
async function send(body: object) {
  const response = await post("/api/scopes/project/mail", body);
  expect(response.statusCode).toBe(201);
  return response.json<Mail>();
}

beforeEach(async () => {
  database = openDatabase(":memory:", migrations);
  app = await createApp({ database, publicBaseUrl: baseUrl });
  expect((await post("/api/scopes", { name: "project", description: "Daily work" })).statusCode).toBe(201);
});
afterEach(async () => {
  await app.close();
  database.close();
});

describe("mailbox workflow", () => {
  it("reports malformed JSON and unknown API routes as request errors", async () => {
    const malformed = await app.inject({
      method: "POST", url: "/api/scopes/project/mail",
      headers: { "content-type": "application/json" }, payload: '{"body":',
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json().error.code).toBe("invalid_request");
    const missing = await app.inject("/api/missing");
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe("not_found");
  });

  it("registers immediately in a user-created flat scope with short, reusable addresses", async () => {
    const coder = await register("project", "coder");
    const reviewer = await register("project", "reviewer");
    expect([coder.id, reviewer.id]).toEqual([2, 3]);
    const directory = (await app.inject("/api/scopes/project/mailboxes")).json<{ items: Mailbox[] }>();
    expect(directory.items.map(({ id, name }) => ({ id, name }))).toEqual([
      { id: 1, name: "user" }, { id: 2, name: "coder" }, { id: 3, name: "reviewer" },
    ]);
    expect(directory.items[1].description).toBe("Role of coder");
    const duplicate = await post("/api/scopes/project/mailboxes", { name: "coder" });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.message).toContain("ID 2");
    expect((await post("/api/scopes/unknown/mailboxes", { name: "coder" })).statusCode).toBe(404);
    expect((await post("/api/scopes", { name: "nested/scope" })).statusCode).toBe(400);
    expect((await post("/api/scopes", { name: "other" })).statusCode).toBe(201);
    expect((await register("other", "coder")).id).toBe(2);
    expect((await post("/api/scopes", { name: "project" })).statusCode).toBe(409);
    const instructions = await app.inject("/api/scopes/project/instructions");
    expect(instructions.statusCode).toBe(200);
    expect(instructions.body).toContain(`${baseUrl}/api/scopes/project/mailboxes`);
    expect(instructions.body).toContain("Reading or listing DOES NOT mark mail read");
  });

  it("delivers to named or numbered peers and keeps read state per recipient", async () => {
    await register("project", "coder");
    await register("project", "reviewer");
    const mail = await send({ from: 2, to: ["reviewer", 3, "USER"], subject: "Review", body: "  Details\n<not-html>  " });
    expect(mail.to).toEqual([{ id: 1, name: "user" }, { id: 3, name: "reviewer" }]);
    expect(mail.from).toEqual({ id: 2, name: "coder" });
    expect(mail.body).toBe("  Details\n<not-html>  ");
    expect((await inbox("reviewer", "?unread=true")).items).toEqual([{ ...mail, read_at: null }]);
    expect((await inbox("3", "?unread=true")).items).toHaveLength(1);
    expect((await inbox("coder")).items).toHaveLength(0);
    const sent = (await app.inject("/api/scopes/project/mailboxes/coder/sent")).json<MailPage>();
    expect(sent.items).toEqual([mail]);
    expect((await post("/api/scopes/project/mailboxes/reviewer/read", { mail_ids: [mail.id] })).json()).toEqual({ marked: 1 });
    expect((await inbox("reviewer", "?unread=true")).items).toHaveLength(0);
    expect((await inbox("reviewer")).items[0].read_at).toEqual(expect.any(String));
    expect((await inbox("user", "?unread=true")).items).toHaveLength(1);
    expect((await post("/api/scopes/project/mailboxes/reviewer/read", { mail_ids: [mail.id] })).json()).toEqual({ marked: 0 });
    const mailboxes = (await app.inject("/api/scopes/project/mailboxes")).json<{ items: Mailbox[] }>().items;
    expect(mailboxes.map((box) => box.unread_count)).toEqual([1, 0, 0]);
  });

  it("keeps scopes separate, supports replies, and rejects partial delivery or read batches", async () => {
    await register("project", "coder");
    await register("project", "reviewer");
    await post("/api/scopes", { name: "other" });
    await register("other", "coder");
    const original = await send({ from: "coder", to: ["reviewer"], body: "Please check" });
    const reply = await send({ from: "reviewer", to: [2], body: "Checked", reply_to: original.id });
    expect(reply.reply_to).toBe(original.id);
    expect((await inbox("coder")).items.map((mail) => mail.id)).toEqual([reply.id]);
    expect((await app.inject(`/api/scopes/other/mail/${original.id}`)).statusCode).toBe(404);
    expect((await app.inject("/api/scopes/other/mailboxes/coder/inbox")).json<MailPage>().items).toEqual([]);
    const crossScopeReply = await post("/api/scopes/other/mail", { from: "coder", to: ["user"], body: "Wrong scope", reply_to: original.id });
    expect(crossScopeReply.statusCode).toBe(404);
    const invalidRecipient = await post("/api/scopes/project/mail", { from: "coder", to: ["reviewer", "missing"], body: "Should not deliver" });
    expect(invalidRecipient.statusCode).toBe(404);
    expect((await inbox("reviewer")).items.map((mail) => mail.id)).toEqual([original.id]);
    const invalidBatch = await post("/api/scopes/project/mailboxes/reviewer/read", { mail_ids: [original.id, reply.id] });
    expect(invalidBatch.statusCode).toBe(404);
    expect((await inbox("reviewer", "?unread=true")).items).toHaveLength(1);
    expect((await post("/api/scopes/project/mail", { from: "coder", to: [], body: "No recipients" })).statusCode).toBe(400);
    expect((await post("/api/scopes/project/mail", { from: "coder", to: ["user"], body: " \n " })).statusCode).toBe(400);
  });

  it("paginates inbox polling and recent-history browsing without losing unread mail", async () => {
    await register("project", "coder");
    const ids: number[] = [];
    for (let n = 0; n < 5; n++) ids.push((await send({ from: "user", to: ["coder"], body: `Task ${n}` })).id);
    const first = await inbox("coder", "?unread=true&limit=2");
    expect(first.items.map((mail) => mail.id)).toEqual(ids.slice(0, 2));
    expect(first.has_more).toBe(true);
    expect(first.next_cursor).toBe(ids[1]);
    const second = await inbox("coder", `?unread=true&limit=2&after=${first.next_cursor}`);
    expect(second.items.map((mail) => mail.id)).toEqual(ids.slice(2, 4));
    await post("/api/scopes/project/mailboxes/coder/read", { mail_ids: ids.slice(0, 4) });
    const unread = await inbox("coder", "?unread=true");
    expect(unread.items.map((mail) => mail.id)).toEqual([ids[4]]);
    expect(unread.has_more).toBe(false);
    const newest = await inbox("coder", "?order=desc&limit=2");
    expect(newest.items.map((mail) => mail.id)).toEqual([ids[4], ids[3]]);
    const older = await inbox("coder", `?order=desc&limit=2&before=${newest.next_cursor}`);
    expect(older.items.map((mail) => mail.id)).toEqual([ids[2], ids[1]]);
    expect((await inbox("coder", `?after=${ids[4]}`))).toEqual({ items: [], next_cursor: null, has_more: false });
  });

  it("preserves addresses, replies and recipient read state across restarts", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "agent-mail-test-"));
    const filename = path.join(directory, "mail.sqlite");
    await app.close();
    database.close();
    try {
      database = openDatabase(filename, migrations);
      app = await createApp({ database, publicBaseUrl: baseUrl });
      await post("/api/scopes", { name: "project" });
      await register("project", "coder");
      const original = await send({ from: "user", to: [2], body: "Work" });
      const reply = await send({ from: "coder", to: [1], body: "Done", reply_to: original.id });
      await post("/api/scopes/project/mailboxes/coder/read", { mail_ids: [original.id] });
      await app.close();
      database.close();
      database = openDatabase(filename, migrations);
      app = await createApp({ database, publicBaseUrl: baseUrl });
      expect((await inbox("coder")).items[0].read_at).toEqual(expect.any(String));
      expect((await inbox("user", "?unread=true")).items[0]).toMatchObject({ id: reply.id, reply_to: original.id, body: "Done" });
      expect((await register("project", "reviewer")).id).toBe(3);
      expect((await send({ from: 3, to: [1], body: "Next" })).id).toBeGreaterThan(reply.id);
    } finally {
      await app.close();
      database.close();
      rmSync(directory, { recursive: true, force: true });
      database = openDatabase(":memory:", migrations);
      app = await createApp({ database, publicBaseUrl: baseUrl });
    }
  });
});
