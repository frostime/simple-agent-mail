import { expect, test, type Page, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { Mail, MailPage, RegisteredMailbox } from "../../src/contracts/index";

const adminToken = "test-admin-token";
const adminHeaders = { authorization: `Bearer ${adminToken}` };
const scopeName = () => `test-${randomUUID().slice(0, 8)}`;
const tokenKey = "agent-mail-admin-token";

async function signIn(page: Page, path = "/") {
  await page.goto(path);
  await page.getByLabel("Admin Token", { exact: true }).fill(adminToken);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Log out", exact: true })).toBeVisible();
}

async function createScope(request: APIRequestContext, scope: string) {
  expect((await request.post("/api/admin/scopes", { headers: adminHeaders, data: { name: scope } })).status()).toBe(201);
}

async function registerAgent(request: APIRequestContext, scope: string, name: string) {
  const response = await request.post(`/api/scopes/${scope}/mailboxes`, { data: { name } });
  expect(response.status()).toBe(201);
  return await response.json() as RegisteredMailbox;
}

async function agentInbox(request: APIRequestContext, scope: string, agent: RegisteredMailbox) {
  const response = await request.get(`/api/scopes/${scope}/mailboxes/${agent.id}/inbox?unread=true&limit=100`, {
    headers: { authorization: `Bearer ${agent.token}` },
  });
  expect(response.status()).toBe(200);
  return await response.json() as MailPage;
}

test("admin sign-in validates credentials, remembers login, and discards unauthorized cache", async ({ page, request }) => {
  const protectedRequests: string[] = [];
  page.on("request", (entry) => {
    if (entry.url().includes("/api/admin/")) protectedRequests.push(entry.url());
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Admin sign-in" })).toBeVisible();
  expect(protectedRequests).toHaveLength(0);
  expect((await request.get("/api/admin/scopes")).status()).toBe(401);
  await expect(page.getByLabel("Admin Token")).toHaveAttribute("type", "password");
  await page.getByLabel("Admin Token").fill("incorrect-token");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("button", { name: "Log out" })).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), tokenKey)).toBeNull();
  await page.getByLabel("Admin Token").fill(adminToken);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();
  const scope = scopeName();
  await createScope(request, scope);
  await page.goto(`/scopes/${scope}`);
  await expect(page.getByRole("heading", { name: scope, exact: true })).toBeVisible();
  await page.evaluate((key) => localStorage.setItem(key, "expired-or-wrong-token"), tokenKey);
  // Manual refresh must read the current credential, not a captured login token.
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Admin sign-in" })).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), tokenKey)).toBeNull();
  await page.getByLabel("Admin Token").fill(adminToken);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: scope, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("heading", { name: "Admin sign-in" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Scopes" })).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), tokenKey)).toBeNull();
  const agent = await registerAgent(request, scope, "not-an-admin");
  await page.getByLabel("Admin Token").fill(agent.token);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("button", { name: "Log out" })).toHaveCount(0);
});

test("onboard an agent, exchange identity-bound mail, and mark read only explicitly", async ({ page, request }) => {
  const scope = scopeName();
  await signIn(page);
  await page.getByLabel("Scope name", { exact: true }).fill(scope);
  await page.getByLabel("Scope description").fill("Personal project agents");
  await page.getByRole("button", { name: "Create scope", exact: true }).click();
  await expect(page.getByRole("heading", { name: scope, exact: true })).toBeVisible();
  await expect(page.getByLabel("Agent onboarding prompt")).toHaveValue(new RegExp(scope));
  expect(await page.getByLabel("Agent onboarding prompt").inputValue()).toContain("curl");
  await page.getByRole("button", { name: "Copy onboarding prompt" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Copied onboarding|Copy unavailable/ })).toBeVisible();
  const peer = await registerAgent(request, scope, "peer");
  await page.getByLabel("To", { exact: true }).fill("peer");
  await page.getByLabel("Subject (optional)").fill("Question");
  await page.getByLabel("Body", { exact: true }).fill("Please review this.\n\n  Keep the indentation.");
  const directory = page.getByRole("region", { name: "Mailbox directory" });
  await expect(directory.getByRole("button", { name: /^peer · #2/ })).toBeVisible({ timeout: 12_000 });
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("Please review this.\n\n  Keep the indentation.");
  await page.getByRole("button", { name: "Send mail", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /Sent mail #/ })).toBeVisible();
  const inbox = await agentInbox(request, scope, peer);
  expect(inbox.items).toHaveLength(1);
  const original = inbox.items[0]!;
  expect(original.from).toEqual({ id: 1, name: "user" });
  expect(original.read_at).toBeNull();
  await directory.getByRole("button", { name: /^peer · #2/ }).click();
  await page.getByRole("button", { name: /Question.*Unread/ }).click();
  const message = page.getByRole("article", { name: `Mail #${original.id}`, exact: true });
  await expect(message.locator("pre")).toHaveText("Please review this.\n\n  Keep the indentation.");
  expect((await agentInbox(request, scope, peer)).items.map((mail) => mail.id)).toContain(original.id);
  await message.getByRole("button", { name: "Mark read", exact: true }).click();
  await expect(message.getByText(/^Read /)).toBeVisible();
  expect((await agentInbox(request, scope, peer)).items).toHaveLength(0);
  const response = await request.post(`/api/scopes/${scope}/mail`, {
    headers: { authorization: `Bearer ${peer.token}` },
    data: { to: ["user"], subject: "Re: Question", body: "Reviewed.\nEverything looks good.", reply_to: original.id },
  });
  expect(response.status()).toBe(201);
  const reply = await response.json() as Mail;
  await directory.getByRole("button", { name: /^user · #1/ }).click();
  await page.getByRole("button", { name: "Unread", exact: true }).click();
  await page.getByRole("button", { name: /Re: Question.*Unread/ }).click({ timeout: 12_000 });
  const replyArticle = page.getByRole("article", { name: `Mail #${reply.id}`, exact: true });
  await expect(replyArticle.locator("pre")).toHaveText("Reviewed.\nEverything looks good.");
  await replyArticle.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("user · #1");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("peer");
  await page.getByLabel("To", { exact: true }).fill("2, user");
  await page.getByLabel("Body", { exact: true }).fill("Thank you both.");
  await page.getByRole("button", { name: "Send mail", exact: true }).click();
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("");
  const sent = await (await request.get(`/api/admin/scopes/${scope}/mailboxes/user/sent?order=desc`, { headers: adminHeaders })).json() as MailPage;
  expect(sent.items[0]!.to.map((item) => item.id).sort()).toEqual([1, 2]);
  expect(sent.items[0]!.reply_to).toBe(reply.id);
});

test("registration reveals tokens once, reset invalidates old token, and failed sends preserve drafts", async ({ page, request }) => {
  const scope = scopeName();
  await createScope(request, scope);
  await signIn(page, `/scopes/${scope}`);
  await page.getByLabel("Mailbox name", { exact: true }).fill("helper");
  await page.getByRole("button", { name: "Register mailbox", exact: true }).click();
  const disclosure = page.getByRole("region", { name: "Mailbox token", exact: true });
  await expect(disclosure).toBeVisible();
  const oldToken = await disclosure.getByLabel("Mailbox token", { exact: true }).inputValue();
  expect(oldToken.length).toBeGreaterThan(10);
  expect((await request.get(`/api/scopes/${scope}/mailboxes/helper/inbox`, { headers: { authorization: `Bearer ${oldToken}` } })).status()).toBe(200);
  await disclosure.getByRole("button", { name: "Copy mailbox token" }).click();
  await expect(disclosure.getByRole("status")).toBeVisible();
  await disclosure.getByRole("button", { name: "I saved the token" }).click();
  await expect(disclosure).toHaveCount(0);
  const directory = page.getByRole("region", { name: "Mailbox directory" });
  expect((await directory.textContent())?.includes(oldToken)).toBe(false);
  await directory.getByRole("button", { name: /^helper · #2/ }).click();
  await page.getByRole("button", { name: "Reset mailbox token", exact: true }).click();
  await expect(disclosure.getByText(/old token is now invalid/i)).toBeVisible();
  const replacement = await disclosure.getByLabel("Mailbox token", { exact: true }).inputValue();
  expect(replacement === oldToken).toBe(false);
  expect((await request.get(`/api/scopes/${scope}/mailboxes/helper/inbox`, { headers: { authorization: `Bearer ${oldToken}` } })).status()).toBe(401);
  expect((await request.get(`/api/scopes/${scope}/mailboxes/helper/inbox`, { headers: { authorization: `Bearer ${replacement}` } })).status()).toBe(200);
  await disclosure.getByRole("button", { name: "I saved the token" }).click();
  await page.getByLabel("Mailbox name", { exact: true }).fill("helper");
  await page.getByRole("button", { name: "Register mailbox", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Mailbox name", { exact: true })).toHaveValue("helper");
  await page.getByLabel("Mailbox name", { exact: true }).fill("other");
  await page.getByRole("button", { name: "Register mailbox", exact: true }).click();
  await expect(disclosure).toBeVisible();
  await page.getByRole("link", { name: "Agent Mail", exact: true }).click();
  await expect(disclosure).toHaveCount(0);
  await page.getByRole("navigation", { name: "Scopes" }).getByRole("link", { name: new RegExp(scope) }).click();
  await expect(disclosure).toHaveCount(0);
  await directory.getByRole("button", { name: /^helper · #2/ }).click();
  await page.getByLabel("To", { exact: true }).fill("missing-agent");
  await page.getByLabel("Body", { exact: true }).fill("Draft should survive.\n<script>plain text</script>");
  await page.getByRole("button", { name: "Send mail", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("Draft should survive.\n<script>plain text</script>");
  await page.getByLabel("To", { exact: true }).fill("helper; 3");
  await page.getByRole("button", { name: "Send mail", exact: true }).click();
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("");
  const sent = await (await request.get(`/api/admin/scopes/${scope}/mailboxes/user/sent?order=desc`, { headers: adminHeaders })).json() as MailPage;
  expect(sent.items[0]!.from).toEqual({ id: 1, name: "user" });
  expect(sent.items[0]!.body).toBe("Draft should survive.\n<script>plain text</script>");
  await page.getByRole("button", { name: "Reset mailbox token", exact: true }).click();
  await expect(disclosure).toBeVisible();
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(disclosure).toHaveCount(0);
  await signIn(page, `/scopes/${scope}`);
  await expect(disclosure).toHaveCount(0);
});

test("load older mail beyond the recent page without marking it read", async ({ page, request }) => {
  const scope = scopeName();
  const root = `/api/admin/scopes/${scope}`;
  await createScope(request, scope);
  for (let index = 0; index < 51; index++) {
    expect((await request.post(`${root}/mail`, {
      headers: adminHeaders, data: { to: [1], subject: `Batch item ${index}`, body: `Body ${index}` },
    })).status()).toBe(201);
  }
  await signIn(page, `/scopes/${scope}`);
  const rows = page.getByRole("button", { name: /^Batch item / });
  await expect(rows).toHaveCount(50);
  await expect(page.getByRole("button", { name: /^Batch item 0 / })).toHaveCount(0);
  await page.getByRole("button", { name: "Load older mail", exact: true }).click();
  await expect(rows).toHaveCount(51);
  await page.getByRole("button", { name: /^Batch item 0 / }).click();
  await expect(page.getByRole("article").locator("pre")).toHaveText("Body 0");
  const unread = await (await request.get(`${root}/mailboxes/user/inbox?unread=true&limit=100`, { headers: adminHeaders })).json() as MailPage;
  expect(unread.items).toHaveLength(51);
});

test("drafts survive navigation; all GUI replies stay user-owned; original mail and comfortable sizes", async ({ page, request }) => {
  const scope = scopeName();
  await createScope(request, scope);
  const helper = await registerAgent(request, scope, "helper");
  const other = await registerAgent(request, scope, "other");
  const originalResponse = await request.post(`/api/scopes/${scope}/mail`, {
    headers: { authorization: `Bearer ${helper.token}` },
    data: { to: ["other"], subject: "Original review", body: "Original context.\n\n  Plain text only." },
  });
  expect(originalResponse.status()).toBe(201);
  const original = await originalResponse.json() as Mail;
  const incomingResponse = await request.post(`/api/scopes/${scope}/mail`, {
    headers: { authorization: `Bearer ${other.token}` },
    data: { to: ["user"], subject: "Review result", body: "For your information.", reply_to: original.id },
  });
  expect(incomingResponse.status()).toBe(201);
  const incoming = await incomingResponse.json() as Mail;
  expect((await request.post(`/api/admin/scopes/${scope}/mail`, {
    headers: adminHeaders, data: { to: ["helper", "other"], subject: "Dispatch", body: "Please coordinate." },
  })).status()).toBe(201);
  await signIn(page, `/scopes/${scope}`);
  const directory = page.getByRole("region", { name: "Mailbox directory" });
  await expect(page.getByLabel("From", { exact: true })).toHaveAttribute("readonly", "");
  await page.getByLabel("To", { exact: true }).fill("other");
  await page.getByLabel("Subject (optional)").fill("Unfinished draft");
  await page.getByLabel("Body", { exact: true }).fill("Keep my unfinished response.\n  Including whitespace.");
  await directory.getByRole("button", { name: /^helper · #2/ }).click();
  await page.getByRole("button", { name: "Sent", exact: true }).click();
  await page.getByRole("button", { name: /^Original review/ }).click();
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("user · #1");
  await expect(page.getByLabel("Subject (optional)")).toHaveValue("Unfinished draft");
  await page.getByRole("article").getByRole("button", { name: "Reply", exact: true }).click();
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("helper");
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("Keep my unfinished response.\n  Including whitespace.");
  await directory.getByRole("button", { name: /^user · #1/ }).click();
  await page.getByRole("button", { name: "Sent", exact: true }).click();
  await page.getByRole("button", { name: /^Dispatch/ }).click();
  await page.getByRole("article").getByRole("button", { name: "Reply", exact: true }).click();
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("helper, other");
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await directory.getByRole("button", { name: /^other · #3/ }).click();
  await directory.getByRole("button", { name: /^user · #1/ }).click();
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("helper, other");
  await page.getByRole("button", { name: /^Review result/ }).click();
  const article = page.getByRole("article", { name: `Mail #${incoming.id}`, exact: true });
  await article.getByRole("button", { name: `In reply to #${original.id}`, exact: true }).click();
  const originalSection = page.getByRole("region", { name: `Original mail #${original.id}`, exact: true });
  await expect(originalSection.locator("pre")).toHaveText("Original context.\n\n  Plain text only.");
  await expect(originalSection.getByText("helper · #2", { exact: true })).toBeVisible();
  await expect(originalSection.getByRole("button", { name: "Mark read" })).toHaveCount(0);
  expect((await agentInbox(request, scope, other)).items.map((mail) => mail.id)).toContain(original.id);
  const sizes = await page.evaluate(() => ({
    base: getComputedStyle(document.body).fontSize,
    mail: getComputedStyle(document.querySelector(".mail-body")!).fontSize,
    input: getComputedStyle(document.querySelector("#compose-body")!).fontSize,
    button: getComputedStyle(document.querySelector(".compose > button")!).fontSize,
  }));
  expect(parseFloat(sizes.base)).toBeGreaterThanOrEqual(16);
  expect(parseFloat(sizes.mail)).toBeGreaterThanOrEqual(16);
  expect(parseFloat(sizes.input)).toBeGreaterThanOrEqual(16);
  expect(parseFloat(sizes.button)).toBeGreaterThanOrEqual(15);
  await page.screenshot({ path: "tmp/swiss-mailbox-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "tmp/swiss-mailbox-narrow.png", fullPage: true });
  await article.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("user · #1");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("other");
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("Keep my unfinished response.\n  Including whitespace.");
  await page.getByRole("button", { name: "Send mail", exact: true }).click();
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("");
  const sent = await (await request.get(`/api/admin/scopes/${scope}/mailboxes/user/sent?order=desc`, { headers: adminHeaders })).json() as MailPage;
  expect(sent.items[0]!.from).toEqual({ id: 1, name: "user" });
  expect(sent.items[0]!.to.map((recipient) => recipient.name)).toEqual(["other"]);
  expect(sent.items[0]!.reply_to).toBe(incoming.id);
});
