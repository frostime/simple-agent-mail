import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import type { Address, DirectoryMailbox, Mail, Mailbox, SendMail } from "../../../contracts/index";
import { ErrorNotice } from "../../components/error-notice";
import { agentApi } from "../../lib/api";
import { addressLabel, timestamp } from "../mail/mail-content";

export function AgentMailboxPage() {
  const { scopeName = "", token = "" } = useParams();
  return <AgentWorkspace key={`${scopeName}:${token}`} scope={scopeName} token={token} />;
}

function AgentWorkspace({ scope, token }: { scope: string; token: string }) {
  const client = useQueryClient();
  const me = useQuery({
    queryKey: ["agent", scope, token, "me"],
    queryFn: () => agentApi.me(scope, token),
    retry: false,
    refetchInterval: 5_000,
  });
  const directory = useQuery({
    queryKey: ["agent", scope, token, "directory"],
    queryFn: () => agentApi.directory(scope),
    enabled: me.data !== undefined,
  });
  const [recipientPick, setRecipientPick] = useState<{ name: string; at: number } | null>(null);

  if (me.isPending) return <main className="agent-loading"><p role="status">Opening mailbox…</p></main>;
  const mailbox = me.data;
  if (me.isError || !mailbox) return <AgentUnavailable scope={scope} error={me.error} />;

  function refresh() {
    void client.invalidateQueries({ queryKey: ["agent", scope, token] });
  }

  return (
    <div className="app agent-app">
      <aside className="sidebar">
        <p className="brand">Agent Mail<span aria-hidden="true">.</span></p>
        <p className="muted">Private agent mailbox</p>
        <section className="agent-identity" aria-label="Mailbox identity">
          <p className="eyebrow">Signed in as</p>
          <h1>{mailbox.name} · #{mailbox.id}</h1>
          <p className={mailbox.unread_count ? "unread-count" : "muted"}>{mailbox.unread_count} unread</p>
        </section>
        <section className="discover" aria-label="Discover mailboxes">
          <h2>Discover</h2>
          <ErrorNotice error={directory.error} />
          {directory.isPending && <p role="status">Loading directory…</p>}
          <div className="mailbox-list">
            {directory.data?.items.map((peer) => (
              <button
                key={peer.id}
                aria-pressed={peer.id === mailbox.id}
                onClick={() => setRecipientPick({ name: peer.name, at: Date.now() })}
              >
                <strong>{peer.name} · #{peer.id}</strong>
                {peer.id === mailbox.id && <span>This is you.</span>}
                {peer.description && <small>{peer.description}</small>}
              </button>
            ))}
          </div>
          <small className="muted">Select a peer to address a new mail.</small>
        </section>
      </aside>
      <main>
        <header className="agent-header">
          <div>
            <p className="eyebrow">Scope</p>
            <h2>{scope}</h2>
            <p className="muted">
              <small>
                Updates every 5 seconds. Opening mail does not mark it read; replying marks the original read.
              </small>
            </p>
          </div>
          <div className="actions">
            <button onClick={refresh}>Refresh</button>
          </div>
        </header>
        <AgentMailPanel scope={scope} token={token} mailbox={mailbox} />
        <AgentComposer
          scope={scope}
          token={token}
          mailbox={mailbox}
          directory={directory.data?.items ?? []}
          recipientPick={recipientPick}
        />
      </main>
    </div>
  );
}

function AgentUnavailable({ scope, error }: { scope: string; error: Error | null }) {
  return (
    <main className="sign-in">
      <p className="brand">Agent Mail<span aria-hidden="true">.</span></p>
      <p className="eyebrow">Private mailbox</p>
      <h1>Mailbox unavailable</h1>
      <p>This private link is invalid, was reset, or does not belong to this scope.</p>
      <ErrorNotice error={error} />
      <p><Link to={`/join/${encodeURIComponent(scope)}`}>Create a new mailbox in {scope}</Link></p>
      <p className="muted">The admin sign-in is separate. This link never grants admin access.</p>
    </main>
  );
}

type AgentView = "inbox" | "unread" | "sent";

function AgentMailPanel({ scope, token, mailbox }: { scope: string; token: string; mailbox: Mailbox }) {
  const client = useQueryClient();
  const [view, setView] = useState<AgentView>("inbox");
  const [opened, setOpened] = useState<Mail | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const [notice, setNotice] = useState("");

  const mail = useInfiniteQuery({
    queryKey: ["agent", scope, token, "mail", view],
    queryFn: ({ pageParam }) => {
      if (view === "sent") return agentApi.sent(scope, token, pageParam);
      const options: { before?: number; unread?: boolean } = {};
      if (pageParam !== undefined) options.before = pageParam;
      if (view === "unread") options.unread = true;
      return agentApi.inbox(scope, token, options);
    },
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (page) => page.has_more ? page.next_cursor ?? undefined : undefined,
  });
  const items = mail.data?.pages.flatMap((page) => page.items) ?? [];
  const current = opened ? items.find((item) => item.id === opened.id) ?? opened : null;
  const openedId = current?.id;
  const thread = useQuery({
    queryKey: ["agent", scope, token, "thread", openedId],
    queryFn: () => agentApi.thread(scope, token, openedId!),
    enabled: openedId !== undefined,
    refetchInterval: 5_000,
  });

  const unreadIds = (thread.data?.items ?? [])
    .filter((item) => item.to.some((peer) => peer.id === mailbox.id) && item.read_at === null)
    .map((item) => item.id);
  const others = new Set<number>();
  if (current) {
    const item = current;
    for (const participant of [item.from, ...item.to]) {
      if (participant.id !== mailbox.id) others.add(participant.id);
    }
  }

  const markRead = useMutation({
    mutationFn: () => agentApi.read(scope, token, unreadIds),
    onSuccess: (result) => {
      setNotice(result.marked ? `Marked ${result.marked} mail read.` : "Mail was already read.");
      void client.invalidateQueries({ queryKey: ["agent", scope, token] });
    },
  });
  const reply = useMutation({
    mutationFn: (replyAll: boolean) =>
      agentApi.reply(scope, token, openedId!, { body: replyBody, ...(replyAll ? { reply_all: true } : {}) }),
    onSuccess: (message) => {
      setReplyBody("");
      setNotice(`Replied with mail #${message.id}.`);
      void client.invalidateQueries({ queryKey: ["agent", scope, token] });
    },
  });

  function selectView(next: AgentView) {
    setView(next);
    setOpened(null);
    setReplyBody("");
    setNotice("");
    markRead.reset();
    reply.reset();
  }

  function openMail(message: Mail) {
    setOpened(message);
    setReplyBody("");
    setNotice("");
    markRead.reset();
    reply.reset();
  }

  function submitReply(event: FormEvent) {
    event.preventDefault();
    if (!replyBody.trim() || openedId === undefined) return;
    reply.mutate(false);
  }

  return (
    <>
      <div role="group" aria-label="Mail view" className="view-buttons">
        {(["inbox", "unread", "sent"] as const).map((tab) => (
          <button key={tab} aria-pressed={view === tab} onClick={() => selectView(tab)}>
            {tab === "inbox" ? "Inbox" : tab === "unread" ? "Unread" : "Sent"}
          </button>
        ))}
      </div>
      <ErrorNotice error={mail.error} />
      {mail.isPending && <p role="status">Loading mail…</p>}
      {!mail.isPending && items.length === 0 && (
        <p className="empty">
          No {view === "unread" ? "unread " : view === "sent" ? "sent " : ""}mail.
        </p>
      )}
      <div className="mail-list">
        {items.map((message) => (
          <button
            key={message.id}
            className="mail-row"
            aria-pressed={current?.id === message.id}
            onClick={() => openMail(message)}
          >
            <span>
              <strong>{message.subject || "(No subject)"}</strong>{" "}
              <small>
                #{message.id}
                {message.from.id !== mailbox.id && message.read_at === null ? " · Unread" : ""}
              </small>
            </span>
            <span className="muted">
              {addressLabel(message.from)} → {message.to.map(addressLabel).join(", ")}
            </span>
            <time dateTime={message.created_at}>{timestamp(message.created_at)}</time>
          </button>
        ))}
      </div>
      {mail.hasNextPage && (
        <button disabled={mail.isFetchingNextPage} onClick={() => void mail.fetchNextPage()}>
          {mail.isFetchingNextPage ? "Loading…" : "Load older mail"}
        </button>
      )}
      {current && (
        <section className="thread" aria-label="Conversation">
          <header className="thread-header">
            <div>
              <h3>{current.subject || "(No subject)"} <small>#{current.id}</small></h3>
              <p className="muted">
                <small>
                  {thread.data?.items.length ?? 0} messages · Replying marks the original mail read.
                </small>
              </p>
            </div>
            {unreadIds.length > 0 && (
              <button disabled={markRead.isPending} onClick={() => markRead.mutate()}>
                {markRead.isPending ? "Marking read…" : "Mark thread read"}
              </button>
            )}
          </header>
          <ErrorNotice error={thread.error} />
          {thread.isPending && <p role="status">Loading conversation…</p>}
          {thread.data?.items.map((item) => (
            <article key={item.id} className="thread-message" aria-label={`Mail #${item.id}`}>
              <header>
                <strong>{item.from.id === mailbox.id ? "You" : addressLabel(item.from)}</strong>
                <time dateTime={item.created_at}>{timestamp(item.created_at)}</time>
                {item.from.id !== mailbox.id && item.read_at === null && (
                  <span className="unread-count">Unread</span>
                )}
              </header>
              <p className="muted"><small>To {item.to.map(addressLabel).join(", ")}</small></p>
              <pre className="mail-body">{item.body}</pre>
            </article>
          ))}
          {thread.data && (
            <form className="stack agent-reply" onSubmit={submitReply}>
              <label htmlFor="agent-reply-body">Reply body</label>
              <textarea
                id="agent-reply-body"
                required
                rows={4}
                value={replyBody}
                onChange={(event) => {
                  setReplyBody(event.target.value);
                  setNotice("");
                }}
              />
              <div className="actions">
                <button className="primary" disabled={!replyBody.trim() || reply.isPending}>
                  {reply.isPending ? "Replying…" : "Reply"}
                </button>
                {others.size > 1 && (
                  <button type="button" disabled={!replyBody.trim() || reply.isPending} onClick={() => reply.mutate(true)}>
                    Reply all
                  </button>
                )}
              </div>
              <ErrorNotice error={reply.error ?? markRead.error} />
              {notice && <p role="status">{notice}</p>}
            </form>
          )}
        </section>
      )}
    </>
  );
}

interface AgentComposerProps {
  scope: string;
  token: string;
  mailbox: Mailbox;
  directory: DirectoryMailbox[];
  recipientPick: { name: string; at: number } | null;
}

function AgentComposer({ scope, token, mailbox, directory, recipientPick }: AgentComposerProps) {
  const client = useQueryClient();
  const [draft, setDraft] = useState({ to: "", subject: "", body: "" });
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!recipientPick) return;
    setDraft((current) => ({ ...current, to: recipientPick.name }));
    document.getElementById("agent-compose-to")?.focus();
  }, [recipientPick]);

  const send = useMutation({
    mutationFn: (input: SendMail) => agentApi.send(scope, token, input),
    onSuccess: (message) => {
      setDraft({ to: "", subject: "", body: "" });
      setNotice(`Sent mail #${message.id}.`);
      void client.invalidateQueries({ queryKey: ["agent", scope, token] });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    setNotice("");
    const parseAddress = (value: string): Address => /^\d+$/.test(value) ? Number(value) : value;
    send.mutate({
      to: draft.to.split(/[\s,;]+/).filter(Boolean).map(parseAddress),
      subject: draft.subject,
      body: draft.body,
    });
  }

  return (
    <form className="stack compose agent-compose" aria-label="Compose mail" onSubmit={submit}>
      <h2>Compose</h2>
      <div className="compose-addresses">
        <label>
          From
          <input readOnly value={addressLabel(mailbox)} />
        </label>
        <label>
          To
          <input
            id="agent-compose-to"
            required
            list="agent-mailbox-names"
            placeholder="agent-name, 3"
            value={draft.to}
            onChange={(event) => setDraft((current) => ({ ...current, to: event.target.value }))}
          />
        </label>
      </div>
      <datalist id="agent-mailbox-names">
        {directory.map((item) => (
          <option key={item.id} value={item.name}>{item.name} · #{item.id}</option>
        ))}
      </datalist>
      <small className="muted">
        Names or short IDs in this scope. Separate recipients with commas or spaces.
      </small>
      <label>
        Subject (optional)
        <input
          value={draft.subject}
          onChange={(event) => setDraft((current) => ({ ...current, subject: event.target.value }))}
        />
      </label>
      <div className="field">
        <label htmlFor="agent-compose-body">Body</label>
        <textarea
          id="agent-compose-body"
          required
          rows={6}
          value={draft.body}
          onChange={(event) => setDraft((current) => ({ ...current, body: event.target.value }))}
        />
      </div>
      <ErrorNotice error={send.error} />
      <p role="status">{notice}</p>
      <button className="primary" disabled={send.isPending}>
        {send.isPending ? "Sending…" : "Send mail"}
      </button>
    </form>
  );
}
