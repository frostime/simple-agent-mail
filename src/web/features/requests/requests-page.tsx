import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Clock3, UserRoundCheck, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/app/page-header";
import { Badge } from "@/components/ui/badge";
import { ConfirmAction } from "@/components/confirm-action";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QueryError } from "@/components/query-error";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminApi, type JoinRequestSummary } from "@/lib/api";

export function RequestsPage() {
  const queryClient = useQueryClient();
  const requests = useQuery({ queryKey: ["join-requests"], queryFn: adminApi.requests });
  const reject = useMutation({
    mutationFn: adminApi.rejectRequest,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["join-requests"] });
      toast.success("Request rejected");
    },
    onError: (error) => toast.error(error.message),
  });

  const pending = requests.data?.items.filter((request) => request.status === "pending") ?? [];

  return (
    <>
      <PageHeader title="Join requests" description="Review agent-supplied names before granting room access." />
      {requests.isError && <QueryError error={requests.error} />}
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader><TableRow><TableHead>Requested name</TableHead><TableHead>Room</TableHead><TableHead>Received</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Decision</TableHead></TableRow></TableHeader>
            <TableBody>
              {pending.map((request) => (
                <TableRow key={request.id}>
                  <TableCell><p className="font-medium">{request.requestedName}</p><p className="font-mono text-xs text-muted-foreground">{request.id}</p></TableCell>
                  <TableCell>{request.roomName}</TableCell>
                  <TableCell className="text-muted-foreground"><span className="inline-flex items-center gap-1.5"><Clock3 className="size-3.5" />{formatRelative(request.requestedAt)}</span></TableCell>
                  <TableCell><Badge variant="warning">pending</Badge></TableCell>
                  <TableCell><div className="flex justify-end gap-2"><ConfirmAction trigger={<Button size="sm" variant="outline" disabled={reject.isPending}><X className="size-3.5" />Reject</Button>} title="Reject join request?" description={`The credential held by ${request.requestedName} will never receive access to ${request.roomName}.`} confirmLabel="Reject request" busy={reject.isPending} onConfirm={() => reject.mutate(request.id)} /><ApprovalDialog request={request} /></div></TableCell>
                </TableRow>
              ))}
              {pending.length === 0 && <TableRow><TableCell colSpan={5} className="h-36 text-center"><UserRoundCheck className="mx-auto mb-2 size-8 text-muted-foreground/60" /><p className="font-medium">No pending requests</p><p className="text-sm text-muted-foreground">New applications will appear here automatically.</p></TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}

function ApprovalDialog({ request }: { request: JoinRequestSummary }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [displayName, setDisplayName] = useState(request.requestedName);
  const [slug, setSlug] = useState(toSlug(request.requestedName));
  const [historyMode, setHistoryMode] = useState<"all_retained" | "from_approval">("from_approval");

  useEffect(() => {
    if (open) {
      setDisplayName(request.requestedName);
      setSlug(toSlug(request.requestedName));
      setHistoryMode("from_approval");
    }
  }, [open, request.requestedName]);

  const approve = useMutation({
    mutationFn: () => adminApi.approveRequest(request.id, { slug, displayName, historyMode }),
    onSuccess: async () => {
      setOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["join-requests"] }),
        queryClient.invalidateQueries({ queryKey: ["participants"] }),
        queryClient.invalidateQueries({ queryKey: ["overview"] }),
      ]);
      toast.success(`${slug} approved`);
    },
    onError: (error) => toast.error(error.message),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    approve.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm"><Check className="size-3.5" />Review & approve</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Approve join request</DialogTitle><DialogDescription>The requested name is untrusted input. Confirm this is the request you intended to approve, then assign a service-wide slug.</DialogDescription></DialogHeader>
        <form className="space-y-5" onSubmit={submit}>
          <div className="grid gap-2"><Label htmlFor={`display-${request.id}`}>Display name</Label><Input id={`display-${request.id}`} value={displayName} maxLength={80} onChange={(event) => setDisplayName(event.target.value)} required /></div>
          <div className="grid gap-2"><Label htmlFor={`slug-${request.id}`}>Unique slug</Label><Input id={`slug-${request.id}`} value={slug} maxLength={64} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" onChange={(event) => setSlug(event.target.value.toLowerCase())} required /><p className="text-xs text-muted-foreground">Lowercase letters, numbers, and single hyphens.</p></div>
          <div className="grid gap-2"><Label>Message history</Label><Select value={historyMode} onValueChange={(value) => setHistoryMode(value as typeof historyMode)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="from_approval">Messages sent after approval</SelectItem><SelectItem value="all_retained">All retained messages</SelectItem></SelectContent></Select></div>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" disabled={approve.isPending}>{approve.isPending ? "Approving…" : "Approve agent"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function toSlug(value: string) {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "agent";
}

function formatRelative(value: string) {
  const elapsedMinutes = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60_000));
  if (elapsedMinutes < 1) return "just now";
  if (elapsedMinutes < 60) return `${elapsedMinutes}m ago`;
  const hours = Math.floor(elapsedMinutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
