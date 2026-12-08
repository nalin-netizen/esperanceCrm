"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ErrorState } from "@/components/ui/primitives";

/**
 * Catches errors thrown above the dashboard's own boundary — notably the
 * dashboard layout's session check when Supabase Auth is unreachable. Retrying
 * re-runs the server render; the session is left intact.
 */
export default function RootErrorBoundary({
  error,
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-md">
        <ErrorState
          title="Something went wrong"
          message={
            process.env.NODE_ENV === "production"
              ? "We couldn't load this page. This is usually a temporary connection problem — please try again."
              : error.message || "An unexpected error occurred."
          }
          onRetry={() =>
            startTransition(() => {
              router.refresh();
              reset();
            })
          }
        />
        {pending ? <p className="mt-3 text-center text-xs text-muted-foreground">Retrying…</p> : null}
      </div>
    </main>
  );
}
