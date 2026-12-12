import type {
  CreateScope, DirectoryMailbox, Mail, MailPage, Mailbox, RegisteredMailbox, RegisterMailbox, Reply, Scope, SendMail,
} from "../../contracts/index";

export const adminTokenKey = "agent-mail-admin-token";
export const unauthorizedEvent = "agent-mail-unauthorized";

export interface MailboxInvite {
  url: string;
  prompt: string;
}

export interface MailThread {
  items: Mail[];
}

interface RequestOptions {
  body?: unknown;
  text?: boolean;
  loginToken?: string;
  method?: "GET" | "POST" | "DELETE";
  publicPath?: boolean;
}

interface AgentRequestOptions {
  body?: unknown;
  method?: "GET" | "POST";
}

async function readError(response: Response): Promise<Error> {
  const result = await response.json().catch(() => null) as { error?: { message?: string } } | null;
  return new Error(result?.error?.message ?? `Request failed (${response.status})`);
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, text, loginToken, method, publicPath } = options;
  const isPublic = publicPath === true;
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
    throw await readError(response);
  }
  if (response.status === 204) return undefined as T;
  return (text ? response.text() : response.json()) as Promise<T>;
}

// Agent requests carry only the private mailbox token from the URL. They never
// read or write the admin token and never mutate the shared admin session.
async function agentRequest<T>(
  scope: string,
  token: string,
  path: string,
  options: AgentRequestOptions = {},
): Promise<T> {
  const { body, method } = options;
  const response = await fetch(`/api/scopes/${encodeURIComponent(scope)}${path}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw await readError(response);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

const scopePath = (scope: string) => `/scopes/${encodeURIComponent(scope)}`;

function pageQuery(before: number | undefined, unread = false): string {
  const query = new URLSearchParams({ order: "desc", limit: "50" });
  if (unread) query.set("unread", "true");
  if (before !== undefined) query.set("before", String(before));
  return query.toString();
}

export const api = {
  validateAdmin: (token: string) => request<{ items: Scope[] }>("/scopes", { loginToken: token }),
  info: () => request<{ name: string; public_base_url: string }>("/info", { publicPath: true }),
  scopes: () => request<{ items: Scope[] }>("/scopes"),
  createScope: (input: CreateScope) => request<Scope>("/scopes", { body: input }),
  scope: (scope: string) => request<Scope>(scopePath(scope)),
  deleteScope: (scope: string) => request<void>(scopePath(scope), { method: "DELETE" }),
  instructions: (scope: string) => request<string>(`${scopePath(scope)}/instructions`, { text: true }),
  mailboxes: (scope: string) => request<{ items: Mailbox[] }>(`${scopePath(scope)}/mailboxes`),
  register: (scope: string, input: RegisterMailbox) => request<RegisteredMailbox>(`${scopePath(scope)}/mailboxes`, { body: input }),
  deleteMailbox: (scope: string, mailbox: number) => request<void>(`${scopePath(scope)}/mailboxes/${mailbox}`, { method: "DELETE" }),
  invite: (scope: string, mailbox: number) => request<MailboxInvite>(`${scopePath(scope)}/mailboxes/${mailbox}/invite`),
  resetToken: (scope: string, mailbox: number) => request<{ token: string }>(`${scopePath(scope)}/mailboxes/${mailbox}/token`, { body: {} }),
  mail: (scope: string, mailbox: number, view: "inbox" | "unread" | "sent", before?: number) =>
    request<MailPage>(`${scopePath(scope)}/mailboxes/${mailbox}/${view === "sent" ? "sent" : "inbox"}?${pageQuery(before, view === "unread")}`),
  timeline: (scope: string, before?: number) => request<MailPage>(`${scopePath(scope)}/mail?${pageQuery(before)}`),
  message: (scope: string, id: number) => request<Mail>(`${scopePath(scope)}/mail/${id}`),
  deleteMail: (scope: string, id: number) => request<void>(`${scopePath(scope)}/mail/${id}`, { method: "DELETE" }),
  send: (scope: string, input: SendMail) => request<Mail>(`${scopePath(scope)}/mail`, { body: input }),
  read: (scope: string, mailbox: number, id: number) => request<{ marked: number }>(`${scopePath(scope)}/mailboxes/${mailbox}/read`, { body: { mail_ids: [id] } }),
};

export const agentApi = {
  join: (scope: string, input: RegisterMailbox) =>
    request<RegisteredMailbox>(`/scopes/${encodeURIComponent(scope)}/mailboxes`, { body: input, publicPath: true }),
  directory: (scope: string) =>
    request<{ items: DirectoryMailbox[] }>(`/scopes/${encodeURIComponent(scope)}/mailboxes`, { publicPath: true }),
  me: (scope: string, token: string) => agentRequest<Mailbox>(scope, token, "/me"),
  inbox: (scope: string, token: string, options: { before?: number; unread?: boolean } = {}) => {
    const query = new URLSearchParams({ order: "desc", limit: "50" });
    if (options.unread === true) query.set("unread", "true");
    if (options.before !== undefined) query.set("before", String(options.before));
    return agentRequest<MailPage>(scope, token, `/me/inbox?${query.toString()}`);
  },
  sent: (scope: string, token: string, before?: number) =>
    agentRequest<MailPage>(scope, token, `/me/sent?${pageQuery(before)}`),
  read: (scope: string, token: string, mailIds: number[]) =>
    agentRequest<{ marked: number }>(scope, token, "/me/read", { body: { mail_ids: mailIds } }),
  send: (scope: string, token: string, input: SendMail) =>
    agentRequest<Mail>(scope, token, "/mail", { body: input }),
  reply: (scope: string, token: string, mailId: number, input: Reply) =>
    agentRequest<Mail>(scope, token, `/mail/${mailId}/reply`, { body: input }),
  thread: (scope: string, token: string, mailId: number) =>
    agentRequest<MailThread>(scope, token, `/mail/${mailId}/thread`),
};
