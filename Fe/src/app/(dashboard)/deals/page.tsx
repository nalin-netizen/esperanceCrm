import type { Metadata } from "next";
import { canPerform, ClientService, DealService, type DealStage, getPermissionScope } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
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
  const ctx = await requirePageAccess("/deals");
  const params = await searchParams;
  const pageSize = parsePageSizeParam(params.psize);
  const view = firstParam(params.view) === "table" ? "table" : "kanban";
  const stage = oneOf(params.stage, STAGE_KEYS);
  const search = firstParam(params.q);
  const archivedOnly = firstParam(params.archived) === "1";
  const prefillClientId = firstParam(params.clientId) || undefined;
  const openCreateOnLoad = firstParam(params.create) === "1";
  const canWrite = canPerform(ctx.actor, "deal:write");
  const canRestore = getPermissionScope(ctx.actor, "deal:write") === "all";

  // Only the active view is fetched. The board loads a bounded slice per stage
  // with exact column totals; the table is paged/filtered in the database.
  const [board, tablePage, prefillClientDetail] = await Promise.all([
    view === "kanban" && !archivedOnly ? DealService.getDealBoard(ctx, BOARD_PER_STAGE) : Promise.resolve(null),
    view === "table" || archivedOnly
      ? DealService.listDealsPage(ctx, { stage, search, archivedOnly, page: parsePageParam(params.page), pageSize })
      : Promise.resolve(null),
    prefillClientId ? ClientService.getClientDetail(ctx, prefillClientId).catch(() => null) : Promise.resolve(null)
  ]);

  const preselectedClient =
    prefillClientDetail && !prefillClientDetail.restrictedToAttribution
      ? {
          value: prefillClientDetail.client.id,
          label: `${prefillClientDetail.client.client_code} · ${prefillClientDetail.client.company_name}`,
          meta: { leadId: prefillClientDetail.client.lead_id }
        }
      : null;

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
      preselectedClient={preselectedClient}
      openCreateOnLoad={openCreateOnLoad}
    />
  );
}
