import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import type { Mail } from "../../../contracts/index";
import { ErrorNotice } from "../../components/error-notice";
import { api } from "../../lib/api";
import { Composer, type ReplyRequest } from "./composer";
import { MailboxPanel } from "./mailbox-panel";
import { MailboxToken, type TokenDisclosure } from "./mailbox-token";

export function ScopePage() {
  const { scopeName = "" } = useParams();
  return <ScopeWorkspace key={scopeName} scope={scopeName} />;
}

function ScopeWorkspace({ scope }: { scope: string }) {
  const client = useQueryClient();
  const detail = useQuery({
    queryKey: ["scope", scope, "detail"],
    queryFn: () => api.scope(scope),
  });
  const directory = useQuery({
    queryKey: ["scope", scope, "directory"],
    queryFn: () => api.mailboxes(scope),
  });
  const instructions = useQuery({
    queryKey: ["scope", scope, "instructions"],
    queryFn: () => api.instructions(scope),
    refetchInterval: false,
  });
  const [mailbox, setMailbox] = useState(1);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [reply, setReply] = useState<ReplyRequest | null>(null);
  const [disclosure, setDisclosure] = useState<TokenDisclosure | null>(null);
  const currentMailbox = directory.data?.items.find((item) => item.id === mailbox);

  function refreshScope() {
    void client.invalidateQueries({ queryKey: ["scope", scope] });
    void client.invalidateQueries({ queryKey: ["scopes"] });
  }

  const register = useMutation({
    mutationFn: () => api.register(scope, { name: name.trim(), description }),
    gcTime: 0,
    onSuccess: (registered) => {
      setDisclosure({ name: registered.name, token: registered.token, reset: false });
      setName("");
      setDescription("");
      refreshScope();
    },
  });

  const resetToken = useMutation({
    mutationFn: (target: { id: number; name: string }) => api.resetToken(scope, target.id),
    gcTime: 0,
    onSuccess: (result, target) => {
      setDisclosure({ name: target.name, token: result.token, reset: true });
    },
  });

  function registerMailbox(event: FormEvent) {
    event.preventDefault();
    register.mutate();
  }

  async function copyInstructions() {
    try {
      await navigator.clipboard.writeText(instructions.data ?? "");
      setCopyStatus("Copied onboarding prompt.");
    } catch {
      setCopyStatus("Copy unavailable. Select and copy the prompt below.");
    }
  }

  function dismissToken() {
    setDisclosure(null);
    register.reset();
    resetToken.reset();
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
        </div>
        <button onClick={refreshScope}>Refresh</button>
      </header>
      <ErrorNotice error={detail.error} />
      {detail.isPending && <p role="status">Loading scope…</p>}
      <details className="onboarding" open>
        <summary>Agent onboarding</summary>
        <p className="muted">Give this prompt to an agent. It can register its mailbox immediately.</p>
        <ErrorNotice error={instructions.error} />
        {instructions.isPending && <p role="status">Loading prompt…</p>}
        {instructions.data && (
          <>
            <button onClick={() => void copyInstructions()}>Copy onboarding prompt</button>
            <span role="status" className="copy-status">{copyStatus}</span>
            <textarea
              aria-label="Agent onboarding prompt"
              className="prompt"
              readOnly
              rows={5}
              value={instructions.data}
              onFocus={(event) => event.currentTarget.select()}
            />
          </>
        )}
      </details>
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
          {disclosure && (
            <MailboxToken
              key={disclosure.token}
              disclosure={disclosure}
              onDismiss={dismissToken}
            />
          )}
          {currentMailbox && currentMailbox.id !== 1 && (
            <div className="token-reset">
              <button disabled={resetToken.isPending} onClick={() => resetToken.mutate(currentMailbox)}>
                {resetToken.isPending ? "Resetting…" : "Reset mailbox token"}
              </button>
              <small>For {currentMailbox.name}. Use for a lost token; the old token becomes invalid.</small>
              <ErrorNotice error={resetToken.error} />
            </div>
          )}
          {currentMailbox && (
            <MailboxPanel key={mailbox} scope={scope} mailbox={currentMailbox} onReply={startReply} />
          )}
          <Composer
            scope={scope}
            directory={directory.data?.items ?? []}
            reply={reply}
            clearReply={() => setReply(null)}
          />
        </section>
      </div>
    </>
  );
}
