import Link from "next/link";
import { Download, Lightbulb, Sparkles } from "lucide-react";
import type { EmployeePerformance, PerformanceService } from "@esperance/ba";
import { ROLE_LABELS } from "@esperance/ba/shared";
import {
  formatPercent,
  ImprovementPriorityList,
  KPIProgressCard,
  PerformanceBadge,
  PerformanceLegend,
  PerformanceSummary,
  RecognitionList
} from "@/components/performance/performance-ui";
import { Card, CardContent, CardHeader, CardTitle, EmptyState, tabButtonClass } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button-link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/tables/table";
import { BlockersPanel, FeedbackPanel, ImprovementPlansPanel, TargetEditor } from "./coaching-panels";

type History = Awaited<ReturnType<typeof PerformanceService.getPerformanceHistory>>;
type Plans = Awaited<ReturnType<typeof PerformanceService.listImprovementPlans>>;
type Feedback = Awaited<ReturnType<typeof PerformanceService.listFeedback>>;
type Blockers = Awaited<ReturnType<typeof PerformanceService.listBlockers>>;
type TargetConfig = Awaited<ReturnType<typeof PerformanceService.listTargetConfiguration>>;

export const PERIOD_OPTIONS = [
  { key: "week", label: "This week" },
  { key: "month", label: "Month" },
  { key: "quarter", label: "Quarter" }
] as const;

export function PeriodSwitcher({ basePath, current, anchor }: { basePath: string; current: string; anchor?: string }) {
  return (
    <nav aria-label="Reporting period" className="flex flex-wrap items-center gap-1">
      {PERIOD_OPTIONS.map((p) => (
        <Link
          key={p.key}
          href={`${basePath}?period=${p.key}${anchor ? `&anchor=${anchor}` : ""}`}
          className={tabButtonClass(current === p.key)}
          aria-current={current === p.key ? "page" : undefined}
        >
          {p.label}
        </Link>
      ))}
    </nav>
  );
}

export function PreviousPeriodLink({ basePath, perf }: { basePath: string; perf: EmployeePerformance }) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs">
      <Link className="font-medium text-primary hover:underline" href={`${basePath}?period=${perf.period.type}&anchor=${perf.previousPeriod.start}`}>
        ← {perf.previousPeriod.label}
      </Link>
      {!perf.isActivePeriod ? (
        <Link className="font-medium text-primary hover:underline" href={`${basePath}?period=${perf.period.type}`}>
          Current period →
        </Link>
      ) : null}
    </div>
  );
}

export function EmployeePerformanceView({
  perf,
  history,
  plans,
  feedback,
  blockers,
  viewer,
  basePath,
  targetConfig,
  thresholds,
  showEmployeeHeader = false
}: {
  perf: EmployeePerformance;
  history: History;
  plans: Plans;
  feedback: Feedback;
  blockers: Blockers;
  viewer: "employee" | "coach" | "readonly";
  basePath: string;
  targetConfig?: TargetConfig | null;
  thresholds?: { exceptional: number; target_achieved: number; on_track: number; needs_improvement: number; below_target: number };
  showEmployeeHeader?: boolean;
}) {
  const weighted = perf.kpis.filter((k) => k.weight > 0);
  const tracked = perf.kpis.filter((k) => k.weight === 0);
  const kpiOptions = perf.kpis.map((k) => ({ code: k.code, name: k.name }));
  const firstGap = perf.opportunities.find((o) => o.kind === "kpi_gap")?.kpiCode ?? null;
  const exportHref = `/api/performance/export?period=${perf.period.type}&anchor=${perf.period.start}${viewer !== "employee" ? `&employee=${perf.employee.id}` : ""}`;

  if (!perf.hasPersonalKpis) {
    return (
      <EmptyState
        title="No personal KPIs for this role"
        description={
          perf.employee.role === "admin"
            ? "Administrators manage the performance system and see organization insights on Team Performance."
            : "No KPIs are configured for this role yet. An administrator can configure them."
        }
        action={<ButtonLink href="/performance" variant="outline" size="sm">Open Team Performance</ButtonLink>}
      />
    );
  }

  return (
    <div className="space-y-6">
      {showEmployeeHeader ? (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
            <div>
              <p className="text-sm font-semibold text-foreground">{perf.employee.fullName}</p>
              <p className="text-muted-foreground">
                {perf.employee.employeeCode ?? ""} · {ROLE_LABELS[perf.employee.role] ?? perf.employee.role}
                {perf.employee.teamName ? ` · ${perf.employee.teamName}` : ""}
                {perf.employee.reportingManagerName ? ` · reports to ${perf.employee.reportingManagerName}` : ""}
              </p>
            </div>
            <Link href={`/employees/${perf.employee.employeeCode ?? perf.employee.id}`} className="font-medium text-primary hover:underline">
              View profile
            </Link>
          </CardContent>
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <PeriodSwitcher basePath={basePath} current={perf.period.type} />
        <div className="flex flex-wrap items-center gap-3">
          <PreviousPeriodLink basePath={basePath} perf={perf} />
          <ButtonLink href={exportHref} native variant="outline" size="sm">
            <Download className="h-3.5 w-3.5" aria-hidden="true" /> Export CSV
          </ButtonLink>
        </div>
      </div>

      <PerformanceSummary
        title={`${perf.period.label} overall performance`}
        overall={perf.overall}
        trend={perf.trend}
        periodLabel={perf.period.label}
        isActivePeriod={perf.isActivePeriod}
        calendar={perf.calendar}
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <section aria-labelledby="kpi-heading" className="space-y-3">
          <h2 id="kpi-heading" className="text-sm font-semibold text-foreground">Key performance indicators</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {weighted.map((k) => (
              <KPIProgressCard key={k.code} kpi={k} isActivePeriod={perf.isActivePeriod} />
            ))}
          </div>
          {tracked.length ? (
            <details className="rounded-[8px] border border-border p-3">
              <summary className="cursor-pointer text-xs font-medium text-foreground">Additional tracked metrics ({tracked.length})</summary>
              <div className="mt-3 grid gap-4 md:grid-cols-2">
                {tracked.map((k) => (
                  <KPIProgressCard key={k.code} kpi={k} isActivePeriod={perf.isActivePeriod} />
                ))}
              </div>
            </details>
          ) : null}
          <PerformanceLegend thresholds={thresholds} />
        </section>

        <aside className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Lightbulb className="h-4 w-4" aria-hidden="true" /> {viewer === "employee" ? "How to improve" : "Improvement opportunities"}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ImprovementPriorityList items={perf.opportunities} />
            </CardContent>
          </Card>
          {perf.recognitions.length ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><Sparkles className="h-4 w-4" aria-hidden="true" /> Recognition</CardTitle>
              </CardHeader>
              <CardContent>
                <RecognitionList items={perf.recognitions} />
              </CardContent>
            </Card>
          ) : null}
          <BlockersPanel items={blockers} viewer={viewer} kpiOptions={kpiOptions} />
        </aside>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <ImprovementPlansPanel plans={plans} employeeId={perf.employee.id} viewer={viewer} kpiOptions={kpiOptions} suggestedKpiCode={firstGap} />
        <FeedbackPanel items={feedback} employeeId={perf.employee.id} viewer={viewer} />
      </div>

      {targetConfig && targetConfig.metrics.length ? <TargetEditor employeeId={perf.employee.id} metrics={targetConfig.metrics} /> : null}

      <Card>
        <CardHeader>
          <CardTitle>Performance history</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <Table>
            <TableHeader sticky={false}>
              <tr>
                <TableHead>Period</TableHead>
                <TableHead align="right">Overall</TableHead>
                <TableHead>Classification</TableHead>
                <TableHead>KPIs needing attention</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {history.map((h) => {
                const gaps = h.kpis.filter((k) => ["needs_improvement", "below_target", "critical"].includes(k.level));
                return (
                  <TableRow key={h.period.start}>
                    <TableCell className="font-medium text-foreground">
                      <Link href={`${basePath}?period=${h.period.type}&anchor=${h.period.start}`} className="hover:underline">
                        {h.period.label}
                      </Link>
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">{formatPercent(h.overall.score)}</TableCell>
                    <TableCell>
                      <PerformanceBadge level={h.overall.level} label={h.overall.label} />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {gaps.length ? gaps.map((g) => g.name).join(", ") : "—"}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <p className="text-[11px] text-muted-foreground">
        Calculated {new Date(perf.calculatedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST from verified records. Attendance is tracked separately
        and is not part of these scores.
      </p>
    </div>
  );
}
