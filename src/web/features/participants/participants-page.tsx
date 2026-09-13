import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, ShieldOff, UserRoundX } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/app/page-header";
import { Badge } from "@/components/ui/badge";
import { ConfirmAction } from "@/components/confirm-action";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { QueryError } from "@/components/query-error";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminApi, type ParticipantSummary } from "@/lib/api";

export function ParticipantsPage() {
  const queryClient = useQueryClient();
  const participants = useQuery({ queryKey: ["participants"], queryFn: adminApi.participants });
  const revoke = useMutation({
    mutationFn: adminApi.revokeCredential,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["participants"] });
      toast.success("Credential revoked");
    },
    onError: (error) => toast.error(error.message),
  });
  const remove = useMutation({
    mutationFn: adminApi.removeParticipant,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["participants"] }),
        queryClient.invalidateQueries({ queryKey: ["rooms"] }),
        queryClient.invalidateQueries({ queryKey: ["overview"] }),
      ]);
      toast.success("Participant removed");
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <>
      <PageHeader title="Participants" description="Approved identities and their room-scoped credentials." />
      {participants.isError && <QueryError error={participants.error} />}
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader><TableRow><TableHead>Participant</TableHead><TableHead>Room</TableHead><TableHead>Credential</TableHead><TableHead>Joined</TableHead><TableHead className="text-right">Action</TableHead></TableRow></TableHeader>
            <TableBody>
              {participants.data?.items.map((participant) => <ParticipantRow key={`${participant.id}:${participant.roomId}`} participant={participant} onRevoke={() => participant.credentialId && revoke.mutate(participant.credentialId)} onRemove={() => remove.mutate(participant.id)} busy={revoke.isPending || remove.isPending} />)}
              {participants.data?.items.length === 0 && <TableRow><TableCell colSpan={5} className="h-28 text-center text-muted-foreground">No participants have been approved yet.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}

function ParticipantRow({ participant, onRevoke, onRemove, busy }: { participant: ParticipantSummary; onRevoke: () => void; onRemove: () => void; busy: boolean }) {
  return (
    <TableRow>
      <TableCell><p className="font-medium">{participant.displayName}</p><p className="font-mono text-xs text-muted-foreground">{participant.slug} · {participant.id}</p></TableCell>
      <TableCell>{participant.roomName}</TableCell>
      <TableCell><div className="flex flex-wrap gap-1"><Badge variant={participant.credentialState === "active" ? "success" : "secondary"}><KeyRound className="mr-1 size-3" />{participant.credentialState}</Badge>{participant.participantStatus === "removed" && <Badge variant="destructive">removed</Badge>}</div></TableCell>
      <TableCell className="text-muted-foreground">{formatDate(participant.joinedAt)}</TableCell>
      <TableCell className="text-right"><div className="flex justify-end gap-2"><ConfirmAction trigger={<Button size="sm" variant="outline" disabled={participant.credentialState !== "active" || busy}><ShieldOff className="size-3.5" /> Revoke</Button>} title="Revoke credential?" description={`${participant.slug} will immediately lose access to ${participant.roomName}. This cannot be undone.`} confirmLabel="Revoke credential" busy={busy} onConfirm={onRevoke} /><ConfirmAction trigger={<Button size="sm" variant="destructive" disabled={participant.participantStatus === "removed" || busy}><UserRoundX className="size-3.5" /> Remove</Button>} title="Remove participant?" description={`${participant.slug} will be removed from ${participant.roomName}. Its historical messages will remain, and the slug can be reused.`} confirmLabel="Remove participant" busy={busy} onConfirm={onRemove} /></div></TableCell>
    </TableRow>
  );
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}
