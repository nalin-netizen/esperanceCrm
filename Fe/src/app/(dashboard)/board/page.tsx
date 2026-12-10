import type { Metadata } from "next";
import { TagService, WorkItemService, toIstDateString } from "@esperance/ba";
import { PageHeader } from "@/components/shared/kpi-card";
import { requirePageAccess } from "@/lib/supabase/server";
import { firstParam } from "@/lib/list-params";
import { WorkBoard, type DueFilter } from "@/features/workspace/work-board";
import { WorkspaceDock } from "@/features/workspace/workspace-dock";

export const metadata: Metadata = { title: "My Board" };
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DUE_VALUES: DueFilter[] = ["all", "overdue", "today", "week", "none"];

export default async function BoardPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requirePageAccess("/board");
  const params = await searchParams;
  const [items, preferences, availableTags, employees] = await Promise.all([
    WorkItemService.listMine(ctx),
    WorkItemService.getPreferences(ctx),
    TagService.listTags(ctx),
    WorkItemService.listAuthorizedCalendarEmployees(ctx)
  ]);

  // `item` is the link format used by review notifications (migration 0031).
  const card = firstParam(params.card) ?? firstParam(params.item);
  const due = firstParam(params.due) as DueFilter | undefined;

  return (
    <div className="space-y-4">
      <PageHeader
        title="My Board"
        description="Trello-inspired workspace synced with Planner. Moving a personal card never alters leads, clients, or deals."
        actions={<WorkspaceDock active="board" />}
      />
      <WorkBoard
        initialItems={items}
        todayIst={toIstDateString()}
        currentUserId={ctx.actor.userId}
        initialCardId={card && UUID_RE.test(card) ? card : null}
        initialDue={due && DUE_VALUES.includes(due) ? due : "all"}
        initialShowInbox={firstParam(params.inbox) === "1"}
        initialPreferences={preferences}
        availableTags={availableTags}
        employees={employees}
      />
    </div>
  );
}
