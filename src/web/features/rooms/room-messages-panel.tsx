import { useQuery } from "@tanstack/react-query";
import { CornerUpLeft, MessageSquareText } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QueryError } from "@/components/query-error";
import { adminApi } from "@/lib/api";

export function RoomMessagesPanel({ roomId }: { roomId: string }) {
  const messages = useQuery({
    queryKey: ["room-messages", roomId],
    queryFn: () => adminApi.roomMessages(roomId),
    refetchInterval: 5_000,
  });

  if (messages.isError) return <QueryError error={messages.error} />;

  const items = messages.data?.messages ?? [];

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Retained messages</CardTitle><CardDescription>Messages are ordered by the server-assigned room sequence.</CardDescription></CardHeader>
      <CardContent>
        <div className="space-y-3">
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

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" }).format(new Date(value));
}
