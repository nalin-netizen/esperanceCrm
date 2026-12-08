"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ErrorState } from "@/components/ui/primitives";

export default function DashboardErrorBoundary({
  error,
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();
  const isForbidden =
    /not authorized|forbidden|restricted|outside your authorized|cannot access/i.test(error.message);

  React.useEffect(() => {
    if (isForbidden) {
      router.replace("/access-denied");
    }
  }, [isForbidden, router]);

  return (
    <div className="py-10">
      <ErrorState
        title={isForbidden ? "Access Restricted" : "Unable to load this workspace view"}
        message={
          isForbidden
            ? "You do not have permission to view this resource. Redirecting..."
            : error.digest && process.env.NODE_ENV === "production"
              ? // Production redacts server error messages; show something readable.
                "We couldn't load this page. This is usually a temporary connection problem — please try again."
              : error.message || "An unexpected error occurred while loading the requested data."
        }
        // reset() alone re-renders the cached server payload; refresh refetches it.
        onRetry={() =>
          React.startTransition(() => {
            router.refresh();
            reset();
          })
        }
      />
    </div>
  );
}
