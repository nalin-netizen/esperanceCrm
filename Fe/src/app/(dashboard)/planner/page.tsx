import type { Metadata } from "next";
import { TagService, WorkItemService, isValidIsoCalendarDate, toIstDateString } from "@esperance/ba";
import { PageHeader } from "@/components/shared/kpi-card";
import { requirePageAccess } from "@/lib/supabase/server";
import { firstParam } from "@/lib/list-params";
import { getAuthorizedPlannerCategories } from "@/features/workspace/calendar-shared";
import { PlannerView, type PlannerMode } from "@/features/workspace/planner-view";
import { WorkspaceDock } from "@/features/workspace/workspace-dock";

export const metadata: Metadata = { title: "Planner" };
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLANNER_MODES = new Set<PlannerMode>(["month", "week", "day", "agenda"]);

export default async function PlannerPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requirePageAccess("/planner");
  const params = await searchParams;
  const todayIst = toIstDateString();
  const rawDate = firstParam(params.date);
  const anchorDate = rawDate && isValidIsoCalendarDate(rawDate) ? rawDate : todayIst;

  const [preferences, items, employees, availableTags] = await Promise.all([
    WorkItemService.getPreferences(ctx),
    WorkItemService.listMine(ctx),
    WorkItemService.listAuthorizedCalendarEmployees(ctx),
    TagService.listTags(ctx)
  ]);

  const rawMode = firstParam(params.view) as PlannerMode | undefined;
  const mode: PlannerMode = rawMode && PLANNER_MODES.has(rawMode) ? rawMode : preferences.plannerDefaultView;

  // Fetch the visible month grid window upfront so switching Month/Week/Day in-month requires zero extra fetches.
  const monthBounds = WorkItemService.monthGridRange(anchorDate);
  const range =
    mode === "agenda"
      ? { from: anchorDate, to: WorkItemService.addDays(anchorDate, 20) }
      : { from: monthBounds.from, to: monthBounds.to };

  const planner = await WorkItemService.planner(ctx, range, items);
  const card = firstParam(params.card);
  const authorizedCategories = getAuthorizedPlannerCategories(ctx.actor);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Planner"
        description="Full-month schedule integrating tasks, meetings, CRM follow-ups, milestones, and daily reminders (IST)."
        actions={<WorkspaceDock active="planner" />}
      />
      <PlannerView
        initialMode={mode}
        anchorDate={anchorDate}
        range={range}
        entries={planner.entries}
        overdue={planner.overdue}
        items={items}
        todayIst={todayIst}
        currentUserId={ctx.actor.userId}
        initialCardId={card && UUID_RE.test(card) ? card : null}
        authorizedCategories={authorizedCategories}
        initialPreferences={preferences}
        employees={employees}
        availableTags={availableTags}
      />
    </div>
  );
}
