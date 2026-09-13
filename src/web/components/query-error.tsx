import { CircleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export function QueryError({ error }: { error: Error }) {
  return (
    <Alert className="border-red-200 bg-red-50 text-red-950">
      <CircleAlert className="mb-2 size-4" />
      <AlertTitle>Could not load this page</AlertTitle>
      <AlertDescription className="text-red-800">{error.message}</AlertDescription>
    </Alert>
  );
}
