import { Suspense } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowRight,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  PhoneCall,
  Plus,
  Target,
  UserPlus,
  Users
} from "lucide-react";
import {
  aggregateDealsByStage,
  canPerform,
  formatDateTime,
  formatInrFromPaise,
  getManagedEmployeeIds,
  HRService,
  KPIService,
  LeadService,
  ReportService,
  ROLE_SHORT_LABELS,
  TransferService,
  toIstDateString,
  WorkItemService,
  type AppRole,
  type DealStageAggregate,
  routes,
  type ServiceContext
} from "@esperance/ba";
import { EosBarChart } from "@/components/charts/lazy-charts";
import {
  KPICard,
  LeadTemperatureBadge,
  PageHeader,
  SectionHeader,
  StatusBadge
} from "@/components/shared/kpi-card";
import { ListCardSkeleton, LoadingRegion } from "@/components/skeletons";
import { Card, CardContent, CardHeader, CardTitle, ProgressBar } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button-link";

const ORDERED_DEAL_STAGES = ["meeting_completed", "proposal_sent", "negotiation", "won", "lost"] as const;

function summarizePipeline(rawStages: DealStageAggregate[]) {
  const stageMap = new Map(rawStages.map((s) => [s.stage, s]));
  const stages = ORDERED_DEAL_STAGES.map(
    (stage) => stageMap.get(stage) ?? { stage, count: 0, totalValuePaise: 0 }
  );
  const openStages = stages.filter((s) => s.stage !== "won" && s.stage !== "lost");
  const openPipelinePaise = openStages.reduce((sum, s) => sum + s.totalValuePaise, 0);
  const openDealCount = openStages.reduce((sum, s) => sum + s.count, 0);
  const won = stageMap.get("won");
  return {
    stages,
    openPipelinePaise,
    openDealCount,
    wonCount: won?.count ?? 0,
    wonValuePaise: won?.totalValuePaise ?? 0
  };
}

export async function RoleDashboardView({ ctx }: { ctx: ServiceContext }) {
  const role = ctx.actor.role;
  const todayIst = toIstDateString();
  const todayStart = `${todayIst}T00:00:00+05:30`;

  // --------------------------------------------------------------------------
  // 1. HR DASHBOARD (No sales/commercial records, no confidential PII exposed)
  // --------------------------------------------------------------------------
  if (role === "hr") {
    const count = (table: string) => ctx.db.from(table).select("id", { count: "exact", head: true });
    const candidateStages = ["applied", "screening", "interview", "offer", "joined", "rejected"] as const;
    const [summary, overview, submittedRes, intRes] = await Promise.all([
      HRService.getDashboardSummary(ctx),
      HRService.getComprehensiveHrOverview(ctx),
      count("daily_updates").eq("work_date", todayIst).neq("status", "not_submitted"),
      ctx.db
        .from("interviews")
        .select("id, round_name, scheduled_at, status")
        .eq("status", "scheduled")
        .order("scheduled_at", { ascending: true })
        .limit(6)
    ]);

    const headcount = overview.totalEmployees;
    const activeCount = overview.activeEmployees;
    const submittedToday = submittedRes.count ?? 0;
    const compliancePct = activeCount > 0 ? Math.round((submittedToday / activeCount) * 100) : 0;

    const stageRows = candidateStages.map((stage) => ({
      stage,
      count: summary.candidatesByStage[stage] ?? 0
    }));

    return (
      <div className="space-y-6">
        <PageHeader
          title="People & HR Overview"
          description="Live employee lifecycle, attendance, leave, onboarding, document compliance, and payroll readiness."
          actions={
            <div className="flex flex-wrap gap-2">
              <ButtonLink href="/hr/onboarding" size="sm">Onboarding Wizard</ButtonLink>
              <ButtonLink href="/hr/payroll" variant="outline" size="sm">Payroll</ButtonLink>
              <ButtonLink href="/hr/leave" variant="outline" size="sm">Leave & Holidays</ButtonLink>
              <ButtonLink href="/api/reports/export?type=hr_headcount" native variant="outline" size="sm"><Download className="h-3.5 w-3.5" /> Export Headcount</ButtonLink>
            </div>
          }
        />

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KPICard
            href="/employees"
            label="Employee Headcount"
            value={headcount}
            sublabel={`${activeCount} active · ${overview.onProbation} probation · ${overview.newJoiners30d} new (30d)`}
            icon={<Users className="h-4 w-4" />}
          />
          <KPICard
            href="/admin/attendance"
            label="Present / Leave Today"
            value={`${overview.presentToday} / ${overview.onLeaveToday}`}
            sublabel={`${overview.pendingLeaveRequests} pending leaves · ${overview.pendingAttendanceCorrections} corrections`}
            icon={<Calendar className="h-4 w-4" />}
          />
          <KPICard
            href="/hr/documents"
            label="Pending Documents"
            value={overview.pendingDocumentVerifications}
            sublabel={`${overview.expiringDocumentsSoon} expiring within 60 days`}
          />
          <KPICard
            href="/hr/onboarding"
            label="Pending Onboarding & Exits"
            value={`${overview.pendingOnboarding} / ${overview.activeResignations}`}
            sublabel={`${overview.openRecruitmentPositions} open roles · ${overview.scheduledInterviews} interviews`}
            icon={<Briefcase className="h-4 w-4" />}
          />
          <KPICard
            href="/hr/payroll"
            label="Latest Payroll Period"
            value={overview.latestPayrollPeriod?.period_code ?? "None"}
            sublabel={overview.latestPayrollPeriod ? `Status: ${String(overview.latestPayrollPeriod.status).replace(/_/g, " ")}` : "Create monthly period"}
          />
          <KPICard
            href="/hr/offboarding"
            label="Probation Reviews Due"
            value={overview.upcomingProbationEnds}
            sublabel="Ending within next 60 days"
          />
          <KPICard
            href="/hr"
            label="Open Positions"
            value={overview.openRecruitmentPositions}
            sublabel="Active job requisitions"
            icon={<Briefcase className="h-4 w-4" />}
          />
          <KPICard
            href="/daily-updates"
            label="Daily Update Compliance"
            value={`${compliancePct}%`}
            kpiInput={{ actual: compliancePct, target: 100, direction: "compliance_percentage" }}
            periodLabel="Today"
            sublabel={`${submittedToday} of ${activeCount} submitted today`}
            icon={<ClipboardCheck className="h-4 w-4" />}
          />
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Candidates by Recruitment Stage</CardTitle>
              <Link href="/hr" className="text-xs font-medium text-primary hover:underline">Recruitment Board</Link>
            </CardHeader>
            <CardContent>
              <EosBarChart data={stageRows} xKey="stage" yKey="count" layout="vertical" seriesLabel="Candidates" colorMode="semantic" showLegend />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Upcoming Interviews</CardTitle>
              <Link href="/hr" className="text-xs font-medium text-primary hover:underline">View all</Link>
            </CardHeader>
            <CardContent className="divide-y divide-border p-0">
              {(intRes.data ?? []).length === 0 ? (
                <p className="p-5 text-xs text-muted-foreground">No upcoming interviews scheduled.</p>
              ) : (
                (intRes.data ?? []).map((i) => (
                  <div key={i.id} className="flex items-center justify-between px-5 py-3 text-xs">
                    <div>
                      <p className="font-medium text-foreground">{i.round_name}</p>
                      <p className="text-muted-foreground">{formatDateTime(i.scheduled_at)}</p>
                    </div>
                    <StatusBadge value={i.status} domain="meeting" />
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // --------------------------------------------------------------------------
  // 2. SDR DASHBOARD (Daily execution focus)
  // --------------------------------------------------------------------------
  if (role === "sdr") {
    // KPI targets, pace and classification come only from the performance engine
    // (PerformanceSnapshotCard / My Performance); these tiles show raw work counts.
    const [stats, leadsRes, transfers, dailyRes, todayCallsRes] = await Promise.all([
      KPIService.getSalesWorkStats(ctx, { employeeId: ctx.actor.userId }),
      LeadService.listLeads(ctx, { page: 1, pageSize: 6 }),
      TransferService.listTransfers(ctx, "outgoing"),
      ctx.db.from("daily_updates").select("status").eq("user_id", ctx.actor.userId).eq("work_date", todayIst).maybeSingle(),
      ctx.db.from("activities").select("id", { count: "exact", head: true }).eq("performer_id", ctx.actor.userId).eq("activity_type", "call").gte("work_at", todayStart)
    ]);

    const callsToday = todayCallsRes.count ?? 0;
    const acceptedTransfers = transfers.filter((t) => t.status === "accepted").length;
    const pendingTransfers = transfers.filter((t) => t.status === "pending_approval" || t.status === "pending_acceptance");
    const followUps = leadsRes.items.filter((l) => Boolean(l.next_follow_up_at));

    return (
      <div className="space-y-6">
        <PageHeader
          title="Today's Work"
          description="Daily outreach execution, lead qualification, prospect onboarding, and client handovers."
          actions={
            <>
              <ButtonLink href="/leads" size="sm"><Plus className="h-3.5 w-3.5" /> Add Lead</ButtonLink>
              <ButtonLink href="/clients/register" variant="outline" size="sm"><UserPlus className="h-3.5 w-3.5" /> Register Client</ButtonLink>
              <ButtonLink href="/activities" variant="outline" size="sm"><PhoneCall className="h-3.5 w-3.5" /> Log Call</ButtonLink>
              <ButtonLink href="/uploads" variant="outline" size="sm"><FileSpreadsheet className="h-3.5 w-3.5" /> Upload Excel</ButtonLink>
              <ButtonLink href="/transfers" variant="outline" size="sm"><ArrowLeftRight className="h-3.5 w-3.5" /> Transfer Client</ButtonLink>
            </>
          }
        />

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <KPICard
            href="/activities"
            label="Calls Today"
            value={callsToday}
            periodLabel="Daily"
            sublabel="Targets and pace on My Performance"
            icon={<PhoneCall className="h-4 w-4" />}
          />
          <KPICard
            href="/activities"
            label="Connected Calls"
            value={stats.connectedCalls}
           sublabel={`${stats.callConnectionRate}% connect rate`}
          />
          <KPICard href="/leads?temp=hot" label="Hot Leads" value={stats.hotLeads} sublabel={`${stats.leadQualificationRate}% hot share`} icon={<Target className="h-4 w-4" />} />
          <KPICard href="/clients" label="Prospects Registered" value={stats.interestedClients} sublabel="Initial client records" />
          <KPICard
            href="/meetings"
            label="Meetings Scheduled"
            value={stats.meetingsScheduled}
            sublabel="Targets and pace on My Performance"
            icon={<Calendar className="h-4 w-4" />}
          />
          <KPICard href="/transfers" label="Accepted Transfers" value={acceptedTransfers} sublabel={`${pendingTransfers.length} pending`} icon={<ArrowLeftRight className="h-4 w-4" />} />
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Recent Leads & Follow-Ups</CardTitle>
              <Link href="/leads" className="text-xs font-medium text-primary hover:underline">Open Leads CRM</Link>
            </CardHeader>
            <CardContent className="divide-y divide-border p-0">
              {leadsRes.items.length === 0 ? (
                <p className="p-5 text-xs text-muted-foreground">No assigned leads yet. Add a lead or import an Excel sheet to begin.</p>
              ) : (
                leadsRes.items.map((l) => (
                  <Link key={l.id} href={routes.lead({ id: l.id, code: l.lead_code })} className="flex items-center justify-between px-5 py-3 text-xs hover:bg-muted/60">
                    <div>
                      <p className="font-medium text-foreground">{l.company_name}</p>
                      <p className="text-muted-foreground">{l.lead_code} · {l.contact_name}</p>
                    </div>
                    <LeadTemperatureBadge temperature={l.temperature ?? l.status} compact />
                  </Link>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Daily Status & Handovers</CardTitle></CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <span className="text-secondary-foreground">Daily Update (7:00 PM IST)</span>
                <StatusBadge value={dailyRes.data?.status ?? "not_submitted"} domain="daily_update" />
              </div>
              <div className="flex items-center justify-between border-b border-border pb-3">
                <span className="text-secondary-foreground">Pending Transfers</span>
                <span className="tabular-nums font-semibold text-foreground">{pendingTransfers.length}</span>
              </div>
              <div className="flex items-center justify-between pb-1">
                <span className="text-secondary-foreground">Scheduled Follow-Ups</span>
                <span className="tabular-nums font-semibold text-foreground">{followUps.length}</span>
              </div>
              <ButtonLink href="/daily-updates" variant="outline" size="sm" className="w-full">Open Daily Update</ButtonLink>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // --------------------------------------------------------------------------
  // 3. SALES DASHBOARD (Explicit separation: Lead Imports vs Actual Work)
  // --------------------------------------------------------------------------
  if (role === "sales") {
    const [stats, incoming, batchesRes, leadsRes] = await Promise.all([
      KPIService.getSalesWorkStats(ctx, { employeeId: ctx.actor.userId }),
      TransferService.listTransfers(ctx, "incoming"),
      ctx.db.from("lead_uploads").select("id, original_filename, status, added_rows, duplicate_rows, failed_rows, created_at").eq("uploader_id", ctx.actor.userId).order("created_at", { ascending: false }).limit(5),
      LeadService.listLeads(ctx, { page: 1, pageSize: 5 })
    ]);

    const pendingAccept = incoming.filter((t) => t.status === "pending_acceptance");

    return (
      <div className="space-y-6">
        <PageHeader
          title="Sales Execution Workspace"
          description="Separate tracking for Excel lead imports versus validated calls, meetings, and closed deals."
          actions={
            <>
              <ButtonLink href="/uploads?mode=lead_import" size="sm"><FileSpreadsheet className="h-3.5 w-3.5" /> Upload Lead Sheet</ButtonLink>
              <ButtonLink href="/uploads?mode=activity_import" variant="outline" size="sm"><FileSpreadsheet className="h-3.5 w-3.5" /> Upload Work Sheet</ButtonLink>
              <ButtonLink href="/leads" variant="outline" size="sm"><Plus className="h-3.5 w-3.5" /> Add Lead</ButtonLink>
              <ButtonLink href="/activities" variant="outline" size="sm"><PhoneCall className="h-3.5 w-3.5" /> Log Activity</ButtonLink>
            </>
          }
        />

        <div>
          <SectionHeader title="Actual Work Statistics" description="Calculated exclusively from committed, deduplicated work activities and deals." />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <KPICard href="/activities" label="Calls Completed" value={stats.callsCompleted} sublabel={`${stats.unansweredCalls} unanswered`} />
            <KPICard href="/activities" label="Connected Calls" value={stats.connectedCalls} sublabel={`${stats.callConnectionRate}% connection rate`} />
            <KPICard href="/meetings" label="Meetings Scheduled" value={stats.meetingsScheduled} sublabel={`${stats.meetingConversionRate}% attendance`} />
            <KPICard href="/meetings" label="Meetings Attended" value={stats.meetingsAttended} sublabel={`${stats.proposalsSent} proposals sent`} />
            <KPICard href="/deals?stage=won" label="Deals Won" value={stats.dealsWon} sublabel={formatInrFromPaise(stats.wonDealValuePaise)} />
          </div>
        </div>

        <div>
          <SectionHeader title="Lead Import Statistics" description="Uploaded lead sheets never count toward completed calls or meetings." />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KPICard href="/uploads" label="Uploaded Records" value={stats.totalLeadsUploaded} sublabel={`${stats.uploadSuccessRate}% upload success`} />
            <KPICard href="/uploads" label="Valid Records" value={stats.validLeads} sublabel="Committed into leads" />
            <KPICard href="/uploads" label="Duplicate Records" value={stats.duplicateLeads} sublabel="Deduplicated automatically" />
            <KPICard href="/uploads" label="Failed Records" value={stats.failedRecords} sublabel="Requires validation fix" />
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Incoming Client Transfers ({pendingAccept.length} pending)</CardTitle>
              <Link href="/transfers" className="text-xs font-medium text-primary hover:underline">Review</Link>
            </CardHeader>
            <CardContent className="divide-y divide-border p-0">
              {pendingAccept.length === 0 ? (
                <p className="p-5 text-xs text-muted-foreground">No incoming transfers awaiting acceptance.</p>
              ) : (
                pendingAccept.map((t) => (
                  <div key={t.id} className="flex items-center justify-between px-5 py-3 text-xs">
                    <span className="font-medium text-foreground">{t.reason}</span>
                    <StatusBadge value={t.status} />
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Recent Import Batches & Follow-Ups</CardTitle>
              <Link href="/uploads" className="text-xs font-medium text-primary hover:underline">All imports</Link>
            </CardHeader>
            <CardContent className="divide-y divide-border p-0">
              {(batchesRes.data ?? []).length === 0 ? (
                <p className="p-5 text-xs text-muted-foreground">{leadsRes.items.length} active leads · No recent upload batches.</p>
              ) : (
                (batchesRes.data ?? []).map((b) => (
                  <div key={b.id} className="flex items-center justify-between px-5 py-3 text-xs">
                    <div>
                      <p className="font-medium text-foreground">{b.original_filename}</p>
                      <p className="text-muted-foreground">Added {b.added_rows} · Dup {b.duplicate_rows} · Failed {b.failed_rows}</p>
                    </div>
                    <StatusBadge value={b.status} domain="import" />
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // --------------------------------------------------------------------------
  // 4. BDM DASHBOARD (Commercial closure & onboarding focus)
  // --------------------------------------------------------------------------
  if (role === "bdm") {
    const mine = ctx.actor.userId;
    const countMine = (table: string, column: string) =>
      ctx.db.from(table).select("id", { count: "exact", head: true }).eq(column, mine);
    const [incoming, dealStages, dealsRes, clientsCountRes, inProgressRes, prospectsRes, openProposalsRes, meetingsRes] =
      await Promise.all([
        TransferService.listTransfers(ctx, "incoming"),
        aggregateDealsByStage(ctx, { ownerId: mine }),
        ctx.db.from("deals").select("id, deal_code, title, stage, value_paise, expected_close_date").eq("owner_id", mine).order("updated_at", { ascending: false }).limit(6),
        countMine("clients", "current_handler_id"),
        countMine("clients", "current_handler_id").eq("onboarding_status", "in_progress"),
        countMine("clients", "current_handler_id").eq("status", "prospect").neq("onboarding_status", "in_progress"),
        countMine("proposals", "uploaded_by").eq("status", "sent"),
        ctx.db.from("meetings").select("id, title, scheduled_at, status").eq("organizer_id", mine).eq("status", "scheduled").limit(5)
      ]);

    const deals = dealsRes.data ?? [];
    const pipeline = summarizePipeline(dealStages);
    const negotiationCount = pipeline.stages.find((s) => s.stage === "negotiation")?.count ?? 0;
    const clientsCount = clientsCountRes.count ?? 0;
    const openProposals = openProposalsRes.count ?? 0;
    const awaitingOnboardingCount = (inProgressRes.count ?? 0) + (pipeline.wonCount > 0 ? prospectsRes.count ?? 0 : 0);
    const pendingTransfers = incoming.filter((t) => t.status === "pending_acceptance");

    return (
      <div className="space-y-6">
        <PageHeader
          title="Commercial Workspace"
          description="Prioritized queue of assigned clients, incoming transfers, proposals, and deal closures."
          actions={
            <>
              <ButtonLink href="/transfers" variant="outline" size="sm">Transfers ({pendingTransfers.length})</ButtonLink>
              <ButtonLink href="/deals" variant="outline" size="sm">Deal Board</ButtonLink>
              <ButtonLink href="/onboarding" size="sm">Final Onboarding</ButtonLink>
            </>
          }
        />

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KPICard href="/clients" label="Assigned Clients" value={clientsCount} sublabel={`${awaitingOnboardingCount} awaiting onboarding`} icon={<Building2 className="h-4 w-4" />} />
          <KPICard href="/transfers" label="Incoming Transfers" value={pendingTransfers.length} sublabel="Awaiting your acceptance" icon={<ArrowLeftRight className="h-4 w-4" />} />
          <KPICard href="/proposals" label="Open Proposals / Negotiations" value={`${openProposals} / ${negotiationCount}`} sublabel={`${formatInrFromPaise(pipeline.openPipelinePaise)} open pipeline`} icon={<Briefcase className="h-4 w-4" />} />
          <KPICard href="/deals?stage=won" label="Won Deal Value" value={formatInrFromPaise(pipeline.wonValuePaise)} sublabel={`${pipeline.wonCount} deals closed`} icon={<CheckCircle2 className="h-4 w-4" />} />
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Commercial Pipeline by Stage</CardTitle>
              <Link href="/deals" className="text-xs font-medium text-primary hover:underline">Deal Board</Link>
            </CardHeader>
            <CardContent>
              <EosBarChart data={pipeline.stages} xKey="stage" yKey="count" seriesLabel="Deals" colorMode="semantic" showLegend />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Upcoming Meetings</CardTitle>
              <Link href="/meetings" className="text-xs font-medium text-primary hover:underline">Calendar</Link>
            </CardHeader>
            <CardContent className="divide-y divide-border p-0">
              {(meetingsRes.data ?? []).length === 0 ? (
                <p className="p-5 text-xs text-muted-foreground">No upcoming client meetings.</p>
              ) : (
                (meetingsRes.data ?? []).map((m) => (
                  <div key={m.id} className="flex items-center justify-between px-5 py-3 text-xs">
                    <div>
                      <p className="font-medium text-foreground">{m.title}</p>
                      <p className="text-muted-foreground">{formatDateTime(m.scheduled_at)}</p>
                    </div>
                    <StatusBadge value={m.status} domain="meeting" />
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Active Negotiations & Expected Closures</CardTitle>
            <Link href="/deals" className="text-xs font-medium text-primary hover:underline">Manage deals</Link>
          </CardHeader>
          <CardContent className="divide-y divide-border p-0">
            {deals.length === 0 ? (
              <p className="p-5 text-xs text-muted-foreground">No active deals assigned yet.</p>
            ) : (
              deals.map((d) => (
                <div key={d.id} className="flex items-center justify-between px-5 py-3 text-xs">
                  <div>
                    <p className="font-medium text-foreground">{d.title}</p>
                    <p className="text-muted-foreground">{d.deal_code} · Close: {d.expected_close_date || "TBD"}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="tabular-nums font-semibold text-foreground">{formatInrFromPaise(d.value_paise)}</span>
                    <StatusBadge value={d.stage} domain="deal" />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  // --------------------------------------------------------------------------
  // 5. OPERATIONS MANAGER COMMAND CENTER (Onboarding, handovers & throughput)
  // --------------------------------------------------------------------------
  if (role === "ops_manager") {
    const headCount = (table: string) => ctx.db.from(table).select("id", { count: "exact", head: true });
    const [stats, totalClientsRes, activeClientsRes, pendingTransfersRes, awaitingHandoverRes, updatesSubmittedRes, staffCountRes] =
      await Promise.all([
        KPIService.getSalesWorkStats(ctx),
        headCount("clients"),
        headCount("clients").eq("status", "active"),
        headCount("client_transfers").in("status", ["pending_approval", "pending_acceptance"]),
        headCount("clients").eq("onboarding_status", "awaiting_handover"),
        headCount("daily_updates").eq("work_date", todayIst).neq("status", "not_submitted"),
        headCount("profiles").in("role", ["sdr", "bdm", "sales", "manager"]).eq("employment_status", "active")
      ]);

    const pipeline = summarizePipeline(stats.dealStages ?? []);
    const totalClients = totalClientsRes.count ?? 0;
    const activeClients = activeClientsRes.count ?? 0;
    const pendingTransfersCount = pendingTransfersRes.count ?? 0;
    const awaitingHandoverCount = awaitingHandoverRes.count ?? 0;
    const updatesSubmitted = updatesSubmittedRes.count ?? 0;
    const staffCount = staffCountRes.count ?? 0;
    const compliancePct = staffCount > 0 ? Math.min(100, Math.round((updatesSubmitted / staffCount) * 100)) : 0;

    return (
      <div className="space-y-6">
        <PageHeader
          title="Operations Overview"
          description="Monitor delivery handovers, onboarding SLAs, import quality, and operational bottlenecks."
          actions={
            <>
              <ButtonLink href="/onboarding" size="sm"><CheckCircle2 className="h-3.5 w-3.5" /> Handovers ({awaitingHandoverCount})</ButtonLink>
              <ButtonLink href="/transfers" variant="outline" size="sm">Transfer Queue ({pendingTransfersCount})</ButtonLink>
              <ButtonLink href="/api/reports/export?type=transfers" native variant="outline" size="sm"><Download className="h-3.5 w-3.5" /> Export Ops CSV</ButtonLink>
            </>
          }
        />

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KPICard href="/onboarding" label="Awaiting Handover" value={awaitingHandoverCount} sublabel="Pending delivery sign-off" icon={<CheckCircle2 className="h-4 w-4" />} />
          <KPICard href="/clients?view=active" label="Active Clients" value={activeClients} sublabel={`${totalClients - activeClients} prospective`} icon={<Building2 className="h-4 w-4" />} />
          <KPICard href="/transfers" label="Pending Transfers" value={pendingTransfersCount} sublabel="Approval & acceptance queue" icon={<ArrowLeftRight className="h-4 w-4" />} />
          <KPICard href="/uploads" label="Import Data Quality" value={`${stats.uploadSuccessRate}%`} sublabel={`${stats.validLeads} valid · ${stats.duplicateLeads} duplicate`} icon={<FileSpreadsheet className="h-4 w-4" />} />
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Commercial & Onboarding Pipeline</CardTitle>
              <Link href="/deals" className="text-xs font-medium text-primary hover:underline">Deal Board</Link>
            </CardHeader>
            <CardContent>
              <EosBarChart data={pipeline.stages} xKey="stage" yKey="count" seriesLabel="Deals" colorMode="semantic" showLegend />
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Operational Priorities</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-xs">
              <Link href="/onboarding" className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2.5 hover:bg-muted">
                <span className="flex items-center gap-2 text-foreground"><CheckCircle2 className="h-4 w-4 text-primary" /> Delivery Handovers</span>
                <span className="tabular-nums font-semibold">{awaitingHandoverCount}</span>
              </Link>
              <Link href="/transfers" className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2.5 hover:bg-muted">
                <span className="flex items-center gap-2 text-foreground"><AlertCircle className="h-4 w-4 text-[var(--warning)]" /> Transfer Queue</span>
                <span className="tabular-nums font-semibold">{pendingTransfersCount}</span>
              </Link>
              <Link href="/daily-updates" className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2.5 hover:bg-muted">
                <span className="flex items-center gap-2 text-foreground"><ClipboardCheck className="h-4 w-4 text-[var(--info)]" /> Daily Update Compliance</span>
                <span className="tabular-nums font-semibold">{compliancePct}%</span>
              </Link>
              <ProgressBar value={compliancePct} label="Daily Reporting Progress" />
            </CardContent>
          </Card>
        </div>

        <Suspense
          fallback={
            <LoadingRegion label="Loading operational queues">
              <div className="grid gap-6 lg:grid-cols-2">
                <ListCardSkeleton rows={5} />
                <ListCardSkeleton rows={5} />
              </div>
            </LoadingRegion>
          }
        >
          <OpsQueuesFeed ctx={ctx} />
        </Suspense>
      </div>
    );
  }

  // --------------------------------------------------------------------------
  // 6. MANAGER COMMAND CENTER (Team performance, approvals & coaching)
  // --------------------------------------------------------------------------
  if (role === "manager") {
    const memberIds = await getManagedEmployeeIds(ctx);
    const reportIds = memberIds.filter((id) => id !== ctx.actor.userId);
    const scopeIds = reportIds.length > 0 ? reportIds : [ctx.actor.userId];
    const [
      stats,
      teamProfilesRes,
      pendingTransfersPage,
      updatesSubmittedRes,
      teamWorkRes,
      reviewQueue
    ] = await Promise.all([
      KPIService.getSalesWorkStats(ctx),
      ctx.db
        .from("profiles")
        .select("id, full_name, employee_code, role, designation, department, employment_status")
        .in("id", scopeIds)
        .in("employment_status", ["active", "on_notice"])
        .is("archived_at", null)
        .order("full_name", { ascending: true }),
      TransferService.listTransfersPage(ctx, { view: "pending_approval", pageSize: 1 }).catch(() => ({ total: 0 })),
      ctx.db
        .from("daily_updates")
        .select("user_id, status")
        .in("user_id", scopeIds)
        .eq("work_date", todayIst)
        .neq("status", "not_submitted"),
      ctx.db
        .from("work_items")
        .select("id, owner_id, list_key, due_date, review_status")
        .in("owner_id", memberIds)
        .is("archived_at", null)
        .neq("list_key", "done")
        .limit(500),
      WorkItemService.listReviewQueue(ctx, { scope: "mine", status: "submitted" }).catch(() => [])
    ]);

    const pipeline = summarizePipeline(stats.dealStages ?? []);
    const teamProfiles = (teamProfilesRes.data ?? []) as Array<{
      id: string;
      full_name: string;
      employee_code: string | null;
      role: string;
      designation: string | null;
      department: string | null;
      employment_status: string;
    }>;
    const reportCount = reportIds.length > 0 ? teamProfiles.length : 0;
    const submittedUserIds = new Set((updatesSubmittedRes.data ?? []).map((u) => String(u.user_id)));
    const updatesSubmitted = submittedUserIds.size;
    const teamDenom = reportCount > 0 ? reportCount : 1;
    const compliancePct = Math.min(100, Math.round((updatesSubmitted / teamDenom) * 100));
    const pendingApprovals = pendingTransfersPage.total ?? 0;
    const workItems = (teamWorkRes.data ?? []) as Array<{
      id: string;
      owner_id: string;
      list_key: string;
      due_date: string | null;
      review_status: string | null;
    }>;
    const overdueWorkCount = workItems.filter((w) => w.due_date && w.due_date < todayIst).length;
    const pendingReviewCount = reviewQueue.length;
    const hasCommercial = canPerform(ctx.actor, "deal:read");

    return (
      <div className="space-y-6">
        <PageHeader
          title="Team Manager Workspace"
          description="Manage your assigned team and direct reports, review submitted work, track deadlines, and coach KPI performance."
          actions={
            <>
              <ButtonLink href="/reviews" size="sm">Review Queue ({pendingReviewCount})</ButtonLink>
              <ButtonLink href="/board" variant="outline" size="sm">Team Board</ButtonLink>
              <ButtonLink href="/transfers" variant="outline" size="sm">Transfers ({pendingApprovals})</ButtonLink>
              <ButtonLink href="/performance" variant="outline" size="sm">Team KPIs</ButtonLink>
              <ButtonLink href="/daily-updates" variant="outline" size="sm">Daily Updates</ButtonLink>
            </>
          }
        />

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <KPICard href="/employees" label="Assigned Reports" value={reportCount} sublabel={ctx.actor.teamId ? "Team & direct reports" : "Direct reports"} icon={<Users className="h-4 w-4" />} />
          <KPICard href="/reviews" label="Pending Reviews" value={pendingReviewCount} sublabel="Submissions awaiting your sign-off" icon={<CheckCircle2 className="h-4 w-4" />} />
          <KPICard href="/board" label="Open Team Tasks" value={workItems.length} sublabel={`${overdueWorkCount} overdue`} icon={<AlertCircle className="h-4 w-4" />} />
          <KPICard href="/daily-updates" label="Daily Update Compliance" value={`${compliancePct}%`} kpiInput={{ actual: compliancePct, target: 100, direction: "compliance_percentage" }} sublabel={`${updatesSubmitted} of ${teamDenom} submitted`} icon={<ClipboardCheck className="h-4 w-4" />} />
          <KPICard
            href={hasCommercial ? "/deals" : "/transfers"}
            label={hasCommercial ? "Team Open Pipeline" : "Pending Transfers"}
            value={hasCommercial ? formatInrFromPaise(pipeline.openPipelinePaise) : pendingApprovals}
            sublabel={hasCommercial ? `${pipeline.openDealCount} active · ${pendingApprovals} transfers` : "Transfers awaiting review"}
            icon={<Briefcase className="h-4 w-4" />}
          />
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Team Members & Execution</CardTitle>
              <Link href="/performance" className="text-xs font-medium text-primary hover:underline">Team Performance</Link>
            </CardHeader>
            <CardContent className="divide-y divide-border p-0">
              {teamProfiles.length === 0 || (reportCount === 0 && teamProfiles[0]?.id === ctx.actor.userId) ? (
                <p className="p-5 text-xs text-muted-foreground">No direct reports assigned yet. Admins can assign direct reports from Admin → Managers.</p>
              ) : (
                teamProfiles.map((member) => {
                  const memberTasks = workItems.filter((w) => w.owner_id === member.id);
                  const memberOverdue = memberTasks.filter((w) => w.due_date && w.due_date < todayIst).length;
                  const memberReview = memberTasks.filter((w) => w.review_status === "submitted").length;
                  const updatedToday = submittedUserIds.has(member.id);
                  return (
                    <div key={member.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs">
                      <div className="min-w-0">
                        <Link href={routes.employee({ id: member.id, code: member.employee_code })} className="font-medium text-foreground hover:underline">
                          {member.full_name}
                        </Link>
                        <p className="text-muted-foreground">
                          {member.designation || ROLE_SHORT_LABELS[member.role as AppRole] || member.role}
                          {member.department ? ` · ${member.department}` : ""}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="rounded bg-muted px-2 py-0.5 tabular-nums">{memberTasks.length} open</span>
                        {memberOverdue > 0 ? <span className="rounded bg-[var(--danger-bg)] px-2 py-0.5 tabular-nums text-[var(--danger)]">{memberOverdue} overdue</span> : null}
                        {memberReview > 0 ? <span className="rounded bg-[var(--warning-bg)] px-2 py-0.5 tabular-nums text-[var(--warning)]">{memberReview} to review</span> : null}
                        <StatusBadge value={updatedToday ? "submitted_on_time" : "not_submitted"} domain="daily_update" />
                        <Link href={`/board?employee=${member.id}`} className="font-medium text-primary hover:underline">Board</Link>
                      </div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Work Awaiting Your Review</CardTitle>
              <Link href="/reviews" className="text-xs font-medium text-primary hover:underline">Open Review Queue</Link>
            </CardHeader>
            <CardContent className="divide-y divide-border p-0">
              {reviewQueue.length === 0 ? (
                <p className="p-5 text-xs text-muted-foreground">All team work submissions are up to date.</p>
              ) : (
                reviewQueue.slice(0, 6).map((entry) => (
                  <Link key={entry.item.id} href={`/board?card=${entry.item.id}`} className="flex items-center justify-between gap-3 px-5 py-3 text-xs hover:bg-muted/60">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">{entry.item.title}</p>
                      <p className="text-muted-foreground">
                        {entry.ownerName} · v{entry.item.submissionVersion}
                        {entry.submittedAt ? ` · ${formatDateTime(entry.submittedAt)}` : ""}
                      </p>
                    </div>
                    <StatusBadge value="pending_approval" domain="transfer" />
                  </Link>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          {hasCommercial ? (
            <Card className="lg:col-span-2">
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Team Pipeline Stage Distribution</CardTitle>
                <Link href="/deals" className="text-xs font-medium text-primary hover:underline">Deal Board</Link>
              </CardHeader>
              <CardContent>
                <EosBarChart data={pipeline.stages} xKey="stage" yKey="count" seriesLabel="Deals" colorMode="semantic" showLegend />
              </CardContent>
            </Card>
          ) : null}

          <Card className={hasCommercial ? "" : "lg:col-span-3"}>
            <CardHeader><CardTitle>Coaching & Approvals</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-xs">
              <Link href="/reviews" className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2.5 hover:bg-muted">
                <span className="flex items-center gap-2 text-foreground"><CheckCircle2 className="h-4 w-4 text-primary" /> Work Submissions Queue</span>
                <span className="tabular-nums font-semibold">{pendingReviewCount}</span>
              </Link>
              <Link href="/transfers" className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2.5 hover:bg-muted">
                <span className="flex items-center gap-2 text-foreground"><AlertCircle className="h-4 w-4 text-[var(--warning)]" /> Pending Transfer Approvals</span>
                <span className="tabular-nums font-semibold">{pendingApprovals}</span>
              </Link>
              <Link href="/daily-updates" className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2.5 hover:bg-muted">
                <span className="flex items-center gap-2 text-foreground"><ClipboardCheck className="h-4 w-4 text-[var(--info)]" /> Review Daily Updates</span>
                <span className="tabular-nums font-semibold">{compliancePct}%</span>
              </Link>
              {hasCommercial ? (
                <Link href="/performance" className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2.5 hover:bg-muted">
                  <span className="flex items-center gap-2 text-foreground"><Target className="h-4 w-4 text-primary" /> Won Deal Value</span>
                  <span className="tabular-nums font-semibold">{formatInrFromPaise(pipeline.wonValuePaise)}</span>
                </Link>
              ) : null}
              <ProgressBar value={compliancePct} label="Team Reporting Progress" />
            </CardContent>
          </Card>
        </div>

        <Suspense
          fallback={
            <LoadingRegion label="Loading team performance and meetings">
              <div className="grid gap-6 lg:grid-cols-2">
                <ListCardSkeleton rows={5} />
                <ListCardSkeleton rows={5} />
              </div>
            </LoadingRegion>
          }
        >
          <AdminOperationsFeed ctx={ctx} />
        </Suspense>
      </div>
    );
  }

  // Fallback safeguard for any non-admin role so org-wide Admin telemetry is never exposed outside Admin.
  if (role !== "admin") {
    const items = await WorkItemService.listMine(ctx).catch(() => []);
    const summary = WorkItemService.summarize(items, todayIst);
    return (
      <div className="space-y-6">
        <PageHeader
          title="My Execution Overview"
          description="Your active work queue, review status, daily updates, and performance progress."
          actions={
            <>
              <ButtonLink href="/workspace" size="sm">Open Workspace</ButtonLink>
              <ButtonLink href="/board" variant="outline" size="sm">Board</ButtonLink>
              <ButtonLink href="/daily-updates" variant="outline" size="sm">Daily Update</ButtonLink>
              <ButtonLink href="/my-performance" variant="outline" size="sm">My Performance</ButtonLink>
            </>
          }
        />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KPICard href="/board?due=today" label="Due Today" value={summary.dueToday} sublabel={`${summary.overdue} overdue`} />
          <KPICard href="/board" label="In Progress" value={summary.inProgress} sublabel="Active board cards" />
          <KPICard href="/inbox" label="Inbox Tasks" value={summary.inbox} sublabel={`${summary.incomingAssignments} assigned to you`} />
          <KPICard href="/board" label="Completed (7d)" value={summary.completedLast7Days} sublabel="Closed work items" />
        </div>
      </div>
    );
  }

  // --------------------------------------------------------------------------
  // 7. ADMIN COMMAND CENTER (Organization-level KPIs, Pipeline & Performance)
  // --------------------------------------------------------------------------
  const headCount = (table: string) => ctx.db.from(table).select("id", { count: "exact", head: true });
  const [
    stats,
    pendingTransfersRes,
    totalClientsRes,
    activeClientsRes,
    handoverCountRes,
    updatesSubmittedRes,
    salesHeadcountRes
  ] = await Promise.all([
    KPIService.getSalesWorkStats(ctx),
    headCount("client_transfers").in("status", ["pending_approval", "pending_acceptance"]),
    headCount("clients"),
    headCount("clients").eq("status", "active"),
    headCount("clients").eq("onboarding_status", "awaiting_handover"),
    headCount("daily_updates").eq("work_date", todayIst).neq("status", "not_submitted"),
    headCount("profiles").in("role", ["sdr", "bdm", "sales", "manager"]).eq("employment_status", "active")
  ]);

  const pipeline = summarizePipeline(stats.dealStages ?? []);
  const totalClients = totalClientsRes.count ?? 0;
  const activeClients = activeClientsRes.count ?? 0;
  const awaitingHandoverCount = handoverCountRes.count ?? 0;
  const pendingTransfersCount = pendingTransfersRes.count ?? 0;
  const updatesSubmitted = updatesSubmittedRes.count ?? 0;
  const salesStaffCount = salesHeadcountRes.count ?? 0;
  const compliancePct = salesStaffCount > 0 ? Math.min(100, Math.round((updatesSubmitted / salesStaffCount) * 100)) : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Company Overview"
        description="Company-wide sales performance, pipeline health, approvals, and operational alerts."
        actions={
          <>
            <ButtonLink href="/employees" size="sm"><UserPlus className="h-3.5 w-3.5" /> Add Employee</ButtonLink>
            <ButtonLink href="/transfers" variant="outline" size="sm">Transfer Queue ({pendingTransfersCount})</ButtonLink>
            <ButtonLink href="/onboarding" variant="outline" size="sm">Handovers ({awaitingHandoverCount})</ButtonLink>
            <ButtonLink href="/api/reports/export?type=sales_stats" native variant="outline" size="sm"><Download className="h-3.5 w-3.5" /> Export Report</ButtonLink>
          </>
        }
      />

      {/* Section B: Compact Operational KPI Overview */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <KPICard href="/leads" label="Total Leads" value={stats.newLeadsCreated} sublabel={`${stats.hotLeads} Hot (${stats.leadQualificationRate}%)`} />
        <KPICard href="/clients?view=active" label="Active Clients" value={activeClients} sublabel={`${totalClients - activeClients} prospective`} />
        <KPICard href="/deals" label="Open Pipeline" value={formatInrFromPaise(pipeline.openPipelinePaise)} sublabel={`${pipeline.openDealCount} active deals`} />
        <KPICard href="/deals?stage=won" label="Won Deal Value" value={formatInrFromPaise(pipeline.wonValuePaise)} sublabel={`${stats.dealsWon} deals won`} />
        <KPICard href="/transfers" label="Pending Transfers" value={pendingTransfersCount} sublabel="Approval or acceptance" />
        <KPICard href="/daily-updates" label="Reporting Compliance" value={`${compliancePct}%`} kpiInput={{ actual: compliancePct, target: 100, direction: "compliance_percentage" }} sublabel={`${updatesSubmitted} submitted today`} />
      </div>

      {/* Section C + D: Pipeline Stage Distribution + Attention Required Panel */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Pipeline Stage Distribution</CardTitle>
            <Link href="/deals" className="text-xs font-medium text-primary hover:underline">Open Deal Board</Link>
          </CardHeader>
          <CardContent>
            <EosBarChart data={pipeline.stages} xKey="stage" yKey="count" seriesLabel="Deals" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Attention Required</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-xs">
            <Link href="/transfers" className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2.5 hover:bg-muted">
              <span className="flex items-center gap-2 text-foreground"><AlertCircle className="h-4 w-4 text-[var(--warning)]" /> Pending Transfers</span>
              <span className="tabular-nums font-semibold">{pendingTransfersCount}</span>
            </Link>
            <Link href="/onboarding" className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2.5 hover:bg-muted">
              <span className="flex items-center gap-2 text-foreground"><CheckCircle2 className="h-4 w-4 text-primary" /> Awaiting Delivery Handover</span>
              <span className="tabular-nums font-semibold">{awaitingHandoverCount}</span>
            </Link>
            <Link href="/daily-updates" className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2.5 hover:bg-muted">
              <span className="flex items-center gap-2 text-foreground"><ClipboardCheck className="h-4 w-4 text-[var(--info)]" /> Daily Update Compliance</span>
              <span className="tabular-nums font-semibold">{compliancePct}%</span>
            </Link>
            <ProgressBar value={compliancePct} label="Daily Reporting Progress" />
          </CardContent>
        </Card>
      </div>

      {/* Section E: Streamed Team Performance & Transfer / Handover Queues */}
      <Suspense
        fallback={
          <LoadingRegion label="Loading team leaderboard and queues">
            <div className="grid gap-6 lg:grid-cols-2">
              <ListCardSkeleton rows={5} />
              <ListCardSkeleton rows={5} />
            </div>
          </LoadingRegion>
        }
      >
        <AdminOperationsFeed ctx={ctx} />
      </Suspense>
    </div>
  );
}

async function OpsQueuesFeed({ ctx }: { ctx: ServiceContext }) {
  const [handoverRowsRes, batchesRes, meetingsRes] = await Promise.all([
    ctx.db
      .from("clients")
      .select("id, client_code, company_name, onboarding_status")
      .eq("onboarding_status", "awaiting_handover")
      .order("updated_at", { ascending: false })
      .limit(5),
    ctx.db
      .from("lead_uploads")
      .select("id, original_filename, status, added_rows, duplicate_rows, failed_rows")
      .order("created_at", { ascending: false })
      .limit(4),
    ctx.db
      .from("meetings")
      .select("id, title, scheduled_at, status")
      .eq("status", "scheduled")
      .order("scheduled_at", { ascending: true })
      .limit(4)
  ]);

  const handovers = handoverRowsRes.data ?? [];
  const batches = batchesRes.data ?? [];
  const meetings = meetingsRes.data ?? [];

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Awaiting Delivery Handovers</CardTitle>
          <Link href="/onboarding" className="text-xs font-medium text-primary hover:underline">Open Handover Queue</Link>
        </CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {handovers.length === 0 ? (
            <p className="p-5 text-xs text-muted-foreground">All onboarded clients have completed delivery handover.</p>
          ) : (
            handovers.map((c) => (
              <Link key={c.id} href={routes.client({ id: c.id, code: c.client_code })} className="flex items-center justify-between px-5 py-3 text-xs hover:bg-muted/60">
                <div>
                  <p className="font-medium text-foreground">{c.company_name}</p>
                  <p className="text-muted-foreground">{c.client_code} · Operations acknowledgement pending</p>
                </div>
                <StatusBadge value={c.onboarding_status} domain="onboarding" />
              </Link>
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Recent Imports & Scheduled Meetings</CardTitle>
          <Link href="/uploads" className="text-xs font-medium text-primary hover:underline">Excel Imports</Link>
        </CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {batches.length === 0 && meetings.length === 0 ? (
            <p className="p-5 text-xs text-muted-foreground">No recent import batches or scheduled meetings.</p>
          ) : (
            <>
              {batches.map((b) => (
                <div key={b.id} className="flex items-center justify-between px-5 py-3 text-xs">
                  <div>
                    <p className="font-medium text-foreground">{b.original_filename}</p>
                    <p className="text-muted-foreground">Added {b.added_rows} · Dup {b.duplicate_rows} · Failed {b.failed_rows}</p>
                  </div>
                  <StatusBadge value={b.status} domain="import" />
                </div>
              ))}
              {meetings.map((m) => (
                <div key={m.id} className="flex items-center justify-between px-5 py-3 text-xs">
                  <div>
                    <p className="font-medium text-foreground">{m.title}</p>
                    <p className="text-muted-foreground">{new Date(m.scheduled_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</p>
                  </div>
                  <StatusBadge value={m.status} domain="meeting" />
                </div>
              ))}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

async function AdminOperationsFeed({ ctx }: { ctx: ServiceContext }) {
  const isTeamManager = ctx.actor.role === "manager";
  const handoverQ = ctx.db
    .from("clients")
    .select("id, client_code, company_name, onboarding_status")
    .eq("onboarding_status", "awaiting_handover")
    .order("updated_at", { ascending: false })
    .limit(3);
  const meetingsQ = ctx.db
    .from("meetings")
    .select("id, title, scheduled_at, status")
    .eq("status", "scheduled")
    .order("scheduled_at", { ascending: true })
    .limit(5);

  if (isTeamManager) {
    const memberIds = await getManagedEmployeeIds(ctx);
    if (ctx.actor.teamId) handoverQ.eq("team_id", ctx.actor.teamId);
    else handoverQ.in("current_handler_id", memberIds);
    meetingsQ.in("organizer_id", memberIds);
  }

  const [leaderboard, handoverRowsRes, meetingsRes] = await Promise.all([
    ReportService.getTeamLeaderboard(ctx),
    handoverQ,
    meetingsQ
  ]);

  const awaitingHandover = handoverRowsRes.data ?? [];

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Team Performance</CardTitle>
          <Link href="/performance" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
            Details <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {leaderboard.length === 0 ? (
            <p className="p-5 text-xs text-muted-foreground">No active sales/SDR employees seeded yet.</p>
          ) : (
            leaderboard.slice(0, 6).map((row) => (
              <Link
                key={row.employeeId}
                href={routes.employee({ id: row.employeeId, code: row.employeeCode })}
                className="flex items-center justify-between px-5 py-3 text-xs hover:bg-muted/60"
              >
                <div>
                  <p className="font-medium text-foreground">{row.fullName}</p>
                  <p className="text-muted-foreground">
                    {ROLE_SHORT_LABELS[row.role as AppRole] ?? row.role} · {row.calls} calls ({row.connected} connected)
                  </p>
                </div>
                <span className="tabular-nums font-semibold text-primary">{formatInrFromPaise(row.wonValuePaise)}</span>
              </Link>
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Upcoming Meetings & Handover Queue</CardTitle>
          <Link href="/meetings" className="text-xs font-medium text-primary hover:underline">All meetings</Link>
        </CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {(meetingsRes.data ?? []).length === 0 && awaitingHandover.length === 0 ? (
            <p className="p-5 text-xs text-muted-foreground">No pending meetings or delivery handovers.</p>
          ) : (
            <>
              {awaitingHandover.slice(0, 3).map((c) => (
                <Link key={c.id} href={routes.client({ id: c.id, code: c.client_code })} className="flex items-center justify-between px-5 py-3 text-xs hover:bg-muted/60">
                  <div>
                    <p className="font-medium text-foreground">{c.company_name}</p>
                    <p className="text-muted-foreground">{c.client_code} · Operations handover pending</p>
                  </div>
                  <StatusBadge value={c.onboarding_status} domain="onboarding" />
                </Link>
              ))}
              {(meetingsRes.data ?? []).map((m) => (
                <div key={m.id} className="flex items-center justify-between px-5 py-3 text-xs">
                  <div>
                    <p className="font-medium text-foreground">{m.title}</p>
                    <p className="text-muted-foreground">{new Date(m.scheduled_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</p>
                  </div>
                  <StatusBadge value={m.status} domain="meeting" />
                </div>
              ))}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
