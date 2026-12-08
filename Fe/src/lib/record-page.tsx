import { ArrowLeft } from "lucide-react";
import { AppError, MESSAGES } from "@esperance/ba";
import { EmptyState } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button-link";

/** Outcome of loading a record page's main record. */
export type RecordLoad<T> =
  | { status: "ok"; data: T; viaLegacyId: boolean }
  | { status: "unavailable" }
  | { status: "failed" };

/**
 * Missing and forbidden records give the same answer, so a reference code
 * cannot be used to probe which records exist. Anything else (a database or
 * network failure) is reported as a load failure, never as "not found".
 */
export function toRecordLoadFailure(err: unknown): { status: "unavailable" } | { status: "failed" } {
  if (err instanceof AppError && ["NOT_FOUND", "FORBIDDEN", "VALIDATION_ERROR"].includes(err.code)) {
    return { status: "unavailable" };
  }
  console.error("[record-page] load failed", err);
  return { status: "failed" };
}

export function RecordUnavailable({
  status,
  backHref,
  backLabel
}: {
  status: "unavailable" | "failed";
  backHref: string;
  backLabel: string;
}) {
  return (
    <div className="space-y-4">
      <ButtonLink href={backHref} variant="outline" size="sm">
        <ArrowLeft className="h-4 w-4" /> {backLabel}
      </ButtonLink>
      <EmptyState
        title={status === "failed" ? "Unable to load this page" : "Record not available"}
        description={status === "failed" ? MESSAGES.loadFailed : MESSAGES.recordUnavailable}
      />
    </div>
  );
}
