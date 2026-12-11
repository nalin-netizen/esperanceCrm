import { cache } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowLeftRight, Calendar, PhoneCall, UserPlus } from "lucide-react";
import {
  canPerform,
  formatDate,
  getPermissionScope,
  humanizeValue,
  LeadService,
  RecordRefService,
  routes,
  TagService,
  UserService
} from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import {
  LeadTemperatureBadge,
  PageHeader,
  PriorityBadge,
  SourceBadge,
  StatusBadge
} from "@/components/shared/kpi-card";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button-link";
import { RecordCrumb } from "@/components/layout/record-crumb";
import { LeadDetailWorkspace } from "@/features/crm/lead-detail-tabs";
import { RecordCollaboration } from "@/features/collaboration/record-collaboration";
import { LeadServicesPanel } from "@/features/services/lead-services-panel";
import { RecordUnavailable, toRecordLoadFailure, type RecordLoad } from "@/lib/record-page";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };
type LeadDetail = Awaited<ReturnType<typeof LeadService.getLeadDetail>>;

/** One load per request, shared by generateMetadata and the page. Accepts "esp-l-000001" or a legacy UUID. */
const loadLead = cache(async (param: string): Promise<RecordLoad<LeadDetail>> => {
  const ctx = await requirePageAccess("/leads/[id]");
  try {
    const ref = await RecordRefService.resolve(ctx, "lead", param);
    if (ref.status === "not_found") return { status: "unavailable" };
    return { status: "ok", data: await LeadService.getLeadDetail(ctx, ref.id), viaLegacyId: ref.viaLegacyId };
  } catch (err) {
    return toRecordLoadFailure(err);
  }
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const result = await loadLead(id);
  return { title: result.status === "ok" ? `${result.data.lead.company_name} | Leads` : "Lead Details" };
}

export default async function LeadDetailPage({ params }: Params) {
  const { id } = await params;
  const result = await loadLead(id);
  if (result.status !== "ok") {
    return <RecordUnavailable status={result.status} backHref={routes.leads} backLabel="Back to Leads" />;
  }
  const { lead, client, activities, meetings, transfers, assignments, services, requirementsStatus } = result.data;
  const canonical = routes.lead({ id: lead.id, code: lead.lead_code });
  if (canonical !== `/leads/${id}`) redirect(canonical);

  const ctx = await requirePageAccess("/leads/[id]");
  const assignmentIds = assignments.flatMap((a) => [
    a.previous_handler_id as string | null | undefined,
    a.new_handler_id as string | null | undefined
  ]);
  const [availableTags, people] = await Promise.all([
    TagService.listTags(ctx),
    UserService.getEmployeeNames(ctx, [lead.original_generator_id, lead.current_handler_id, ...assignmentIds])
  ]);
  const personName = (personId: string) => people.get(personId)?.name ?? "Not available";
  const employeeNames = Object.fromEntries([...people.entries()].map(([k, v]) => [k, v.name]));

  const timelineItems = [
    ...activities.map((a) => ({
      id: `act-${a.id}`,
      title: `${humanizeValue(a.activity_type)}${a.call_outcome ? ` (${humanizeValue(a.call_outcome)})` : ""}`,
      subtitle: a.notes || undefined,
      timestamp: a.work_at,
      badge: a.activity_type
    })),
    ...transfers.map((t) => ({
      id: `trf-${t.id}`,
      title: "Client transfer",
      subtitle: t.reason,
      timestamp: t.requested_at,
      badge: t.status
    }))
  ].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  const updateScope = getPermissionScope(ctx.actor, "lead:update");
  const canUpdate = canPerform(ctx.actor, "lead:update");
  const canAssign = updateScope === "all" || updateScope === "team";

  return (
    <div className="space-y-6">
      <RecordCrumb title={lead.company_name} />
      <PageHeader
        title={lead.company_name}
        description={`${lead.lead_code} · ${lead.contact_name}${lead.designation ? `, ${lead.designation}` : ""} · ${humanizeValue(lead.status)}`}
        actions={
          <>
            <ButtonLink href={routes.leads} variant="ghost" size="sm"><ArrowLeft className="h-4 w-4" /> Back to Leads</ButtonLink>
            <ButtonLink href={`${routes.activities}?leadId=${lead.id}`} variant="outline" size="sm"><PhoneCall className="h-4 w-4" /> Log Activity</ButtonLink>
            <ButtonLink href={`${routes.meetings}?leadId=${lead.id}`} variant="outline" size="sm"><Calendar className="h-4 w-4" /> Schedule Meeting</ButtonLink>
            {!client ? (
              <ButtonLink href={routes.registerProspect(lead.id)} size="sm"><UserPlus className="h-4 w-4" /> Register Prospect</ButtonLink>
            ) : (
              <ButtonLink href={routes.client({ id: client.id, code: client.client_code })} variant="outline" size="sm">View Client</ButtonLink>
            )}
            <ButtonLink href={routes.transfers(lead.id)} variant="secondary" size="sm"><ArrowLeftRight className="h-4 w-4" /> Request Transfer</ButtonLink>
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <LeadServicesPanel
            leadId={lead.id}
            initialItems={services}
            initialReqStatus={requirementsStatus}
            canUpdate={canUpdate && !lead.archived_at}
          />
          <LeadDetailWorkspace
            lead={lead}
            availableTags={availableTags}
            timeline={timelineItems}
            meetings={meetings}
            transfers={transfers}
            assignments={assignments}
            employeeNames={employeeNames}
            canUpdate={canUpdate}
            canAssign={canAssign}
          />
        </div>

        <Card className="h-fit">
          <CardHeader><CardTitle>Contact and Ownership</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <Row label="Lead ID"><span className="font-mono">{lead.lead_code}</span></Row>
            <Row label="Lead Temperature"><LeadTemperatureBadge temperature={lead.temperature ?? lead.status} /></Row>
            <Row label="Status"><StatusBadge value={lead.workflow_status ?? "new"} domain="lead_workflow" /></Row>
            <Row label="Priority"><PriorityBadge priority={lead.priority || "medium"} /></Row>
            <Row label="Phone Number">{lead.phone || "—"}</Row>
            <Row label="Alternate Phone">{lead.alternate_phone || "—"}</Row>
            <Row label="Email">{lead.email || "—"}</Row>
            <Row label="Website">{lead.website || "—"}</Row>
            <Row label="Lead Source"><SourceBadge source={lead.lead_source} /></Row>
            <Row label="Location">{[lead.city, lead.country].filter(Boolean).join(", ") || "—"}</Row>
            <div className="border-t border-border pt-3" />
            <Row label="Lead Generated By">{personName(lead.original_generator_id)}</Row>
            <Row label="Assigned To">{personName(lead.current_handler_id)}</Row>
            <Row label="Next Follow-up">{formatDate(lead.next_follow_up_at)}</Row>
            <Row label="Created On">{formatDate(lead.created_at)}</Row>
          </CardContent>
        </Card>
      </div>

      <RecordCollaboration ctx={ctx} entityType="lead" entityId={lead.id} />
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words text-right">{children}</span>
    </div>
  );
}
