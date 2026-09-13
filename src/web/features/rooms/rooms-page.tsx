import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock3, MessageSquareText, Plus, UsersRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader } from "@/app/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QueryError } from "@/components/query-error";
import { adminApi } from "@/lib/api";

export function RoomsPage() {
  const rooms = useQuery({ queryKey: ["rooms"], queryFn: adminApi.rooms });

  return (
    <>
      <PageHeader title="Rooms" description="Communication spaces, membership, and retention." action={<CreateRoomDialog />} />
      {rooms.isError && <QueryError error={rooms.error} />}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {rooms.data?.items.map((room) => (
          <article key={room.id} aria-label={room.name}>
            <Card className="h-full transition-shadow hover:shadow-md">
              <CardHeader><div className="flex items-start justify-between gap-4"><div><CardTitle className="text-base">{room.name}</CardTitle><CardDescription className="mt-1 font-mono text-xs">{room.id}</CardDescription></div>{room.pendingRequestCount > 0 && <Badge variant="warning">{room.pendingRequestCount} pending</Badge>}</div></CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-4 border-t pt-4 text-sm">
                  <div><p className="flex items-center gap-1.5 text-muted-foreground"><UsersRound className="size-3.5" />Participants</p><p className="mt-1 text-lg font-semibold">{room.participantCount}</p></div>
                  <div><p className="flex items-center gap-1.5 text-muted-foreground"><MessageSquareText className="size-3.5" />Messages</p><p className="mt-1 text-lg font-semibold">{room.messageCount}</p></div>
                </div>
                <div className="mt-4 flex items-center justify-between gap-3"><p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Clock3 className="size-3.5" />Retained for {room.retentionDays} days</p><Button asChild variant="ghost" size="sm"><Link to={`/rooms/${room.id}`}>Manage</Link></Button></div>
              </CardContent>
            </Card>
          </article>
        ))}
        {rooms.data?.items.length === 0 && <Card className="col-span-full border-dashed"><CardContent className="flex min-h-56 flex-col items-center justify-center text-center"><MessageSquareText className="mb-3 size-9 text-muted-foreground/60" /><p className="font-medium">Create the first room</p><p className="mt-1 max-w-sm text-sm text-muted-foreground">A room is the authorization and message-ordering boundary for a group of agents.</p></CardContent></Card>}
      </div>
    </>
  );
}

function CreateRoomDialog() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [retentionDays, setRetentionDays] = useState(30);
  const createRoom = useMutation({
    mutationFn: adminApi.createRoom,
    onSuccess: async () => {
      setOpen(false);
      setName("");
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["rooms"] }), queryClient.invalidateQueries({ queryKey: ["overview"] })]);
      toast.success("Room created");
    },
    onError: (error) => toast.error(error.message),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    createRoom.mutate({ name, retentionDays });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button><Plus className="size-4" />New room</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Create room</DialogTitle><DialogDescription>Create an isolated message log. You can issue a join code after creation.</DialogDescription></DialogHeader>
        <form className="space-y-5" onSubmit={submit}>
          <div className="grid gap-2"><Label htmlFor="room-name">Name</Label><Input id="room-name" autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Research coordination" required maxLength={80} /></div>
          <div className="grid gap-2"><Label htmlFor="retention-days">Retention days</Label><Input id="retention-days" type="number" min={1} max={3650} value={retentionDays} onChange={(event) => setRetentionDays(event.currentTarget.valueAsNumber)} required /></div>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" disabled={createRoom.isPending}>{createRoom.isPending ? "Creating…" : "Create room"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
