import type { Metadata } from "next";
import { canPerform, DealService, type DealStage } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { firstParam, oneOf, parsePageParam, parsePageSizeParam } from "@/lib/list-params";
import { DealsView } from "@/features/commercial/deals-view";

export const metadata: Metadata = { title: "Sales Pipeline" };
export const dynamic = "force-dynamic";

const BOARD_PER_STAGE = 25;
const STAGE_KEYS: readonly DealStage[] = ["meeting_completed", "proposal_sent", "negotiation", "won", "lost"];

export default async function DealsPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireServiceContext({
    requiredAction: "deal:read",
    allowedRoles: ["admin", "ops_manager", "manager", "bdm", "sales"]
  });
  const params = await searchParams;
  const pageSize = parsePageSizeParam(params.psize);
  const view = firstParam(params.view) === "table" ? "table" : "kanban";
  const stage = oneOf(params.stage, STAGE_KEYS);
  const search = firstParam(params.q);
  const archivedOnly = firstParam(params.archived) === "1";
  const canWrite = canPerform(ctx.actor, "deal:write");
  const canRestore = ctx.actor.role === "admin" || ctx.actor.role === "ops_manager";

  // Only the active view is fetched. The board loads a bounded slice per stage
  // with exact column totals; the table is paged/filtered in the database.
  const [board, tablePage] = await Promise.all([
    view === "kanban" && !archivedOnly ? DealService.getDealBoard(ctx, BOARD_PER_STAGE) : Promise.resolve(null),
    view === "table" || archivedOnly
      ? DealService.listDealsPage(ctx, { stage, search, archivedOnly, page: parsePageParam(params.page), pageSize })
      : Promise.resolve(null)
  ]);

  return (
    <DealsView
      view={archivedOnly ? "table" : view}
      board={board}
      tablePage={tablePage}
      stageFilter={stage ?? "all"}
      archivedOnly={archivedOnly}
      search={search}
      canWrite={canWrite}
      canRestore={canRestore}
    />
  );
}
