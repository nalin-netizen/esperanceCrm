import { Suspense } from "react";
import type { Metadata } from "next";
import { Download } from "lucide-react";
import { canPerform, formatInrFromPaise, getPermissionScope, ReportService, ServiceCatalogService, type ServiceContext } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { EosBarChart } from "@/components/charts/lazy-charts";
import { PageHeader } from "@/components/shared/kpi-card";
import { ChartSkeleton } from "@/components/skeletons";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button-link";

export const metadata: Metadata = { title: "Reports" };
export const dynamic = "force-dynamic";

async function LeadSourceComparisonCard({ ctx }: { ctx: ServiceContext }) {
  const leadSources = await ReportService.getLeadSourceReport(ctx);
  return (
    <Card>
      <CardHeader><CardTitle>Lead Source Comparison</CardTitle></CardHeader>
      <CardContent>
        <EosBarChart data={leadSources} xKey="source" yKey="total" layout="vertical" seriesLabel="Leads" colorMode="categorical" showLegend />
      </CardContent>
    </Card>
  );
}

async function PipelineSummaryCard({ ctx }: { ctx: ServiceContext }) {
  const pipeline = await ReportService.getPipelineSummary(ctx);
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Pipeline by Stage ({formatInrFromPaise(pipeline.openPipelinePaise)} open · {formatInrFromPaise(pipeline.wonValuePaise)} won)
        </CardTitle>
      </CardHeader>
      <CardContent>
        <EosBarChart data={pipeline.stages} xKey="stage" yKey="count" seriesLabel="Deals" colorMode="semantic" showLegend />
      </CardContent>
    </Card>
  );
}

async function ServiceBusinessReportCard({ ctx }: { ctx: ServiceContext }) {
  const report = await ServiceCatalogService.getServiceBusinessReport(ctx).catch(() => null);
  if (!report) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Service Business Performance ({report.overallUniqueLeads} unique leads · {report.overallWonDealsCount} won deals ·{" "}
          {formatInrFromPaise(report.overallWonValuePaise)} won)
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Multi-service leads count once overall; multi-service deals split by commercial line item without double-counting revenue.
        </p>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Service</th>
              <th className="px-4 py-2 font-medium">Leads</th>
              <th className="px-4 py-2 font-medium">Prospects</th>
              <th className="px-4 py-2 font-medium">Open / Won Deals</th>
              <th className="px-4 py-2 font-medium">Proposals</th>
              <th className="px-4 py-2 font-medium">Won Revenue</th>
              <th className="px-4 py-2 font-medium">Projects</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {report.rows.map((r) => (
              <tr key={r.serviceId}>
                <td className="px-4 py-2">
                  <div className="font-medium text-foreground">{r.serviceName}</div>
                  <div className="font-mono text-[11px] text-muted-foreground">{r.serviceCode}{r.categoryName ? ` · ${r.categoryName}` : ""}</div>
                </td>
                <td className="px-4 py-2 tabular-nums">{r.leadsCount}</td>
                <td className="px-4 py-2 tabular-nums">{r.prospectsCount}</td>
                <td className="px-4 py-2 tabular-nums">{r.openDealsCount} / {r.wonDealsCount}</td>
                <td className="px-4 py-2 tabular-nums">{r.proposalsCount} ({r.acceptedProposalsCount} accepted)</td>
                <td className="px-4 py-2 tabular-nums font-medium">{formatInrFromPaise(r.wonRevenuePaise)}</td>
                <td className="px-4 py-2 tabular-nums">{r.activeProjectsCount} active · {r.completedProjectsCount} done</td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

export default async function ReportsPage() {
  const ctx = await requirePageAccess("/reports");
  const canLeadReports = canPerform(ctx.actor, "lead:read");
  const canDealReports = ["own", "team", "all"].includes(getPermissionScope(ctx.actor, "deal:read"));
  const canHrReports = canPerform(ctx.actor, "employee:manage_hr");
  const canAttendanceReports = canPerform(ctx.actor, "attendance:read_team");

  const categories = [
    {
      group: "Sales & Excel Imports",
      reports: [
        { key: "sales_stats", title: "Sales Work Statistics", desc: "Validated calls, meetings, conversion rates, and upload quality.", allowed: canPerform(ctx.actor, "activity:read") },
        { key: "leads", title: "Lead Generation & Source Report", desc: "Lead counts, statuses, and source attribution.", allowed: canLeadReports }
      ]
    },
    {
      group: "Client Management & Operations",
      reports: [
        { key: "transfers", title: "Client Transfer History", desc: "Ownership transfer turnaround and approval outcomes.", allowed: canLeadReports },
        { key: "pipeline", title: "Commercial Pipeline & Won Value", desc: "Stage counts and INR deal totals.", allowed: canDealReports }
      ]
    },
    {
      group: "Employee Performance & HR",
      reports: [
        { key: "performance", title: "Employee Performance (KPIs)", desc: "Target, actual, expected-to-date, achievement, pace and classification per KPI, for your permitted scope.", allowed: canPerform(ctx.actor, "kpi:read"), href: "/api/performance/export?period=month" },
        { key: "daily_updates", title: "Daily Work Update Compliance", desc: "Submission timestamps against 7:00 PM IST deadline.", allowed: true },
        { key: "hr_headcount", title: "HR Headcount Directory Export", desc: "Active, notice, and exited employee roster.", allowed: canHrReports },
        { key: "hr_leave_balances", title: "HR Leave Balances Export", desc: "Current year leave openings, accruals, usage, and available balances.", allowed: canPerform(ctx.actor, "hr_report:export") },
        { key: "hr_payroll_register", title: "Payroll Register Export", desc: "Period payable days, LOP, gross, deductions, and net INR pay.", allowed: canPerform(ctx.actor, "payroll:read") },
        { key: "hr_document_compliance", title: "HR Document Compliance Export", desc: "Document verification statuses, versions, and expiry dates.", allowed: canPerform(ctx.actor, "hr_report:export") },
        { key: "hr_assets", title: "Company Assets Inventory Export", desc: "Registered hardware/licenses tags and assignment statuses.", allowed: canPerform(ctx.actor, "asset:manage") },
        { key: "attendance_daily", title: "Daily Attendance Register", desc: "Check-in/out times, break deductions, and work locations.", allowed: canAttendanceReports },
        { key: "attendance_monthly", title: "Monthly Attendance Summary", desc: "Present, late, half-day, leave, absent, and net hours.", allowed: canAttendanceReports },
        { key: "work_location", title: "Employee Location & Availability", desc: "Live presence, WFH/Office split, and availability.", allowed: canAttendanceReports },
        { key: "employee_sessions", title: "Login & Session Log", desc: "Confirmed EOS login, activity, and explicit logout timestamps.", allowed: canAttendanceReports }
      ]
    }
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports & Analytics"
        description="Permission-scoped reporting directory with formula-safe CSV exports."
      />

      <div className="grid gap-4 lg:grid-cols-3">
        {categories.map((cat) => {
          const visible = cat.reports.filter((r) => r.allowed);
          if (visible.length === 0) return null;
          return (
            <Card key={cat.group}>
              <CardHeader><CardTitle>{cat.group}</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-xs">
                {visible.map((rep) => (
                  <div key={rep.key} className="flex items-start justify-between gap-2 rounded-[6px] border border-border p-3">
                    <div>
                      <p className="font-semibold text-foreground">{rep.title}</p>
                      <p className="mt-0.5 text-muted-foreground">{rep.desc}</p>
                    </div>
                    <ButtonLink href={rep.href ?? `/api/reports/export?type=${rep.key}`} native variant="outline" size="sm"><Download className="h-3.5 w-3.5" /> CSV</ButtonLink>
                  </div>
                ))}
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {canLeadReports ? (
          <Suspense fallback={<ChartSkeleton />}>
            <LeadSourceComparisonCard ctx={ctx} />
          </Suspense>
        ) : null}

        {canDealReports ? (
          <Suspense fallback={<ChartSkeleton />}>
            <PipelineSummaryCard ctx={ctx} />
          </Suspense>
        ) : null}
      </div>

      {ctx.actor.role === "admin" || ctx.actor.role === "ops_manager" || ctx.actor.role === "manager" ? (
        <Suspense fallback={<ChartSkeleton />}>
          <ServiceBusinessReportCard ctx={ctx} />
        </Suspense>
      ) : null}
    </div>
  );
}
