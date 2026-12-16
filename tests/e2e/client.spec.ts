import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { test, expect } from "@playwright/test";
import type { MailPage } from "../../src/contracts/index";

const execute = promisify(execFile);
const entry = path.resolve("dist/server/main.js");
const headers = { authorization: "Bearer test-admin-token" };

test("two CLI contexts share a directory but never a default identity", async ({ request, baseURL, page: browser }, testInfo) => {
  const scope = `cli-${Date.now()}`;
  const admin = `/api/admin/scopes/${scope}`;
  const joinURL = `${baseURL}/join/${scope}`;
  const home = testInfo.outputPath("client");
  async function sam(...args: string[]) {
    const { stdout } = await execute(process.execPath, [entry, ...args], {
      env: { ...process.env, SAM_HOME: home }, timeout: 10_000,
    });
    return stdout;
  }
  async function invite(name: string) {
    const response = await request.get(`${admin}/mailboxes/${name}/invite`, { headers });
    expect(response.ok()).toBeTruthy();
    const url: string = (await response.json()).url;
    return { url, code: url.split("/").at(-1)! };
  }

  expect((await request.post("/api/admin/scopes", { headers, data: { name: scope } })).ok()).toBeTruthy();
  expect((await sam("--version")).trim()).toMatch(/^\d+\.\d+\.\d+/);
  expect(await sam("--help")).toContain("--mailbox");
  await expect(sam("unknown-cmd")).rejects.toThrow(/unknown command/i);
  await expect(sam("discover")).rejects.toThrow(/Missing mailbox code/i);

  const instructionsText = await sam("instructions", joinURL);
  expect(instructionsText).toContain(`# Agent Mail (SAM) · ${scope}`);
  expect(instructionsText).toContain(`sam join ${joinURL}`);
  expect(instructionsText).toContain("1–600 seconds per request");
  await expect(sam("instructions", `${baseURL}/not-a-join-link`)).rejects.toThrow();
  const joined = await sam("join", joinURL, "backend", "API work");
  const backend = await invite("backend");
  expect(joined).toContain(backend.code);
  await expect(sam("join", joinURL, "backend")).rejects.toThrow(/already exists/i);
  await request.post(`${admin}/mailboxes`, { headers, data: { name: "reviewer" } });
  const reviewer = await invite("reviewer");
  expect(await sam("join", reviewer.url)).toContain(reviewer.code);
  const privateInstructions = await sam("instructions", reviewer.url);
  expect(privateInstructions).toContain('work as "reviewer"');
  expect(privateInstructions).toContain(`sam -m ${reviewer.code} me`);
  expect(privateInstructions).not.toContain(`sam join ${joinURL}`);
  expect(await sam("-m", backend.code, "me")).toContain("backend");
  await expect(sam(backend.code, "me")).rejects.toThrow(/unknown command/i);
  await expect(sam("-m", backend.code, "status")).rejects.toThrow(/unknown command/i);
  await expect(sam("-m", backend.code, "reply-all", "1", "no")).rejects.toThrow(/unknown command/i);
  await expect(sam("-m", "backend", "inbox")).rejects.toThrow(/Invalid mailbox code/i);

  const body = "Check the API.\n  Keep indentation.";
  await sam("-m", backend.code, "send", "reviewer", body);
  const inbox = `${admin}/mailboxes/reviewer/inbox?unread=true`;
  const page = (await (await request.get(inbox, { headers })).json()) as MailPage;
  expect(page.items).toMatchObject([{ from: { name: "backend" }, body }]);
  const id = String(page.items[0]!.id);
  expect(await sam("-m", reviewer.code, "wait", "2")).toContain(id);
  expect(await sam("-m", reviewer.code, "inbox", id)).toContain(body);
  expect((await (await request.get(inbox, { headers })).json()).items).toEqual([]);
  await sam("-m", reviewer.code, "reply", id, "--all", "Reviewed");
  expect(await sam("-m", backend.code, "thread", id)).toContain("Reviewed");
  await browser.goto(backend.url);
  await browser.getByRole("button", { name: /Unread.*reviewer/i }).click();
  await expect(browser.getByRole("region", { name: "Conversation" })).toContainText("Reviewed");
  await browser.getByLabel("Reply body").fill("Thanks from the browser");
  await browser.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(browser.getByText(/Replied with mail/)).toBeVisible();
  expect(await sam("-m", reviewer.code, "wait", "2")).toContain("Thanks from the browser");
  await request.post(`${admin}/mailboxes/reviewer/token`, { headers, data: {} });
  await expect(sam("-m", reviewer.code, "me")).rejects.toThrow();
});
