import type { Metadata } from "next";
import Link from "next/link";
import { WorkItemService, getPermissionScope, toIstDateString } from "@esperance/ba";
import { PageHeader } from "@/components/shared/kpi-card";
import { requirePageAccess } from "@/lib/supabase/server";
import { firstParam } from "@/lib/list-params";
import { cn } from "@/lib/utils";
import { ReviewQueue } from "@/features/workspace/review-queue";

export const metadata: Metadata = { title: "Reviews" };
export const dynamic = "force-dynamic";

const STATUSES = [
  { key: "submitted", label: "Pending review" },
  { key: "changes_requested", label: "Changes requested" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" }
] as const;
type StatusKey = (typeof STATUSES)[number]["key"];

export default async function ReviewsPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requirePageAccess("/reviews");
  const params = await searchParams;
  const statusParam = firstParam(params.status);
  const status: StatusKey = STATUSES.some((s) => s.key === statusParam) ? (statusParam as StatusKey) : "submitted";
  // Organisation-wide queue only for Admin (the review functions also allow Admin to decide).
  const isAdmin = ctx.actor.role === "admin" && getPermissionScope(ctx.actor, "user:manage_roles") === "all";
  const scope = isAdmin && firstParam(params.scope) === "all" ? "all" : "mine";
  const entries = await WorkItemService.listReviewQueue(ctx, { scope, status });

  const href = (next: Partial<{ status: StatusKey; scope: string }>) => {
    const qs = new URLSearchParams();
    qs.set("status", next.status ?? status);
    if ((next.scope ?? scope) === "all") qs.set("scope", "all");
    return `/reviews?${qs.toString()}`;
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Reviews"
        description="Work submitted to you for review. Approve it, or request changes with clear feedback."
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Review status" className="flex flex-wrap gap-1.5">
          {STATUSES.map((s) => (
            <Link
              key={s.key}
              href={href({ status: s.key })}
              aria-current={s.key === status ? "page" : undefined}
              className={cn(
                "rounded-[6px] border px-3 py-1.5 text-sm font-medium",
                s.key === status ? "border-[var(--primary)] bg-[var(--primary)]/10 text-foreground" : "border-border text-secondary-foreground hover:bg-[var(--hover-bg)]"
              )}
            >
              {s.label}
            </Link>
          ))}
        </nav>
        {isAdmin ? (
          <nav aria-label="Review scope" className="flex gap-1.5 text-sm">
            <Link href={href({ scope: "mine" })} aria-current={scope === "mine" ? "page" : undefined} className={cn("rounded-[6px] px-3 py-1.5", scope === "mine" ? "font-semibold" : "text-secondary-foreground")}>
              Assigned to me
            </Link>
            <Link href={href({ scope: "all" })} aria-current={scope === "all" ? "page" : undefined} className={cn("rounded-[6px] px-3 py-1.5", scope === "all" ? "font-semibold" : "text-secondary-foreground")}>
              Whole organisation
            </Link>
          </nav>
        ) : null}
      </div>
      <ReviewQueue
        entries={entries}
        status={status}
        currentUserId={ctx.actor.userId}
        isAdmin={isAdmin}
        todayIst={toIstDateString()}
        initialCardId={firstParam(params.card) ?? null}
      />
    </div>
  );
}
