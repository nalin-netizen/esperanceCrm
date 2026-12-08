import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Download, LifeBuoy, Users } from "lucide-react";
import {
  KPIService,
  PerformanceService,
  ROLE_LABELS,
  type AppRole,
  type KpiPerformanceLevel,
  type TeamPerformanceFilters,
  type TrafficLight,
  type TrendDirection
} from "@esperance/ba";
import { KPI_LEVEL_META, TRAFFIC_LIGHT_META } from "@esperance/ba/shared-core";
import { requireServiceContext } from "@/lib/supabase/server";
import { KPICard, PageHeader } from "@/components/shared/kpi-card";
import {
  formatPercent,
  PerformanceBadge,
  PerformanceDistribution,
  PerformanceLegend,
  PerformanceTrendIndicator,
  TrafficLightBadge
} from "@/components/performance/performance-ui";
import { PeriodSwitcher } from "@/features/performance/employee-performance-view";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, Input, SelectNative } from "@/components/ui/primitives";
import { Button } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button-link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/tables/table";

export const metadata: Metadata = { title: "Team Performance" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | undefined>>;

const PAGE_SIZE = 25;
const ROLES: AppRole[] = ["ops_manager", "manager", "hr", "sdr", "bdm", "sales"];
const LEVELS: KpiPerformanceLevel[] = ["exceptional", "target_achieved", "on_track", "needs_improvement", "below_target", "critical", "insufficient_data", "not_configured"];
const TRAFFIC: TrafficLight[] = ["green", "yellow", "red", "gray"];
const TRENDS: TrendDirection[] = ["improving", "stable", "declining", "insufficient"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function pick<T extends string>(value: string | undefined, allowed: readonly T[]): T | undefined {
  return value && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

export default async function TeamPerformancePage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireServiceContext({ requiredAction: "kpi:read" });
  const sp = await searchParams;

  // Individual contributors only see their own results.
  if (!["admin", "ops_manager", "manager", "hr"].includes(ctx.actor.role)) {
    redirect("/my-performance");
  }

  const filters: TeamPerformanceFilters = {
    role: pick(sp.role, ROLES),
    teamId: sp.team && UUID_RE.test(sp.team) ? sp.team : undefined,
    level: pick(sp.level, LEVELS),
    traffic: pick(sp.traffic, TRAFFIC),
    trend: pick(sp.trend, TRENDS),
    completeness: pick(sp.completeness, ["complete", "partial", "none"] as const),
    q: sp.q?.slice(0, 80)
  };
  const periodType = pick(sp.period, ["week", "month", "quarter"] as const) ?? "month";
  const [summary, thresholds] = await Promise.all([
    PerformanceService.getTeamPerformance(ctx, { period: { periodType, anchor: sp.anchor }, filters }),
    KPIService.getKpiThresholds(ctx)
  ]);

  const page = Math.max(1, Number(sp.page) || 1);
  const pageCount = Math.max(1, Math.ceil(summary.rows.length / PAGE_SIZE));
  const visible = summary.rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const qs = (overrides: Record<string, string | undefined>) => {
    const params = new URLSearchParams();
    const merged = { ...sp, ...overrides };
    for (const [k, v] of Object.entries(merged)) if (v) params.set(k, v);
    return `/performance?${params.toString()}`;
  };
  const exportParams = new URLSearchParams({ period: periodType });
  if (sp.anchor) exportParams.set("anchor", sp.anchor);
  if (filters.role) exportParams.set("role", filters.role);
  if (filters.teamId) exportParams.set("team", filters.teamId);
  const orgScope = summary.scope === "organization";
  const overdueReviews = summary.pendingReviews.filter((r) => r.overdue).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={orgScope ? "Organization Performance" : "Team Performance"}
        description={
          orgScope
            ? "Performance distribution, trends and employees who may need support, across the organization. Individual results are visible only to authorized roles."
            : "Your reporting line's performance, who may need support, and pending coaching reviews."
        }
        actions={
          <ButtonLink href={`/api/performance/export?${exportParams.toString()}`} native variant="outline" size="sm">
            <Download className="h-3.5 w-3.5" aria-hidden="true" /> Export CSV
          </ButtonLink>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <PeriodSwitcher basePath="/performance" current={periodType} />
        <p className="text-xs text-muted-foreground">
          {summary.period.label} · {summary.isActivePeriod ? "in progress (evaluated on pace)" : "completed"}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KPICard label="Employees in scope" value={summary.totalInScope} sublabel={`${summary.evaluatedEmployees} with enough data to evaluate`} icon={<Users className="h-4 w-4" />} />
        <KPICard label="Average score" value={formatPercent(summary.averageScore)} sublabel="Weighted KPI score, evaluated employees only" />
        <KPICard label="May need support" value={summary.supportQueue.length} sublabel={`${summary.trafficCounts.red} red · ${summary.trafficCounts.yellow} yellow`} icon={<LifeBuoy className="h-4 w-4" />} />
        <KPICard label="Pending reviews" value={summary.pendingReviews.length} sublabel={overdueReviews ? `${overdueReviews} overdue` : "None overdue"} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader><CardTitle>Performance distribution</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <PerformanceDistribution distribution={summary.distribution} total={summary.totalInScope} />
            <div className="flex flex-wrap gap-2">
              {TRAFFIC.map((t) => (
                <Link key={t} href={qs({ traffic: t, page: undefined })} className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-full">
                  <TrafficLightBadge traffic={t} />
                  <span className="sr-only">{summary.trafficCounts[t]} employees</span>
                  <span className="ml-1 text-xs tabular-nums text-muted-foreground" aria-hidden="true">{summary.trafficCounts[t]}</span>
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>{orgScope ? "By team and role" : "By role"}</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <Table>
              <TableHeader sticky={false}>
                <tr>
                  <TableHead>Group</TableHead>
                  <TableHead align="right">Employees</TableHead>
                  <TableHead align="right">Average</TableHead>
                  <TableHead>Level</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {(orgScope ? summary.byTeam : []).map((t) => (
                  <TableRow key={`team-${t.teamId ?? "none"}`}>
                    <TableCell className="font-medium text-foreground">
                      {t.teamId ? <Link className="hover:underline" href={qs({ team: t.teamId, page: undefined })}>{t.teamName}</Link> : t.teamName}
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">{t.evaluated}/{t.employees}</TableCell>
                    <TableCell align="right" className="tabular-nums">{formatPercent(t.averageScore)}</TableCell>
                    <TableCell><PerformanceBadge level={t.level} /></TableCell>
                  </TableRow>
                ))}
                {summary.byRole.map((r) => (
                  <TableRow key={`role-${r.role}`}>
                    <TableCell className="text-foreground">
                      <Link className="hover:underline" href={qs({ role: r.role, page: undefined })}>{ROLE_LABELS[r.role] ?? r.role}</Link>
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">{r.evaluated}/{r.employees}</TableCell>
                    <TableCell align="right" className="tabular-nums">{formatPercent(r.averageScore)}</TableCell>
                    <TableCell><PerformanceBadge level={r.level} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><LifeBuoy className="h-4 w-4" aria-hidden="true" /> Employees who may need support</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <p className="text-muted-foreground">
              Red now, or yellow and declining, after at least 3 completed working days. Review the supporting records and any reported blockers before acting.
              This list supports coaching; it is not a disciplinary list.
            </p>
            {summary.supportQueue.length === 0 ? (
              <p className="text-muted-foreground">No one currently meets the support criteria.</p>
            ) : (
              <ul className="divide-y divide-border">
                {summary.supportQueue.map((r) => (
                  <li key={r.employee.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <Link href={`/performance/${r.employee.id}`} className="font-medium text-foreground hover:underline">{r.employee.fullName}</Link>
                      <p className="text-muted-foreground">
                        {ROLE_LABELS[r.employee.role]} · {r.attentionKpis.slice(0, 2).map((k) => k.name).join(", ") || "Overall"}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <PerformanceTrendIndicator direction={r.trend.direction} deltaPp={r.trend.deltaPp} />
                      <PerformanceBadge level={r.overall.level} label={r.overall.label} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Development plan reviews</CardTitle></CardHeader>
          <CardContent className="text-xs">
            {summary.pendingReviews.length === 0 ? (
              <p className="text-muted-foreground">No open development plans.</p>
            ) : (
              <ul className="divide-y divide-border">
                {summary.pendingReviews.map((p) => (
                  <li key={p.planId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <Link href={`/performance/${p.employeeId}#plans`} className="font-medium text-foreground hover:underline">{p.employeeName}</Link>
                      <p className="text-muted-foreground">{p.improvementArea}</p>
                    </div>
                    <Badge tone={p.overdue ? "orange" : "neutral"}>{p.overdue ? "Overdue · " : "Review "}{p.reviewDate}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="space-y-3">
          <CardTitle>Employees</CardTitle>
          <form method="get" action="/performance" className="grid gap-2 sm:grid-cols-3 lg:grid-cols-7" role="search" aria-label="Filter employees">
            <input type="hidden" name="period" value={periodType} />
            {sp.anchor ? <input type="hidden" name="anchor" value={sp.anchor} /> : null}
            <Input name="q" defaultValue={sp.q ?? ""} placeholder="Search name or ID" aria-label="Search employees" className="lg:col-span-2" />
            <SelectNative name="role" defaultValue={filters.role ?? ""} aria-label="Role">
              <option value="">All roles</option>
              {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </SelectNative>
            {orgScope ? (
              <SelectNative name="team" defaultValue={filters.teamId ?? ""} aria-label="Team">
                <option value="">All teams</option>
                {summary.byTeam.filter((t) => t.teamId).map((t) => <option key={t.teamId!} value={t.teamId!}>{t.teamName}</option>)}
              </SelectNative>
            ) : null}
            <SelectNative name="level" defaultValue={filters.level ?? ""} aria-label="Classification">
              <option value="">All classifications</option>
              {LEVELS.map((l) => <option key={l} value={l}>{KPI_LEVEL_META[l].label}</option>)}
            </SelectNative>
            <SelectNative name="trend" defaultValue={filters.trend ?? ""} aria-label="Trend">
              <option value="">Any trend</option>
              <option value="improving">Improving</option>
              <option value="stable">Stable</option>
              <option value="declining">Declining</option>
              <option value="insufficient">No prior period</option>
            </SelectNative>
            <div className="flex gap-2">
              {filters.traffic ? <input type="hidden" name="traffic" value={filters.traffic} /> : null}
              <Button type="submit" size="sm" variant="secondary">Apply</Button>
              <ButtonLink href={`/performance?period=${periodType}`} size="sm" variant="ghost">Reset</ButtonLink>
            </div>
          </form>
          {filters.traffic ? (
            <p className="text-xs text-muted-foreground">Showing {TRAFFIC_LIGHT_META[filters.traffic].label.toLowerCase()} only.</p>
          ) : null}
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          {visible.length === 0 ? (
            <div className="p-4">
              <EmptyState compact title="No employees match" description="Adjust the filters or reset them." />
            </div>
          ) : (
            <Table>
              <TableHeader sticky={false}>
                <tr>
                  <TableHead>Employee</TableHead>
                  <TableHead>Role / Team</TableHead>
                  <TableHead align="right">Score</TableHead>
                  <TableHead>Classification</TableHead>
                  <TableHead>Trend</TableHead>
                  <TableHead>Needs attention</TableHead>
                  <TableHead align="right">Data</TableHead>
                  <TableHead>Plan</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {visible.map((r) => (
                  <TableRow key={r.employee.id}>
                    <TableCell className="font-medium text-foreground">
                      <Link href={`/performance/${r.employee.id}`} className="hover:underline">{r.employee.fullName}</Link>
                      <span className="block text-[11px] font-normal text-muted-foreground">{r.employee.employeeCode}</span>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {ROLE_LABELS[r.employee.role]}
                      {r.employee.teamName ? <span className="block">{r.employee.teamName}</span> : null}
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">{formatPercent(r.overall.score)}</TableCell>
                    <TableCell><PerformanceBadge level={r.overall.level} label={r.overall.label} /></TableCell>
                    <TableCell><PerformanceTrendIndicator direction={r.trend.direction} deltaPp={r.trend.deltaPp} /></TableCell>
                    <TableCell className="max-w-[220px] text-xs text-muted-foreground">
                      {r.attentionKpis.length ? r.attentionKpis.slice(0, 2).map((k) => k.name).join(", ") + (r.attentionKpis.length > 2 ? ` +${r.attentionKpis.length - 2}` : "") : "—"}
                    </TableCell>
                    <TableCell align="right" className="tabular-nums text-xs text-muted-foreground">
                      {r.evaluatedKpiCount}/{r.kpiCount}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {r.openPlanCount ? `${r.openPlanCount} open · review ${r.nextReviewDate}` : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
        {pageCount > 1 ? (
          <nav aria-label="Pagination" className="flex items-center justify-between border-t border-border px-4 py-3 text-xs">
            <span className="text-muted-foreground">
              Page {page} of {pageCount} · {summary.rows.length} employees
            </span>
            <div className="flex gap-2">
              {page > 1 ? <ButtonLink href={qs({ page: String(page - 1) })} size="sm" variant="outline">Previous</ButtonLink> : null}
              {page < pageCount ? <ButtonLink href={qs({ page: String(page + 1) })} size="sm" variant="outline">Next</ButtonLink> : null}
            </div>
          </nav>
        ) : null}
      </Card>

      <PerformanceLegend thresholds={thresholds} />
    </div>
  );
}
