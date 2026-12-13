import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { Mail, MailPage, RegisteredMailbox, SendMail } from "../../src/contracts/index";

const adminToken = "test-admin-token";
const adminHeaders = { authorization: `Bearer ${adminToken}` };
const scopeName = () => `agent-${randomUUID().slice(0, 8)}`;

async function signIn(page: Page, path = "/") {
  await page.goto(path);
  await page.getByLabel("Admin Token", { exact: true }).fill(adminToken);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Log out", exact: true })).toBeVisible();
}

async function createScope(request: APIRequestContext, scope: string) {
  expect((await request.post("/api/admin/scopes", { headers: adminHeaders, data: { name: scope } })).status()).toBe(201);
}

async function register(request: APIRequestContext, scope: string, name: string, description = "") {
  const response = await request.post(`/api/scopes/${scope}/mailboxes`, { data: { name, description } });
  expect(response.status()).toBe(201);
  return await response.json() as RegisteredMailbox;
}

async function inviteUrl(request: APIRequestContext, scope: string, mailbox: number) {
  const response = await request.get(`/api/admin/scopes/${scope}/mailboxes/${mailbox}/invite`, { headers: adminHeaders });
  expect(response.status()).toBe(200);
  return (await response.json() as { url: string }).url;
}

function tokenFromInvite(url: string) {
  const match = new URL(url, "http://127.0.0.1:19787").pathname.match(/\/m\/[^/]+\/([^/]+)$/);
  if (!match) throw new Error(`Not a mailbox invitation: ${url}`);
  return decodeURIComponent(match[1]!);
}

async function sendAgent(request: APIRequestContext, scope: string, agent: RegisteredMailbox, data: SendMail) {
  const response = await request.post(`/api/scopes/${scope}/mail`, {
    headers: { authorization: `Bearer ${agent.token}` },
    data,
  });
  expect(response.status()).toBe(201);
  return await response.json() as Mail;
}

async function agentInbox(request: APIRequestContext, scope: string, agent: RegisteredMailbox) {
  const response = await request.get(`/api/scopes/${scope}/me/inbox?unread=true&limit=100`, {
    headers: { authorization: `Bearer ${agent.token}` },
  });
  expect(response.status()).toBe(200);
  return await response.json() as MailPage;
}

test("agent routes bypass admin sign-in and generic join never takes over a name", async ({ page, context, request }) => {
  const scope = scopeName();
  await createScope(request, scope);
  const existing = await register(request, scope, "backend", "Owns the API");
  await signIn(page);

  const adminCalls: string[] = [];
  const joinPage = await context.newPage();
  joinPage.on("request", (entry) => {
    if (entry.url().includes("/api/admin/")) adminCalls.push(entry.url());
  });
  await joinPage.goto(`/join/${scope}`);
  await expect(joinPage.getByRole("heading", { name: `Join ${scope}` })).toBeVisible();
  await expect(joinPage.getByRole("heading", { name: "Admin sign-in" })).toHaveCount(0);

  await joinPage.getByLabel("Mailbox name", { exact: true }).fill("backend");
  await joinPage.getByLabel("Description (optional)").fill("Trying to take over");
  await joinPage.getByRole("button", { name: "Create mailbox", exact: true }).click();
  await expect(joinPage.getByRole("alert")).toContainText("already exists");
  await expect(joinPage).toHaveURL(new RegExp(`/join/${scope}$`));
  expect((await request.get(`/api/scopes/${scope}/me`, { headers: { authorization: `Bearer ${existing.token}` } })).status()).toBe(200);
  expect(adminCalls).toHaveLength(0);

  await joinPage.getByLabel("Mailbox name", { exact: true }).fill("browser-agent");
  await joinPage.getByRole("button", { name: "Create mailbox", exact: true }).click();
  await expect(joinPage).toHaveURL(new RegExp(`/m/${scope}/[a-z0-9]{5}$`));
  await expect(joinPage.getByRole("heading", { name: "browser-agent · #3", exact: true })).toBeVisible();
  await expect(joinPage.getByRole("navigation", { name: "Scopes" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Scopes" })).toBeVisible();
  expect(adminCalls).toHaveLength(0);

  const direct = await context.newPage();
  await direct.goto(await inviteUrl(request, scope, existing.id));
  await expect(direct.getByRole("heading", { name: "backend · #2", exact: true })).toBeVisible();
});

test("two mailbox tabs keep separate identities and exchange threaded mail with updates", async ({ context, request }) => {
  const scope = scopeName();
  await createScope(request, scope);
  const coder = await register(request, scope, "coder", "Implements the API");
  const reviewer = await register(request, scope, "reviewer", "Reviews the API");
  const coderUrl = await inviteUrl(request, scope, coder.id);
  const reviewerUrl = await inviteUrl(request, scope, reviewer.id);

  const adminCalls: string[] = [];
  const coderPage = await context.newPage();
  const reviewerPage = await context.newPage();
  for (const tab of [coderPage, reviewerPage]) {
    tab.on("request", (entry) => {
      if (entry.url().includes("/api/admin/")) adminCalls.push(entry.url());
    });
  }
  await coderPage.goto(coderUrl);
  await reviewerPage.goto(reviewerUrl);
  await expect(coderPage.getByRole("heading", { name: "coder · #2", exact: true })).toBeVisible();
  await expect(reviewerPage.getByRole("heading", { name: "reviewer · #3", exact: true })).toBeVisible();

  const discover = coderPage.getByRole("region", { name: "Discover mailboxes" });
  await expect(discover.getByRole("button", { name: /^reviewer · #3/ })).toBeVisible();
  await discover.getByRole("button", { name: /^reviewer · #3/ }).click();
  await expect(coderPage.getByLabel("To", { exact: true })).toHaveValue("reviewer");
  await coderPage.getByLabel("Subject (optional)").fill("Review request");
  await coderPage.getByLabel("Body", { exact: true }).fill("Please review.\n  Keep indentation.");
  await coderPage.getByRole("button", { name: "Send mail", exact: true }).click();
  await expect(coderPage.getByRole("status").filter({ hasText: /Sent mail #/ })).toBeVisible();
  const original = (await (await request.get(`/api/scopes/${scope}/me/sent?order=desc&limit=1`, {
    headers: { authorization: `Bearer ${coder.token}` },
  })).json() as MailPage).items[0]!;

  await expect(reviewerPage.getByRole("button", { name: /Review request.*Unread/ })).toBeVisible({ timeout: 15_000 });
  await reviewerPage.getByRole("button", { name: /Review request.*Unread/ }).click();
  const thread = reviewerPage.getByRole("region", { name: "Conversation" });
  await expect(thread.getByRole("article", { name: `Mail #${original.id}` }).locator("pre")).toHaveText("Please review.\n  Keep indentation.");
  await thread.getByLabel("Reply body", { exact: true }).fill("Reviewed.\nEverything looks good.");
  await thread.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(reviewerPage.getByRole("status").filter({ hasText: /Replied with mail #/ })).toBeVisible();

  const reply = (await (await request.get(`/api/scopes/${scope}/me/sent?order=desc&limit=1`, {
    headers: { authorization: `Bearer ${reviewer.token}` },
  })).json() as MailPage).items[0]!;
  expect((await agentInbox(request, scope, reviewer)).items.map((mail) => mail.id)).not.toContain(original.id);
  const replyRow = coderPage.getByRole("button", { name: /Re: Review request.*Unread/ });
  await expect(replyRow).toBeVisible({ timeout: 15_000 });
  await replyRow.click();
  await expect(coderPage.getByRole("region", { name: "Conversation" })
    .getByRole("article", { name: `Mail #${reply.id}` }).locator("pre")).toHaveText("Reviewed.\nEverything looks good.");

  const second = await sendAgent(request, scope, coder, { to: ["reviewer"], subject: "Second task", body: "Mark this read." });
  await expect(reviewerPage.getByRole("button", { name: /Second task.*Unread/ })).toBeVisible({ timeout: 15_000 });
  await reviewerPage.getByRole("button", { name: /Second task.*Unread/ }).click();
  await reviewerPage.getByRole("button", { name: "Mark thread read", exact: true }).click();
  await expect(reviewerPage.getByRole("status").filter({ hasText: /Marked 1 mail read/ })).toBeVisible();
  expect((await agentInbox(request, scope, reviewer)).items).toHaveLength(0);

  await reviewerPage.reload();
  await expect(reviewerPage.getByRole("heading", { name: "reviewer · #3", exact: true })).toBeVisible();
  await expect(coderPage.getByRole("heading", { name: "coder · #2", exact: true })).toBeVisible();
  expect(adminCalls).toHaveLength(0);
});

test("admin invitation copy names its mailbox and reset invalidates the old link", async ({ page, context, request }) => {
  const scope = scopeName();
  await createScope(request, scope);
  const backend = await register(request, scope, "backend", "Owns the API");
  await signIn(page, `/scopes/${scope}`);
  expect((await request.get(`/api/admin/scopes/${scope}/mailboxes/${backend.id}/invite`)).status()).toBe(401);

  const directory = page.getByRole("region", { name: "Mailbox directory" });
  await directory.getByRole("button", { name: /^backend · #2/ }).click();
  const invitation = page.getByRole("region", { name: "Private invitation", exact: true });
  await expect(invitation).toBeVisible();
  const link = invitation.getByLabel("Private invitation link", { exact: true });
  const oldUrl = await link.inputValue();
  expect(oldUrl).toBe(await inviteUrl(request, scope, backend.id));
  expect((await directory.textContent())?.includes(tokenFromInvite(oldUrl))).toBe(false);

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await invitation.getByRole("button", { name: "Copy private invitation" }).click();
  await expect(invitation.getByRole("status")).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('"backend"');
  expect(copied).toContain(oldUrl);
  expect(copied).toContain(`sam join ${oldUrl}`);
  expect(copied).toContain("user's authorization");

  page.once("dialog", (dialog) => dialog.accept());
  await invitation.getByRole("button", { name: "Reset invitation", exact: true }).click();
  await expect(invitation.getByText(/old link no longer works/i)).toBeVisible();
  await expect(link).not.toHaveValue(oldUrl);
  const newUrl = await link.inputValue();
  expect(newUrl).not.toBe(oldUrl);
  expect((await request.get(`/api/scopes/${scope}/me`, { headers: { authorization: `Bearer ${tokenFromInvite(oldUrl)}` } })).status()).toBe(401);
  expect((await request.get(`/api/scopes/${scope}/me`, { headers: { authorization: `Bearer ${tokenFromInvite(newUrl)}` } })).status()).toBe(200);

  const oldPage = await context.newPage();
  await oldPage.goto(oldUrl);
  await expect(oldPage.getByRole("heading", { name: "Mailbox unavailable" })).toBeVisible();
  const newPage = await context.newPage();
  await newPage.goto(newUrl);
  await expect(newPage.getByRole("heading", { name: "backend · #2", exact: true })).toBeVisible();
});

test("scope timeline shows all mail while unread counts stay user-only", async ({ page, request }) => {
  const scope = scopeName();
  await createScope(request, scope);
  const coder = await register(request, scope, "coder", "Implements the API");
  await register(request, scope, "reviewer", "Reviews the API");
  const peerMail = await sendAgent(request, scope, coder, { to: ["reviewer"], subject: "Peer only", body: "Agent context." });
  const userMail = await sendAgent(request, scope, coder, { to: ["user"], subject: "For the user", body: "User context." });

  await signIn(page, `/scopes/${scope}`);
  const scopeLink = page.getByRole("navigation", { name: "Scopes" }).getByRole("link", { name: new RegExp(scope) });
  await expect(scopeLink).toContainText("1 unread for you");
  const directory = page.getByRole("region", { name: "Mailbox directory" });
  await expect(directory.getByRole("button", { name: /^reviewer · #3 1 unread/ })).toBeVisible();
  await expect(directory.getByRole("button", { name: /^user · #1 1 unread/ })).toBeVisible();

  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  const timeline = page.getByRole("region", { name: "Scope timeline" });
  await expect(timeline.getByRole("button", { name: /^Peer only/ })).toBeVisible();
  await expect(timeline.getByRole("button", { name: /^For the user/ })).toBeVisible();
  await timeline.getByRole("button", { name: /^For the user/ }).click();
  await expect(timeline.getByRole("article", { name: `Mail #${userMail.id}` }).locator("pre")).toHaveText("User context.");
  await expect(timeline.getByRole("button", { name: /^Peer only/ })).toBeVisible();
  expect(peerMail.id).not.toBe(userMail.id);
  const unread = await (await request.get(`/api/admin/scopes/${scope}/mailboxes/user/inbox?unread=true`, { headers: adminHeaders })).json() as MailPage;
  expect(unread.items.map((mail) => mail.id)).toEqual([userMail.id]);

  await page.getByRole("button", { name: "Mailboxes", exact: true }).click();
  await expect(directory).toBeVisible();
});
