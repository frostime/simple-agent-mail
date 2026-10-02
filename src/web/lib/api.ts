import type {
  CreateScope, Mail, Mailbox, MailPage, RegisteredMailbox, RegisterMailbox, Scope, SendMail,
} from "../../contracts/index";

export const adminTokenKey = "agent-mail-admin-token";
export const unauthorizedEvent = "agent-mail-unauthorized";

async function request<T>(path: string, body?: unknown, text = false, loginToken?: string): Promise<T> {
  const isPublic = path === "/info";
  const token = loginToken ?? localStorage.getItem(adminTokenKey);
  const response = await fetch(`/api${isPublic ? "" : "/admin"}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(!isPublic && token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    if (response.status === 401 && !isPublic && loginToken === undefined) {
      localStorage.removeItem(adminTokenKey);
      window.dispatchEvent(new Event(unauthorizedEvent));
    }
    const result = await response.json().catch(() => null);
    throw new Error(result?.error?.message ?? `Request failed (${response.status})`);
  }
  return (text ? response.text() : response.json()) as Promise<T>;
}

const scopePath = (scope: string) => `/scopes/${encodeURIComponent(scope)}`;
export const api = {
  validateAdmin: (token: string) => request<{ items: Scope[] }>("/scopes", undefined, false, token),
  info: () => request<{ name: string; public_base_url: string }>("/info"),
  scopes: () => request<{ items: Scope[] }>("/scopes"),
  createScope: (input: CreateScope) => request<Scope>("/scopes", input),
  scope: (scope: string) => request<Scope>(scopePath(scope)),
  instructions: (scope: string) => request<string>(`${scopePath(scope)}/instructions`, undefined, true),
  mailboxes: (scope: string) => request<{ items: Mailbox[] }>(`${scopePath(scope)}/mailboxes`),
  register: (scope: string, input: RegisterMailbox) => request<RegisteredMailbox>(`${scopePath(scope)}/mailboxes`, input),
  resetToken: (scope: string, mailbox: number) => request<{ token: string }>(`${scopePath(scope)}/mailboxes/${mailbox}/token`, {}),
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
