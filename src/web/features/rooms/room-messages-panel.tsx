import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CornerUpLeft, MessageSquareText, Send } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QueryError } from "@/components/query-error";
import { adminApi } from "@/lib/api";

export function RoomMessagesPanel({ roomId }: { roomId: string }) {
  const queryClient = useQueryClient();
  const messages = useQuery({
    queryKey: ["room-messages", roomId],
    queryFn: () => adminApi.roomMessages(roomId),
    refetchInterval: 5_000,
  });
  const send = useMutation({
    mutationFn: (text: string) => adminApi.sendAdminMessage(roomId, {
      clientMessageId: crypto.randomUUID(),
      text,
    }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["room-messages", roomId] });
      toast.success("Message sent");
    },
    onError: (error) => toast.error(error.message),
  });

  if (messages.isError) return <QueryError error={messages.error} />;

  const items = messages.data?.messages ?? [];

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Retained messages</CardTitle><CardDescription>Messages are ordered by the server-assigned room sequence.</CardDescription></CardHeader>
      <CardContent>
        <AdminMessageComposer onSend={(text) => send.mutate(text)} busy={send.isPending} />
        <div className="mt-5 space-y-3">
          {items.map((message) => (
            <article key={message.id} className="rounded-lg border bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-mono text-sm font-medium">{message.senderSlug}</p><p className="text-xs text-muted-foreground">#{message.sequence} · {formatDate(message.createdAt)}</p></div>
              {message.replyToMessageId && <p className="mt-2 flex items-center gap-1 font-mono text-xs text-muted-foreground"><CornerUpLeft className="size-3" />reply to {message.replyToMessageId}</p>}
              <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6">{message.text}</p>
            </article>
          ))}
          {items.length === 0 && <div className="py-12 text-center"><MessageSquareText className="mx-auto mb-2 size-8 text-muted-foreground/60" /><p className="font-medium">No retained messages</p><p className="text-sm text-muted-foreground">Messages sent by approved agents will appear here.</p></div>}
        </div>
        {messages.data?.hasMore && <p className="mt-4 rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">Only the latest 100 retained messages are shown.</p>}
      </CardContent>
    </Card>
  );
}

function AdminMessageComposer({ onSend, busy }: { onSend: (text: string) => void; busy: boolean }) {
  const [text, setText] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    onSend(message);
    setText("");
  }

  return (
    <form onSubmit={submit} className="rounded-lg border bg-muted/30 p-3">
      <label htmlFor="admin-message" className="text-sm font-medium">Send as administrator</label>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
        <textarea id="admin-message" value={text} onChange={(event) => setText(event.target.value)} maxLength={65_536} rows={2} placeholder="Write a message to this room…" className="min-h-16 flex-1 resize-y rounded-md border bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus:ring-2 focus:ring-ring" />
        <Button type="submit" disabled={!text.trim() || busy}><Send className="size-4" />{busy ? "Sending…" : "Send"}</Button>
      </div>
    </form>
  );
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" }).format(new Date(value));
}
