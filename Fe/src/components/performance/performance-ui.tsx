/**
 * Reusable performance components. Every colour comes from the --perf-* /
 * semantic tokens (light + dark), and every status is shown with text and an
 * icon as well as colour (accessible for colour-blind users).
 *
 * These are presentational and server-compatible (no hooks).
 */
import * as React from "react";
import Link from "next/link";
import {
  ArrowRight,
  Award,
  CalendarClock,
  Info,
  Minus,
  TrendingDown,
  TrendingUp
} from "lucide-react";
import {
  displayPercent,
  formatInrFromPaise,
  IMPROVEMENT_PRIORITY_META,
  KPI_LEVEL_META,
  PERFORMANCE_LEVEL_ORDER,
  TRAFFIC_LIGHT_META,
  type ImprovementOpportunity,
  type KpiPerformanceLevel,
  type MetricUnit,
  type Recognition,
  type SemanticTone,
  type TrafficLight,
  type TrendDirection
} from "@esperance/ba/shared-core";
import { KPIStatusBadge } from "@/components/shared/semantic-badges";
import { Badge, Card, CardContent, CardHeader, CardTitle, type BadgeTone } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Tokens & formatting
// ---------------------------------------------------------------------------

export const LEVEL_FILL_VAR: Record<KpiPerformanceLevel, string> = {
  exceptional: "var(--perf-exceptional)",
  target_achieved: "var(--perf-achieved)",
  on_track: "var(--perf-on-track)",
  needs_improvement: "var(--perf-needs-attention)",
  below_target: "var(--perf-below-target)",
  critical: "var(--perf-critical)",
  not_configured: "var(--perf-unknown)",
  insufficient_data: "var(--perf-unknown)",
  not_evaluated: "var(--perf-unknown)"
};

const TRAFFIC_VAR: Record<TrafficLight, string> = {
  green: "var(--perf-achieved)",
  yellow: "var(--perf-needs-attention)",
  red: "var(--perf-critical)",
  gray: "var(--perf-unknown)"
};

export function formatMetricValue(value: number | null | undefined, unit: MetricUnit): string {
  if (value == null || !Number.isFinite(value)) return "—";
  if (unit === "paise") return formatInrFromPaise(Math.round(value));
  if (unit === "percent") return `${Math.round(value * 10) / 10}%`;
  if (unit === "hours") return `${Math.round(value * 10) / 10} h`;
  return Number.isInteger(value) ? String(value) : (Math.round(value * 10) / 10).toString();
}

export function formatPercent(value: number | null | undefined): string {
  const v = displayPercent(value ?? null);
  return v == null ? "—" : `${v}%`;
}

// ---------------------------------------------------------------------------
// Badges & indicators
// ---------------------------------------------------------------------------

export function PerformanceBadge({
  level,
  label,
  className
}: {
  level: KpiPerformanceLevel;
  label?: string;
  className?: string;
}) {
  return <KPIStatusBadge level={level} label={label} className={className} />;
}

export function TrafficLightBadge({ traffic, className }: { traffic: TrafficLight; className?: string }) {
  const meta = TRAFFIC_LIGHT_META[traffic];
  return (
    <Badge tone={meta.tone as BadgeTone} className={className} title={meta.description}>
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: TRAFFIC_VAR[traffic] }} aria-hidden="true" />
      <span>{meta.label}</span>
    </Badge>
  );
}

export function PerformanceTrendIndicator({
  direction,
  deltaPp,
  className
}: {
  direction: TrendDirection;
  deltaPp: number | null;
  className?: string;
}) {
  if (direction === "insufficient" || deltaPp == null) {
    return <span className={cn("text-xs text-muted-foreground", className)}>No prior period</span>;
  }
  const Icon = direction === "improving" ? TrendingUp : direction === "declining" ? TrendingDown : Minus;
  const color =
    direction === "improving" ? "text-[var(--success)]" : direction === "declining" ? "text-[var(--orange)]" : "text-muted-foreground";
  const label = direction === "improving" ? "Improving" : direction === "declining" ? "Declining" : "Stable";
  const sign = deltaPp > 0 ? "+" : "";
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs font-medium", color, className)} title="Change in percentage points versus the previous period">
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
      <span className="tabular-nums">({sign}{deltaPp} pp)</span>
    </span>
  );
}

/**
 * Bar fill never exceeds 100%; over-achievement is shown numerically. The
 * expected-pace marker shows where the employee should be today.
 */
export function PerformanceProgressBar({
  progressPct,
  expectedMarkerPct,
  level,
  label,
  valueText
}: {
  progressPct: number;
  expectedMarkerPct?: number | null;
  level: KpiPerformanceLevel;
  label: string;
  valueText: string;
}) {
  const fill = Math.max(0, Math.min(100, progressPct));
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="tabular-nums font-medium text-foreground">{valueText}</span>
      </div>
      <div
        className="relative h-2.5 w-full overflow-visible rounded-full bg-[var(--perf-unknown-bg)]"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(fill)}
        aria-valuetext={valueText}
      >
        <div
          className="h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none"
          style={{ width: `${fill}%`, backgroundColor: LEVEL_FILL_VAR[level] }}
        />
        {expectedMarkerPct != null ? (
          <span
            className="absolute -top-1 h-[18px] w-0.5 rounded-full bg-[var(--perf-expected-marker)] opacity-70"
            style={{ left: `calc(${Math.max(0, Math.min(100, expectedMarkerPct))}% - 1px)` }}
            title={`Expected by today: ${Math.round(expectedMarkerPct)}% of target`}
            aria-hidden="true"
          />
        ) : null}
      </div>
      {expectedMarkerPct != null ? (
        <p className="text-[11px] text-muted-foreground">Marker = expected progress by today ({Math.round(expectedMarkerPct)}% of target)</p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// KPI card
// ---------------------------------------------------------------------------

export interface KpiCardData {
  code: string;
  name: string;
  description: string;
  unit: MetricUnit;
  direction: "higher_is_better" | "lower_is_better";
  weight: number;
  targetProvisional: boolean;
  targetChangedMidPeriod: boolean;
  action: { label: string; href: string } | null;
  evaluation: {
    status: string;
    level: KpiPerformanceLevel;
    label: string;
    reason: string | null;
    isProvisional: boolean;
    basis: "pace" | "achievement";
    actual: number | null;
    target: number | null;
    expectedToDate: number | null;
    remaining: number | null;
    achievementPct: number | null;
    pacePct: number | null;
    progressPct: number;
    expectedMarkerPct: number | null;
    requiredDailyPace: number | null;
    remainingWorkingDays: number;
    forecast: { projectedActual: number; projectedAchievementPct: number } | null;
    trend: { direction: TrendDirection; deltaPp: number | null };
  };
}

export function KPIProgressCard({ kpi, isActivePeriod }: { kpi: KpiCardData; isActivePeriod: boolean }) {
  const e = kpi.evaluation;
  const lower = kpi.direction === "lower_is_better";
  const fmt = (v: number | null | undefined) => formatMetricValue(v, kpi.unit);
  const evaluated = e.status === "evaluated";
  return (
    <Card className="flex h-full flex-col">
      <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
        <div className="min-w-0">
          <CardTitle className="text-sm leading-snug">{kpi.name}</CardTitle>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {kpi.weight > 0 ? `Weight ${kpi.weight}%` : "Tracked (not weighted)"}
            {lower ? " · lower is better" : ""}
          </p>
        </div>
        <PerformanceBadge level={e.level} label={e.label} className="shrink-0" />
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3 text-xs">
        <dl className="grid grid-cols-3 gap-2 rounded-[6px] border border-border bg-muted/40 p-2.5">
          <div>
            <dt className="text-muted-foreground">{lower ? "Limit" : "Target"}</dt>
            <dd className="tabular-nums text-sm font-semibold text-foreground">{fmt(e.target)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Actual</dt>
            <dd className="tabular-nums text-sm font-semibold text-foreground">{fmt(e.actual)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{lower ? "Over limit" : "Remaining"}</dt>
            <dd className="tabular-nums text-sm font-semibold text-foreground">{fmt(e.remaining)}</dd>
          </div>
        </dl>

        {e.target != null && !lower ? (
          <PerformanceProgressBar
            progressPct={e.progressPct}
            expectedMarkerPct={isActivePeriod ? e.expectedMarkerPct : null}
            level={e.level}
            label="Achievement"
            valueText={formatPercent(e.achievementPct)}
          />
        ) : null}

        <div className="space-y-1 text-muted-foreground">
          {isActivePeriod && e.expectedToDate != null && !lower ? (
            <p>
              Expected by today: <span className="tabular-nums font-medium text-foreground">{fmt(e.expectedToDate)}</span>
              {e.pacePct != null ? (
                <>
                  {" "}· Pace <span className="tabular-nums font-medium text-foreground">{formatPercent(e.pacePct)}</span>
                </>
              ) : null}
            </p>
          ) : null}
          {isActivePeriod && e.requiredDailyPace != null && e.remainingWorkingDays > 0 ? (
            <p>
              Needed: <span className="tabular-nums font-medium text-foreground">{fmt(e.requiredDailyPace)}</span> per working day for{" "}
              {e.remainingWorkingDays} remaining day{e.remainingWorkingDays === 1 ? "" : "s"}
            </p>
          ) : null}
          {isActivePeriod && e.forecast ? (
            <p>
              At the current pace: about <span className="tabular-nums font-medium text-foreground">{fmt(e.forecast.projectedActual)}</span> (
              {formatPercent(e.forecast.projectedAchievementPct)}) by period end
            </p>
          ) : null}
          {evaluated ? <PerformanceTrendIndicator direction={e.trend.direction} deltaPp={e.trend.deltaPp} /> : null}
          {e.reason ? (
            <p className="flex items-start gap-1.5">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{e.reason}</span>
            </p>
          ) : null}
          {kpi.targetChangedMidPeriod ? <p>Target changed during this period; each version applies only to its own dates.</p> : null}
        </div>

        <p className="text-[11px] text-muted-foreground">{kpi.description}</p>

        {kpi.action ? (
          <div className="mt-auto pt-1">
            <Link
              href={kpi.action.href}
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {kpi.action.label}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Overall summary
// ---------------------------------------------------------------------------

export function PerformanceSummary({
  title,
  overall,
  trend,
  periodLabel,
  isActivePeriod,
  calendar
}: {
  title: string;
  overall: {
    level: KpiPerformanceLevel;
    label: string;
    score: number | null;
    status: string;
    completeness: number;
    explanation: string[];
    criticalGapGuardApplied: boolean;
  };
  trend: { direction: TrendDirection; deltaPp: number | null };
  periodLabel: string;
  isActivePeriod: boolean;
  calendar?: { eligibleWorkingDays: number; elapsedEligibleDays: number; remainingEligibleDays: number; adjustments: string[] };
}) {
  return (
    <Card>
      <CardContent className="grid gap-4 p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</p>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-3xl font-semibold tabular-nums text-foreground">{formatPercent(overall.score)}</span>
            <PerformanceBadge level={overall.level} label={overall.label} />
          </div>
          <PerformanceTrendIndicator direction={trend.direction} deltaPp={trend.deltaPp} />
          <p className="text-xs text-muted-foreground">
            {periodLabel}
            {isActivePeriod ? " · in progress (evaluated on pace)" : " · completed (final achievement)"}
          </p>
        </div>
        <div className="space-y-2 text-xs text-muted-foreground">
          {calendar ? (
            <p className="flex items-start gap-1.5">
              <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {calendar.eligibleWorkingDays} working days in period · {calendar.elapsedEligibleDays} completed · {calendar.remainingEligibleDays} remaining
                {calendar.adjustments.length ? ` · ${calendar.adjustments.join(" · ")}` : ""}
              </span>
            </p>
          ) : null}
          {overall.explanation.map((line) => (
            <p key={line}>{line}</p>
          ))}
          {overall.status === "provisional" || isActivePeriod ? (
            <p>Results during an active period are provisional and update as verified work is recorded.</p>
          ) : null}
          <p>Performance information supports coaching and development. It does not by itself determine any employment decision.</p>
        </div>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Improvement & recognition
// ---------------------------------------------------------------------------

export function ImprovementPriorityList({
  items,
  emptyText = "No improvement actions right now. Keep up the consistent work."
}: {
  items: ImprovementOpportunity[];
  emptyText?: string;
}) {
  if (items.length === 0) {
    return <p className="text-xs text-muted-foreground">{emptyText}</p>;
  }
  return (
    <ol className="space-y-2.5">
      {items.map((item) => {
        const meta = IMPROVEMENT_PRIORITY_META[item.priority];
        return (
          <li key={item.id} className="rounded-[8px] border border-border p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="text-sm font-medium text-foreground">{item.title}</p>
              <Badge tone={meta.tone as BadgeTone}>{meta.label}</Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{item.evidence}</p>
            <p className="mt-1 text-xs text-foreground">{item.recommendation}</p>
            {item.action ? (
              <Link
                href={item.action.href}
                className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {item.action.label}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

export function RecognitionList({ items }: { items: Recognition[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="space-y-2">
      {items.map((r) => (
        <li key={r.id} className="flex items-start gap-2 rounded-[8px] border border-[var(--perf-achieved-border)] bg-[var(--perf-achieved-bg)] p-3 text-xs">
          <Award className="mt-0.5 h-4 w-4 shrink-0 text-[var(--perf-achieved)]" aria-hidden="true" />
          <div>
            <p className="font-semibold text-foreground">{r.title}</p>
            <p className="text-muted-foreground">{r.detail}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Legend & distribution
// ---------------------------------------------------------------------------

const LEGEND_LEVELS: KpiPerformanceLevel[] = [
  "exceptional",
  "target_achieved",
  "on_track",
  "needs_improvement",
  "below_target",
  "critical",
  "not_configured",
  "insufficient_data"
];

export function PerformanceLegend({ thresholds }: { thresholds?: { exceptional: number; target_achieved: number; on_track: number; needs_improvement: number; below_target: number } }) {
  const t = thresholds ?? { exceptional: 120, target_achieved: 100, on_track: 80, needs_improvement: 60, below_target: 40 };
  const range: Partial<Record<KpiPerformanceLevel, string>> = {
    exceptional: `≥ ${t.exceptional}%`,
    target_achieved: `${t.target_achieved}–${t.exceptional}%`,
    on_track: `${t.on_track}–${t.target_achieved}%`,
    needs_improvement: `${t.needs_improvement}–${t.on_track}%`,
    below_target: `${t.below_target}–${t.needs_improvement}%`,
    critical: `< ${t.below_target}%`,
    not_configured: "no approved target",
    insufficient_data: "not enough data"
  };
  return (
    <details className="rounded-[8px] border border-border p-3 text-xs">
      <summary className="cursor-pointer font-medium text-foreground">How classifications work</summary>
      <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
        {LEGEND_LEVELS.map((level) => (
          <li key={level} className="flex items-center gap-2">
            <PerformanceBadge level={level} />
            <span className="tabular-nums text-muted-foreground">{range[level]}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-muted-foreground">
        During an active period, count targets are compared with the expected progress to date (target × completed working days ÷ eligible working days, adjusted for
        approved leave and holidays). After the period ends, final achievement is used. Trends are shown in percentage points (pp).
      </p>
    </details>
  );
}

export function PerformanceDistribution({
  distribution,
  total
}: {
  distribution: Record<KpiPerformanceLevel, number>;
  total: number;
}) {
  const levels = PERFORMANCE_LEVEL_ORDER.filter((l) => l !== "not_evaluated");
  if (total === 0) return <p className="text-xs text-muted-foreground">No employees in scope.</p>;
  return (
    <div className="space-y-3">
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-[var(--perf-unknown-bg)]" role="img" aria-label="Performance distribution">
        {levels.map((l) =>
          distribution[l] > 0 ? (
            <div key={l} style={{ width: `${(distribution[l] / total) * 100}%`, backgroundColor: LEVEL_FILL_VAR[l] }} title={`${KPI_LEVEL_META[l].label}: ${distribution[l]}`} />
          ) : null
        )}
      </div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-3 2xl:grid-cols-4">
        {levels.map((l) => (
          <li key={l} className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: LEVEL_FILL_VAR[l] }} aria-hidden="true" />
              <span className="text-secondary-foreground">{KPI_LEVEL_META[l].label}</span>
            </span>
            <span className="tabular-nums font-medium text-foreground">{distribution[l]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function toneForLevel(level: KpiPerformanceLevel): SemanticTone {
  return KPI_LEVEL_META[level]?.tone ?? "neutral";
}
