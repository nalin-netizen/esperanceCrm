import type { Metadata } from "next";
import { LeadService, LeadServiceRequirementService } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { ProspectWizard } from "@/features/crm/prospect-wizard";

export const metadata: Metadata = { title: "Register Prospect" };
export const dynamic = "force-dynamic";

export default async function RegisterProspectPage({
  searchParams
}: {
  searchParams: Promise<{ leadId?: string }>;
}) {
  const ctx = await requirePageAccess("/clients/register");
  const params = await searchParams;
  const leadsRes = await LeadService.listLeads(ctx, { page: 1, pageSize: 100 });
  const preselected = params.leadId
    ? leadsRes.items.find((l) => l.id === params.leadId) ?? null
    : null;
  const preselectedServices = preselected
    ? await LeadServiceRequirementService.list(ctx, preselected.id).catch(() => ({ items: [] }))
    : { items: [] };

  return (
    <ProspectWizard
      availableLeads={leadsRes.items}
      preselectedLead={preselected}
      preselectedServices={preselectedServices.items}
    />
  );
}
