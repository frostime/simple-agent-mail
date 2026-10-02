import type { CreateScope, Mail, Mailbox, MailPage, RegisterMailbox, Scope, SendMail } from "../../contracts/index";

async function request<T>(path: string, body?: unknown, text = false): Promise<T> {
  const response = await fetch(`/api${path}`, body === undefined ? undefined : {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(result?.error?.message ?? `Request failed (${response.status})`);
  }
  return (text ? response.text() : response.json()) as Promise<T>;
}

const scopePath = (scope: string) => `/scopes/${encodeURIComponent(scope)}`;
export const api = {
  info: () => request<{ name: string; public_base_url: string }>("/info"),
  scopes: () => request<{ items: Scope[] }>("/scopes"),
  createScope: (input: CreateScope) => request<Scope>("/scopes", input),
  scope: (scope: string) => request<Scope>(scopePath(scope)),
  instructions: (scope: string) => request<string>(`${scopePath(scope)}/instructions`, undefined, true),
  mailboxes: (scope: string) => request<{ items: Mailbox[] }>(`${scopePath(scope)}/mailboxes`),
  register: (scope: string, input: RegisterMailbox) => request<Mailbox>(`${scopePath(scope)}/mailboxes`, input),
  mail: (scope: string, mailbox: number, view: "inbox" | "unread" | "sent", before?: number) => {
    const query = new URLSearchParams({ order: "desc", limit: "50" });
    if (view === "unread") query.set("unread", "true");
    if (before !== undefined) query.set("before", String(before));
    return request<MailPage>(`${scopePath(scope)}/mailboxes/${mailbox}/${view === "sent" ? "sent" : "inbox"}?${query}`);
  },
  message: (scope: string, id: number) => request<Mail>(`${scopePath(scope)}/mail/${id}`),
  send: (scope: string, input: SendMail) => request<Mail>(`${scopePath(scope)}/mail`, input),
  read: (scope: string, mailbox: number, id: number) => request<{ marked: number }>(`${scopePath(scope)}/mailboxes/${mailbox}/read`, { mail_ids: [id] }),
};
