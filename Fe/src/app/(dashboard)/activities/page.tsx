import type { Metadata } from "next";
import { ActivityService, canPerform } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { oneOf, parsePageParam, parsePageSizeParam } from "@/lib/list-params";
import { ActivitiesView } from "@/features/crm/activities-meetings-views";

export const metadata: Metadata = { title: "Activities and Follow-ups" };
export const dynamic = "force-dynamic";


export default async function ActivitiesPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireServiceContext({ requiredAction: "activity:read" });
  const params = await searchParams;
  const pageSize = parsePageSizeParam(params.psize);
  const page = parsePageParam(params.page);
  const view = oneOf(params.view, ["today", "upcoming", "overdue", "all"] as const) ?? "today";
  const actRes = await ActivityService.listActivities(ctx, { page, pageSize, view });
  return (
    <ActivitiesView
      activities={actRes.items}
      total={actRes.total}
      page={actRes.page}
      pageSize={actRes.pageSize}
      view={view}
      canCorrect={canPerform(ctx.actor, "activity:correct")}
    />
  );
}
