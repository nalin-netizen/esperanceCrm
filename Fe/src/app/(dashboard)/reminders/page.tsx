import type { Metadata } from "next";
import Link from "next/link";
import { ReminderService } from "@esperance/ba";
import { PageHeader } from "@/components/shared/kpi-card";
import { requirePageAccess } from "@/lib/supabase/server";
import { firstParam } from "@/lib/list-params";
import { cn } from "@/lib/utils";
import { ReminderForm, ReminderList } from "@/features/collaboration/reminders";

export const metadata: Metadata = { title: "Reminders" };
export const dynamic = "force-dynamic";

const STATUSES = [
  { key: "open", label: "Open" },
  { key: "completed", label: "Completed" },
  { key: "cancelled", label: "Cancelled" },
  { key: "all", label: "All" }
] as const;
type StatusKey = (typeof STATUSES)[number]["key"];

export default async function RemindersPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requirePageAccess("/reminders");
  const params = await searchParams;
  const statusParam = firstParam(params.status);
  const status: StatusKey = STATUSES.some((s) => s.key === statusParam) ? (statusParam as StatusKey) : "open";
  const orgWide = ctx.actor.role === "admin" || ctx.actor.role === "ops_manager";
  const reportIds = orgWide ? [] : await ReminderService.reportIds(ctx);
  const canSeeTeam = orgWide || reportIds.length > 0;
  const view = canSeeTeam && firstParam(params.view) === "team" ? "team" : "mine";
  const reminders = await ReminderService.list(ctx, { view, status });

  const href = (next: Partial<{ status: StatusKey; view: string }>) => {
    const qs = new URLSearchParams();
    qs.set("status", next.status ?? status);
    if ((next.view ?? view) === "team") qs.set("view", "team");
    return `/reminders?${qs.toString()}`;
  };
  const tab = (active: boolean) =>
    cn(
      "rounded-[6px] border px-3 py-1.5 text-sm font-medium",
      active ? "border-[var(--primary)] bg-[var(--primary)]/10 text-foreground" : "border-border text-secondary-foreground hover:bg-[var(--hover-bg)]"
    );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Reminders"
        description="Follow-ups on leads, clients and projects. Due reminders are also sent to your notifications."
      />
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <nav aria-label="Reminder status" className="flex flex-wrap gap-1.5">
              {STATUSES.map((s) => (
                <Link key={s.key} href={href({ status: s.key })} aria-current={s.key === status ? "page" : undefined} className={tab(s.key === status)}>
                  {s.label}
                </Link>
              ))}
            </nav>
            {canSeeTeam ? (
              <nav aria-label="Whose reminders" className="flex gap-1.5">
                <Link href={href({ view: "mine" })} aria-current={view === "mine" ? "page" : undefined} className={tab(view === "mine")}>
                  Mine
                </Link>
                <Link href={href({ view: "team" })} aria-current={view === "team" ? "page" : undefined} className={tab(view === "team")}>
                  {orgWide ? "Everyone else" : "My team"}
                </Link>
              </nav>
            ) : null}
          </div>
          <ReminderList
            reminders={reminders}
            showOwner={view === "team"}
            emptyTitle={status === "open" ? "Nothing due" : "No reminders here"}
            emptyDescription={
              view === "team"
                ? "Reminders owned by people who report to you appear here."
                : "Set a reminder from a lead, client or project, or with the form on this page."
            }
          />
        </div>
        <aside className="space-y-2">
          <h2 className="text-sm font-semibold text-foreground">New reminder</h2>
          <ReminderForm allowOwnerPick={canSeeTeam} />
        </aside>
      </div>
    </div>
  );
}
