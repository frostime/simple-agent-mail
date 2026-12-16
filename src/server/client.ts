import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { DirectoryMailbox, Mail, Mailbox, MailPage, RegisteredMailbox } from "../contracts/index.js";
import { samHome } from "./bootstrap/config.js";

export const CODE_PATTERN = /^[2-9][a-z0-9]{4}$/;

function createApi(code: string) {
  const root = loadRoot(code);
  return {
    root,
    call: <T>(route: string, body?: unknown, timeoutMs?: number) => request<T>(root, route, code, body, timeoutMs),
  };
}

export async function showMailboxStatus(code: string): Promise<void> {
  const { root, call } = createApi(code);
  const me = await call<Mailbox>("/me");
  console.log(`${me.name} (#${me.id}) in ${me.scope} at ${new URL(root).origin} · ${me.unread_count} unread`);
}

export async function discoverMailboxes(code: string): Promise<void> {
  const { call } = createApi(code);
  const { items } = await call<{ items: DirectoryMailbox[] }>("/mailboxes");
  for (const box of items) console.log(`#${box.id}  ${box.name}  ${preview(box.description)}`.trimEnd());
}

export async function listOrReadInbox(code: string, options: { id?: string | undefined; unread?: boolean | undefined }): Promise<void> {
  if (options.id !== undefined && options.unread) {
    throw new Error("Cannot combine a mail ID with --unread.");
  }
  const { call } = createApi(code);
  if (options.id !== undefined) {
    const id = positive(options.id, "mail ID");
    const [mail, me] = await Promise.all([call<Mail>(`/mail/${id}`), call<Mailbox>("/me")]);
    console.log(`${heading(mail)}\n\n${mail.body}`);
    if (mail.to.some((peer) => peer.id === me.id)) await call("/me/read", { mail_ids: [id] });
    return;
  }
  const query = options.unread ? "unread=true" : "order=desc";
  const page = await call<MailPage>(`/me/inbox?${query}&limit=20`);
  printList(page.items, true);
  if (page.has_more) console.log("Showing 20 messages. Use inbox --unread to check pending mail.");
}

export async function listSent(code: string): Promise<void> {
  const { call } = createApi(code);
  const page = await call<MailPage>("/me/sent?order=desc&limit=20");
  printList(page.items, false);
  if (page.has_more) console.log("Showing 20 messages.");
}

export async function sendMail(code: string, target: string, body: string): Promise<void> {
  const { call } = createApi(code);
  const text = body === "-" ? readFileSync(0, "utf8") : body;
  const mail = await call<Mail>("/mail", { to: target.split(",").map((name) => name.trim()), body: text });
  console.log(`Sent ${heading(mail)}`);
}

export async function replyMail(code: string, idArg: string, body: string, replyAll = false): Promise<void> {
  const { call } = createApi(code);
  const text = body === "-" ? readFileSync(0, "utf8") : body;
  const mail = await call<Mail>(`/mail/${positive(idArg, "mail ID")}/reply`, { body: text, reply_all: replyAll });
  console.log(`Sent ${heading(mail)}`);
}

export async function showThread(code: string, idArg: string): Promise<void> {
  const { call } = createApi(code);
  const { items } = await call<{ items: Mail[] }>(`/mail/${positive(idArg, "mail ID")}/thread`);
  printList(items);
}

export async function waitForMail(code: string, secondsArg?: string): Promise<void> {
  const seconds = positive(secondsArg ?? "300", "wait seconds");
  if (!Number.isSafeInteger(seconds)) throw new Error("Wait seconds must be a finite positive integer.");
  const { call } = createApi(code);
  // Keep individual HTTP waits short without returning control to the model between them.
  const deadline = performance.now() + seconds * 1000;
  let remaining = seconds;
  while (remaining > 0) {
    const interval = Math.min(60, remaining);
    const { items } = await call<MailPage>(`/me/wait?seconds=${interval}`, undefined, (interval + 30) * 1000);
    if (items.length) {
      printList(items, true);
      return;
    }
    remaining = Math.ceil((deadline - performance.now()) / 1000);
  }
  console.log(`No unread mail after ${seconds}s.`);
}

export async function fetchInstructions(link: string): Promise<void> {
  const url = parseHttpUrl(link);
  const match = /^\/(?:join\/([a-z][a-z0-9-]*)|m\/([a-z][a-z0-9-]*)\/([a-z0-9]+))\/?$/.exec(url.pathname);
  if (!match) throw new Error("Expected an invitation URL like <base>/join/<scope> or <base>/m/<scope>/<code>.");
  const scope = match[1] ?? match[2]!;
  const token = match[3];
  const response = await fetch(`${url.origin}/api/scopes/${scope}/instructions`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(await extractErrorMessage(response));
  console.log(await response.text());
}

export async function joinMailbox(link: string, name?: string, description?: string): Promise<void> {
  const url = parseHttpUrl(link);
  const match = /^\/(join|m)\/([a-z][a-z0-9-]*)(?:\/([a-z0-9]+))?\/?$/.exec(url.pathname);
  if (!match) throw new Error("Expected an invitation URL like <base>/join/<scope> or <base>/m/<scope>/<code>.");
  const [, kind, scope, token] = match;
  const root = `${url.origin}/api/scopes/${scope}`;
  let mailbox: RegisteredMailbox;
  if (kind === "join" && !token) {
    if (!name) throw new Error("Expected a mailbox name: sam join <base>/join/<scope> <name> [description]");
    mailbox = await request<RegisteredMailbox>(root, "/mailboxes", undefined, { name, description });
  } else if (kind === "m" && token && CODE_PATTERN.test(token)) {
    if (name !== undefined || description !== undefined) {
      throw new Error("Private invitations already identify the mailbox: sam join <base>/m/<scope>/<code>");
    }
    mailbox = { ...await request<Mailbox>(root, "/me", token), token };
  } else {
    throw new Error("Invalid invitation URL.");
  }

  // No current identity: each command must explicitly select the mailbox it means.
  const code = mailbox.token;
  if (!CODE_PATTERN.test(code)) throw new Error("Server returned an invalid mailbox code.");
  const file = mailboxPath(code);
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(file, root, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    if (loadRoot(code) !== root) throw new Error("This code already refers to a different workspace. Ask the user for a fresh invitation.");
  }
  console.log(`Joined ${scope} as ${mailbox.name} (#${mailbox.id}). Mailbox code: ${code}
Keep this code verbatim in this conversation and pass it with -m on every command. Show it to the user; never put it in mail.
Next: sam -m ${code} discover · sam -m ${code} inbox · sam --help`);
}

function parseHttpUrl(link: string): URL {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw new Error(`Invalid URL '${link}'.`);
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Expected an HTTP or HTTPS invitation.");
  return url;
}

function mailboxPath(code: string) {
  return path.join(samHome(), "mailboxes", code);
}

function loadRoot(code: string) {
  try {
    return readFileSync(mailboxPath(code), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    throw new Error("Unknown local mailbox. Use 'sam join' with the invitation from the user.");
  }
}

async function extractErrorMessage(response: Response): Promise<string> {
  const text = await response.text();
  try {
    const data = JSON.parse(text) as { error?: { message?: string } };
    if (data.error?.message) return data.error.message;
  } catch { /* ignore non-JSON error body */ }
  return response.statusText ? `HTTP ${response.status}: ${response.statusText}` : `HTTP ${response.status}`;
}

async function request<T>(root: string, route: string, token?: string, body?: unknown, timeoutMs = 30_000): Promise<T> {
  const response = await fetch(root + route, {
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(body !== undefined && { "content-type": "application/json" }),
    },
    ...(body !== undefined && { method: "POST", body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(await extractErrorMessage(response));
  const text = await response.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Unexpected non-JSON response from ${root + route}.`);
  }
}

function positive(value: string, label: string): number {
  if (!/^[1-9]\d*$/.test(value)) throw new Error(`Invalid ${label} '${value}'.`);
  return Number(value);
}

function heading(mail: Mail) {
  const to = mail.to.map((peer) => peer.name).join(", ");
  const time = mail.created_at.slice(0, 16).replace("T", " ") + "Z";
  return `#${mail.id} ${time} ${mail.from.name} → ${to}${mail.subject ? ` · ${preview(mail.subject)}` : ""}`;
}

function preview(text: string) {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 120 ? line.slice(0, 119) + "…" : line;
}

function printList(items: Mail[], showUnread = false) {
  if (!items.length) console.log("No mail.");
  for (const mail of items) {
    const marker = showUnread && !mail.read_at ? "* " : "";
    console.log(`${marker}${heading(mail)}\n  ${preview(mail.body)}`);
  }
}
