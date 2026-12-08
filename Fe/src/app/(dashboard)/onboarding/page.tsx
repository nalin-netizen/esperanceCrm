import type { Metadata } from "next";
import { canPerform, OnboardingService, SettingsService, UserService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { firstParam, parsePageParam, parsePageSizeParam } from "@/lib/list-params";
import { FinalOnboardingWizard } from "@/features/onboarding/final-onboarding-wizard";

export const metadata: Metadata = { title: "Client Onboarding" };
export const dynamic = "force-dynamic";


export default async function OnboardingPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireServiceContext({ requiredAction: "onboarding:finalize" });
  const params = await searchParams;
  const handoverStatus = firstParam(params.queue) === "completed" ? "completed" : "awaiting_handover";

  // Pending activations are filtered in the database (won deal + client not yet
  // onboarded); the handover queue is a separate database page (`qpage`).
  const [pending, handoverQueue, services, terms, deliveryContacts] = await Promise.all([
    OnboardingService.listPendingActivation(ctx),
    OnboardingService.listHandoverQueuePage(ctx, {
      status: handoverStatus,
      page: parsePageParam(params.qpage),
      pageSize: parsePageSizeParam(params.qpsize)
    }),
    SettingsService.listServiceCatalogue(ctx),
    SettingsService.listTermsTemplates(ctx),
    UserService.listDeliveryContacts(ctx)
  ]);

  return (
    <FinalOnboardingWizard
      pendingDeals={pending.items}
      pendingTotal={pending.total}
      handoverQueue={handoverQueue}
      handoverStatus={handoverStatus}
      catalogueServices={services}
      termsTemplates={terms}
      deliveryContacts={deliveryContacts}
      canAcknowledgeHandover={canPerform(ctx.actor, "onboarding:handover_ack")}
    />
  );
}
