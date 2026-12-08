import type { Metadata } from "next";
import { LeadService, TransferService, UserService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { firstParam, oneOf, parsePageParam, parsePageSizeParam } from "@/lib/list-params";
import { TransfersView } from "@/features/transfers/transfers-view";
import { TRANSFER_TAB_KEYS } from "@/features/transfers/transfer-tabs";

export const metadata: Metadata = { title: "Client Transfers" };
export const dynamic = "force-dynamic";

export default async function TransfersPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireServiceContext({ requiredAction: "transfer:initiate" });
  const params = await searchParams;
  const leadId = firstParam(params.leadId) || undefined;
  const tab = oneOf(params.tab, TRANSFER_TAB_KEYS) ?? "incoming";

  const [transfers, recipients, preselectedLead] = await Promise.all([
    TransferService.listTransfersPage(ctx, {
      view: tab,
      page: parsePageParam(params.page),
      pageSize: parsePageSizeParam(params.psize)
    }),
    UserService.listEligibleTransferRecipients(ctx),
    leadId
      ? LeadService.getLeadDetail(ctx, leadId)
          .then((res) => ({
            value: res.lead.id,
            label: `${res.lead.lead_code} · ${res.lead.company_name}`,
            hint: `${res.lead.contact_name} · ${res.lead.status}`
          }))
          .catch(() => null)
      : Promise.resolve(null)
  ]);

  const personIds = transfers.items.flatMap((t) => [t.from_handler_id, t.to_handler_id]);
  const namesMap = await UserService.getEmployeeNames(ctx, personIds);
  const employeeNames = Object.fromEntries(namesMap.entries());

  return (
    <TransfersView
      transfers={transfers.items}
      employeeNames={employeeNames}
      total={transfers.total}
      page={transfers.page}
      pageSize={transfers.pageSize}
      activeTab={tab}
      recipients={recipients}
      actorId={ctx.actor.userId}
      actorRole={ctx.actor.role}
      preselectedLead={preselectedLead}
    />
  );
}
