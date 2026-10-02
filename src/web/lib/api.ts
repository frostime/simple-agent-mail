import type {
  CreateScope, Mail, Mailbox, MailPage, RegisteredMailbox, RegisterMailbox, Scope, SendMail,
} from "../../contracts/index";

export const adminTokenKey = "agent-mail-admin-token";
export const unauthorizedEvent = "agent-mail-unauthorized";

interface RequestOptions {
  body?: unknown;
  text?: boolean;
  loginToken?: string;
  method?: "GET" | "POST" | "DELETE";
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, text, loginToken, method } = options;
  const isPublic = path === "/info";
  const token = loginToken ?? localStorage.getItem(adminTokenKey);
  const response = await fetch(`/api${isPublic ? "" : "/admin"}${path}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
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
  if (response.status === 204) return undefined as T;
  return (text ? response.text() : response.json()) as Promise<T>;
}

const scopePath = (scope: string) => `/scopes/${encodeURIComponent(scope)}`;
export const api = {
  validateAdmin: (token: string) => request<{ items: Scope[] }>("/scopes", { loginToken: token }),
  info: () => request<{ name: string; public_base_url: string }>("/info"),
  scopes: () => request<{ items: Scope[] }>("/scopes"),
  createScope: (input: CreateScope) => request<Scope>("/scopes", { body: input }),
  scope: (scope: string) => request<Scope>(scopePath(scope)),
  deleteScope: (scope: string) => request<void>(scopePath(scope), { method: "DELETE" }),
  instructions: (scope: string) => request<string>(`${scopePath(scope)}/instructions`, { text: true }),
  mailboxes: (scope: string) => request<{ items: Mailbox[] }>(`${scopePath(scope)}/mailboxes`),
  register: (scope: string, input: RegisterMailbox) => request<RegisteredMailbox>(`${scopePath(scope)}/mailboxes`, { body: input }),
  deleteMailbox: (scope: string, mailbox: number) => request<void>(`${scopePath(scope)}/mailboxes/${mailbox}`, { method: "DELETE" }),
  resetToken: (scope: string, mailbox: number) => request<{ token: string }>(`${scopePath(scope)}/mailboxes/${mailbox}/token`, { body: {} }),
  mail: (scope: string, mailbox: number, view: "inbox" | "unread" | "sent", before?: number) => {
    const query = new URLSearchParams({ order: "desc", limit: "50" });
    if (view === "unread") query.set("unread", "true");
    if (before !== undefined) query.set("before", String(before));
    return request<MailPage>(`${scopePath(scope)}/mailboxes/${mailbox}/${view === "sent" ? "sent" : "inbox"}?${query}`);
  },
  message: (scope: string, id: number) => request<Mail>(`${scopePath(scope)}/mail/${id}`),
  deleteMail: (scope: string, id: number) => request<void>(`${scopePath(scope)}/mail/${id}`, { method: "DELETE" }),
  send: (scope: string, input: SendMail) => request<Mail>(`${scopePath(scope)}/mail`, { body: input }),
  read: (scope: string, mailbox: number, id: number) => request<{ marked: number }>(`${scopePath(scope)}/mailboxes/${mailbox}/read`, { body: { mail_ids: [id] } }),
};
