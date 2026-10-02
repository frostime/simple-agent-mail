import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import type { Address, Mailbox, SendMail } from "../../../contracts/index";
import { ErrorNotice } from "../../components/error-notice";
import { api } from "../../lib/api";

export interface ReplyRequest {
  mailId: number;
  from: string;
  to: string[];
  subject: string;
}

interface ComposerProps {
  scope: string;
  directory: Mailbox[];
  reply: ReplyRequest | null;
  clearReply: () => void;
}

export function Composer({ scope, directory, reply, clearReply }: ComposerProps) {
  const client = useQueryClient();
  const [draft, setDraft] = useState({ from: "user", to: "", subject: "", body: "" });
  const [sentNotice, setSentNotice] = useState("");

  useEffect(() => {
    if (!reply) return;
    setDraft((current) => ({
      ...current,
      from: reply.from,
      to: reply.to.join(", "),
      subject: reply.subject && !/^re:/i.test(reply.subject) ? `Re: ${reply.subject}` : reply.subject,
    }));
    setSentNotice("");
    document.getElementById("compose-body")?.focus();
  }, [reply]);

  const send = useMutation({
    mutationFn: (input: SendMail) => api.send(scope, input),
    onSuccess: (message) => {
      setDraft((current) => ({ ...current, to: "", subject: "", body: "" }));
      clearReply();
      setSentNotice(`Sent mail #${message.id}.`);
      void client.invalidateQueries({ queryKey: ["scope", scope] });
      void client.invalidateQueries({ queryKey: ["scopes"] });
    },
  });

  function updateDraft(field: keyof typeof draft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  function sendMail(event: FormEvent) {
    event.preventDefault();
    setSentNotice("");
    const parseAddress = (value: string): Address => /^\d+$/.test(value) ? Number(value) : value;
    send.mutate({
      from: parseAddress(draft.from.trim()),
      to: draft.to.split(/[\s,;]+/).filter(Boolean).map(parseAddress),
      subject: draft.subject,
      body: draft.body,
      ...(reply ? { reply_to: reply.mailId } : {}),
    });
  }

  return (
    <form onSubmit={sendMail} className="stack compose" aria-label="Compose mail">
      <h2>Compose</h2>
      {reply && (
        <p>
          Replying to #{reply.mailId}{" "}
          <button type="button" onClick={clearReply}>Remove reply link</button>
        </p>
      )}
      <div className="compose-addresses">
        <label>
          From
          <input
            required
            list="mailbox-names"
            value={draft.from}
            onChange={(event) => updateDraft("from", event.target.value)}
          />
        </label>
        <label>
          To
          <input
            required
            list="mailbox-names"
            placeholder="agent-name, 3"
            value={draft.to}
            onChange={(event) => updateDraft("to", event.target.value)}
          />
        </label>
      </div>
      <datalist id="mailbox-names">
        {directory.map((item) => (
          <option key={item.id} value={item.name}>{item.name} · #{item.id}</option>
        ))}
      </datalist>
      <small className="muted">
        Names or short IDs in this scope. Separate recipients with commas or spaces.
      </small>
      <label>
        Subject (optional)
        <input value={draft.subject} onChange={(event) => updateDraft("subject", event.target.value)} />
      </label>
      <div className="field">
        <label htmlFor="compose-body">Body</label>
        <textarea
          id="compose-body"
          required
          rows={6}
          value={draft.body}
          onChange={(event) => updateDraft("body", event.target.value)}
        />
      </div>
      <ErrorNotice error={send.error} />
      <p role="status">{sentNotice}</p>
      <button className="primary" disabled={send.isPending}>
        {send.isPending ? "Sending…" : "Send mail"}
      </button>
    </form>
  );
}
