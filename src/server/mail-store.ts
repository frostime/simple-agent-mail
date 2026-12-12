import { EventEmitter } from "node:events";
import type {
  Address, CreateScope, DirectoryMailbox, Mail, Mailbox, MailboxRef, MailPage, MailQuery,
  RegisteredMailbox, RegisterMailbox, Reply, Scope, SendMail,
} from "../contracts/index.js";
import { newMailboxToken } from "./auth.js";
import { ApiError } from "./core.js";
import type { SqliteDatabase } from "./storage/sqlite/database.js";

interface MailRow {
  id: number;
  scope: string;
  sender_id: number;
  sender_name: string;
  subject: string;
  body: string;
  reply_to: number | null;
  created_at: string;
  read_at: string | null;
}

const scopeSelect = `
  SELECT s.*,
    (SELECT COUNT(*) FROM mailboxes b WHERE b.scope = s.name AND b.deleted_at IS NULL) AS mailbox_count,
    (SELECT COUNT(*) FROM deliveries d WHERE d.scope = s.name AND d.read_at IS NULL) AS unread_count,
    (SELECT COUNT(*) FROM deliveries d WHERE d.scope = s.name AND d.mailbox_id = 1 AND d.read_at IS NULL) AS user_unread_count
  FROM scopes s`;
const mailboxSelect = `
  SELECT b.scope, b.id, b.name, b.description, b.created_at,
    (SELECT COUNT(*) FROM deliveries d
     WHERE d.scope = b.scope AND d.mailbox_id = b.id AND d.read_at IS NULL) AS unread_count
  FROM mailboxes b`;
const mailFrom = "FROM mail m JOIN mailboxes sender ON sender.scope = m.scope AND sender.id = m.sender_id";

function deletedMailboxError(mailbox: MailboxRef): ApiError {
  return new ApiError(410, "mailbox_deleted", `Mailbox '${mailbox.name}' (#${mailbox.id}) has been deleted.`);
}

// SQLite owns mail and recipient read state. HTTP and the GUI share these operations.
export class MailStore {
  private readonly deliveries = new EventEmitter();

  constructor(private readonly database: SqliteDatabase) {}

  listScopes(): Scope[] {
    return this.database.prepare(scopeSelect + " ORDER BY s.name").all() as Scope[];
  }

  getScope(name: string): Scope {
    const scope = this.database.prepare(scopeSelect + " WHERE s.name = ?").get(name) as Scope | undefined;
    if (!scope) throw new ApiError(404, "scope_not_found", `Scope '${name}' does not exist.`);
    return scope;
  }

  createScope(body: CreateScope): Scope {
    return this.database.transaction(() => {
      if (this.database.prepare("SELECT 1 FROM scopes WHERE name = ?").get(body.name)) {
        throw new ApiError(409, "scope_exists", `Scope '${body.name}' already exists.`);
      }
      this.database.prepare("INSERT INTO scopes(name, description, created_at) VALUES (?, ?, ?)")
        .run(body.name, body.description ?? "", new Date().toISOString());
      this.database.prepare("INSERT INTO mailboxes(scope, id, name, description, created_at) VALUES (?, 1, 'user', 'Messages from the user', ?)")
        .run(body.name, new Date().toISOString());
      return this.getScope(body.name);
    })();
  }

  deleteScope(scope: string): void {
    const actualScope = this.getScope(scope).name;
    this.database.transaction(() => {
      this.database.prepare("DELETE FROM deliveries WHERE scope = ?").run(actualScope);
      this.database.prepare("DELETE FROM mail WHERE scope = ?").run(actualScope);
      this.database.prepare("DELETE FROM mailboxes WHERE scope = ?").run(actualScope);
      this.database.prepare("DELETE FROM scopes WHERE name = ?").run(actualScope);
    })();
  }

  listMailboxes(scope: string): Mailbox[] {
    const actualScope = this.getScope(scope).name;
    return this.database.prepare(mailboxSelect + " WHERE b.scope = ? AND b.deleted_at IS NULL ORDER BY b.id").all(actualScope) as Mailbox[];
  }

  getMailbox(scope: string, address: Address): Mailbox {
    const actualScope = this.getScope(scope).name;
    const byId = typeof address === "number" || /^\d+$/.test(address);
    const record = this.database.prepare(`SELECT id, name, deleted_at FROM mailboxes WHERE scope = ? AND ${byId ? "id" : "name"} = ?`)
      .get(actualScope, byId ? Number(address) : address) as (MailboxRef & { deleted_at: string | null }) | undefined;
    if (!record) throw new ApiError(404, "mailbox_not_found", `Mailbox '${address}' does not exist in '${actualScope}'.`);
    if (record.deleted_at !== null) throw deletedMailboxError(record);
    return this.database.prepare(mailboxSelect + " WHERE b.scope = ? AND b.id = ?").get(actualScope, record.id) as Mailbox;
  }

  listAddresses(scope: string): DirectoryMailbox[] {
    const actualScope = this.getScope(scope).name;
    return this.database.prepare("SELECT scope, id, name, description, created_at FROM mailboxes WHERE scope = ? AND deleted_at IS NULL ORDER BY id")
      .all(actualScope) as DirectoryMailbox[];
  }

  authenticateMailbox(scope: string, token: string): Mailbox {
    const actualScope = this.getScope(scope).name;
    const mailbox = this.database.prepare(mailboxSelect + " WHERE b.scope = ? AND b.token = ? AND b.deleted_at IS NULL")
      .get(actualScope, token) as Mailbox | undefined;
    if (!mailbox) throw new ApiError(401, "invalid_mailbox_token", "The mailbox token is invalid for this scope.");
    return mailbox;
  }

  deleteMailbox(scope: string, address: Address): void {
    const mailbox = this.getMailbox(scope, address);
    if (mailbox.id === 1) throw new ApiError(400, "user_mailbox", "The user mailbox cannot be deleted. Delete the scope instead.");
    this.database.transaction(() => {
      const mail = this.database.prepare(`
        SELECT m.id FROM mail m WHERE m.scope = ? AND (m.sender_id = ? OR EXISTS (
          SELECT 1 FROM deliveries d WHERE d.scope = m.scope AND d.mail_id = m.id AND d.mailbox_id = ?
        ))`).all(mailbox.scope, mailbox.id, mailbox.id) as { id: number }[];
      for (const message of mail) this.deleteMail(mailbox.scope, message.id);
      // Retain the address so future sends report deletion and IDs/names stay retired.
      this.database.prepare("UPDATE mailboxes SET deleted_at = ?, token = NULL WHERE scope = ? AND id = ?")
        .run(new Date().toISOString(), mailbox.scope, mailbox.id);
    })();
  }

  private issueToken(): string {
    const taken = this.database.prepare("SELECT 1 FROM mailboxes WHERE token = ?");
    let token = newMailboxToken();
    while (taken.get(token)) token = newMailboxToken();
    return token;
  }

  invitedMailbox(scope: string, address: Address): RegisteredMailbox {
    const mailbox = this.getMailbox(scope, address);
    if (mailbox.id === 1) throw new ApiError(400, "user_mailbox", "The user mailbox has no agent invitation.");
    const { token } = this.database.prepare("SELECT token FROM mailboxes WHERE scope = ? AND id = ?")
      .get(mailbox.scope, mailbox.id) as { token: string | null };
    if (!token) throw new ApiError(409, "reset_required", "Reset this mailbox token to create its first invitation.");
    return { ...mailbox, token };
  }

  resetMailboxToken(scope: string, address: Address): string {
    const mailbox = this.getMailbox(scope, address);
    if (mailbox.id === 1) throw new ApiError(400, "user_mailbox", "The user mailbox is managed through the WebGUI, not an agent token.");
    const token = this.issueToken();
    this.database.prepare("UPDATE mailboxes SET token = ? WHERE scope = ? AND id = ?")
      .run(token, mailbox.scope, mailbox.id);
    return token;
  }

  registerMailbox(scope: string, body: RegisterMailbox): RegisteredMailbox {
    const actualScope = this.getScope(scope).name;
    return this.database.transaction(() => {
      const existing = this.database.prepare("SELECT id, name, deleted_at FROM mailboxes WHERE scope = ? AND name = ?")
        .get(actualScope, body.name) as (MailboxRef & { deleted_at: string | null }) | undefined;
      if (existing) {
        if (existing.deleted_at !== null) throw deletedMailboxError(existing);
        throw new ApiError(409, "mailbox_exists", `Mailbox '${body.name}' already exists with ID ${existing.id}. Choose another name. Only use this mailbox if the user explicitly gives you its private invitation.`);
      }
      const { id } = this.database.prepare("SELECT COALESCE(MAX(id), 0) + 1 AS id FROM mailboxes WHERE scope = ?")
        .get(actualScope) as { id: number };
      const token = this.issueToken();
      this.database.prepare("INSERT INTO mailboxes(scope, id, name, description, created_at, token) VALUES (?, ?, ?, ?, ?, ?)")
        .run(actualScope, id, body.name, body.description ?? "", new Date().toISOString(), token);
      return { ...this.getMailbox(actualScope, id), token };
    })();
  }

  sendMail(scope: string, senderId: number, body: SendMail): Mail {
    const actualScope = this.getScope(scope).name;
    if (!body.body.trim()) throw new ApiError(400, "empty_body", "Mail body must not be blank.");
    const mail = this.database.transaction(() => {
      const sender = this.getMailbox(actualScope, senderId);
      const recipients = new Map(body.to.map((address) => {
        const mailbox = this.getMailbox(actualScope, address);
        return [mailbox.id, mailbox] as const;
      }));
      if (body.reply_to !== undefined) this.getMail(actualScope, body.reply_to, sender.id === 1 ? undefined : sender.id);
      const result = this.database.prepare(`
        INSERT INTO mail(scope, sender_id, subject, body, reply_to, created_at, thread_root)
        VALUES (?, ?, ?, ?, ?, ?, (SELECT COALESCE(thread_root, id) FROM mail WHERE id = ?))`)
        .run(actualScope, sender.id, body.subject ?? "", body.body, body.reply_to ?? null, new Date().toISOString(), body.reply_to ?? null);
      const id = Number(result.lastInsertRowid);
      const deliver = this.database.prepare("INSERT INTO deliveries(scope, mail_id, mailbox_id) VALUES (?, ?, ?)");
      for (const recipient of recipients.values()) deliver.run(actualScope, id, recipient.id);
      return this.getMail(actualScope, id);
    })();
    for (const recipient of mail.to) this.deliveries.emit(`${mail.scope}:${recipient.id}`);
    return mail;
  }

  reply(sender: Mailbox, id: number, input: Reply): Mail {
    const parent = this.getMail(sender.scope, id, sender.id);
    const participants = input.reply_all || parent.from.id === sender.id ? [parent.from, ...parent.to] : [parent.from];
    const others = participants.filter((peer) => peer.id !== sender.id);
    const subject = parent.subject && !/^re:/i.test(parent.subject) ? "Re: " + parent.subject : parent.subject;
    const reply = this.sendMail(sender.scope, sender.id, {
      to: others.length ? others.map((peer) => peer.id) : [sender.id],
      subject, body: input.body, reply_to: id,
    });
    if (parent.to.some((peer) => peer.id === sender.id)) this.markRead(sender.scope, sender.id, [id]);
    return reply;
  }

  thread(viewer: Mailbox, id: number): Mail[] {
    this.getMail(viewer.scope, id, viewer.id);
    const rows = this.database.prepare(`
      SELECT m.*, sender.name AS sender_name, d.read_at ${mailFrom}
      LEFT JOIN deliveries d ON d.mail_id = m.id AND d.mailbox_id = ?
      WHERE m.scope = ? AND (m.sender_id = ? OR d.mail_id IS NOT NULL)
        AND COALESCE(m.thread_root, m.id) = (SELECT COALESCE(thread_root, id) FROM mail WHERE id = ?)
      ORDER BY m.id`).all(viewer.id, viewer.scope, viewer.id, id) as MailRow[];
    return rows.map((row) => this.toMail(row));
  }

  // The unread check and listener registration happen in the same synchronous turn.
  async waitForMail(owner: Mailbox, seconds: number, signal: AbortSignal): Promise<void> {
    if (owner.unread_count || signal.aborted) return;
    const key = `${owner.scope}:${owner.id}`;
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", finish);
        this.deliveries.off(key, finish);
        resolve();
      };
      const timer = setTimeout(finish, seconds * 1000);
      signal.addEventListener("abort", finish);
      this.deliveries.once(key, finish);
    });
  }

  getMail(scope: string, id: number, viewerId?: number): Mail {
    const actualScope = this.getScope(scope).name;
    const row = this.database.prepare(`SELECT m.*, sender.name AS sender_name ${mailFrom} WHERE m.scope = ? AND m.id = ?`)
      .get(actualScope, id) as MailRow | undefined;
    if (!row) throw new ApiError(404, "mail_not_found", `Mail ${id} does not exist in '${actualScope}'.`);
    if (viewerId !== undefined && row.sender_id !== viewerId) {
      const delivery = this.database.prepare("SELECT 1 FROM deliveries WHERE scope = ? AND mail_id = ? AND mailbox_id = ?")
        .get(actualScope, id, viewerId);
      if (!delivery) throw new ApiError(403, "mail_forbidden", "You can only inspect mail you sent or received.");
    }
    return this.toMail({ ...row, read_at: null });
  }

  deleteMail(scope: string, id: number): void {
    const mail = this.getMail(scope, id);
    this.database.transaction(() => {
      // Keep replies as mail in their own right when their parent is deleted.
      this.database.prepare("UPDATE mail SET reply_to = NULL WHERE scope = ? AND reply_to = ?").run(mail.scope, id);
      this.database.prepare("DELETE FROM deliveries WHERE scope = ? AND mail_id = ?").run(mail.scope, id);
      this.database.prepare("DELETE FROM mail WHERE scope = ? AND id = ?").run(mail.scope, id);
    })();
  }

  listMail(scope: string, query: MailQuery, folder?: { inbox: Address } | { sent: Address }): MailPage {
    const actualScope = this.getScope(scope).name;
    const mailbox = folder && this.getMailbox(actualScope, "inbox" in folder ? folder.inbox : folder.sent);
    const inbox = folder && "inbox" in folder;
    if (query.unread && !inbox) throw new ApiError(400, "invalid_filter", "The unread filter is only available for an inbox.");
    const order = query.order ?? "asc";
    const limit = query.limit ?? 50;
    const values: (string | number)[] = [];
    // Only an inbox joins a delivery: read state is independent for each recipient.
    let sql = `SELECT m.*, sender.name AS sender_name, ${inbox ? "d.read_at" : "NULL AS read_at"} ${mailFrom}`;
    if (inbox && mailbox) {
      sql += " JOIN deliveries d ON d.scope = m.scope AND d.mail_id = m.id AND d.mailbox_id = ?";
      values.push(mailbox.id);
    }
    sql += " WHERE m.scope = ?";
    values.push(actualScope);
    if (folder && "sent" in folder && mailbox) {
      sql += " AND m.sender_id = ?";
      values.push(mailbox.id);
    }
    if (inbox && query.unread) sql += " AND d.read_at IS NULL";
    if (query.after !== undefined) { sql += " AND m.id > ?"; values.push(query.after); }
    if (query.before !== undefined) { sql += " AND m.id < ?"; values.push(query.before); }
    sql += ` ORDER BY m.id ${order === "desc" ? "DESC" : "ASC"} LIMIT ?`;
    values.push(limit + 1);
    const rows = this.database.prepare(sql).all(...values) as MailRow[];
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    return {
      items: page.map((row) => this.toMail(row)),
      next_cursor: page.at(-1)?.id ?? null,
      has_more: hasMore,
    };
  }

  markRead(scope: string, address: Address, mailIds: number[]): number {
    const mailbox = this.getMailbox(scope, address);
    return this.database.transaction(() => {
      const findDelivery = this.database.prepare("SELECT read_at FROM deliveries WHERE scope = ? AND mailbox_id = ? AND mail_id = ?");
      const mark = this.database.prepare(`
        UPDATE deliveries SET read_at = ? WHERE scope = ? AND mailbox_id = ? AND mail_id = ? AND read_at IS NULL`);
      let marked = 0;
      const timestamp = new Date().toISOString();
      for (const id of mailIds) {
        if (!findDelivery.get(mailbox.scope, mailbox.id, id)) {
          throw new ApiError(404, "delivery_not_found", `Mail ${id} is not in mailbox '${mailbox.name}'.`);
        }
        marked += mark.run(timestamp, mailbox.scope, mailbox.id, id).changes;
      }
      return marked;
    })();
  }

  private toMail(row: MailRow): Mail {
    const recipients = this.database.prepare(`
      SELECT b.id, b.name FROM deliveries d
      JOIN mailboxes b ON b.scope = d.scope AND b.id = d.mailbox_id
      WHERE d.scope = ? AND d.mail_id = ? ORDER BY b.id`).all(row.scope, row.id) as MailboxRef[];
    return {
      id: row.id, scope: row.scope,
      from: { id: row.sender_id, name: row.sender_name }, to: recipients,
      subject: row.subject, body: row.body, reply_to: row.reply_to,
      created_at: row.created_at, read_at: row.read_at,
    };
  }
}
