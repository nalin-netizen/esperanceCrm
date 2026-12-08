/**
 * ============================================================================
 * EOS Centralized Performance Engine (pure, framework-free)
 * ============================================================================
 *
 * Every performance number shown anywhere in EOS (My Performance, team and
 * organization dashboards, employee profiles, reports, exports, notifications,
 * nightly snapshots) is produced by the functions in this module. Pages and
 * components only render results; they never re-derive percentages.
 *
 * Definitions (higher-is-better count metrics):
 *   Achievement %        = actual / period target × 100            (final target achievement)
 *   Remaining            = max(period target − actual, 0)
 *   Expected to date     = Σ per-day target contribution over ELAPSED eligible working days
 *   Pace %               = actual / expected to date × 100         (current performance pace)
 *   Score (classified)   = pace % for an active, linearly-paced metric; achievement % otherwise
 *
 * A working day is "elapsed" only once it has ended (days strictly before today
 * in IST), so nobody is judged against a day still in progress.
 *
 * Classification uses the RAW score; rounding is for display only.
 */
import type { AppRole } from "../types";
import {
  classifyByPercent,
  DEFAULT_KPI_THRESHOLDS,
  KPI_LEVEL_META,
  type KpiPerformanceLevel,
  type KpiThresholdsConfig,
  type SemanticTone
} from "./semantic-registry";

// ---------------------------------------------------------------------------
// Classification & traffic light
// ---------------------------------------------------------------------------

export type TrafficLight = "green" | "yellow" | "red" | "gray";

export const TRAFFIC_LIGHT_META: Record<TrafficLight, { label: string; tone: SemanticTone; description: string }> = {
  green: { label: "Green", tone: "success", description: "Meeting or exceeding applicable expectations." },
  yellow: { label: "Yellow", tone: "warning", description: "Moderate performance gap requiring attention." },
  red: { label: "Red", tone: "danger", description: "Significant performance gap requiring priority support." },
  gray: { label: "Gray", tone: "neutral", description: "Insufficient information or no applicable target." }
};

/** Single mapping from detailed classification to the simplified management signal. */
export function toTrafficLight(level: KpiPerformanceLevel): TrafficLight {
  switch (level) {
    case "exceptional":
    case "target_achieved":
    case "on_track":
      return "green";
    case "needs_improvement":
      return "yellow";
    case "below_target":
    case "critical":
      return "red";
    default:
      return "gray";
  }
}

/** Ordered list used by legends, distribution charts and filters. */
export const PERFORMANCE_LEVEL_ORDER: readonly KpiPerformanceLevel[] = [
  "exceptional",
  "target_achieved",
  "on_track",
  "needs_improvement",
  "below_target",
  "critical",
  "insufficient_data",
  "not_configured"
] as const;

/**
 * Labels used while a period is still running and the score is a PACE (actual vs
 * expected-to-date), so a 100% pace reads "On Track" rather than "Achieved".
 * Colors remain those of the underlying level.
 */
export const PACE_LEVEL_LABELS: Partial<Record<KpiPerformanceLevel, string>> = {
  exceptional: "Ahead of Pace",
  target_achieved: "On Track",
  on_track: "Near Pace",
  needs_improvement: "Needs Attention",
  below_target: "Behind Pace",
  critical: "Critical"
};

export function levelLabel(level: KpiPerformanceLevel, basis: "pace" | "achievement" = "achievement"): string {
  if (basis === "pace") return PACE_LEVEL_LABELS[level] ?? KPI_LEVEL_META[level].label;
  return KPI_LEVEL_META[level].label;
}

export function isEvaluatedLevel(level: KpiPerformanceLevel): boolean {
  return level !== "not_configured" && level !== "insufficient_data" && level !== "not_evaluated";
}

/** Rounds for display only (1 decimal). Never feed the result back into classification. */
export function displayPercent(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return Math.round(value * 10) / 10;
}

// ---------------------------------------------------------------------------
// Working-day calendar
// ---------------------------------------------------------------------------

export interface WorkCalendarInput {
  /** Inclusive IST dates, YYYY-MM-DD. */
  periodStart: string;
  periodEnd: string;
  /** Today in IST (YYYY-MM-DD). Days strictly before today are elapsed. */
  today: string;
  /** 0 = Sunday … 6 = Saturday. Default [0, 6]. */
  weeklyOffDays?: readonly number[];
  /** Mandatory company/public holidays (YYYY-MM-DD). */
  holidays?: readonly string[];
  /** `working_calendars` overrides (explicit working day / non-working day). */
  calendarOverrides?: ReadonlyArray<{ date: string; isWorking: boolean }>;
  /** Approved leave, one entry per date; fraction 1 = full day, 0.5 = half day. */
  approvedLeave?: ReadonlyArray<{ date: string; fraction: number }>;
  joiningDate?: string | null;
  exitDate?: string | null;
}

export interface CalendarDay {
  date: string;
  /** Working day under the company calendar (before employee-specific adjustments). */
  isStandardWorkingDay: boolean;
  /** Share of the day the employee was expected to work (0, 0.5 or 1). */
  availability: number;
  isElapsed: boolean;
  isToday: boolean;
}

export interface WorkCalendar {
  days: CalendarDay[];
  standardWorkingDays: number;
  eligibleWorkingDays: number;
  elapsedEligibleDays: number;
  remainingEligibleDays: number;
  /** Whole period is in the past (period end < today). */
  isCompleted: boolean;
  /** Human-readable, verifiable reasons the employee's expectation differs from the standard calendar. */
  adjustments: string[];
  isStandardWorkingDay: (date: string) => boolean;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function eachDate(start: string, end: string): string[] {
  const out: string[] = [];
  if (!isIsoDate(start) || !isIsoDate(end) || start > end) return out;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    out.push(d);
    if (out.length > 400) break; // hard guard: custom ranges are capped at ~13 months
  }
  return out;
}

function dayOfWeek(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function createStandardDayPredicate(input: Pick<WorkCalendarInput, "weeklyOffDays" | "holidays" | "calendarOverrides">) {
  const off = new Set(input.weeklyOffDays ?? [0, 6]);
  const holidays = new Set(input.holidays ?? []);
  const overrides = new Map((input.calendarOverrides ?? []).map((o) => [o.date, o.isWorking]));
  return (date: string): boolean => {
    if (overrides.has(date)) return Boolean(overrides.get(date));
    if (holidays.has(date)) return false;
    return !off.has(dayOfWeek(date));
  };
}

export function buildWorkCalendar(input: WorkCalendarInput): WorkCalendar {
  const isStandard = createStandardDayPredicate(input);
  const leave = new Map<string, number>();
  for (const l of input.approvedLeave ?? []) {
    const fraction = Math.min(1, Math.max(0, Number(l.fraction) || 0));
    leave.set(l.date, Math.min(1, (leave.get(l.date) ?? 0) + fraction));
  }

  const days: CalendarDay[] = [];
  let standard = 0;
  let eligible = 0;
  let elapsed = 0;
  let leaveDays = 0;
  let beforeJoining = 0;
  let afterExit = 0;
  let holidayCount = 0;
  const holidaySet = new Set(input.holidays ?? []);

  for (const date of eachDate(input.periodStart, input.periodEnd)) {
    const std = isStandard(date);
    let availability = std ? 1 : 0;
    if (std && input.joiningDate && date < input.joiningDate) {
      availability = 0;
      beforeJoining += 1;
    } else if (std && input.exitDate && date > input.exitDate) {
      availability = 0;
      afterExit += 1;
    } else if (std && leave.has(date)) {
      const fraction = leave.get(date) ?? 0;
      availability = Math.max(0, 1 - fraction);
      leaveDays += fraction;
    }
    if (!std && holidaySet.has(date) && !new Set(input.weeklyOffDays ?? [0, 6]).has(dayOfWeek(date))) holidayCount += 1;

    const isElapsed = date < input.today;
    days.push({ date, isStandardWorkingDay: std, availability, isElapsed, isToday: date === input.today });
    if (std) standard += 1;
    eligible += availability;
    if (isElapsed) elapsed += availability;
  }

  const adjustments: string[] = [];
  if (holidayCount > 0) adjustments.push(`${holidayCount} company holiday${holidayCount === 1 ? "" : "s"} excluded`);
  if (leaveDays > 0) adjustments.push(`${leaveDays} approved leave day${leaveDays === 1 ? "" : "s"} excluded`);
  if (beforeJoining > 0) adjustments.push(`Joined on ${input.joiningDate}: ${beforeJoining} earlier working day${beforeJoining === 1 ? "" : "s"} excluded`);
  if (afterExit > 0) adjustments.push(`Exit on ${input.exitDate}: ${afterExit} later working day${afterExit === 1 ? "" : "s"} excluded`);

  return {
    days,
    standardWorkingDays: standard,
    eligibleWorkingDays: eligible,
    elapsedEligibleDays: elapsed,
    remainingEligibleDays: Math.max(0, eligible - elapsed),
    isCompleted: input.periodEnd < input.today,
    adjustments,
    isStandardWorkingDay: isStandard
  };
}

// ---------------------------------------------------------------------------
// Reporting periods
// ---------------------------------------------------------------------------

export type ReportingPeriodType = "day" | "week" | "month" | "quarter" | "custom";

export interface ReportingPeriod {
  type: ReportingPeriodType;
  start: string;
  end: string;
  label: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function lastDayOfMonth(year: number, month1: number): string {
  const d = new Date(Date.UTC(year, month1, 0));
  return d.toISOString().slice(0, 10);
}

/** Resolves the reporting period containing `anchor` (YYYY-MM-DD). */
export function resolveReportingPeriod(type: ReportingPeriodType, anchor: string, customEnd?: string): ReportingPeriod {
  const safeAnchor = isIsoDate(anchor) ? anchor : new Date().toISOString().slice(0, 10);
  const [y, m] = safeAnchor.split("-").map(Number) as [number, number];
  if (type === "day") {
    return { type, start: safeAnchor, end: safeAnchor, label: safeAnchor };
  }
  if (type === "week") {
    const dow = dayOfWeek(safeAnchor);
    const start = addDays(safeAnchor, dow === 0 ? -6 : 1 - dow); // ISO week, Monday start
    const end = addDays(start, 6);
    return { type, start, end, label: `Week of ${start}` };
  }
  if (type === "quarter") {
    const q = Math.floor((m - 1) / 3);
    const start = `${y}-${String(q * 3 + 1).padStart(2, "0")}-01`;
    return { type, start, end: lastDayOfMonth(y, q * 3 + 3), label: `Q${q + 1} ${y}` };
  }
  if (type === "custom" && customEnd && isIsoDate(customEnd) && customEnd >= safeAnchor) {
    const end = eachDate(safeAnchor, customEnd).length > 366 ? addDays(safeAnchor, 365) : customEnd;
    return { type, start: safeAnchor, end, label: `${safeAnchor} – ${end}` };
  }
  const start = `${y}-${String(m).padStart(2, "0")}-01`;
  return { type: "month", start, end: lastDayOfMonth(y, m), label: `${MONTHS[m - 1]} ${y}` };
}

/** The immediately preceding period of the same type (for trend comparisons). */
export function previousReportingPeriod(period: ReportingPeriod): ReportingPeriod {
  if (period.type === "custom") {
    const length = eachDate(period.start, period.end).length;
    const end = addDays(period.start, -1);
    return resolveReportingPeriod("custom", addDays(end, -(length - 1)), end);
  }
  return resolveReportingPeriod(period.type, addDays(period.start, -1));
}

// ---------------------------------------------------------------------------
// Metric definitions & target versions
// ---------------------------------------------------------------------------

export type MetricDirection = "higher_is_better" | "lower_is_better";
/** `sum`: count/value accumulated over the period. `point`: a rate or level measured over the period. */
export type MetricAggregation = "sum" | "point";
/** `linear`: expectation accrues per eligible working day. `none`: milestone / rate — evaluated on achievement. */
export type MetricPacing = "linear" | "none";
export type TargetPeriod = "daily" | "weekly" | "monthly" | "quarterly";
export type MetricUnit = "count" | "percent" | "paise" | "hours";

export interface TargetVersion {
  id?: string;
  value: number;
  period: TargetPeriod;
  effectiveFrom: string;
  effectiveTo: string | null;
  scope: "employee" | "role" | "default";
  provisional?: boolean;
}

/** Picks the target version that applies to `date` (employee > role > default). */
export function targetVersionForDate(versions: readonly TargetVersion[], date: string): TargetVersion | null {
  const covering = versions.filter((v) => v.effectiveFrom <= date && (v.effectiveTo == null || v.effectiveTo >= date));
  const rank = { employee: 0, role: 1, default: 2 } as const;
  covering.sort((a, b) => rank[a.scope] - rank[b.scope] || (a.effectiveFrom < b.effectiveFrom ? 1 : -1));
  return covering[0] ?? null;
}

function periodBounds(period: TargetPeriod, date: string): { start: string; end: string } | null {
  if (period === "daily") return null;
  const type: ReportingPeriodType = period === "weekly" ? "week" : period === "monthly" ? "month" : "quarter";
  const p = resolveReportingPeriod(type, date);
  return { start: p.start, end: p.end };
}

export interface ResolvedTarget {
  /** Whole-period target (after eligible-day proration). null = not configured. */
  periodTarget: number | null;
  /** Σ contributions over elapsed eligible days. */
  expectedToDate: number | null;
  /** Σ contributions over remaining eligible days. */
  remainingExpectation: number | null;
  /** Target version in effect at the reference date (period end, or today if active). */
  referenceVersion: TargetVersion | null;
  changedMidPeriod: boolean;
  provisional: boolean;
  /** At least one eligible working day had no applicable target version. */
  partiallyConfigured: boolean;
}

/**
 * Resolves the period target and period-to-date expectation from effective-dated
 * target versions. Each eligible working day contributes
 *   daily target            → value
 *   weekly/monthly/quarterly → value ÷ standard working days of that target period
 * multiplied by the employee's availability that day (approved leave, joining date).
 * This naturally prorates mid-period target changes and approved absences.
 */
export function resolveTarget(
  versions: readonly TargetVersion[],
  calendar: WorkCalendar,
  opts: { aggregation: MetricAggregation; prorateForAvailability?: boolean; referenceDate: string }
): ResolvedTarget {
  const reference = targetVersionForDate(versions, opts.referenceDate);
  const usedIds = new Set<string>();

  if (opts.aggregation === "point") {
    return {
      periodTarget: reference ? reference.value : null,
      expectedToDate: reference ? reference.value : null,
      remainingExpectation: null,
      referenceVersion: reference,
      changedMidPeriod: false,
      provisional: Boolean(reference?.provisional),
      partiallyConfigured: false
    };
  }

  const prorate = opts.prorateForAvailability !== false;
  const standardDaysCache = new Map<string, number>();
  const standardDaysIn = (start: string, end: string) => {
    const key = `${start}:${end}`;
    if (!standardDaysCache.has(key)) {
      standardDaysCache.set(key, eachDate(start, end).filter((d) => calendar.isStandardWorkingDay(d)).length);
    }
    return standardDaysCache.get(key)!;
  };

  let total = 0;
  let expected = 0;
  let remaining = 0;
  let anyConfigured = false;
  let missingDays = 0;
  let provisional = false;

  for (const day of calendar.days) {
    if (!day.isStandardWorkingDay) continue;
    const weight = prorate ? day.availability : 1;
    const version = targetVersionForDate(versions, day.date);
    if (!version) {
      if (weight > 0) missingDays += 1;
      continue;
    }
    anyConfigured = true;
    usedIds.add(version.id ?? `${version.scope}:${version.effectiveFrom}:${version.value}`);
    if (version.provisional) provisional = true;
    let perDay: number;
    if (version.period === "daily") {
      perDay = version.value;
    } else {
      const b = periodBounds(version.period, day.date)!;
      const std = standardDaysIn(b.start, b.end);
      perDay = std > 0 ? version.value / std : 0;
    }
    const contribution = perDay * weight;
    total += contribution;
    if (day.isElapsed) expected += contribution;
    else remaining += contribution;
  }

  return {
    periodTarget: anyConfigured ? total : null,
    expectedToDate: anyConfigured ? expected : null,
    remainingExpectation: anyConfigured ? remaining : null,
    referenceVersion: reference,
    changedMidPeriod: usedIds.size > 1,
    provisional,
    partiallyConfigured: anyConfigured && missingDays > 0
  };
}

// ---------------------------------------------------------------------------
// Single-metric evaluation
// ---------------------------------------------------------------------------

export type EvaluationStatus = "evaluated" | "not_configured" | "insufficient_data" | "invalid";
export type ScoreBasis = "pace" | "achievement";
export type TrendDirection = "improving" | "stable" | "declining" | "insufficient";

export interface MetricEvaluationInput {
  direction: MetricDirection;
  aggregation: MetricAggregation;
  pacing: MetricPacing;
  unit: MetricUnit;
  /** Verified actual achievement. null = data missing / not reported (never treated as zero). */
  actual: number | null;
  target: ResolvedTarget;
  calendar: WorkCalendar;
  /** For rate metrics: the denominator (e.g. leads generated for qualification rate). */
  sampleSize?: number | null;
  minSample?: number;
  thresholds?: Partial<KpiThresholdsConfig>;
  /** Previous comparable period's score (%) for trend analysis. */
  previousScore?: number | null;
  /** Percentage-point band treated as stable. Default 5. */
  stableBandPp?: number;
}

export interface MetricForecast {
  currentDailyAverage: number;
  projectedActual: number;
  projectedAchievementPct: number;
  projectedGap: number;
}

export interface MetricTrend {
  direction: TrendDirection;
  /** Change in percentage points (NOT percent growth). */
  deltaPp: number | null;
  previousScore: number | null;
}

export interface MetricEvaluation {
  status: EvaluationStatus;
  level: KpiPerformanceLevel;
  label: string;
  tone: SemanticTone;
  traffic: TrafficLight;
  /** Explanation when not evaluated / provisional. */
  reason: string | null;
  isProvisional: boolean;
  basis: ScoreBasis;
  actual: number | null;
  target: number | null;
  expectedToDate: number | null;
  remaining: number | null;
  /** Raw (unrounded) values; use displayPercent() for UI. */
  achievementPct: number | null;
  pacePct: number | null;
  score: number | null;
  /** Bar fill 0–100 (never overflows). */
  progressPct: number;
  /** Expected-progress marker position 0–100, when paced. */
  expectedMarkerPct: number | null;
  /** Average still needed per remaining eligible working day (count metrics only). */
  requiredDailyPace: number | null;
  remainingWorkingDays: number;
  forecast: MetricForecast | null;
  trend: MetricTrend;
}

function notEvaluated(
  status: Exclude<EvaluationStatus, "evaluated">,
  reason: string,
  partial: Partial<MetricEvaluation>,
  calendar: WorkCalendar,
  previousScore: number | null | undefined
): MetricEvaluation {
  const level: KpiPerformanceLevel = status === "not_configured" ? "not_configured" : "insufficient_data";
  return {
    status,
    level,
    label: KPI_LEVEL_META[level].label,
    tone: KPI_LEVEL_META[level].tone,
    traffic: "gray",
    reason,
    isProvisional: false,
    basis: "achievement",
    actual: partial.actual ?? null,
    target: partial.target ?? null,
    expectedToDate: partial.expectedToDate ?? null,
    remaining: partial.remaining ?? null,
    achievementPct: null,
    pacePct: null,
    score: null,
    progressPct: 0,
    expectedMarkerPct: null,
    requiredDailyPace: null,
    remainingWorkingDays: calendar.remainingEligibleDays,
    forecast: null,
    trend: { direction: "insufficient", deltaPp: null, previousScore: previousScore ?? null }
  };
}

export function computeTrend(current: number | null, previous: number | null | undefined, stableBandPp = 5): MetricTrend {
  if (current == null || previous == null || !Number.isFinite(current) || !Number.isFinite(previous)) {
    return { direction: "insufficient", deltaPp: null, previousScore: previous ?? null };
  }
  const delta = current - previous;
  const direction: TrendDirection = Math.abs(delta) < stableBandPp ? "stable" : delta > 0 ? "improving" : "declining";
  return { direction, deltaPp: Math.round(delta * 10) / 10, previousScore: previous };
}

/**
 * Lower-is-better score against an acceptable maximum (`target`):
 *   target > 0: score = min(cap, target / actual × 100); actual 0 → cap
 *   target = 0 (zero tolerance): actual 0 → 100, any occurrence → 0 (Critical)
 */
export function lowerIsBetterScore(actual: number, target: number, cap: number): number {
  if (target === 0) return actual === 0 ? 100 : 0;
  if (actual === 0) return cap;
  return Math.min(cap, (target / actual) * 100);
}

export function evaluateMetric(input: MetricEvaluationInput): MetricEvaluation {
  const thresholds: KpiThresholdsConfig = { ...DEFAULT_KPI_THRESHOLDS, ...(input.thresholds ?? {}) };
  const { calendar, target } = input;
  const periodTarget = target.periodTarget;
  const actual = input.actual;

  if (periodTarget == null) {
    return notEvaluated("not_configured", "No approved target applies to this period.", { actual }, calendar, input.previousScore);
  }
  if (!Number.isFinite(periodTarget) || periodTarget < 0) {
    return notEvaluated("not_configured", "The configured target is invalid.", { actual }, calendar, input.previousScore);
  }
  if (actual == null) {
    return notEvaluated("insufficient_data", "No verified data has been recorded for this metric yet.", { target: periodTarget }, calendar, input.previousScore);
  }
  if (!Number.isFinite(actual) || actual < 0) {
    return {
      ...notEvaluated("insufficient_data", "Source data is invalid and is excluded until corrected.", { target: periodTarget }, calendar, input.previousScore),
      status: "invalid"
    };
  }
  if (input.minSample != null && input.minSample > 0 && (input.sampleSize ?? 0) < input.minSample) {
    return notEvaluated(
      "insufficient_data",
      `Needs at least ${input.minSample} records to evaluate (currently ${input.sampleSize ?? 0}).`,
      { actual, target: periodTarget },
      calendar,
      input.previousScore
    );
  }
  if (input.direction === "higher_is_better" && periodTarget === 0) {
    return notEvaluated("not_configured", "Target is zero for this period (e.g. full approved leave), so no expectation applies.", { actual, target: 0 }, calendar, input.previousScore);
  }

  const active = !calendar.isCompleted;
  const cap = thresholds.exceptional;

  // ---- Lower-is-better -----------------------------------------------------
  if (input.direction === "lower_is_better") {
    const score = lowerIsBetterScore(actual, periodTarget, cap);
    const level = classifyByPercent(score, thresholds);
    return {
      status: "evaluated",
      level,
      label: KPI_LEVEL_META[level].label,
      tone: KPI_LEVEL_META[level].tone,
      traffic: toTrafficLight(level),
      reason: periodTarget === 0 ? "Zero-tolerance metric: any occurrence is a critical gap." : null,
      isProvisional: active,
      basis: "achievement",
      actual,
      target: periodTarget,
      expectedToDate: null,
      remaining: Math.max(0, actual - periodTarget),
      achievementPct: score,
      pacePct: null,
      score,
      progressPct: Math.max(0, Math.min(100, score)),
      expectedMarkerPct: null,
      requiredDailyPace: null,
      remainingWorkingDays: calendar.remainingEligibleDays,
      forecast: null,
      trend: computeTrend(score, input.previousScore, input.stableBandPp)
    };
  }

  // ---- Higher-is-better ----------------------------------------------------
  const achievementPct = (actual / periodTarget) * 100;
  const remaining = Math.max(0, periodTarget - actual);
  const paced = input.pacing === "linear" && input.aggregation === "sum";
  const expected = paced ? target.expectedToDate : null;

  let basis: ScoreBasis = "achievement";
  let pacePct: number | null = null;
  let score: number | null = achievementPct;
  let reason: string | null = null;
  let status: EvaluationStatus = "evaluated";

  if (active && paced) {
    if (expected != null && expected > 0) {
      pacePct = (actual / expected) * 100;
      basis = "pace";
      score = pacePct;
    } else if (achievementPct >= 100) {
      basis = "achievement";
      score = achievementPct;
    } else {
      status = "insufficient_data";
      score = null;
      reason = "The period has just started; pace is evaluated after the first completed working day.";
    }
  } else if (active && !paced && input.aggregation === "sum" && achievementPct < 100) {
    // Milestone / non-linear target still in progress: never classify early.
    status = "insufficient_data";
    score = null;
    reason = "Milestone target in progress; evaluated when achieved or when the period ends.";
  }

  const isCount = input.unit === "count";
  const remainingDays = calendar.remainingEligibleDays;
  let requiredDailyPace: number | null = null;
  if (paced && remaining > 0 && remainingDays > 0) {
    const raw = remaining / remainingDays;
    requiredDailyPace = isCount ? Math.ceil(raw * 10) / 10 : raw;
  }

  let forecast: MetricForecast | null = null;
  if (active && paced && calendar.elapsedEligibleDays >= 3) {
    const avg = actual / calendar.elapsedEligibleDays;
    const projected = actual + avg * remainingDays;
    forecast = {
      currentDailyAverage: avg,
      projectedActual: isCount ? Math.round(projected) : projected,
      projectedAchievementPct: (projected / periodTarget) * 100,
      projectedGap: Math.max(0, periodTarget - projected)
    };
  }

  const expectedMarkerPct =
    expected != null && periodTarget > 0 && active ? Math.max(0, Math.min(100, (expected / periodTarget) * 100)) : null;

  if (status !== "evaluated" || score == null) {
    return {
      ...notEvaluated("insufficient_data", reason ?? "Not enough verified information.", { actual, target: periodTarget, remaining, expectedToDate: expected }, calendar, input.previousScore),
      achievementPct,
      progressPct: Math.max(0, Math.min(100, achievementPct)),
      expectedMarkerPct,
      requiredDailyPace,
      forecast
    };
  }

  const level = classifyByPercent(score, thresholds);
  const provisionalReasons: string[] = [];
  if (target.provisional) provisionalReasons.push("target is provisional pending approval");
  if (target.partiallyConfigured) provisionalReasons.push("target covers only part of the period");

  return {
    status: "evaluated",
    level,
    label: levelLabel(level, basis),
    tone: KPI_LEVEL_META[level].tone,
    traffic: toTrafficLight(level),
    reason: provisionalReasons.length ? `Provisional: ${provisionalReasons.join("; ")}.` : null,
    isProvisional: active || provisionalReasons.length > 0,
    basis,
    actual,
    target: periodTarget,
    expectedToDate: expected,
    remaining,
    achievementPct,
    pacePct,
    score,
    progressPct: Math.max(0, Math.min(100, achievementPct)),
    expectedMarkerPct,
    requiredDailyPace,
    remainingWorkingDays: remainingDays,
    forecast,
    trend: computeTrend(score, input.previousScore, input.stableBandPp)
  };
}

// ---------------------------------------------------------------------------
// Weighted overall performance
// ---------------------------------------------------------------------------

export interface WeightedComponent {
  code: string;
  weight: number;
  evaluation: Pick<MetricEvaluation, "status" | "score" | "level">;
}

export interface OverallPerformance {
  status: "evaluated" | "provisional" | "insufficient_data" | "not_configured";
  level: KpiPerformanceLevel;
  label: string;
  tone: SemanticTone;
  traffic: TrafficLight;
  /** Raw weighted score; display with displayPercent(). */
  score: number | null;
  /** Share of configured weight backed by evaluated metrics (0–1). */
  completeness: number;
  evaluatedCount: number;
  configuredCount: number;
  /** A weighted metric is Critical, so the overall level is held at Needs Attention at best. */
  criticalGapGuardApplied: boolean;
  explanation: string[];
}

export interface WeightingPolicy {
  /** Per-metric score cap so one metric cannot mask another. Default 120. */
  componentCap?: number;
  /** Minimum share of configured weight that must be evaluated. Default 0.6. */
  minCompleteness?: number;
  /** Minimum weight (%) for a Critical metric to trigger the guard. Default 10. */
  criticalGuardMinWeight?: number;
  /** Period still running: label the overall result with pace wording. */
  activePeriod?: boolean;
}

export function computeOverallPerformance(
  components: readonly WeightedComponent[],
  thresholds: Partial<KpiThresholdsConfig> = {},
  policy: WeightingPolicy = {}
): OverallPerformance {
  const t: KpiThresholdsConfig = { ...DEFAULT_KPI_THRESHOLDS, ...thresholds };
  const cap = policy.componentCap ?? t.exceptional;
  const minCompleteness = policy.minCompleteness ?? 0.6;
  const guardWeight = policy.criticalGuardMinWeight ?? 10;

  const configured = components.filter((c) => c.weight > 0 && c.evaluation.status !== "not_configured");
  const totalWeight = configured.reduce((s, c) => s + c.weight, 0);
  const evaluated = configured.filter((c) => c.evaluation.status === "evaluated" && c.evaluation.score != null);
  const evaluatedWeight = evaluated.reduce((s, c) => s + c.weight, 0);
  const meta = (level: KpiPerformanceLevel) => ({
    level,
    label: KPI_LEVEL_META[level].label,
    tone: KPI_LEVEL_META[level].tone,
    traffic: toTrafficLight(level)
  });

  if (configured.length === 0 || totalWeight <= 0) {
    return {
      status: "not_configured",
      ...meta("not_configured"),
      score: null,
      completeness: 0,
      evaluatedCount: 0,
      configuredCount: 0,
      criticalGapGuardApplied: false,
      explanation: ["No weighted KPIs with approved targets apply to this employee for the period."]
    };
  }

  const completeness = evaluatedWeight / totalWeight;
  if (evaluated.length === 0 || completeness < minCompleteness) {
    return {
      status: "insufficient_data",
      ...meta("insufficient_data"),
      score: null,
      completeness,
      evaluatedCount: evaluated.length,
      configuredCount: configured.length,
      criticalGapGuardApplied: false,
      explanation: [
        `Only ${Math.round(completeness * 100)}% of weighted KPIs have enough verified data (minimum ${Math.round(minCompleteness * 100)}%).`
      ]
    };
  }

  const score = evaluated.reduce((s, c) => s + Math.min(cap, Math.max(0, c.evaluation.score!)) * c.weight, 0) / evaluatedWeight;
  let level = classifyByPercent(score, t);
  const criticalWeighted = evaluated.filter((c) => c.evaluation.level === "critical" && c.weight >= guardWeight);
  let guard = false;
  if (criticalWeighted.length > 0 && KPI_LEVEL_META[level].rank > KPI_LEVEL_META.needs_improvement.rank) {
    level = "needs_improvement";
    guard = true;
  }

  const explanation = [
    `Weighted average of ${evaluated.length} of ${configured.length} KPIs (each capped at ${cap}%).`
  ];
  if (completeness < 1) explanation.push(`Provisional: ${Math.round((1 - completeness) * 100)}% of KPI weight has no verified data yet.`);
  if (guard) explanation.push(`Held at Needs Attention because ${criticalWeighted.map((c) => c.code).join(", ")} is Critical.`);

  return {
    status: completeness < 1 ? "provisional" : "evaluated",
    ...meta(level),
    label: levelLabel(level, policy.activePeriod ? "pace" : "achievement"),
    score,
    completeness,
    evaluatedCount: evaluated.length,
    configuredCount: configured.length,
    criticalGapGuardApplied: guard,
    explanation
  };
}

// ---------------------------------------------------------------------------
// Improvement opportunities & recognition
// ---------------------------------------------------------------------------

export type ImprovementPriority = "high" | "medium" | "low";

export const IMPROVEMENT_PRIORITY_META: Record<ImprovementPriority, { label: string; tone: SemanticTone; rank: number }> = {
  high: { label: "High Priority", tone: "danger", rank: 3 },
  medium: { label: "Medium Priority", tone: "warning", rank: 2 },
  low: { label: "Low Priority", tone: "info", rank: 1 }
};

export interface ImprovementOpportunity {
  id: string;
  kpiCode: string | null;
  title: string;
  priority: ImprovementPriority;
  /** Verified facts from records (never inferred causes). */
  evidence: string;
  recommendation: string;
  action: { label: string; href: string } | null;
  kind: "kpi_gap" | "pending_work" | "data_gap";
}

export interface KpiGapInput {
  code: string;
  name: string;
  weight: number;
  unit: MetricUnit;
  evaluation: MetricEvaluation;
  recommendation: string;
  action: { label: string; href: string } | null;
}

function fmtNumber(value: number, unit: MetricUnit): string {
  if (unit === "percent") return `${Math.round(value * 10) / 10}%`;
  if (unit === "paise") {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value / 100);
  }
  if (unit === "hours") return `${Math.round(value * 10) / 10}h`;
  return String(Math.round(value * 10) / 10);
}

/** Derives prioritized, evidence-backed opportunities from KPI evaluations. */
export function deriveKpiOpportunities(inputs: readonly KpiGapInput[]): ImprovementOpportunity[] {
  const out: ImprovementOpportunity[] = [];
  for (const k of inputs) {
    const e = k.evaluation;
    if (e.status !== "evaluated") continue;
    let priority: ImprovementPriority | null = null;
    if (e.level === "critical" || e.level === "below_target") priority = "high";
    else if (e.level === "needs_improvement") priority = e.trend.direction === "declining" || k.weight >= 25 ? "high" : "medium";
    else if (e.level === "on_track" && e.trend.direction === "declining") priority = "low";
    if (!priority) continue;

    const facts: string[] = [];
    if (e.actual != null && e.target != null) {
      facts.push(`${fmtNumber(e.actual, k.unit)} of ${fmtNumber(e.target, k.unit)} target`);
    }
    if (e.basis === "pace" && e.expectedToDate != null) {
      facts.push(`expected ${fmtNumber(e.expectedToDate, k.unit)} by now (pace ${displayPercent(e.pacePct)}%)`);
    }
    if (e.requiredDailyPace != null && e.remainingWorkingDays > 0) {
      facts.push(`${fmtNumber(e.requiredDailyPace, k.unit)} needed per remaining working day (${e.remainingWorkingDays} left)`);
    }
    if (e.trend.direction === "declining" && e.trend.deltaPp != null) {
      facts.push(`down ${Math.abs(e.trend.deltaPp)} percentage points vs previous period`);
    }
    out.push({
      id: `kpi:${k.code}`,
      kpiCode: k.code,
      title: `${k.name}: ${e.label}`,
      priority,
      evidence: facts.join(" · "),
      recommendation: k.recommendation,
      action: k.action,
      kind: "kpi_gap"
    });
  }
  return sortOpportunities(out);
}

export function sortOpportunities(items: ImprovementOpportunity[]): ImprovementOpportunity[] {
  return [...items].sort((a, b) => IMPROVEMENT_PRIORITY_META[b.priority].rank - IMPROVEMENT_PRIORITY_META[a.priority].rank);
}

export interface Recognition {
  id: string;
  title: string;
  detail: string;
}

export function deriveRecognitions(
  metrics: ReadonlyArray<{ code: string; name: string; evaluation: MetricEvaluation; completed: boolean }>,
  overall: OverallPerformance,
  previousOverallScore: number | null
): Recognition[] {
  const out: Recognition[] = [];
  for (const m of metrics) {
    if (m.evaluation.status !== "evaluated" || m.evaluation.achievementPct == null) continue;
    if (m.evaluation.achievementPct >= 100) {
      out.push({ id: `achieved:${m.code}`, title: `${m.name} target achieved`, detail: `${displayPercent(m.evaluation.achievementPct)}% of target${m.completed ? "" : " so far this period"}.` });
    }
  }
  // Improvement is recognized only once the result is at least Needs Attention
  // (moving from 0% to 15% is still a critical gap, not an achievement to celebrate).
  const improvedToAcceptable = overall.level !== "critical" && overall.level !== "below_target";
  if (overall.score != null && previousOverallScore != null && improvedToAcceptable && overall.score - previousOverallScore >= 10) {
    out.push({
      id: "improvement:overall",
      title: "Significant improvement",
      detail: `Overall performance up ${Math.round((overall.score - previousOverallScore) * 10) / 10} percentage points vs the previous period.`
    });
  }
  return out.slice(0, 4);
}

// ---------------------------------------------------------------------------
// Improvement plans
// ---------------------------------------------------------------------------

export const IMPROVEMENT_PLAN_STATUSES = ["not_started", "in_progress", "under_review", "completed", "needs_revision"] as const;
export type ImprovementPlanStatus = (typeof IMPROVEMENT_PLAN_STATUSES)[number];

export const IMPROVEMENT_PLAN_STATUS_META: Record<ImprovementPlanStatus, { label: string; tone: SemanticTone }> = {
  not_started: { label: "Not Started", tone: "neutral" },
  in_progress: { label: "In Progress", tone: "info" },
  under_review: { label: "Under Review", tone: "purple" },
  completed: { label: "Completed", tone: "success" },
  needs_revision: { label: "Needs Revision", tone: "warning" }
};

export const PERFORMANCE_ROLES_WITHOUT_PERSONAL_KPIS: readonly AppRole[] = ["admin"] as const;
