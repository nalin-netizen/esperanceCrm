import { cache } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { canPerform, DealService, RecordRefService, routes } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { RecordCrumb } from "@/components/layout/record-crumb";
import { RecordCollaboration } from "@/features/collaboration/record-collaboration";
import { DealDetailView } from "@/features/commercial/deal-detail-view";
import { RecordUnavailable, toRecordLoadFailure, type RecordLoad } from "@/lib/record-page";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };
type DealDetail = Awaited<ReturnType<typeof DealService.getDealDetail>>;

const loadDeal = cache(async (param: string): Promise<RecordLoad<DealDetail>> => {
  const ctx = await requirePageAccess("/deals/[id]");
  try {
    const ref = await RecordRefService.resolve(ctx, "deal", param);
    if (ref.status === "not_found") return { status: "unavailable" };
    return { status: "ok", data: await DealService.getDealDetail(ctx, ref.id), viaLegacyId: ref.viaLegacyId };
  } catch (err) {
    return toRecordLoadFailure(err);
  }
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const result = await loadDeal(id);
  const title = result.status === "ok" ? String((result.data.deal as { title?: string }).title ?? "Deal") : "Deal Details";
  return { title: `${title} | Deals` };
}

export default async function DealDetailPage({ params }: Params) {
  const { id } = await params;
  const result = await loadDeal(id);
  if (result.status !== "ok") {
    return <RecordUnavailable status={result.status} backHref={routes.deals} backLabel="Back to Deals" />;
  }
  const detail = result.data;
  const deal = detail.deal as Record<string, unknown>;
  const canonical = routes.deal({ id: String(deal.id), code: deal.deal_code ? String(deal.deal_code) : null });
  if (canonical !== `/deals/${id}`) redirect(canonical);

  const ctx = await requirePageAccess("/deals/[id]");
  const canWrite = canPerform(ctx.actor, "deal:write");
  const canProposal = canPerform(ctx.actor, "proposal:manage");
  const canOnboard = canPerform(ctx.actor, "onboarding:finalize");
  const canProject = canPerform(ctx.actor, "project:manage");

  return (
    <div className="space-y-6">
      <RecordCrumb title={String(deal.title)} />
      <DealDetailView
        deal={deal}
        serviceItems={detail.serviceItems}
        proposals={detail.proposals as Array<Record<string, unknown>>}
        project={detail.project as Record<string, unknown> | null}
        canWrite={canWrite}
        canProposal={canProposal}
        canOnboard={canOnboard}
        canProject={canProject}
      />
      <RecordCollaboration ctx={ctx} entityType="deal" entityId={String(deal.id)} />
    </div>
  );
}
