import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Mail, Mailbox } from "../../../contracts/index";
import { ErrorNotice } from "../../components/error-notice";
import { api } from "../../lib/api";
import { addressLabel, MailContent, timestamp } from "./mail-content";

type View = "inbox" | "unread" | "sent";
interface MailboxPanelProps {
  scope: string;
  mailbox: Mailbox;
  onReply: (message: Mail) => void;
  onDeleted: (id: number) => void;
}

export function MailboxPanel({ scope, mailbox, onReply, onDeleted }: MailboxPanelProps) {
  const client = useQueryClient();
  const [view, setView] = useState<View>("inbox");
  const [selected, setSelected] = useState<Mail | null>(null);
  const mail = useInfiniteQuery({
    queryKey: ["scope", scope, "mail", mailbox.id, view],
    queryFn: ({ pageParam }) => api.mail(scope, mailbox.id, view, pageParam),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (page) => page.has_more ? page.next_cursor ?? undefined : undefined,
  });
  const items = mail.data?.pages.flatMap((page) => page.items) ?? [];
  const opened = items.find((item) => item.id === selected?.id) ?? selected;
  const read = useMutation({
    mutationFn: (id: number) => api.read(scope, mailbox.id, id),
    onSuccess: (_, id) => {
      setSelected((current) => current?.id === id
        ? { ...current, read_at: new Date().toISOString() }
        : current);
      void client.invalidateQueries({ queryKey: ["scope", scope] });
      void client.invalidateQueries({ queryKey: ["scopes"] });
    },
  });

  const deleteMail = useMutation({
    mutationFn: (id: number) => api.deleteMail(scope, id),
    onSuccess: (_, id) => {
      setSelected((current) => current?.id === id ? null : current);
      onDeleted(id);
      client.removeQueries({ queryKey: ["scope", scope, "message", id] });
      void client.invalidateQueries({ queryKey: ["scope", scope] });
      void client.invalidateQueries({ queryKey: ["scopes"] });
    },
  });

  function handleMarkRead(message: Mail) {
    if (
      mailbox.id !== 1 &&
      !window.confirm(
        `Mark mail #${message.id} read for ${mailbox.name}? ${mailbox.name}'s inbox --unread and wait will no longer report it, so the agent may never act on it. This cannot be undone.`,
      )
    ) {
      return;
    }
    read.mutate(message.id);
  }

  function confirmMailDeletion(message: Mail) {
    if (window.confirm(`Permanently delete mail #${message.id}? It will be removed from the sender's sent mail and ALL recipients' inboxes. Replies keep their text but lose the link to this mail. This cannot be undone.`)) {
      deleteMail.mutate(message.id);
    }
  }

  function selectView(nextView: View) {
    setView(nextView);
    setSelected(null);
    read.reset();
  }

  function openMail(message: Mail) {
    setSelected(message);
    read.reset();
  }

  function replyToMail(message: Mail) {
    onReply(message);
  }

  return (
    <>
      <h2>{addressLabel(mailbox)}</h2>
      <div role="group" aria-label="Mail view" className="view-buttons">
        {(["inbox", "unread", "sent"] as const).map((tab) => (
          <button key={tab} aria-pressed={view === tab} onClick={() => selectView(tab)}>
            {tab === "inbox" ? "Inbox / history" : tab === "unread" ? "Unread" : "Sent"}
          </button>
        ))}
      </div>
      <p className="muted">
        <small>Updates every 5 seconds. Opening mail does not mark it read.</small>
      </p>
      <ErrorNotice error={mail.error} />
      <ErrorNotice error={deleteMail.error} />
      {mail.isPending && <p role="status">Loading mail…</p>}
      {!mail.isPending && items.length === 0 && (
        <p className="empty">No {view === "unread" ? "unread " : view === "sent" ? "sent " : ""}mail.</p>
      )}
      <div className="mail-list">
        {items.map((message) => (
          <button
            key={message.id}
            className="mail-row"
            aria-pressed={opened?.id === message.id}
            onClick={() => openMail(message)}
          >
            <span>
              <strong>{message.subject || "(No subject)"}</strong>{" "}
              <small>#{message.id}{view !== "sent" && !message.read_at ? " · Unread" : ""}</small>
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
      {opened && (
        <article className="message" aria-label={`Mail #${opened.id}`}>
          <MailContent mail={opened} />
          {opened.reply_to !== null && (
            <ReferencedMail key={opened.id} scope={scope} mailId={opened.reply_to} />
          )}
          <div className="actions">
            <button onClick={() => replyToMail(opened)}>Reply</button>
            <button className="danger" disabled={deleteMail.isPending} onClick={() => confirmMailDeletion(opened)}>
              {deleteMail.isPending ? "Deleting mail…" : "Delete mail"}
            </button>
            {view !== "sent" && (opened.read_at ? (
              <small>Read {timestamp(opened.read_at)}</small>
            ) : (
              <button disabled={read.isPending} onClick={() => handleMarkRead(opened)}>
                {read.isPending ? "Marking…" : "Mark read"}
              </button>
            ))}
          </div>
          <ErrorNotice error={read.error} />
        </article>
      )}
    </>
  );
}

function ReferencedMail({ scope, mailId }: { scope: string; mailId: number }) {
  const [visible, setVisible] = useState(false);
  const original = useQuery({
    queryKey: ["scope", scope, "message", mailId],
    queryFn: () => api.message(scope, mailId),
    enabled: visible,
    refetchInterval: false,
  });

  return (
    <div className="referenced-mail">
      <button aria-expanded={visible} onClick={() => setVisible((current) => !current)}>
        In reply to #{mailId}
      </button>
      {visible && (
        <section className="message" aria-label={`Original mail #${mailId}`}>
          <ErrorNotice error={original.error} />
          {original.isPending && <p role="status">Loading original mail…</p>}
          {original.data && <MailContent mail={original.data} />}
        </section>
      )}
    </div>
  );
}
