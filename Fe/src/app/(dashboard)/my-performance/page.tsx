import type { Metadata } from "next";
import { KPIService, PerformanceService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/kpi-card";
import { EmployeePerformanceView } from "@/features/performance/employee-performance-view";

export const metadata: Metadata = { title: "My Performance" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<{ period?: string; anchor?: string }>;

export default async function MyPerformancePage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireServiceContext({ requiredAction: "kpi:read" });
  const sp = await searchParams;
  const period = { periodType: sp.period, anchor: sp.anchor };
  const historyType = sp.period === "week" || sp.period === "quarter" ? sp.period : "month";

  const [perf, history, plans, feedback, blockers, thresholds] = await Promise.all([
    PerformanceService.getEmployeePerformance(ctx, { period }),
    PerformanceService.getPerformanceHistory(ctx, { periodType: historyType, count: 6 }),
    PerformanceService.listImprovementPlans(ctx),
    PerformanceService.listFeedback(ctx),
    PerformanceService.listBlockers(ctx),
    KPIService.getKpiThresholds(ctx)
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Performance"
        description="Your KPIs against approved targets, the pace needed to reach them, and the next actions that will make the biggest difference."
      />
      <EmployeePerformanceView
        perf={perf}
        history={history}
        plans={plans}
        feedback={feedback}
        blockers={blockers}
        viewer="employee"
        basePath="/my-performance"
        thresholds={thresholds}
      />
    </div>
  );
}
