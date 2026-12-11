import type { Metadata } from "next";
import { canPerform, ProposalService, type ProposalStatus } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { firstParam, oneOf, parsePageParam, parsePageSizeParam } from "@/lib/list-params";
import { ProposalsView } from "@/features/commercial/proposals-view";

export const metadata: Metadata = { title: "Proposals" };
export const dynamic = "force-dynamic";

const STATUSES: readonly ProposalStatus[] = ["draft", "sent", "accepted", "rejected"];

export default async function ProposalsPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requirePageAccess("/proposals");
  const params = await searchParams;
  const pageSize = parsePageSizeParam(params.psize);
  const status = oneOf(params.status, STATUSES);
  const search = firstParam(params.q);
  const archivedOnly = firstParam(params.archived) === "1";
  const canManage = canPerform(ctx.actor, "proposal:manage");

  // Versions are paged/filtered in the database. The "New Proposal Version"
  // deal picker searches on demand (GET /api/pickers), so no deal list here.
  const proposalsPage = await ProposalService.listProposalsPage(ctx, {
    status,
    search,
    archivedOnly,
    page: parsePageParam(params.page),
    pageSize
  });
  return (
    <ProposalsView
      proposals={proposalsPage.items}
      total={proposalsPage.total}
      page={proposalsPage.page}
      pageSize={proposalsPage.pageSize}
      statusFilter={status ?? "all"}
      archivedOnly={archivedOnly}
      search={search}
      canManage={canManage}
      canApprove={ctx.actor.role === "admin" || ctx.actor.role === "ops_manager" || ctx.actor.role === "manager"}
      canRestore={ctx.actor.role === "admin" || ctx.actor.role === "ops_manager"}
    />
  );
}