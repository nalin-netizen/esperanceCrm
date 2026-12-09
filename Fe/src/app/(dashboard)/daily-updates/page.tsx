import type { Metadata } from "next";
import { canPerform, DailyUpdateService, toIstDateString } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { DailyUpdatesView } from "@/features/performance/daily-updates-view";

export const metadata: Metadata = { title: "Daily Reports" };
export const dynamic = "force-dynamic";

export default async function DailyUpdatesPage() {
  const ctx = await requireServiceContext({ requiredAction: "daily_update:submit" });
  const todayIst = toIstDateString();
  const canReview = canPerform(ctx.actor, "daily_update:review");
  const [autoCounts, updates] = await Promise.all([
    DailyUpdateService.computeAutoCounts(ctx, ctx.actor.userId, todayIst),
    DailyUpdateService.listVisibleUpdates(ctx, 30)
  ]);

  return (
    <DailyUpdatesView
      userId={ctx.actor.userId}
      todayIst={todayIst}
      autoCounts={autoCounts}
      updates={updates}
      canReview={canReview}
    />
  );
}
