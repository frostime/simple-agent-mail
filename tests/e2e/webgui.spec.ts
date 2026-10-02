import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { Mail, MailPage, Mailbox } from "../../src/contracts/index";

const scopeName = () => `test-${randomUUID().slice(0, 8)}`;

test("onboard an agent, exchange mail, and mark read only explicitly", async ({ page, request }) => {
  const scope = scopeName();
  const root = `/api/scopes/${scope}`;
  await page.goto("/");
  await page.getByLabel("Scope name", { exact: true }).fill(scope);
  await page.getByLabel("Scope description").fill("Personal project agents");
  await page.getByRole("button", { name: "Create scope", exact: true }).click();
  await expect(page.getByRole("heading", { name: scope, exact: true })).toBeVisible();
  await expect(page.getByText("Personal project agents", { exact: true })).toBeVisible();
  const prompt = page.getByLabel("Agent onboarding prompt");
  await expect(prompt).toHaveValue(new RegExp(scope));
  expect(await prompt.inputValue()).toContain("curl");
  await page.getByRole("button", { name: "Copy onboarding prompt" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Copied onboarding|Copy unavailable/ })).toBeVisible();

  const registration = await request.post(`${root}/mailboxes`, { data: { name: "peer", description: "Research agent" } });
  expect(registration.status()).toBe(201);
  const peer = await registration.json() as Mailbox;
  expect(peer.id).toBe(2);
  // The directory refreshes without a reload or losing the compose draft.
  await page.getByLabel("To", { exact: true }).fill("peer");
  await page.getByLabel("Subject (optional)").fill("Question");
  await page.getByLabel("Body", { exact: true }).fill("Please review this.\n\n  Keep the indentation.");
  await expect(page.getByRole("region", { name: "Mailbox directory" }).getByRole("button", { name: /peer · #2/ })).toBeVisible({ timeout: 12_000 });
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("Please review this.\n\n  Keep the indentation.");
  await page.getByRole("button", { name: "Send mail", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /Sent mail #/ })).toBeVisible();

  const inboxResponse = await request.get(`${root}/mailboxes/peer/inbox?unread=true`);
  expect(inboxResponse.status()).toBe(200);
  const inbox = await inboxResponse.json() as MailPage;
  expect(inbox.items).toHaveLength(1);
  const original = inbox.items[0]!;
  expect(original.from).toEqual({ id: 1, name: "user" });
  expect(original.read_at).toBeNull();

  await page.getByRole("region", { name: "Mailbox directory" }).getByRole("button", { name: /peer · #2/ }).click();
  await page.getByRole("button", { name: /Question.*Unread/ }).click();
  const message = page.getByRole("article", { name: `Mail #${original.id}`, exact: true });
  await expect(message.locator("pre")).toHaveText("Please review this.\n\n  Keep the indentation.");
  const stillUnread = await (await request.get(`${root}/mailboxes/2/inbox?unread=true`)).json() as MailPage;
  expect(stillUnread.items.map((mail) => mail.id)).toContain(original.id);
  await message.getByRole("button", { name: "Mark read", exact: true }).click();
  await expect(message.getByText(/^Read /)).toBeVisible();
  const afterRead = await (await request.get(`${root}/mailboxes/peer/inbox?unread=true`)).json() as MailPage;
  expect(afterRead.items).toHaveLength(0);

  const replyResponse = await request.post(`${root}/mail`, { data: { from: peer.id, to: ["user"], subject: "Re: Question", body: "Reviewed.\nEverything looks good.", reply_to: original.id } });
  expect(replyResponse.status()).toBe(201);
  const reply = await replyResponse.json() as Mail;
  await page.getByRole("region", { name: "Mailbox directory" }).getByRole("button", { name: /user · #1/ }).click();
  await page.getByRole("button", { name: "Unread", exact: true }).click();
  await page.getByRole("button", { name: /Re: Question.*Unread/ }).click({ timeout: 12_000 });
  const replyArticle = page.getByRole("article", { name: `Mail #${reply.id}`, exact: true });
  await expect(replyArticle.locator("pre")).toHaveText("Reviewed.\nEverything looks good.");
  await expect(replyArticle.getByText(`In reply to #${original.id}`)).toBeVisible();
  await replyArticle.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("user");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("peer");
  await page.getByLabel("To", { exact: true }).fill("2, user");
  await page.getByLabel("Body", { exact: true }).fill("Thank you both.");
  await page.getByRole("button", { name: "Send mail", exact: true }).click();
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("");
  await page.getByRole("button", { name: "Sent", exact: true }).click();
  await page.getByRole("button", { name: /Re: Question/ }).first().click();
  await expect(page.getByRole("article").locator("pre")).toHaveText("Thank you both.");
  const sent = await (await request.get(`${root}/mailboxes/user/sent?order=desc`)).json() as MailPage;
  expect(sent.items[0]!.to.map((item) => item.id).sort()).toEqual([1, 2]);
  expect(sent.items[0]!.reply_to).toBe(reply.id);
});

test("registration errors and failed sends keep forms usable and drafts survive refresh", async ({ page, request }) => {
  const scope = scopeName();
  expect((await request.post("/api/scopes", { data: { name: scope } })).status()).toBe(201);
  await page.goto(`/scopes/${scope}`);
  await page.getByLabel("Mailbox name", { exact: true }).fill("helper");
  await page.getByLabel("Mailbox description").fill("Helpful agent");
  await page.getByRole("button", { name: "Register mailbox", exact: true }).click();
  await expect(page.getByRole("button", { name: /helper · #2/ })).toBeVisible();
  await page.getByLabel("Mailbox name", { exact: true }).fill("helper");
  await page.getByRole("button", { name: "Register mailbox", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Mailbox name", { exact: true })).toHaveValue("helper");
  await page.getByLabel("Mailbox name", { exact: true }).fill("other");
  await page.getByRole("button", { name: "Register mailbox", exact: true }).click();
  await expect(page.getByRole("button", { name: /other · #3/ })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);

  await page.getByLabel("To", { exact: true }).fill("missing-agent");
  await page.getByLabel("Body", { exact: true }).fill("Draft should survive.\n<script>plain text</script>");
  await page.getByRole("button", { name: "Send mail", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("missing-agent");
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("Draft should survive.\n<script>plain text</script>");
  await page.getByLabel("To", { exact: true }).fill("helper; 3");
  await page.getByRole("button", { name: "Send mail", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /Sent mail #/ })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Sent", exact: true }).click();
  await page.getByRole("button", { name: /No subject/ }).click();
  await expect(page.getByRole("article").locator("pre")).toHaveText("Draft should survive.\n<script>plain text</script>");
});

test("load older mail beyond the recent page without marking it read", async ({ page, request }) => {
  const scope = scopeName();
  const root = `/api/scopes/${scope}`;
  expect((await request.post("/api/scopes", { data: { name: scope } })).status()).toBe(201);
  for (let index = 0; index < 51; index++) {
    const response = await request.post(`${root}/mail`, { data: { from: "user", to: [1], subject: `Batch item ${index}`, body: `Body ${index}` } });
    expect(response.status()).toBe(201);
  }
  await page.goto(`/scopes/${scope}`);
  const rows = page.getByRole("button", { name: /^Batch item / });
  await expect(rows).toHaveCount(50);
  await expect(page.getByRole("button", { name: /^Batch item 0 / })).toHaveCount(0);
  await page.getByRole("button", { name: "Load older mail", exact: true }).click();
  await expect(rows).toHaveCount(51);
  await page.getByRole("button", { name: /^Batch item 0 / }).click();
  await expect(page.getByRole("article").locator("pre")).toHaveText("Body 0");
  await expect(page.getByRole("button", { name: "Load older mail", exact: true })).toHaveCount(0);
  const unread = await (await request.get(`${root}/mailboxes/user/inbox?unread=true&limit=100`)).json() as MailPage;
  expect(unread.items).toHaveLength(51);
});

test("draft survives mailbox navigation, sent replies address recipients, and originals are inspectable", async ({ page, request }) => {
  const scope = scopeName();
  const root = `/api/scopes/${scope}`;
  expect((await request.post("/api/scopes", { data: { name: scope, description: "Agent coordination" } })).status()).toBe(201);
  for (const name of ["helper", "other"]) {
    expect((await request.post(`${root}/mailboxes`, { data: { name } })).status()).toBe(201);
  }
  const originalResponse = await request.post(`${root}/mail`, {
    data: { from: "helper", to: ["other"], subject: "Original review", body: "Original context.\n\n  Plain text only." },
  });
  expect(originalResponse.status()).toBe(201);
  const original = await originalResponse.json() as Mail;
  const incomingResponse = await request.post(`${root}/mail`, {
    data: { from: "other", to: ["user"], subject: "Review result", body: "For your information.", reply_to: original.id },
  });
  expect(incomingResponse.status()).toBe(201);
  const incoming = await incomingResponse.json() as Mail;
  expect((await request.post(`${root}/mail`, {
    data: { from: "user", to: ["helper", "other"], subject: "Dispatch", body: "Please coordinate." },
  })).status()).toBe(201);

  await page.goto(`/scopes/${scope}`);
  const directory = page.getByRole("region", { name: "Mailbox directory" });
  await page.getByLabel("From", { exact: true }).fill("helper");
  await page.getByLabel("To", { exact: true }).fill("other");
  await page.getByLabel("Subject (optional)").fill("Unfinished draft");
  await page.getByLabel("Body", { exact: true }).fill("Keep my unfinished response.\n  Including whitespace.");
  await directory.getByRole("button", { name: /^helper · #2/ }).click();
  await page.getByRole("button", { name: "Sent", exact: true }).click();
  await page.getByRole("button", { name: /^Original review/ }).click();
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("helper");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("other");
  await expect(page.getByLabel("Subject (optional)")).toHaveValue("Unfinished draft");
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("Keep my unfinished response.\n  Including whitespace.");

  await directory.getByRole("button", { name: /^user · #1/ }).click();
  await page.getByRole("button", { name: "Sent", exact: true }).click();
  await page.getByRole("button", { name: /^Dispatch/ }).click();
  await page.getByRole("article").getByRole("button", { name: "Reply", exact: true }).click();
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("user");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("helper, other");
  await expect(page.getByLabel("Subject (optional)")).toHaveValue("Re: Dispatch");
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("Keep my unfinished response.\n  Including whitespace.");
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await directory.getByRole("button", { name: /^other · #3/ }).click();
  await directory.getByRole("button", { name: /^user · #1/ }).click();
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("helper, other");

  await page.getByRole("button", { name: /^Review result/ }).click();
  const incomingArticle = page.getByRole("article", { name: `Mail #${incoming.id}`, exact: true });
  await incomingArticle.getByRole("button", { name: `In reply to #${original.id}`, exact: true }).click();
  const originalSection = page.getByRole("region", { name: `Original mail #${original.id}`, exact: true });
  await expect(originalSection.locator("pre")).toHaveText("Original context.\n\n  Plain text only.");
  await expect(originalSection.getByText("helper · #2", { exact: true })).toBeVisible();
  await expect(originalSection.getByText("other · #3", { exact: true })).toBeVisible();
  await expect(originalSection.getByRole("button", { name: "Mark read" })).toHaveCount(0);
  const otherUnread = await (await request.get(`${root}/mailboxes/other/inbox?unread=true`)).json() as MailPage;
  expect(otherUnread.items.map((mail) => mail.id)).toContain(original.id);
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("helper, other");
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("Keep my unfinished response.\n  Including whitespace.");

  await page.screenshot({ path: "tmp/swiss-mailbox-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByLabel("Body", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "tmp/swiss-mailbox-narrow.png", fullPage: true });

  await incomingArticle.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("user");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("other");
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("Keep my unfinished response.\n  Including whitespace.");
  await page.getByRole("button", { name: "Send mail", exact: true }).click();
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("");
  const sent = await (await request.get(`${root}/mailboxes/user/sent?order=desc`)).json() as MailPage;
  expect(sent.items[0]!.to.map((recipient) => recipient.name)).toEqual(["other"]);
  expect(sent.items[0]!.reply_to).toBe(incoming.id);
});
