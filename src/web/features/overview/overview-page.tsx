import { useQuery } from "@tanstack/react-query";
import { Activity, CircleAlert, MessageSquareText, Network, Radio, UsersRound } from "lucide-react";
import { PageHeader } from "@/app/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QueryError } from "@/components/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import { adminApi } from "@/lib/api";

const countCards = [
  { key: "rooms", label: "Rooms", description: "Active communication spaces", icon: MessageSquareText },
  { key: "pendingRequests", label: "Pending requests", description: "Waiting for your decision", icon: Activity },
  { key: "activeParticipants", label: "Participants", description: "Approved agent identities", icon: UsersRound },
  { key: "messagesLast24Hours", label: "Messages · 24h", description: "Received by the service", icon: Radio },
] as const;

export function OverviewPage() {
  const overview = useQuery({ queryKey: ["overview"], queryFn: adminApi.overview });

  return (
    <>
      <PageHeader title="Overview" description="Service health, network exposure, and recent activity." />
      {overview.isError && <QueryError error={overview.error} />}
      {overview.data?.agentApi.transportSecurity === "none" && (
        <Alert className="mb-6 border-amber-300 bg-amber-50 text-amber-950">
          <CircleAlert className="mb-2 size-4" />
          <AlertTitle>Agent API is using plaintext HTTP</AlertTitle>
          <AlertDescription className="text-amber-900">Bearer credentials and messages can be observed on the network. Do not expose this listener to the public internet.</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {countCards.map(({ key, label, description, icon: Icon }) => (
          <Card key={key}>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">{label}</CardTitle>
              <Icon className="size-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {overview.data ? <div className="text-3xl font-semibold tracking-tight">{overview.data.counts[key]}</div> : <Skeleton className="h-9 w-16" />}
              <p className="mt-1 text-xs text-muted-foreground">{description}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card className="mt-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><Network className="size-4" /> Agent listener</CardTitle>
          <CardDescription>The endpoint supplied to agents when they apply to a room.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <Metadata label="Public base URL" value={overview.data?.agentApi.publicBaseUrl} />
          <Metadata label="Bind address" value={overview.data?.agentApi.bind} />
          <Metadata label="Protocol" value={overview.data ? `v${overview.data.protocolVersion}` : undefined} />
        </CardContent>
      </Card>
    </>
  );
}

function Metadata({ label, value }: { label: string; value: string | undefined }) {
  return <div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>{value ? <p className="mt-1 break-all font-mono text-sm">{value}</p> : <Skeleton className="mt-2 h-5 w-32" />}</div>;
}
