import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Gauge,
  Inbox,
  Loader,
  PhoneCall,
  UserRound,
  Users
} from "lucide-react";
import { ROLE_DASHBOARD_PATHS, WorkItemService, canPerform, toIstDateString, type PlannerEntry, type WorkItem } from "@esperance/ba";
import { PageHeader, PriorityBadge } from "@/components/shared/kpi-card";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button-link";
import { requirePageAccess } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { WorkspaceDock } from "@/features/workspace/workspace-dock";
import { WorkspaceQuickAdd } from "@/features/workspace/workspace-quick-add";
import { DUE_TONE, LIST_META, addDays, dueState, formatDue, formatTime } from "@/features/workspace/shared";

export const metadata: Metadata = { title: "My Workspace" };
export const dynamic = "force-dynamic";

function greeting(): string {
  const hour = Number(new Date().toLocaleString("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }));
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export default async function MyWorkspacePage() {
  const ctx = await requirePageAccess("/workspace");
  const todayIst = toIstDateString();
  const items = await WorkItemService.listMine(ctx);
  const planner = await WorkItemService.planner(ctx, { from: todayIst, to: addDays(todayIst, 7) }, items);
  const summary = WorkItemService.summarize(items, todayIst);

  const open = items.filter((i) => i.listKey !== "done");
  const focus = open
    .filter((i) => i.dueDate !== null && i.dueDate <= todayIst)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!) || (a.dueTime ?? "99").localeCompare(b.dueTime ?? "99"));
  const assigned = open.filter((i) => i.assignedByName).slice(0, 6);
  const inProgress = open.filter((i) => i.listKey === "in_progress").slice(0, 6);
  const upcoming = planner.entries.filter((e) => e.kind !== "task" && !e.done).slice(0, 8);
  const firstName = ctx.actor.fullName.split(" ")[0] ?? ctx.actor.fullName;
  const dateLabel = new Date(`${todayIst}T00:00:00Z`).toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  });

  const tiles = [
    { label: "Due today", value: summary.dueToday, href: "/board?due=today", icon: CalendarClock, tone: summary.dueToday ? "text-[var(--warning)]" : "" },
    { label: "Overdue", value: summary.overdue, href: "/board?due=overdue", icon: AlertTriangle, tone: summary.overdue ? "text-[var(--danger)]" : "" },
    { label: "In progress", value: summary.inProgress, href: "/board", icon: Loader, tone: "" },
    { label: "Inbox", value: summary.inbox, href: "/inbox", icon: Inbox, tone: "" },
    { label: "Completed (7 days)", value: summary.completedLast7Days, href: "/board", icon: CheckCircle2, tone: summary.completedLast7Days ? "text-[var(--success)]" : "" }
  ];

  return (
    <div className="space-y-6">
      <PageHeader title={`${greeting()}, ${firstName}`} description={dateLabel} actions={<WorkspaceDock active="workspace" />} />

      <Card>
        <CardContent className="p-4">
          <WorkspaceQuickAdd todayIst={todayIst} />
        </CardContent>
      </Card>

      <nav aria-label="Work summary" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map(({ label, value, href, icon: Icon, tone }) => (
          <Link
            key={label}
            href={href}
            className="rounded-[8px] border border-border bg-card px-4 py-3 shadow-[var(--shadow-xs)] transition-colors hover:bg-[var(--hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex items-center gap-2 text-[13px] text-secondary-foreground">
              <Icon className={cn("h-4 w-4", tone || "text-muted-foreground")} aria-hidden="true" />
              {label}
            </span>
            <span className={cn("mt-1 block text-[28px] font-semibold leading-tight tabular-nums text-foreground", tone)}>{value}</span>
          </Link>
        ))}
      </nav>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between gap-2 py-3">
            <CardTitle>Today&apos;s focus</CardTitle>
            <ButtonLink href="/board" variant="ghost" size="sm">
              Open board
            </ButtonLink>
          </CardHeader>
          <CardContent className="p-0">
            {focus.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  compact
                  icon={CheckCircle2}
                  title="Nothing due today"
                  description="Add a task above, or plan work from your Inbox onto the board."
                />
              </div>
            ) : (
              <TaskList items={focus} todayIst={todayIst} />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 py-3">
            <CardTitle>Next 7 days</CardTitle>
            <ButtonLink href="/planner" variant="ghost" size="sm">
              Planner
            </ButtonLink>
          </CardHeader>
          <CardContent className="p-0">
            {upcoming.length === 0 ? (
              <p className="px-5 py-6 text-[13px] text-muted-foreground">No meetings or lead follow-ups scheduled.</p>
            ) : (
              <ul className="divide-y divide-border">
                {upcoming.map((e) => (
                  <UpcomingRow key={`${e.kind}-${e.id}`} entry={e} todayIst={todayIst} />
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-3">
            <CardTitle>Assigned to you</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {assigned.length === 0 ? (
              <p className="px-5 py-6 text-[13px] text-muted-foreground">No open work assigned by others.</p>
            ) : (
              <TaskList items={assigned} todayIst={todayIst} showFrom />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-3">
            <CardTitle>In progress</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {inProgress.length === 0 ? (
              <p className="px-5 py-6 text-[13px] text-muted-foreground">Drag a card to In Progress when you start it.</p>
            ) : (
              <TaskList items={inProgress} todayIst={todayIst} />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-3">
            <CardTitle>Shortcuts</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {canPerform(ctx.actor, "daily_update:submit") ? (
              <ButtonLink href="/daily-updates" variant="outline" className="justify-start">
                <ClipboardCheck aria-hidden="true" /> Submit daily update
              </ButtonLink>
            ) : null}
            {canPerform(ctx.actor, "kpi:read") ? (
              <ButtonLink href="/performance" variant="outline" className="justify-start">
                <Gauge aria-hidden="true" /> My performance
              </ButtonLink>
            ) : null}
            {canPerform(ctx.actor, "lead:read") ? (
              <ButtonLink href="/leads" variant="outline" className="justify-start">
                <PhoneCall aria-hidden="true" /> My leads
              </ButtonLink>
            ) : null}
            <ButtonLink href={ROLE_DASHBOARD_PATHS[ctx.actor.role]} variant="outline" className="justify-start">
              <Users aria-hidden="true" /> Role dashboard
            </ButtonLink>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function TaskList({ items, todayIst, showFrom = false }: { items: WorkItem[]; todayIst: string; showFrom?: boolean }) {
  return (
    <ul className="divide-y divide-border">
      {items.map((i) => (
        <li key={i.id}>
          <Link href={`/board?card=${i.id}`} className="flex flex-wrap items-center gap-2 px-5 py-3 hover:bg-[var(--hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            <span className="min-w-0 flex-1 text-[14px] font-medium text-foreground">{i.title}</span>
            <Badge tone={LIST_META[i.listKey].tone}>{LIST_META[i.listKey].label}</Badge>
            {i.dueDate ? <Badge tone={DUE_TONE[dueState(i, todayIst)]}>{formatDue(i.dueDate, i.dueTime, todayIst)}</Badge> : null}
            {i.priority !== "none" ? <PriorityBadge priority={i.priority} /> : null}
            {showFrom && i.assignedByName ? (
              <span className="inline-flex items-center gap-1 text-xs text-secondary-foreground">
                <UserRound className="h-3.5 w-3.5" aria-hidden="true" /> {i.assignedByName}
              </span>
            ) : null}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function UpcomingRow({ entry, todayIst }: { entry: PlannerEntry; todayIst: string }) {
  const Icon =
    entry.kind === "meeting"
      ? Users
      : entry.kind === "daily_report"
        ? ClipboardCheck
        : entry.kind === "event"
          ? CalendarClock
          : entry.kind === "commercial" || entry.kind === "onboarding"
            ? Gauge
            : PhoneCall;
  return (
    <li>
      <Link href={entry.href} className="flex items-start gap-3 px-5 py-3 hover:bg-[var(--hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0">
          <span className="block text-[14px] font-medium text-foreground">{entry.title}</span>
          <span className="block text-xs text-secondary-foreground">
            {formatDue(entry.date, null, todayIst)}
            {entry.time ? ` · ${formatTime(entry.time)}` : ""}
            {entry.subtitle ? ` · ${entry.subtitle}` : ""}
          </span>
        </span>
      </Link>
    </li>
  );
}
