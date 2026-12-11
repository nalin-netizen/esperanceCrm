import type { Metadata } from "next";
import { canPerform, DealService, OnboardingService, ServiceCatalogService, SettingsService, UserService } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { firstParam, parsePageParam, parsePageSizeParam } from "@/lib/list-params";
import { FinalOnboardingWizard } from "@/features/onboarding/final-onboarding-wizard";

export const metadata: Metadata = { title: "Client Onboarding" };
export const dynamic = "force-dynamic";


export default async function OnboardingPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requirePageAccess("/onboarding");
  const params = await searchParams;
  const handoverStatus = firstParam(params.queue) === "completed" ? "completed" : "awaiting_handover";
  const requestedDealId = firstParam(params.dealId) || undefined;

  // Pending activations are filtered in the database (won deal + client not yet
  // onboarded); the handover queue is a separate database page (`qpage`).
  const [pending, handoverQueue, catalog, terms, deliveryContacts] = await Promise.all([
    OnboardingService.listPendingActivation(ctx),
    OnboardingService.listHandoverQueuePage(ctx, {
      status: handoverStatus,
      page: parsePageParam(params.qpage),
      pageSize: parsePageSizeParam(params.qpsize)
    }),
    ServiceCatalogService.list(ctx, { selectable: true }).catch(() => null),
    SettingsService.listTermsTemplates(ctx),
    UserService.listDeliveryContacts(ctx)
  ]);

  const preselectedDealId =
    requestedDealId ?? (pending.items[0]?.id ? String(pending.items[0].id) : undefined);
  const prefillDetail = preselectedDealId
    ? await DealService.getDealDetail(ctx, preselectedDealId).catch(() => null)
    : null;

  const services = catalog
    ? [
        ...catalog.categories.flatMap((c) =>
          c.services.map((s) => ({ id: s.id, name: s.name, code: s.code, is_standard: true }))
        ),
        ...catalog.uncategorised.map((s) => ({ id: s.id, name: s.name, code: s.code, is_standard: true }))
      ]
    : await SettingsService.listServiceCatalogue(ctx);

  return (
    <FinalOnboardingWizard
      pendingDeals={pending.items}
      pendingTotal={pending.total}
      preselectedDealId={preselectedDealId}
      prefilledDealItems={prefillDetail?.serviceItems ?? []}
      handoverQueue={handoverQueue}
      handoverStatus={handoverStatus}
      catalogueServices={services}
      termsTemplates={terms}
      deliveryContacts={deliveryContacts}
      canAcknowledgeHandover={canPerform(ctx.actor, "onboarding:handover_ack")}
    />
  );
}
