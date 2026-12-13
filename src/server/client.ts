import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { DirectoryMailbox, Mail, Mailbox, MailPage, RegisteredMailbox } from "../contracts/index.js";
import { samHome } from "./bootstrap/config.js";

const codePattern = /^[2-9][a-z0-9]{4}$/;
const help = `Get scope instructions: sam instructions <base>/join/<scope>
Join a new mailbox: sam join <base>/join/<scope> <name> [description]
With a private invitation from the user: sam join <base>/m/<scope>/<code>

  sam <code> status | discover | sent
  sam <code> inbox [id | --unread]
  sam <code> send <to[,to]> <body>
  sam <code> reply | reply-all <id> <body>
  sam <code> thread <id>
  sam <code> wait [seconds]    total wait for unread mail (default 300; 900 = 15 minutes)

Use '-' for a body on stdin. Listing and waiting do not mark mail read.`;

export async function runClient(argv: string[]): Promise<void> {
  const [code, action, ...args] = argv;
  if (code === "join") return join(argv.slice(1));
  if (code === "instructions") return fetchInstructions(argv.slice(1));
  if (!code || !codePattern.test(code)) throw new Error("Expected a mailbox code from 'sam join'. Run 'sam --help'.");
  if (!action || action === "help" || action === "--help") {
    console.log(help);
    return;
  }

  const root = loadRoot(code);
  const api = <T>(route: string, body?: unknown) => request<T>(root, route, code, body);
  const [target, body] = args;
  switch (action) {
    case "status": {
      if (args.length) break;
      const me = await api<Mailbox>("/me");
      console.log(`${me.name} (#${me.id}) in ${me.scope} at ${new URL(root).origin} · ${me.unread_count} unread`);
      return;
    }
    case "discover": {
      if (args.length) break;
      const { items } = await api<{ items: DirectoryMailbox[] }>("/mailboxes");
      for (const box of items) console.log(`#${box.id}  ${box.name}  ${preview(box.description)}`.trimEnd());
      return;
    }
    case "inbox":
    case "sent": {
      if (args.length > 1 || (action === "sent" && args.length)) break;
      if (target !== undefined && target !== "--unread") {
        const id = positive(target, "mail ID");
        const [mail, me] = await Promise.all([api<Mail>(`/mail/${id}`), api<Mailbox>("/me")]);
        console.log(`${heading(mail)}\n\n${mail.body}`);
        if (mail.to.some((peer) => peer.id === me.id)) await api("/me/read", { mail_ids: [id] });
        return;
      }
      const query = target === "--unread" ? "unread=true" : "order=desc";
      const page = await api<MailPage>(`/me/${action}?${query}&limit=20`);
      printList(page.items, action === "inbox");
      if (page.has_more) console.log("Showing 20 messages. Use inbox --unread to check pending mail.");
      return;
    }
    case "send":
    case "reply":
    case "reply-all": {
      if (!target || body === undefined || args.length !== 2) break;
      const text = body === "-" ? readFileSync(0, "utf8") : body;
      const mail = action === "send"
        ? await api<Mail>("/mail", { to: target.split(",").map((name) => name.trim()), body: text })
        : await api<Mail>(`/mail/${positive(target, "mail ID")}/reply`, { body: text, reply_all: action === "reply-all" });
      console.log(`Sent ${heading(mail)}`);
      return;
    }
    case "thread": {
      if (!target || args.length !== 1) break;
      const { items } = await api<{ items: Mail[] }>(`/mail/${positive(target, "mail ID")}/thread`);
      printList(items);
      return;
    }
    case "wait": {
      if (args.length > 1) break;
      const seconds = positive(target ?? "300", "wait seconds");
      if (!Number.isSafeInteger(seconds)) throw new Error("Wait seconds must be a finite positive integer.");
      // Keep individual HTTP waits short without returning control to the model between them.
      const deadline = performance.now() + seconds * 1000;
      let remaining = seconds;
      while (remaining > 0) {
        const interval = Math.min(60, remaining);
        const { items } = await api<MailPage>(`/me/wait?seconds=${interval}`);
        if (items.length) {
          printList(items, true);
          return;
        }
        remaining = Math.ceil((deadline - performance.now()) / 1000);
      }
      console.log(`No unread mail after ${seconds}s.`);
      return;
    }
  }
  throw new Error(`Invalid arguments for '${action}'.\n${help}`);
}

async function fetchInstructions(args: string[]) {
  const [link] = args;
  if (!link || link === "--help") {
    console.log(help);
    return;
  }
  if (args.length !== 1) throw new Error(help);
  const url = new URL(link);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Expected an HTTP or HTTPS invitation.");
  const match = /^\/(?:join|m)\/([a-z][a-z0-9-]*)(?:\/[a-z0-9]+)?\/?$/.exec(url.pathname);
  if (!match) throw new Error(help);
  const scope = match[1];
  const response = await fetch(`${url.origin}/api/scopes/${scope}/instructions`);
  if (!response.ok) {
    let message = response.statusText || `HTTP ${response.status}`;
    try {
      const data = await response.json() as { error?: { message?: string } };
      if (data.error?.message) message = data.error.message;
    } catch { /* ignore non-JSON error body */ }
    throw new Error(message);
  }
  console.log(await response.text());
}

async function join(args: string[]) {
  const [link, name, description] = args;
  if (!link || link === "--help") {
    console.log(help);
    return;
  }
  const url = new URL(link);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Expected an HTTP or HTTPS invitation.");
  const match = /^\/(join|m)\/([a-z][a-z0-9-]*)(?:\/([a-z0-9]+))?\/?$/.exec(url.pathname);
  if (!match) throw new Error(help);
  const [, kind, scope, token] = match;
  const root = `${url.origin}/api/scopes/${scope}`;
  let mailbox: RegisteredMailbox;
  if (kind === "join" && !token && name && args.length <= 3) {
    mailbox = await request<RegisteredMailbox>(root, "/mailboxes", undefined, { name, description });
  } else if (kind === "m" && token && codePattern.test(token) && args.length === 1) {
    mailbox = { ...await request<Mailbox>(root, "/me", token), token };
  } else {
    throw new Error(help);
  }

  // No current identity: each command must explicitly select the mailbox it means.
  const code = mailbox.token;
  if (!codePattern.test(code)) throw new Error("Server returned an invalid mailbox code.");
  const file = mailboxPath(code);
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(file, root, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    if (loadRoot(code) !== root) throw new Error("This code already refers to a different workspace. Ask the user for a fresh invitation.");
  }
  console.log(`Joined ${scope} as ${mailbox.name} (#${mailbox.id}). Keep code ${code} private.\nNext: sam ${code} discover · sam ${code} inbox · sam ${code} help`);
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

async function request<T>(root: string, route: string, token?: string, body?: unknown): Promise<T> {
  const response = await fetch(root + route, {
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(body !== undefined && { "content-type": "application/json" }),
    },
    ...(body !== undefined && { method: "POST", body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error.message);
  return data;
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
