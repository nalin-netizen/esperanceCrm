import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AppError, canPerform, KPIService, PerformanceService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/kpi-card";
import { RecordCrumb } from "@/components/layout/record-crumb";
import { ErrorState } from "@/components/ui/primitives";
import { EmployeePerformanceView } from "@/features/performance/employee-performance-view";

export const metadata: Metadata = { title: "Employee Performance" };
export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ employeeId: string }>;
  searchParams: Promise<{ period?: string; anchor?: string }>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function EmployeePerformancePage({ params, searchParams }: Props) {
  const ctx = await requireServiceContext({ requiredAction: "kpi:read" });
  const { employeeId } = await params;
  const sp = await searchParams;
  if (!UUID_RE.test(employeeId)) notFound();
  if (employeeId === ctx.actor.userId) redirect("/my-performance");

  const period = { periodType: sp.period, anchor: sp.anchor };
  const historyType = sp.period === "week" || sp.period === "quarter" ? sp.period : "month";

  try {
    const canCoach = canPerform(ctx.actor, "performance:coach");
    const canTargets = canPerform(ctx.actor, "performance:target_manage");
    const [perf, history, plans, feedback, blockers, thresholds, targetConfig] = await Promise.all([
      PerformanceService.getEmployeePerformance(ctx, { employeeId, period }),
      PerformanceService.getPerformanceHistory(ctx, { employeeId, periodType: historyType, count: 6 }),
      PerformanceService.listImprovementPlans(ctx, employeeId),
      PerformanceService.listFeedback(ctx, employeeId),
      PerformanceService.listBlockers(ctx, employeeId),
      KPIService.getKpiThresholds(ctx),
      canTargets ? PerformanceService.listTargetConfiguration(ctx, { employeeId }).catch(() => null) : Promise.resolve(null)
    ]);

    return (
      <div className="space-y-6">
        <RecordCrumb title={perf.employee.fullName} />
        <PageHeader
          title={`${perf.employee.fullName} · Performance`}
          breadcrumb={[{ label: "Team Performance", href: "/performance" }, { label: perf.employee.fullName }]}
          description="Verified KPI results, pace, improvement opportunities and coaching records. Review the supporting records before discussing next steps."
        />
        <EmployeePerformanceView
          perf={perf}
          history={history}
          plans={plans}
          feedback={feedback}
          blockers={blockers}
          viewer={canCoach ? "coach" : "readonly"}
          basePath={`/performance/${employeeId}`}
          targetConfig={targetConfig}
          thresholds={thresholds}
          showEmployeeHeader
        />
      </div>
    );
  } catch (err) {
    if (err instanceof AppError && (err.code === "FORBIDDEN" || err.code === "NOT_FOUND")) {
      return (
        <ErrorState
          title="Performance not available"
          message="This employee's performance is not available to you. You can view performance for yourself and, if you manage people, for your reporting line."
        />
      );
    }
    throw err;
  }
}
