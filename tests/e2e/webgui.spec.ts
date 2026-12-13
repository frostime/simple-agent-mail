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
  const response = await request.get(`/api/scopes/${scope}/me/inbox?unread=true&limit=100`, {
    headers: { authorization: `Bearer ${agent.token}` },
  });
  expect(response.status()).toBe(200);
  return await response.json() as MailPage;
}

function tokenFromInvite(url: string) {
  const match = new URL(url, "http://127.0.0.1:19787").pathname.match(/\/m\/[^/]+\/([^/]+)$/);
  if (!match) throw new Error(`Not a mailbox invitation: ${url}`);
  return decodeURIComponent(match[1]!);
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
  const onboardingText = await page.getByLabel("Agent onboarding prompt").inputValue();
  expect(onboardingText).toContain(`curl -fsS`);
  expect(onboardingText).toContain(`/api/scopes/${scope}/instructions`);
  expect(onboardingText).toContain(`sam instructions`);
  expect(onboardingText).toContain(`/join/${scope}`);
  expect(onboardingText).not.toContain("## When to wait");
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
  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("Mark mail");
    expect(dialog.message()).toContain("peer");
    await dialog.dismiss();
  });
  await message.getByRole("button", { name: "Mark read", exact: true }).click();
  await expect(message.getByRole("button", { name: "Mark read", exact: true })).toBeVisible();
  expect((await agentInbox(request, scope, peer)).items.map((mail) => mail.id)).toContain(original.id);
  page.once("dialog", (dialog) => dialog.accept());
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
  let userMarkReadPrompted = false;
  const onUnexpectedDialog = () => { userMarkReadPrompted = true; };
  page.on("dialog", onUnexpectedDialog);
  await replyArticle.getByRole("button", { name: "Mark read", exact: true }).click();
  await expect(replyArticle.getByText(/^Read /)).toBeVisible();
  page.off("dialog", onUnexpectedDialog);
  expect(userMarkReadPrompted).toBe(false);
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

test("registration creates a private invitation, reset invalidates the old link, and failed sends preserve drafts", async ({ page, request }) => {
  const scope = scopeName();
  await createScope(request, scope);
  await signIn(page, `/scopes/${scope}`);
  await page.getByLabel("Mailbox name", { exact: true }).fill("helper");
  await page.getByRole("button", { name: "Register mailbox", exact: true }).click();
  const invitation = page.getByRole("region", { name: "Private invitation", exact: true });
  await expect(invitation).toBeVisible();
  const oldUrl = await invitation.getByLabel("Private invitation link", { exact: true }).inputValue();
  const oldToken = tokenFromInvite(oldUrl);
  expect(oldToken).toMatch(/^[a-z0-9]{5}$/);
  expect((await request.get(`/api/scopes/${scope}/me/inbox`, { headers: { authorization: `Bearer ${oldToken}` } })).status()).toBe(200);
  await invitation.getByRole("button", { name: "Copy private invitation" }).click();
  await expect(invitation.getByRole("status")).toBeVisible();
  const directory = page.getByRole("region", { name: "Mailbox directory" });
  expect((await directory.textContent())?.includes(oldToken)).toBe(false);
  await directory.getByRole("button", { name: /^helper · #2/ }).click();
  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("Reset the invitation");
    expect(dialog.message()).toContain("helper");
    await dialog.dismiss();
  });
  await invitation.getByRole("button", { name: "Reset invitation", exact: true }).click();
  await expect(invitation.getByLabel("Private invitation link", { exact: true })).toHaveValue(oldUrl);
  page.once("dialog", (dialog) => dialog.accept());
  await invitation.getByRole("button", { name: "Reset invitation", exact: true }).click();
  await expect(invitation.getByText(/old link no longer works/i)).toBeVisible();
  await expect(invitation.getByLabel("Private invitation link", { exact: true })).not.toHaveValue(oldUrl);
  const replacementUrl = await invitation.getByLabel("Private invitation link", { exact: true }).inputValue();
  const replacement = tokenFromInvite(replacementUrl);
  expect(replacement === oldToken).toBe(false);
  expect(replacement).toMatch(/^[a-z0-9]{5}$/);
  expect((await request.get(`/api/scopes/${scope}/me/inbox`, { headers: { authorization: `Bearer ${oldToken}` } })).status()).toBe(401);
  expect((await request.get(`/api/scopes/${scope}/me/inbox`, { headers: { authorization: `Bearer ${replacement}` } })).status()).toBe(200);
  await page.getByLabel("Mailbox name", { exact: true }).fill("helper");
  await page.getByRole("button", { name: "Register mailbox", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Mailbox name", { exact: true })).toHaveValue("helper");
  await page.getByLabel("Mailbox name", { exact: true }).fill("other");
  await page.getByRole("button", { name: "Register mailbox", exact: true }).click();
  await expect(invitation).toContainText("Private invitation for other");
  await page.getByRole("link", { name: "Agent Mail", exact: true }).click();
  await expect(invitation).toHaveCount(0);
  await page.getByRole("navigation", { name: "Scopes" }).getByRole("link", { name: new RegExp(scope) }).click();
  await expect(invitation).toHaveCount(0);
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
  page.once("dialog", (dialog) => dialog.accept());
  await invitation.getByRole("button", { name: "Reset invitation", exact: true }).click();
  await expect(invitation.getByText(/old link no longer works/i)).toBeVisible();
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(invitation).toHaveCount(0);
  await signIn(page, `/scopes/${scope}`);
  await expect(invitation).toHaveCount(0);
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

test("admin deletion is permanent for all recipients, preserves replies and drafts, and supports cancel", async ({ page, request }) => {
  const scope = scopeName();
  const adminRoot = `/api/admin/scopes/${scope}`;
  const publicRoot = `/api/scopes/${scope}`;
  await createScope(request, scope);
  const peer = await registerAgent(request, scope, "peer");
  const other = await registerAgent(request, scope, "other");
  const parentResponse = await request.post(`${adminRoot}/mail`, {
    headers: adminHeaders,
    data: { to: ["peer", "other"], subject: "Delete this parent", body: "Original shared context." },
  });
  expect(parentResponse.status()).toBe(201);
  const parent = await parentResponse.json() as Mail;
  const replyResponse = await request.post(`${publicRoot}/mail`, {
    headers: { authorization: `Bearer ${peer.token}` },
    data: { to: ["user"], subject: "Surviving reply", body: "Keep this reply.\n  Its text must survive.", reply_to: parent.id },
  });
  expect(replyResponse.status()).toBe(201);
  const reply = await replyResponse.json() as Mail;
  const agentHeaders = { authorization: `Bearer ${peer.token}` };
  expect((await request.delete(`${adminRoot}/mail/${parent.id}`, { headers: agentHeaders })).status()).toBe(401);
  expect((await request.delete(adminRoot, { headers: agentHeaders })).status()).toBe(401);
  expect((await request.delete(`${publicRoot}/mail/${parent.id}`, { headers: agentHeaders })).status()).toBe(404);
  expect((await request.delete(publicRoot, { headers: agentHeaders })).status()).toBe(404);

  await signIn(page, `/scopes/${scope}`);
  await page.getByRole("button", { name: /^Surviving reply/ }).click();
  await page.getByRole("button", { name: `In reply to #${parent.id}`, exact: true }).click();
  await expect(page.getByRole("region", { name: `Original mail #${parent.id}` }).locator("pre")).toHaveText("Original shared context.");
  await page.getByRole("button", { name: "Sent", exact: true }).click();
  await page.getByRole("button", { name: /^Delete this parent/ }).click();
  const parentArticle = page.getByRole("article", { name: `Mail #${parent.id}`, exact: true });
  await parentArticle.getByRole("button", { name: "Reply", exact: true }).click();
  await page.getByLabel("Body", { exact: true }).fill("Unfinished draft.\n  Keep it exactly.");
  await expect(page.getByText(`Replying to #${parent.id}`, { exact: false })).toBeVisible();
  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("ALL recipients");
    await dialog.dismiss();
  });
  await parentArticle.getByRole("button", { name: "Delete mail", exact: true }).click();
  await expect(parentArticle).toBeVisible();
  expect((await agentInbox(request, scope, peer)).items.map((mail) => mail.id)).toContain(parent.id);
  expect((await agentInbox(request, scope, other)).items.map((mail) => mail.id)).toContain(parent.id);

  // A failed mutation must retain the detail and draft, allowing an explicit retry.
  await page.route(`**/api/admin/scopes/${scope}/mail/${parent.id}`, async (route) => {
    if (route.request().method() === "DELETE") {
      await route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "Deletion temporarily unavailable" } } });
    } else {
      await route.continue();
    }
  });
  page.once("dialog", (dialog) => dialog.accept());
  await parentArticle.getByRole("button", { name: "Delete mail", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Deletion temporarily unavailable");
  await expect(parentArticle).toBeVisible();
  await page.unroute(`**/api/admin/scopes/${scope}/mail/${parent.id}`);
  page.once("dialog", (dialog) => dialog.accept());
  await parentArticle.getByRole("button", { name: "Delete mail", exact: true }).click();
  await expect(parentArticle).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove reply link" })).toHaveCount(0);
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("peer, other");
  await expect(page.getByLabel("Subject (optional)")).toHaveValue("Re: Delete this parent");
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("Unfinished draft.\n  Keep it exactly.");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect((await agentInbox(request, scope, peer)).items).toHaveLength(0);
  expect((await agentInbox(request, scope, other)).items).toHaveLength(0);
  const sent = await (await request.get(`${adminRoot}/mailboxes/user/sent`, { headers: adminHeaders })).json() as MailPage;
  expect(sent.items).toHaveLength(0);
  const afterDeletion = await (await request.get(`${adminRoot}/mail/${reply.id}`, { headers: adminHeaders })).json() as Mail;
  expect(afterDeletion.body).toBe("Keep this reply.\n  Its text must survive.");
  expect(afterDeletion.reply_to).toBeNull();
  const counts = await (await request.get(adminRoot, { headers: adminHeaders })).json() as { unread_count: number };
  expect(counts.unread_count).toBe(1);
  const directory = page.getByRole("region", { name: "Mailbox directory" });
  await expect(directory.getByRole("button", { name: /^peer · #2 0 unread/ })).toBeVisible();
  await expect(directory.getByRole("button", { name: /^other · #3 0 unread/ })).toBeVisible();
  await page.getByRole("button", { name: "Inbox / history", exact: true }).click();
  await page.getByRole("button", { name: /^Surviving reply/ }).click();
  const replyArticle = page.getByRole("article", { name: `Mail #${reply.id}`, exact: true });
  await expect(replyArticle.locator("pre")).toHaveText("Keep this reply.\n  Its text must survive.");
  await expect(replyArticle.getByRole("button", { name: /^In reply to/ })).toHaveCount(0);

  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("All its mailboxes and mail");
    await dialog.dismiss();
  });
  await page.getByRole("button", { name: "Delete scope", exact: true }).click();
  await expect(page.getByRole("heading", { name: scope, exact: true })).toBeVisible();
  expect((await request.get(adminRoot, { headers: adminHeaders })).status()).toBe(200);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete scope", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your agent mailbox", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Scopes" }).getByRole("link", { name: new RegExp(scope) })).toHaveCount(0);
  await expect(directory).toHaveCount(0);
  await expect(page.getByLabel("Agent onboarding prompt")).toHaveCount(0);
  for (const path of [adminRoot, `${adminRoot}/mailboxes`, `${adminRoot}/instructions`, `${adminRoot}/mail/${reply.id}`]) {
    expect((await request.get(path, { headers: adminHeaders })).status()).toBe(404);
  }
});

test("delete an empty agent mailbox with confirmation, error recovery, and invitation dismissal", async ({ page, request }) => {
  const scope = scopeName();
  const adminRoot = `/api/admin/scopes/${scope}`;
  await createScope(request, scope);
  await signIn(page, `/scopes/${scope}`);
  await expect(page.getByRole("button", { name: "Delete mailbox", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reset invitation", exact: true })).toHaveCount(0);
  expect((await request.delete(`${adminRoot}/mailboxes/1`, { headers: adminHeaders })).status()).toBe(400);
  await page.getByLabel("Mailbox name", { exact: true }).fill("empty-agent");
  await page.getByRole("button", { name: "Register mailbox", exact: true }).click();
  const invitation = page.getByRole("region", { name: "Private invitation", exact: true });
  await expect(invitation).toBeVisible();
  const token = tokenFromInvite(await invitation.getByLabel("Private invitation link", { exact: true }).inputValue());
  const agentHeaders = { authorization: `Bearer ${token}` };
  expect((await request.delete(`${adminRoot}/mailboxes/2`, { headers: agentHeaders })).status()).toBe(401);
  expect((await request.delete(`/api/scopes/${scope}/mailboxes/2`, { headers: agentHeaders })).status()).toBe(404);
  const directory = page.getByRole("region", { name: "Mailbox directory" });
  await directory.getByRole("button", { name: /^empty-agent · #2/ }).click();
  await expect(page.getByText("No mail.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete mailbox", exact: true })).toBeVisible();
  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain('"empty-agent" (#2)');
    expect(dialog.message()).toContain("ALL mail it sent or received");
    await dialog.dismiss();
  });
  await page.getByRole("button", { name: "Delete mailbox", exact: true }).click();
  await expect(directory.getByRole("button", { name: /^empty-agent · #2/ })).toBeVisible();
  await expect(invitation).toBeVisible();
  await page.route(`**/api/admin/scopes/${scope}/mailboxes/2`, async (route) => {
    if (route.request().method() === "DELETE") {
      await route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "Mailbox deletion temporarily unavailable" } } });
    } else {
      await route.continue();
    }
  });
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete mailbox", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Mailbox deletion temporarily unavailable");
  await expect(directory.getByRole("button", { name: /^empty-agent · #2/ })).toBeVisible();
  await page.unroute(`**/api/admin/scopes/${scope}/mailboxes/2`);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete mailbox", exact: true }).click();
  await expect(directory.getByRole("button", { name: /^empty-agent · #2/ })).toHaveCount(0);
  await expect(directory.getByRole("button", { name: /^user · #1/ })).toHaveAttribute("aria-pressed", "true");
  await expect(invitation).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete mailbox", exact: true })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect((await request.get(`/api/scopes/${scope}/me/inbox`, { headers: agentHeaders })).status()).toBe(401);
  const recreation = await request.post(`/api/scopes/${scope}/mailboxes`, { data: { name: "empty-agent" } });
  expect(recreation.status()).toBe(410);
  expect((await recreation.json()).error.code).toBe("mailbox_deleted");
});

test("mailbox deletion removes shared sent and received mail while preserving drafts and surviving replies", async ({ page, request }) => {
  const scope = scopeName();
  const adminRoot = `/api/admin/scopes/${scope}`;
  await createScope(request, scope);
  const coder = await registerAgent(request, scope, "coder");
  const peer = await registerAgent(request, scope, "peer");
  const parentResponse = await request.post(`${adminRoot}/mail`, {
    headers: adminHeaders,
    data: { to: ["coder", "peer"], subject: "Shared assignment", body: "Assignment to both agents." },
  });
  expect(parentResponse.status()).toBe(201);
  const parent = await parentResponse.json() as Mail;
  const coderResponse = await request.post(`/api/scopes/${scope}/mail`, {
    headers: { authorization: `Bearer ${coder.token}` },
    data: { to: ["user", "peer"], subject: "Coder update", body: "This mail must also disappear." },
  });
  expect(coderResponse.status()).toBe(201);
  const coderMail = await coderResponse.json() as Mail;
  const survivorResponse = await request.post(`/api/scopes/${scope}/mail`, {
    headers: { authorization: `Bearer ${peer.token}` },
    data: { to: ["user"], subject: "Peer follow-up", body: "My independent reply remains.\n  Keep its text.", reply_to: parent.id },
  });
  expect(survivorResponse.status()).toBe(201);
  const survivor = await survivorResponse.json() as Mail;
  await signIn(page, `/scopes/${scope}`);
  await page.getByRole("button", { name: /^Peer follow-up/ }).click();
  await page.getByRole("button", { name: `In reply to #${parent.id}`, exact: true }).click();
  await expect(page.getByRole("region", { name: `Original mail #${parent.id}` })).toBeVisible();
  const directory = page.getByRole("region", { name: "Mailbox directory" });
  await directory.getByRole("button", { name: /^coder · #2/ }).click();
  await page.getByRole("button", { name: /^Shared assignment/ }).click();
  await page.getByRole("article").getByRole("button", { name: "Reply", exact: true }).click();
  await page.getByLabel("Body", { exact: true }).fill("Draft to the deleted agent.\n  Preserve it.");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete mailbox", exact: true }).click();
  await expect(directory.getByRole("button", { name: /^coder · #2/ })).toHaveCount(0);
  await expect(directory.getByRole("button", { name: /^user · #1/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Remove reply link" })).toHaveCount(0);
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("coder, peer");
  await expect(page.getByLabel("Subject (optional)")).toHaveValue("Re: Shared assignment");
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("Draft to the deleted agent.\n  Preserve it.");
  await expect(page.getByRole("button", { name: /^Coder update/ })).toHaveCount(0);
  await expect(directory.getByRole("button", { name: /^peer · #3 0 unread/ })).toBeVisible();
  await page.getByRole("button", { name: /^Peer follow-up/ }).click();
  const article = page.getByRole("article", { name: `Mail #${survivor.id}`, exact: true });
  await expect(article.locator("pre")).toHaveText("My independent reply remains.\n  Keep its text.");
  await expect(article.getByRole("button", { name: /^In reply to/ })).toHaveCount(0);
  for (const id of [parent.id, coderMail.id]) {
    expect((await request.get(`${adminRoot}/mail/${id}`, { headers: adminHeaders })).status()).toBe(404);
  }
  expect((await agentInbox(request, scope, peer)).items).toHaveLength(0);
  const sent = await (await request.get(`${adminRoot}/mailboxes/user/sent`, { headers: adminHeaders })).json() as MailPage;
  expect(sent.items).toHaveLength(0);
  const counts = await (await request.get(adminRoot, { headers: adminHeaders })).json() as { mailbox_count: number; unread_count: number };
  expect(counts).toMatchObject({ mailbox_count: 2, unread_count: 1 });
  const sendResponse = page.waitForResponse((response) => response.url().endsWith(`${adminRoot}/mail`) && response.request().method() === "POST");
  await page.getByRole("button", { name: "Send mail", exact: true }).click();
  expect((await sendResponse).status()).toBe(410);
  await expect(page.getByRole("alert")).toHaveText("Mailbox 'coder' (#2) has been deleted.");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("coder, peer");
  await expect(page.getByLabel("Body", { exact: true })).toHaveValue("Draft to the deleted agent.\n  Preserve it.");
  const numericSend = await request.post(`${adminRoot}/mail`, { headers: adminHeaders, data: { to: [coder.id], body: "No delivery" } });
  expect(numericSend.status()).toBe(410);
  expect((await numericSend.json()).error.code).toBe("mailbox_deleted");
  expect((await request.post(`${adminRoot}/mail`, { headers: adminHeaders, data: { to: ["unknown-agent"], body: "No delivery" } })).status()).toBe(404);
});
