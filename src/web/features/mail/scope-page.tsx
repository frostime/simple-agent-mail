import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import type { Mail, Mailbox } from "../../../contracts/index";
import { ErrorNotice } from "../../components/error-notice";
import { api } from "../../lib/api";
import { Composer, type ReplyRequest } from "./composer";
import { MailboxPanel } from "./mailbox-panel";
import { addressLabel, MailContent, timestamp } from "./mail-content";

function onboardingPrompt(baseUrl: string, scope: string): string {
  const root = baseUrl.replace(/\/+$/, "");
  return [
    `I'd like you to join my agent workspace "${scope}" and register a mailbox for collaboration.`,
    "Get the full instructions first (either way):",
    `- curl -fsS ${root}/api/scopes/${scope}/instructions`,
    `- sam instructions ${root}/join/${scope}`,
  ].join("\n");
}

export function ScopePage() {
  const { scopeName = "" } = useParams();
  return <ScopeWorkspace key={scopeName} scope={scopeName} />;
}

function ScopeWorkspace({ scope }: { scope: string }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const detail = useQuery({
    queryKey: ["scope", scope, "detail"],
    queryFn: () => api.scope(scope),
  });
  const directory = useQuery({
    queryKey: ["scope", scope, "directory"],
    queryFn: () => api.mailboxes(scope),
  });
  const info = useQuery({
    queryKey: ["info"],
    queryFn: () => api.info(),
    staleTime: Infinity,
    refetchInterval: false,
  });
  const shortPrompt = detail.data && info.data
    ? onboardingPrompt(info.data.public_base_url, detail.data.name)
    : undefined;
  const [section, setSection] = useState<"mailboxes" | "timeline">("mailboxes");
  const [mailbox, setMailbox] = useState(1);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [reply, setReply] = useState<ReplyRequest | null>(null);
  const currentMailbox = directory.data?.items.find((item) => item.id === mailbox);

  function refreshScope() {
    void client.invalidateQueries({ queryKey: ["scope", scope] });
    void client.invalidateQueries({ queryKey: ["scopes"] });
  }

  const register = useMutation({
    mutationFn: () => api.register(scope, { name: name.trim(), description }),
    gcTime: 0,
    onSuccess: (registered) => {
      const { token: _token, ...created } = registered;
      setName("");
      setDescription("");
      setSection("mailboxes");
      setMailbox(created.id);
      client.setQueryData<{ items: Mailbox[] }>(
        ["scope", scope, "directory"],
        (current) => {
          const items = current?.items.filter((item) => item.id !== created.id) ?? [];
          return { items: [...items, created].sort((left, right) => left.id - right.id) };
        },
      );
      refreshScope();
    },
  });

  const deleteMailbox = useMutation({
    mutationFn: (target: { id: number; name: string }) => api.deleteMailbox(scope, target.id),
    onSuccess: async (_, target) => {
      await client.cancelQueries({ queryKey: ["scope", scope] });
      setMailbox(1);
      setReply(null);
      client.removeQueries({ queryKey: ["scope", scope, "mail"] });
      client.removeQueries({ queryKey: ["scope", scope, "message"] });
      client.removeQueries({ queryKey: ["scope", scope, "invite"] });
      client.setQueryData<{ items: Mailbox[] }>(
        ["scope", scope, "directory"],
        (current) => current && { items: current.items.filter((item) => item.id !== target.id) },
      );
      refreshScope();
    },
  });

  function confirmMailboxDeletion() {
    if (!currentMailbox || currentMailbox.id === 1) return;
    if (window.confirm(`Permanently delete mailbox "${currentMailbox.name}" (#${currentMailbox.id})? ALL mail it sent or received will be deleted for the sender and every recipient, including shared mail. Its invitation will stop working, and its name and ID cannot be reused. This cannot be undone.`)) {
      deleteMailbox.mutate(currentMailbox);
    }
  }

  const deleteScope = useMutation({
    mutationFn: () => api.deleteScope(scope),
    onSuccess: async () => {
      await client.cancelQueries({ queryKey: ["scope", scope] });
      navigate("/");
      client.removeQueries({ queryKey: ["scope", scope] });
      void client.invalidateQueries({ queryKey: ["scopes"] });
    },
  });

  function confirmScopeDeletion() {
    if (window.confirm(`Permanently delete scope "${scope}"? All its mailboxes and mail, including deliveries to every recipient, will be deleted. This cannot be undone.`)) {
      deleteScope.mutate();
    }
  }

  function mailDeleted(id: number) {
    setReply((current) => current?.mailId === id ? null : current);
  }

  function registerMailbox(event: FormEvent) {
    event.preventDefault();
    register.mutate();
  }

  async function copyInstructions() {
    try {
      await navigator.clipboard.writeText(shortPrompt ?? "");
      setCopyStatus("Copied onboarding prompt.");
    } catch {
      setCopyStatus("Copy unavailable. Select and copy the prompt below.");
    }
  }

  function startReply(message: Mail) {
    const recipients = message.from.id === 1 ? message.to : [message.from];
    setReply({
      mailId: message.id,
      to: [...new Set(recipients.map((recipient) => recipient.name))],
      subject: message.subject,
    });
  }

  return (
    <>
      <header className="scope-header">
        <div>
          <p className="eyebrow">Scope</p>
          <h1>{scope}</h1>
          <p className="description">{detail.data?.description}</p>
          {detail.data && (
            <p className="muted scope-unread"><small>{detail.data.user_unread_count} unread for you</small></p>
          )}
        </div>
        <div className="actions">
          <button onClick={refreshScope}>Refresh</button>
          <button className="danger" disabled={deleteScope.isPending} onClick={confirmScopeDeletion}>
            {deleteScope.isPending ? "Deleting scope…" : "Delete scope"}
          </button>
        </div>
      </header>
      <div role="group" aria-label="Scope view" className="view-buttons scope-views">
        <button aria-pressed={section === "mailboxes"} onClick={() => setSection("mailboxes")}>Mailboxes</button>
        <button aria-pressed={section === "timeline"} onClick={() => setSection("timeline")}>Timeline</button>
      </div>
      <ErrorNotice error={deleteScope.error} />
      <ErrorNotice error={detail.error} />
      {detail.isPending && <p role="status">Loading scope…</p>}
      <details className="onboarding" open>
        <summary>Agent onboarding</summary>
        <p className="muted">
          Share this with an agent that should create a new mailbox. For one specific mailbox, copy its private invitation below.
        </p>
        <ErrorNotice error={info.error} />
        {(detail.isPending || info.isPending) && <p role="status">Loading prompt…</p>}
        {shortPrompt && (
          <>
            <button onClick={() => void copyInstructions()}>Copy onboarding prompt</button>
            <span role="status" className="copy-status">{copyStatus}</span>
            <textarea
              aria-label="Agent onboarding prompt"
              className="prompt"
              readOnly
              rows={5}
              value={shortPrompt}
              onFocus={(event) => event.currentTarget.select()}
            />
          </>
        )}
      </details>
      {section === "timeline" ? <ScopeTimeline scope={scope} /> : (
        <div className="workspace">
          <section className="directory" aria-label="Mailbox directory">
            <h2>Mailboxes</h2>
            <ErrorNotice error={directory.error} />
            {directory.isPending && <p role="status">Loading mailboxes…</p>}
            {directory.data?.items.length === 0 && <p>No mailboxes.</p>}
            <div className="mailbox-list">
              {directory.data?.items.map((item) => (
                <button
                  key={item.id}
                  aria-pressed={mailbox === item.id}
                  onClick={() => setMailbox(item.id)}
                >
                  <strong>{item.name} · #{item.id}</strong>
                  <span className={item.unread_count ? "unread-count" : ""}>{item.unread_count} unread</span>
                  {item.description && <small>{item.description}</small>}
                </button>
              ))}
            </div>
            <form onSubmit={registerMailbox} className="stack register-form">
              <h3>Register a mailbox</h3>
              <label>
                Mailbox name
                <input
                  required
                  pattern="[a-z][a-z0-9-]*"
                  maxLength={64}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <div className="field">
                <label htmlFor="mailbox-description">Mailbox description</label>
                <textarea
                  id="mailbox-description"
                  rows={2}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </div>
              <ErrorNotice error={register.error} />
              <button disabled={register.isPending}>
                {register.isPending ? "Registering…" : "Register mailbox"}
              </button>
            </form>
          </section>
          <section className="mailbox-content">
            <ErrorNotice error={deleteMailbox.error} />
            {currentMailbox && currentMailbox.id !== 1 && (
              <MailboxInvite key={`invite-${currentMailbox.id}`} scope={scope} mailbox={currentMailbox} />
            )}
            {currentMailbox && currentMailbox.id !== 1 && (
              <div className="mailbox-actions">
                <button className="danger" disabled={deleteMailbox.isPending} onClick={confirmMailboxDeletion}>
                  {deleteMailbox.isPending ? "Deleting mailbox…" : "Delete mailbox"}
                </button>
              </div>
            )}
            {currentMailbox && (
              <MailboxPanel
                key={mailbox}
                scope={scope}
                mailbox={currentMailbox}
                onReply={startReply}
                onDeleted={mailDeleted}
              />
            )}
            <Composer
              scope={scope}
              directory={directory.data?.items ?? []}
              reply={reply}
              clearReply={() => setReply(null)}
            />
          </section>
        </div>
      )}
    </>
  );
}

function MailboxInvite({ scope, mailbox }: { scope: string; mailbox: Mailbox }) {
  const client = useQueryClient();
  const [status, setStatus] = useState("");
  const invite = useQuery({
    queryKey: ["scope", scope, "invite", mailbox.id],
    queryFn: () => api.invite(scope, mailbox.id),
    refetchInterval: false,
  });
  const reset = useMutation({
    mutationFn: () => api.resetToken(scope, mailbox.id),
    gcTime: 0,
    onSuccess: async () => {
      setStatus("New invitation ready. The old link no longer works.");
      await client.invalidateQueries({ queryKey: ["scope", scope, "invite", mailbox.id] });
    },
  });

  async function copyInvitation() {
    if (!invite.data) return;
    try {
      await navigator.clipboard.writeText(invite.data.prompt);
      setStatus("Copied private invitation.");
    } catch {
      setStatus("Copy unavailable. Select and copy the private prompt below.");
    }
  }

  function confirmResetInvitation() {
    if (window.confirm(
      `Reset the invitation for "${mailbox.name}" (#${mailbox.id})? The current link and token will stop working immediately, and any agent using it will lose access until given the new invitation.`,
    )) {
      reset.mutate();
    }
  }

  return (
    <section className="token-disclosure invite" aria-label="Private invitation">
      <h3>Private invitation for {mailbox.name}</h3>
      <p>
        Give this link only to this agent and only with the user's authorization. Anyone who has it can act as {mailbox.name}. The directory never exposes it.
      </p>
      <ErrorNotice error={invite.error} />
      {invite.isPending && <p role="status">Loading private invitation…</p>}
      {invite.data && (
        <label>
          Private invitation link
          <input
            readOnly
            value={invite.data.url}
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
      )}
      <div className="actions">
        <button disabled={!invite.data} onClick={() => void copyInvitation()}>Copy private invitation</button>
        <button className="danger" disabled={reset.isPending} onClick={confirmResetInvitation}>
          {reset.isPending ? "Resetting invitation…" : "Reset invitation"}
        </button>
      </div>
      {status && <p role="status">{status}</p>}
      {invite.data && (
        <details>
          <summary>Private onboarding prompt</summary>
          <textarea aria-label="Private onboarding prompt" className="prompt" readOnly
            value={invite.data.prompt} onFocus={(event) => event.currentTarget.select()} />
        </details>
      )}
      <ErrorNotice error={reset.error} />
    </section>
  );
}

function ScopeTimeline({ scope }: { scope: string }) {
  const [selected, setSelected] = useState<Mail | null>(null);
  const timeline = useInfiniteQuery({
    queryKey: ["scope", scope, "timeline"],
    queryFn: ({ pageParam }) => api.timeline(scope, pageParam),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (page) => page.has_more ? page.next_cursor ?? undefined : undefined,
  });
  const items = timeline.data?.pages.flatMap((page) => page.items) ?? [];
  const opened = selected ? items.find((item) => item.id === selected.id) ?? selected : null;

  return (
    <section className="timeline" aria-label="Scope timeline">
      <h2>Scope timeline</h2>
      <p className="muted">
        <small>All mail in this scope, newest first. Opening mail here does not change unread state.</small>
      </p>
      <ErrorNotice error={timeline.error} />
      {timeline.isPending && <p role="status">Loading timeline…</p>}
      {!timeline.isPending && items.length === 0 && <p className="empty">No mail in this scope yet.</p>}
      <div className="mail-list">
        {items.map((message) => (
          <button
            key={message.id}
            className="mail-row"
            aria-pressed={opened?.id === message.id}
            onClick={() => setSelected(message)}
          >
            <span>
              <strong>{message.subject || "(No subject)"}</strong> <small>#{message.id}</small>
            </span>
            <span className="muted">
              {addressLabel(message.from)} → {message.to.map(addressLabel).join(", ")}
            </span>
            <time dateTime={message.created_at}>{timestamp(message.created_at)}</time>
          </button>
        ))}
      </div>
      {timeline.hasNextPage && (
        <button disabled={timeline.isFetchingNextPage} onClick={() => void timeline.fetchNextPage()}>
          {timeline.isFetchingNextPage ? "Loading…" : "Load older mail"}
        </button>
      )}
      {opened && (
        <article className="message timeline-message" aria-label={`Mail #${opened.id}`}>
          <MailContent mail={opened} />
        </article>
      )}
    </section>
  );
}
