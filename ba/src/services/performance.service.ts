/**
 * PerformanceService — the ONLY server entry point for employee performance.
 *
 * Every page, export, notification and snapshot obtains performance through this
 * service, which (1) authorizes scope via the permission matrix, (2) loads
 * verified source records in batched, period-bounded queries, and (3) delegates
 * all arithmetic and classification to the pure engine in
 * `config/performance-engine.ts`.
 *
 * Performance is decision support only. Nothing here changes employment status,
 * access, pay, leave or any HR record.
 */
import { getPermissionScope, requirePermission } from "@ba/authorization";
import {
  addDays,
  buildWorkCalendar,
  computeOverallPerformance,
  deriveKpiOpportunities,
  deriveRecognitions,
  displayPercent,
  eachDate,
  evaluateMetric,
  getKpiMetric,
  IMPROVEMENT_PLAN_STATUSES,
  isIsoDate,
  kpiMetricsForRole,
  PERFORMANCE_LEVEL_ORDER,
  previousReportingPeriod,
  resolveReportingPeriod,
  resolveTarget,
  sortOpportunities,
  toTrafficLight,
  type ImprovementOpportunity,
  type ImprovementPlanStatus,
  type KpiMetricDefinition,
  type KpiPerformanceLevel,
  type KpiThresholdsConfig,
  type MetricEvaluation,
  type MetricSourceKey,
  type OverallPerformance,
  type Recognition,
  type ReportingPeriod,
  type ReportingPeriodType,
  type TargetPeriod,
  type TargetVersion,
  type TrafficLight,
  type TrendDirection,
  type WorkCalendar
} from "@ba/config";
import type { AppRole } from "@ba/types";
import { AppError, cachedRefValue, generateSafeCsv, invalidateRefCache, toIstDateString } from "@ba/utils";
import {
  addImprovementActionSchema,
  createImprovementPlanSchema,
  createPerformanceFeedbackSchema,
  performancePeriodQuerySchema,
  reportPerformanceBlockerSchema,
  respondPerformanceFeedbackSchema,
  reviewPerformanceBlockerSchema,
  setKpiTargetSchema,
  updateImprovementPlanSchema,
  updateKpiConfigSchema
} from "@ba/validation";
import { AuditService } from "./audit.service";
import { assertValidUuid, type ServiceContext, unwrapSupabaseError } from "./base";
import { KPIService } from "./kpi.service";
import { NotificationService } from "./notification.service";
import { loadPendingWork, loadSourceValues, type PendingWork, type SourceValue } from "./performance-sources";
import { WorkItemService } from "./work-item.service";

type Row = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Public result types
// ---------------------------------------------------------------------------

export interface PerformanceEmployee {
  id: string;
  fullName: string;
  employeeCode: string | null;
  role: AppRole;
  designation: string | null;
  teamId: string | null;
  teamName: string | null;
  reportingManagerId: string | null;
  reportingManagerName: string | null;
  joiningDate: string | null;
  exitDate: string | null;
}

export interface KpiResult {
  code: string;
  name: string;
  description: string;
  unit: KpiMetricDefinition["unit"];
  direction: KpiMetricDefinition["direction"];
  category: KpiMetricDefinition["category"];
  weight: number;
  evaluation: MetricEvaluation;
  previous: { score: number | null; level: KpiPerformanceLevel } | null;
  targetScope: TargetVersion["scope"] | null;
  targetProvisional: boolean;
  targetChangedMidPeriod: boolean;
  recommendation: string;
  action: { label: string; href: string } | null;
}

export interface EmployeePerformance {
  employee: PerformanceEmployee;
  period: ReportingPeriod;
  previousPeriod: ReportingPeriod;
  isActivePeriod: boolean;
  calendar: {
    standardWorkingDays: number;
    eligibleWorkingDays: number;
    elapsedEligibleDays: number;
    remainingEligibleDays: number;
    adjustments: string[];
  };
  kpis: KpiResult[];
  overall: OverallPerformance;
  previousOverall: { score: number | null; level: KpiPerformanceLevel } | null;
  trend: { direction: TrendDirection; deltaPp: number | null };
  opportunities: ImprovementOpportunity[];
  recognitions: Recognition[];
  pendingWork: PendingWork | null;
  hasPersonalKpis: boolean;
  calculatedAt: string;
}

export interface TeamPerformanceRow {
  employee: PerformanceEmployee;
  overall: OverallPerformance;
  traffic: TrafficLight;
  previousScore: number | null;
  trend: { direction: TrendDirection; deltaPp: number | null };
  kpiCount: number;
  evaluatedKpiCount: number;
  attentionKpis: Array<{ code: string; name: string; level: KpiPerformanceLevel; label: string }>;
  openPlanCount: number;
  nextReviewDate: string | null;
}

export interface TeamPerformanceSummary {
  scope: "team" | "organization";
  period: ReportingPeriod;
  isActivePeriod: boolean;
  rows: TeamPerformanceRow[];
  totalInScope: number;
  distribution: Record<KpiPerformanceLevel, number>;
  trafficCounts: Record<TrafficLight, number>;
  averageScore: number | null;
  evaluatedEmployees: number;
  byTeam: Array<{ teamId: string | null; teamName: string; employees: number; evaluated: number; averageScore: number | null; level: KpiPerformanceLevel }>;
  byRole: Array<{ role: AppRole; employees: number; evaluated: number; averageScore: number | null; level: KpiPerformanceLevel }>;
  supportQueue: TeamPerformanceRow[];
  pendingReviews: Array<{ planId: string; employeeId: string; employeeName: string; improvementArea: string; reviewDate: string; status: ImprovementPlanStatus; overdue: boolean }>;
  calculatedAt: string;
}

export interface TeamPerformanceFilters {
  role?: AppRole;
  teamId?: string;
  managerId?: string;
  level?: KpiPerformanceLevel;
  traffic?: TrafficLight;
  trend?: TrendDirection;
  completeness?: "complete" | "partial" | "none";
  q?: string;
}

// ---------------------------------------------------------------------------
// Reference data (non-personal, safe for the shared reference cache)
// ---------------------------------------------------------------------------

interface KpiDefinitionRow {
  code: string;
  weight: number | null;
  default_target: number | null;
  period: TargetPeriod;
  is_active: boolean;
  is_configurable_pending_approval: boolean;
}

async function loadKpiDefinitionRows(ctx: ServiceContext): Promise<Map<string, KpiDefinitionRow>> {
  const rows = await cachedRefValue("ref:kpi_definitions", 60_000, async () => {
    const res = await ctx.db
      .from("kpi_definitions")
      .select("code, weight, default_target, period, is_active, is_configurable_pending_approval");
    return ((res.data ?? []) as Row[]).map((r) => ({
      code: String(r.code),
      weight: r.weight == null ? null : Number(r.weight),
      default_target: r.default_target == null ? null : Number(r.default_target),
      period: (String(r.period ?? "monthly") as TargetPeriod),
      is_active: r.is_active !== false,
      is_configurable_pending_approval: Boolean(r.is_configurable_pending_approval)
    }));
  });
  return new Map(rows.map((r) => [r.code, r]));
}

async function loadCalendarReference(ctx: ServiceContext, from: string, to: string) {
  return cachedRefValue(`ref:perfcal:${from}:${to}`, 60_000, async () => {
    const [holRes, calRes, schedRes] = await Promise.all([
      ctx.db.from("company_holidays").select("holiday_date, is_mandatory").gte("holiday_date", from).lte("holiday_date", to),
      ctx.db.from("working_calendars").select("calendar_date, is_working_day").gte("calendar_date", from).lte("calendar_date", to),
      ctx.db.from("work_schedules").select("user_id, team_id, is_default, weekly_off_days, is_active")
    ]);
    const holidays = ((holRes.data ?? []) as Row[])
      .filter((h) => h.is_mandatory !== false)
      .map((h) => String(h.holiday_date));
    const overrides = ((calRes.data ?? []) as Row[]).map((c) => ({ date: String(c.calendar_date), isWorking: Boolean(c.is_working_day) }));
    const schedules = ((schedRes.data ?? []) as Row[])
      .filter((s) => s.is_active !== false)
      .map((s) => ({
        userId: (s.user_id as string | null) ?? null,
        teamId: (s.team_id as string | null) ?? null,
        isDefault: Boolean(s.is_default),
        weeklyOff: Array.isArray(s.weekly_off_days) ? (s.weekly_off_days as unknown[]).map(Number) : [0, 6]
      }));
    return { holidays, overrides, schedules };
  });
}

function weeklyOffFor(
  emp: PerformanceEmployee,
  schedules: Array<{ userId: string | null; teamId: string | null; isDefault: boolean; weeklyOff: number[] }>
): number[] {
  return (
    schedules.find((s) => s.userId === emp.id)?.weeklyOff ??
    (emp.teamId ? schedules.find((s) => s.teamId === emp.teamId && !s.userId)?.weeklyOff : undefined) ??
    schedules.find((s) => s.isDefault)?.weeklyOff ?? [0, 6]
  );
}

// ---------------------------------------------------------------------------
// Scope resolution
// ---------------------------------------------------------------------------

const PROFILE_COLUMNS =
  "id, full_name, employee_code, role, designation, team_id, reporting_manager_id, joining_date, exit_date, employment_status";

function toEmployee(r: Row, teamNames: Map<string, string>, names: Map<string, string>): PerformanceEmployee {
  const teamId = (r.team_id as string | null) ?? null;
  const mgr = (r.reporting_manager_id as string | null) ?? null;
  return {
    id: String(r.id),
    fullName: String(r.full_name ?? "Employee"),
    employeeCode: (r.employee_code as string | null) ?? null,
    role: r.role as AppRole,
    designation: (r.designation as string | null) ?? null,
    teamId,
    teamName: teamId ? (teamNames.get(teamId) ?? null) : null,
    reportingManagerId: mgr,
    reportingManagerName: mgr ? (names.get(mgr) ?? null) : null,
    joiningDate: isIsoDate(r.joining_date) ? (r.joining_date as string) : null,
    exitDate: isIsoDate(r.exit_date) ? (r.exit_date as string) : null
  };
}

interface Directory {
  employees: PerformanceEmployee[];
  byId: Map<string, PerformanceEmployee>;
  reportsByManager: Map<string, string[]>;
}

/** Loads active employees visible to the actor plus the reporting graph. */
async function loadDirectory(ctx: ServiceContext): Promise<Directory> {
  const [profRes, teamRes] = await Promise.all([
    ctx.db.from("profiles").select(PROFILE_COLUMNS).in("employment_status", ["active", "on_notice"]).limit(2000),
    ctx.db.from("teams").select("id, name, manager_id")
  ]);
  if (profRes.error) throw new AppError("DATABASE_ERROR", "Unable to load employees.", 500, profRes.error.message);
  const teamRows = (teamRes.data ?? []) as Row[];
  const teamNames = new Map(teamRows.map((t) => [String(t.id), String(t.name)]));
  const rows = (profRes.data ?? []) as Row[];
  const names = new Map(rows.map((r) => [String(r.id), String(r.full_name ?? "")]));
  const employees = rows.map((r) => toEmployee(r, teamNames, names));
  const byId = new Map(employees.map((e) => [e.id, e]));

  // Reporting hierarchy (direct + indirect, depth ≤ 8) plus teams a manager leads.
  const direct = new Map<string, string[]>();
  for (const e of employees) {
    if (!e.reportingManagerId) continue;
    if (!direct.has(e.reportingManagerId)) direct.set(e.reportingManagerId, []);
    direct.get(e.reportingManagerId)!.push(e.id);
  }
  const reportsByManager = new Map<string, string[]>();
  const teamManagers = new Map<string, string>();
  for (const t of teamRows) if (t.manager_id) teamManagers.set(String(t.id), String(t.manager_id));
  for (const e of employees) {
    const out = new Set<string>();
    const queue = [...(direct.get(e.id) ?? [])];
    let guard = 0;
    while (queue.length && guard++ < 5000) {
      const next = queue.shift()!;
      if (out.has(next) || next === e.id) continue;
      out.add(next);
      queue.push(...(direct.get(next) ?? []));
    }
    for (const [teamId, mgrId] of teamManagers) {
      if (mgrId !== e.id) continue;
      for (const m of employees) if (m.teamId === teamId && m.id !== e.id) out.add(m.id);
    }
    if (out.size > 0) reportsByManager.set(e.id, [...out]);
  }
  return { employees, byId, reportsByManager };
}

function teamScopeIds(ctx: ServiceContext, dir: Directory): Set<string> {
  const ids = new Set(dir.reportsByManager.get(ctx.actor.userId) ?? []);
  if (ctx.actor.teamId) {
    for (const e of dir.employees) if (e.teamId === ctx.actor.teamId && e.id !== ctx.actor.userId) ids.add(e.id);
  }
  return ids;
}

/** Throws unless the actor may see `employeeId`'s performance. */
function assertCanView(ctx: ServiceContext, dir: Directory, employeeId: string) {
  if (employeeId === ctx.actor.userId) {
    requirePermission(ctx.actor, "kpi:read");
    return;
  }
  const scope = requirePermission(ctx.actor, "kpi:read");
  if (scope === "all") return;
  if (scope === "team" && teamScopeIds(ctx, dir).has(employeeId)) return;
  throw new AppError("FORBIDDEN", "You are not authorized to view this employee's performance.", 403);
}

function assertCanCoach(ctx: ServiceContext, dir: Directory, employeeId: string) {
  if (employeeId === ctx.actor.userId) {
    throw new AppError("FORBIDDEN", "Coaching records are created by your manager. You can add your own feedback on a plan.", 403);
  }
  const scope = requirePermission(ctx.actor, "performance:coach");
  if (scope === "all") return;
  if (scope === "team" && teamScopeIds(ctx, dir).has(employeeId)) return;
  throw new AppError("FORBIDDEN", "You can only coach employees who report to you.", 403);
}

// ---------------------------------------------------------------------------
// Core computation (no permission checks: callers authorize first)
// ---------------------------------------------------------------------------

interface ComputeContext {
  dir: Directory;
  definitions: Map<string, KpiDefinitionRow>;
  thresholds: KpiThresholdsConfig;
  today: string;
}

interface ComputedEmployee {
  employee: PerformanceEmployee;
  calendar: WorkCalendar;
  kpis: KpiResult[];
  overall: OverallPerformance;
  previousOverall: { score: number | null; level: KpiPerformanceLevel } | null;
}

function activeMetricsFor(role: AppRole, definitions: Map<string, KpiDefinitionRow>) {
  return kpiMetricsForRole(role)
    .map((m) => {
      const row = definitions.get(m.code);
      return {
        metric: m,
        weight: row?.weight ?? m.defaultWeight,
        defaultTarget: row ? row.default_target : m.defaultTarget,
        defaultPeriod: (row?.period ?? m.defaultTargetPeriod) as TargetPeriod,
        provisional: row ? row.is_configurable_pending_approval : m.provisional,
        active: row ? row.is_active : true
      };
    })
    .filter((m) => m.active);
}

async function loadTargetVersions(ctx: ServiceContext, employeeIds: string[], codes: string[]) {
  if (codes.length === 0) return [] as Row[];
  const sel = "id, kpi_code, applicable_role, user_id, period, effective_from, effective_to, target_value";
  const [roleRes, ...empRes] = await Promise.all([
    ctx.db.from("targets").select(sel).in("kpi_code", codes).is("user_id", null),
    ...chunkIds(employeeIds).map((c) => ctx.db.from("targets").select(sel).in("kpi_code", codes).in("user_id", c))
  ]);
  return [...((roleRes.data ?? []) as Row[]), ...empRes.flatMap((r) => (r.data ?? []) as Row[])];
}

function chunkIds(ids: string[], size = 150): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

async function loadApprovedLeave(ctx: ServiceContext, employeeIds: string[], from: string, to: string) {
  const out = new Map<string, Array<{ date: string; fraction: number }>>();
  if (employeeIds.length === 0) return out;
  const results = await Promise.all(
    chunkIds(employeeIds).map((c) =>
      ctx.db
        .from("leave_requests")
        .select("user_id, start_date, end_date, is_half_day, status")
        .in("user_id", c)
        .eq("status", "approved")
        .lte("start_date", to)
        .gte("end_date", from)
    )
  );
  for (const res of results) {
    for (const r of (res.data ?? []) as Row[]) {
      const uid = String(r.user_id);
      const list = out.get(uid) ?? [];
      const start = String(r.start_date) < from ? from : String(r.start_date);
      const end = String(r.end_date) > to ? to : String(r.end_date);
      for (const d of eachDate(start, end)) list.push({ date: d, fraction: r.is_half_day ? 0.5 : 1 });
      out.set(uid, list);
    }
  }
  return out;
}

function toVersions(
  rows: Row[],
  emp: PerformanceEmployee,
  code: string,
  fallback: { value: number | null; period: TargetPeriod; provisional: boolean }
): TargetVersion[] {
  const versions: TargetVersion[] = [];
  for (const r of rows) {
    if (String(r.kpi_code) !== code) continue;
    const isEmployee = r.user_id != null;
    if (isEmployee && String(r.user_id) !== emp.id) continue;
    if (!isEmployee && String(r.applicable_role) !== emp.role) continue;
    versions.push({
      id: String(r.id),
      value: Number(r.target_value),
      period: (String(r.period) as TargetPeriod) ?? "monthly",
      effectiveFrom: String(r.effective_from),
      effectiveTo: r.effective_to ? String(r.effective_to) : null,
      scope: isEmployee ? "employee" : "role"
    });
  }
  if (fallback.value != null) {
    versions.push({
      value: fallback.value,
      period: fallback.period,
      effectiveFrom: "1970-01-01",
      effectiveTo: null,
      scope: "default",
      provisional: fallback.provisional
    });
  }
  return versions;
}

async function computeForEmployees(
  ctx: ServiceContext,
  cc: ComputeContext,
  employees: PerformanceEmployee[],
  period: ReportingPeriod
): Promise<ComputedEmployee[]> {
  if (employees.length === 0) return [];
  const prev = previousReportingPeriod(period);
  const ids = employees.map((e) => e.id);

  // Team metrics need report calendars as well.
  const reportIds = new Set<string>();
  for (const e of employees) for (const r of cc.dir.reportsByManager.get(e.id) ?? []) reportIds.add(r);
  const calendarIds = [...new Set([...ids, ...reportIds])];

  const allCodes = new Set<string>();
  const needed = new Set<MetricSourceKey>();
  for (const e of employees) {
    for (const m of activeMetricsFor(e.role, cc.definitions)) {
      allCodes.add(m.metric.code);
      needed.add(m.metric.source);
    }
  }

  const [calRef, leave, targetRows] = await Promise.all([
    loadCalendarReference(ctx, prev.start, period.end),
    loadApprovedLeave(ctx, calendarIds, prev.start, period.end),
    loadTargetVersions(ctx, ids, [...allCodes])
  ]);

  const makeCalendars = (p: ReportingPeriod) => {
    const map = new Map<string, WorkCalendar>();
    for (const id of calendarIds) {
      const emp = cc.dir.byId.get(id);
      if (!emp) continue;
      map.set(
        id,
        buildWorkCalendar({
          periodStart: p.start,
          periodEnd: p.end,
          today: cc.today,
          weeklyOffDays: weeklyOffFor(emp, calRef.schedules),
          holidays: calRef.holidays,
          calendarOverrides: calRef.overrides,
          approvedLeave: leave.get(id) ?? [],
          joiningDate: emp.joiningDate,
          exitDate: emp.exitDate
        })
      );
    }
    return map;
  };
  const curCalendars = makeCalendars(period);
  const prevCalendars = makeCalendars(prev);

  const sourceInput = (p: ReportingPeriod, cals: Map<string, WorkCalendar>) => ({
    employeeIds: ids,
    from: p.start,
    to: p.end,
    today: cc.today,
    needed,
    calendarFor: (id: string) => cals.get(id),
    reportsByManager: cc.dir.reportsByManager,
    includesToday: p.start <= cc.today && cc.today <= p.end,
    roleOf: (id: string) => cc.dir.byId.get(id)?.role
  });
  const [curValues, prevValues] = await Promise.all([
    loadSourceValues(ctx, sourceInput(period, curCalendars)),
    loadSourceValues(ctx, sourceInput(prev, prevCalendars))
  ]);

  const evaluate = (
    emp: PerformanceEmployee,
    m: ReturnType<typeof activeMetricsFor>[number],
    cal: WorkCalendar,
    p: ReportingPeriod,
    value: SourceValue | undefined,
    previousScore: number | null
  ) => {
    const versions = toVersions(targetRows, emp, m.metric.code, {
      value: m.defaultTarget,
      period: m.defaultPeriod,
      provisional: m.provisional
    });
    const reference = cal.isCompleted || cc.today > p.end ? p.end : cc.today < p.start ? p.start : cc.today;
    const target = resolveTarget(versions, cal, { aggregation: m.metric.aggregation, referenceDate: reference });
    const evaluation = evaluateMetric({
      direction: m.metric.direction,
      aggregation: m.metric.aggregation,
      pacing: m.metric.pacing,
      unit: m.metric.unit,
      actual: value?.value ?? null,
      sampleSize: value?.sample ?? null,
      minSample: m.metric.minSample,
      target,
      calendar: cal,
      thresholds: cc.thresholds,
      previousScore
    });
    return { evaluation, target };
  };

  const out: ComputedEmployee[] = [];
  for (const emp of employees) {
    const cal = curCalendars.get(emp.id)!;
    const prevCal = prevCalendars.get(emp.id)!;
    const metrics = activeMetricsFor(emp.role, cc.definitions);
    const prevResults = metrics.map((m) => evaluate(emp, m, prevCal, prev, prevValues.get(emp.id)?.get(m.metric.source), null));
    const kpis: KpiResult[] = metrics.map((m, i) => {
      const p = prevResults[i]!.evaluation;
      const prevScore = p.status === "evaluated" ? p.score : null;
      const { evaluation, target } = evaluate(emp, m, cal, period, curValues.get(emp.id)?.get(m.metric.source), prevScore);
      return {
        code: m.metric.code,
        name: m.metric.name,
        description: m.metric.description,
        unit: m.metric.unit,
        direction: m.metric.direction,
        category: m.metric.category,
        weight: m.weight,
        evaluation,
        previous: p.status === "evaluated" ? { score: p.score, level: p.level } : null,
        targetScope: target.referenceVersion?.scope ?? null,
        targetProvisional: target.provisional,
        targetChangedMidPeriod: target.changedMidPeriod,
        recommendation: m.metric.recommendation,
        action: m.metric.action
      };
    });
    const isActive = !cal.isCompleted && period.start <= cc.today;
    const overall = computeOverallPerformance(
      kpis.map((k) => ({ code: k.name, weight: k.weight, evaluation: k.evaluation })),
      cc.thresholds,
      { activePeriod: isActive }
    );
    const prevOverall = computeOverallPerformance(
      metrics.map((m, i) => ({ code: m.metric.name, weight: m.weight, evaluation: prevResults[i]!.evaluation })),
      cc.thresholds
    );
    out.push({
      employee: emp,
      calendar: cal,
      kpis,
      overall,
      previousOverall: prevOverall.score != null ? { score: prevOverall.score, level: prevOverall.level } : null
    });
  }
  return out;
}

function trendOf(current: number | null, previous: number | null): { direction: TrendDirection; deltaPp: number | null } {
  if (current == null || previous == null) return { direction: "insufficient", deltaPp: null };
  const delta = current - previous;
  return {
    direction: Math.abs(delta) < 5 ? "stable" : delta > 0 ? "improving" : "declining",
    deltaPp: Math.round(delta * 10) / 10
  };
}

function emptyDistribution(): Record<KpiPerformanceLevel, number> {
  return {
    exceptional: 0,
    target_achieved: 0,
    on_track: 0,
    needs_improvement: 0,
    below_target: 0,
    critical: 0,
    not_configured: 0,
    insufficient_data: 0,
    not_evaluated: 0
  };
}

function resolvePeriodFromQuery(raw: unknown, today: string): ReportingPeriod {
  const parsed = performancePeriodQuerySchema.safeParse(raw ?? {});
  const q = parsed.success ? parsed.data : { periodType: "month" as const, anchor: undefined, customEnd: undefined };
  const type = q.periodType as ReportingPeriodType;
  return resolveReportingPeriod(type, q.anchor ?? today, q.customEnd);
}

async function computeContext(ctx: ServiceContext, dir?: Directory): Promise<ComputeContext> {
  const [directory, definitions, thresholds] = await Promise.all([
    dir ? Promise.resolve(dir) : loadDirectory(ctx),
    loadKpiDefinitionRows(ctx),
    KPIService.getKpiThresholds(ctx)
  ]);
  return { dir: directory, definitions, thresholds, today: toIstDateString() };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export class PerformanceService {
  /** Personal or authorized single-employee performance with improvement guidance. */
  static async getEmployeePerformance(
    ctx: ServiceContext,
    opts: { employeeId?: string; period?: unknown; includePendingWork?: boolean } = {}
  ): Promise<EmployeePerformance> {
    const employeeId = opts.employeeId ? assertValidUuid(opts.employeeId, "employee") : ctx.actor.userId;
    const cc = await computeContext(ctx);
    assertCanView(ctx, cc.dir, employeeId);
    let employee = cc.dir.byId.get(employeeId);
    if (!employee && employeeId === ctx.actor.userId) {
      employee = {
        id: ctx.actor.userId,
        fullName: ctx.actor.fullName,
        employeeCode: ctx.actor.employeeCode ?? null,
        role: ctx.actor.role,
        designation: null,
        teamId: ctx.actor.teamId,
        teamName: null,
        reportingManagerId: ctx.actor.reportingManagerId,
        reportingManagerName: null,
        joiningDate: null,
        exitDate: null
      };
      cc.dir.byId.set(employee.id, employee);
    }
    if (!employee) throw new AppError("NOT_FOUND", "Employee not found or inactive.", 404);

    const period = resolvePeriodFromQuery(opts.period, cc.today);
    const [computed] = await computeForEmployees(ctx, cc, [employee], period);
    const c = computed!;
    const isActive = !c.calendar.isCompleted && period.start <= cc.today;

    let pendingWork: PendingWork | null = null;
    if (opts.includePendingWork !== false && isActive) {
      pendingWork = await loadPendingWork(ctx, employee.id, {
        today: cc.today,
        calendar: c.calendar,
        reportIds: cc.dir.reportsByManager.get(employee.id) ?? [],
        periodStart: period.start
      }).catch(() => null);
    }

    const opportunities = deriveKpiOpportunities(
      c.kpis
        // Only weighted KPIs drive priorities; tracked (weight 0) metrics stay informational.
        .filter((k) => k.weight > 0)
        .map((k) => ({ code: k.code, name: k.name, weight: k.weight, unit: k.unit, evaluation: k.evaluation, recommendation: k.recommendation, action: k.action }))
    );
    if (pendingWork) {
      for (const item of pendingWorkOpportunities(pendingWork, employee.role)) {
        // One entry per KPI: fold concrete pending work into the matching KPI gap instead of duplicating it.
        const gap = item.kpiCode ? opportunities.find((o) => o.kpiCode === item.kpiCode) : undefined;
        if (gap) gap.evidence = [gap.evidence, item.title].filter(Boolean).join(" · ");
        else opportunities.push(item);
      }
    }
    const recognitions = deriveRecognitions(
      c.kpis.filter((k) => k.weight > 0).map((k) => ({ code: k.code, name: k.name, evaluation: k.evaluation, completed: !isActive })),
      c.overall,
      c.previousOverall?.score ?? null
    );

    return {
      employee: c.employee,
      period,
      previousPeriod: previousReportingPeriod(period),
      isActivePeriod: isActive,
      calendar: {
        standardWorkingDays: c.calendar.standardWorkingDays,
        eligibleWorkingDays: c.calendar.eligibleWorkingDays,
        elapsedEligibleDays: c.calendar.elapsedEligibleDays,
        remainingEligibleDays: c.calendar.remainingEligibleDays,
        adjustments: c.calendar.adjustments
      },
      kpis: c.kpis,
      overall: c.overall,
      previousOverall: c.previousOverall,
      trend: trendOf(c.overall.score, c.previousOverall?.score ?? null),
      opportunities: sortOpportunities(opportunities).slice(0, 8),
      recognitions,
      pendingWork,
      hasPersonalKpis: c.kpis.length > 0,
      calculatedAt: new Date().toISOString()
    };
  }

  /** Team (Manager) or organization (Admin / Ops / HR) performance with distribution and support queue. */
  static async getTeamPerformance(
    ctx: ServiceContext,
    opts: { period?: unknown; filters?: TeamPerformanceFilters } = {}
  ): Promise<TeamPerformanceSummary> {
    const scope = requirePermission(ctx.actor, "kpi:read");
    if (scope !== "all" && scope !== "team") {
      throw new AppError("FORBIDDEN", "Team performance is available to managers and administrators only.", 403);
    }
    const cc = await computeContext(ctx);
    const period = resolvePeriodFromQuery(opts.period, cc.today);
    const inScope =
      scope === "all"
        ? cc.dir.employees.filter((e) => e.id !== ctx.actor.userId || ctx.actor.role !== "admin")
        : cc.dir.employees.filter((e) => teamScopeIds(ctx, cc.dir).has(e.id));
    const withKpis = inScope.filter((e) => kpiMetricsForRole(e.role).length > 0);

    const computed = await computeForEmployees(ctx, cc, withKpis, period);
    const isActive = period.start <= cc.today && cc.today <= period.end;

    // Open improvement plans in scope (one query).
    const planRes =
      withKpis.length > 0
        ? await ctx.db
            .from("improvement_plans")
            .select("id, employee_id, improvement_area, review_date, status")
            .in("employee_id", withKpis.map((e) => e.id).slice(0, 500))
            .not("status", "in", "(completed)")
        : { data: [] as Row[] };
    const plans = ((planRes.data ?? []) as Row[]).map((p) => ({
      planId: String(p.id),
      employeeId: String(p.employee_id),
      improvementArea: String(p.improvement_area),
      reviewDate: String(p.review_date),
      status: String(p.status) as ImprovementPlanStatus
    }));

    let rows: TeamPerformanceRow[] = computed.map((c) => {
      const empPlans = plans.filter((p) => p.employeeId === c.employee.id);
      const reviews = empPlans.map((p) => p.reviewDate).sort();
      return {
        employee: c.employee,
        overall: c.overall,
        traffic: c.overall.traffic,
        previousScore: c.previousOverall?.score ?? null,
        trend: trendOf(c.overall.score, c.previousOverall?.score ?? null),
        kpiCount: c.kpis.filter((k) => k.weight > 0).length,
        evaluatedKpiCount: c.kpis.filter((k) => k.weight > 0 && k.evaluation.status === "evaluated").length,
        attentionKpis: c.kpis
          .filter((k) => k.weight > 0 && k.evaluation.status === "evaluated" && ["needs_improvement", "below_target", "critical"].includes(k.evaluation.level))
          .sort((a, b) => (a.evaluation.score ?? 0) - (b.evaluation.score ?? 0))
          .map((k) => ({ code: k.code, name: k.name, level: k.evaluation.level, label: k.evaluation.label })),
        openPlanCount: empPlans.length,
        nextReviewDate: reviews[0] ?? null
      };
    });

    const totalInScope = rows.length;
    const distribution = emptyDistribution();
    const trafficCounts: Record<TrafficLight, number> = { green: 0, yellow: 0, red: 0, gray: 0 };
    for (const r of rows) {
      distribution[r.overall.level] += 1;
      trafficCounts[r.traffic] += 1;
    }
    const scored = rows.filter((r) => r.overall.score != null);
    const avg = (list: TeamPerformanceRow[]) => {
      const s = list.filter((r) => r.overall.score != null);
      return s.length ? s.reduce((t, r) => t + r.overall.score!, 0) / s.length : null;
    };
    const levelOf = (score: number | null): KpiPerformanceLevel =>
      score == null ? "insufficient_data" : computeOverallPerformance([{ code: "avg", weight: 1, evaluation: { status: "evaluated", score, level: "on_track" } }], cc.thresholds).level;

    const teamGroups = new Map<string, TeamPerformanceRow[]>();
    const roleGroups = new Map<AppRole, TeamPerformanceRow[]>();
    for (const r of rows) {
      const k = r.employee.teamId ?? "__none__";
      if (!teamGroups.has(k)) teamGroups.set(k, []);
      teamGroups.get(k)!.push(r);
      if (!roleGroups.has(r.employee.role)) roleGroups.set(r.employee.role, []);
      roleGroups.get(r.employee.role)!.push(r);
    }

    const f = opts.filters ?? {};
    const q = f.q?.trim().toLowerCase();
    rows = rows.filter((r) => {
      if (f.role && r.employee.role !== f.role) return false;
      if (f.teamId && r.employee.teamId !== f.teamId) return false;
      if (f.managerId && r.employee.reportingManagerId !== f.managerId) return false;
      if (f.level && r.overall.level !== f.level) return false;
      if (f.traffic && r.traffic !== f.traffic) return false;
      if (f.trend && r.trend.direction !== f.trend) return false;
      if (f.completeness === "complete" && r.overall.completeness < 1) return false;
      if (f.completeness === "partial" && (r.overall.completeness >= 1 || r.overall.completeness === 0)) return false;
      if (f.completeness === "none" && r.overall.completeness > 0) return false;
      if (q && !`${r.employee.fullName} ${r.employee.employeeCode ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
    rows.sort((a, b) => (a.overall.score ?? Number.POSITIVE_INFINITY) - (b.overall.score ?? Number.POSITIVE_INFINITY));

    // Support queue: meaningful, not every fluctuation — red now, or yellow and declining, with ≥3 elapsed days.
    const supportQueue = computed
      .filter((c) => c.calendar.elapsedEligibleDays >= 3 || c.calendar.isCompleted)
      .map((c) => rows.find((r) => r.employee.id === c.employee.id) ?? null)
      .filter((r): r is TeamPerformanceRow => r != null)
      .filter((r) => r.traffic === "red" || (r.traffic === "yellow" && r.trend.direction === "declining"))
      .slice(0, 25);

    const names = new Map(cc.dir.employees.map((e) => [e.id, e.fullName]));
    return {
      scope: scope === "all" ? "organization" : "team",
      period,
      isActivePeriod: isActive,
      rows,
      totalInScope,
      distribution,
      trafficCounts,
      averageScore: scored.length ? scored.reduce((t, r) => t + r.overall.score!, 0) / scored.length : null,
      evaluatedEmployees: scored.length,
      byTeam: [...teamGroups.entries()].map(([k, list]) => {
        const a = avg(list);
        return {
          teamId: k === "__none__" ? null : k,
          teamName: k === "__none__" ? "No team" : (list[0]!.employee.teamName ?? "Team"),
          employees: list.length,
          evaluated: list.filter((r) => r.overall.score != null).length,
          averageScore: a,
          level: levelOf(a)
        };
      }),
      byRole: [...roleGroups.entries()].map(([role, list]) => {
        const a = avg(list);
        return { role, employees: list.length, evaluated: list.filter((r) => r.overall.score != null).length, averageScore: a, level: levelOf(a) };
      }),
      supportQueue,
      pendingReviews: plans
        .filter((p) => p.status !== "completed")
        .map((p) => ({ ...p, employeeName: names.get(p.employeeId) ?? "Employee", overdue: p.reviewDate < cc.today }))
        .sort((a, b) => a.reviewDate.localeCompare(b.reviewDate))
        .slice(0, 20),
      calculatedAt: new Date().toISOString()
    };
  }

  /** Lightweight summary for dashboards and profile headers (no pending-work queries). */
  static async getPerformanceSnapshot(ctx: ServiceContext, employeeId?: string) {
    const perf = await PerformanceService.getEmployeePerformance(ctx, { employeeId, includePendingWork: false });
    return {
      overall: perf.overall,
      trend: perf.trend,
      period: perf.period,
      isActivePeriod: perf.isActivePeriod,
      hasPersonalKpis: perf.hasPersonalKpis,
      topKpis: perf.kpis
        .filter((k) => k.weight > 0)
        .sort((a, b) => b.weight - a.weight)
        .slice(0, 4)
        .map((k) => ({
          code: k.code,
          name: k.name,
          level: k.evaluation.level,
          label: k.evaluation.label,
          score: displayPercent(k.evaluation.score),
          progressPct: k.evaluation.progressPct,
          expectedMarkerPct: k.evaluation.expectedMarkerPct,
          tone: k.evaluation.tone
        })),
      opportunityCount: perf.opportunities.length
    };
  }

  /** History of overall + per-KPI results for consecutive past periods (bounded). */
  static async getPerformanceHistory(
    ctx: ServiceContext,
    opts: { employeeId?: string; periodType?: "week" | "month" | "quarter"; count?: number } = {}
  ) {
    const employeeId = opts.employeeId ? assertValidUuid(opts.employeeId, "employee") : ctx.actor.userId;
    const cc = await computeContext(ctx);
    assertCanView(ctx, cc.dir, employeeId);
    const employee = cc.dir.byId.get(employeeId);
    if (!employee) throw new AppError("NOT_FOUND", "Employee not found or inactive.", 404);
    const count = Math.min(12, Math.max(1, opts.count ?? 6));
    let period = resolveReportingPeriod(opts.periodType ?? "month", cc.today);
    const periods: ReportingPeriod[] = [];
    for (let i = 0; i < count; i++) {
      periods.push(period);
      period = previousReportingPeriod(period);
    }
    const results = await Promise.all(periods.map((p) => computeForEmployees(ctx, cc, [employee], p)));
    return results.map((r, i) => {
      const c = r[0]!;
      return {
        period: periods[i]!,
        overall: { score: c.overall.score, level: c.overall.level, label: c.overall.label, status: c.overall.status },
        kpis: c.kpis.map((k) => ({
          code: k.code,
          name: k.name,
          actual: k.evaluation.actual,
          target: k.evaluation.target,
          achievementPct: k.evaluation.achievementPct,
          level: k.evaluation.level,
          label: k.evaluation.label,
          changedMidPeriod: k.targetChangedMidPeriod
        }))
      };
    });
  }

  // -------------------------------------------------------------------------
  // Target management
  // -------------------------------------------------------------------------

  static async listTargetConfiguration(ctx: ServiceContext, opts: { role?: AppRole; employeeId?: string } = {}) {
    const scope = requirePermission(ctx.actor, "performance:target_manage");
    const [definitions, dir] = await Promise.all([loadKpiDefinitionRows(ctx), loadDirectory(ctx)]);
    if (opts.employeeId) {
      assertValidUuid(opts.employeeId, "employee");
      if (scope === "team" && !teamScopeIds(ctx, dir).has(opts.employeeId)) {
        throw new AppError("FORBIDDEN", "You can only manage targets for employees who report to you.", 403);
      }
    }
    const employee = opts.employeeId ? dir.byId.get(opts.employeeId) : undefined;
    const role = employee?.role ?? opts.role;
    const metrics = role ? kpiMetricsForRole(role) : [];
    const codes = metrics.map((m) => m.code);
    const rows = codes.length
      ? (((await ctx.db
          .from("targets")
          .select("id, kpi_code, applicable_role, user_id, period, effective_from, effective_to, target_value, reason, created_at")
          .in("kpi_code", codes)
          .order("effective_from", { ascending: false })).data ?? []) as Row[])
      : [];
    const relevant = rows.filter((r) =>
      r.user_id ? employee && String(r.user_id) === employee.id : role && String(r.applicable_role) === role
    );
    return {
      role: role ?? null,
      employee: employee ?? null,
      canEditRoleTargets: scope === "all",
      metrics: metrics.map((m) => {
        const def = definitions.get(m.code);
        return {
          code: m.code,
          name: m.name,
          unit: m.unit,
          direction: m.direction,
          weight: def?.weight ?? m.defaultWeight,
          defaultTarget: def ? def.default_target : m.defaultTarget,
          defaultPeriod: def?.period ?? m.defaultTargetPeriod,
          provisional: def ? def.is_configurable_pending_approval : m.provisional,
          active: def ? def.is_active : true,
          versions: relevant
            .filter((r) => String(r.kpi_code) === m.code)
            .map((r) => ({
              id: String(r.id),
              scope: r.user_id ? ("employee" as const) : ("role" as const),
              value: Number(r.target_value),
              period: String(r.period),
              effectiveFrom: String(r.effective_from),
              effectiveTo: r.effective_to ? String(r.effective_to) : null,
              reason: (r.reason as string | null) ?? null
            }))
        };
      })
    };
  }

  /**
   * Adds a new effective-dated target version. The previous open version is
   * closed the day before (never overwritten), so completed periods keep their
   * historical targets. Back-dating into a completed period requires Admin and
   * an explicit, reasoned correction.
   */
  static async setTarget(ctx: ServiceContext, raw: unknown) {
    const scope = requirePermission(ctx.actor, "performance:target_manage");
    const parsed = setKpiTargetSchema.safeParse(raw);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid target.", 400);
    const input = parsed.data;
    const metric = getKpiMetric(input.kpiCode);
    if (!metric) throw new AppError("VALIDATION_ERROR", "Unknown KPI.", 400);
    if (metric.unit === "percent" && input.value > 100 && metric.direction === "higher_is_better") {
      throw new AppError("VALIDATION_ERROR", "A percentage target cannot exceed 100%.", 400);
    }

    const dir = await loadDirectory(ctx);
    let role: AppRole | null = null;
    if (input.scope === "role") {
      if (scope !== "all") throw new AppError("FORBIDDEN", "Only Admin can change role-wide targets.", 403);
      role = input.role!;
    } else {
      const emp = dir.byId.get(input.userId!);
      if (!emp) throw new AppError("NOT_FOUND", "Employee not found or inactive.", 404);
      if (scope === "team" && !teamScopeIds(ctx, dir).has(emp.id)) {
        throw new AppError("FORBIDDEN", "You can only set targets for employees who report to you.", 403);
      }
      role = emp.role;
    }
    if (!metric.roles.includes(role)) {
      throw new AppError("VALIDATION_ERROR", `${metric.name} does not apply to this role.`, 400);
    }

    const today = toIstDateString();
    const currentMonthStart = `${today.slice(0, 7)}-01`;
    if (input.effectiveFrom < currentMonthStart) {
      if (!(input.isCorrection && ctx.actor.role === "admin")) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Targets cannot be changed for completed periods. An Admin can record an authorized correction with a reason.",
          400
        );
      }
    }

    let existingQuery = ctx.db
      .from("targets")
      .select("id, effective_from, effective_to, target_value, period")
      .eq("kpi_code", input.kpiCode);
    existingQuery = input.scope === "employee" ? existingQuery.eq("user_id", input.userId!) : existingQuery.is("user_id", null).eq("applicable_role", role);
    const existing = ((await existingQuery).data ?? []) as Row[];
    const covering = existing.find(
      (r) => String(r.effective_from) <= input.effectiveFrom && (r.effective_to == null || String(r.effective_to) >= input.effectiveFrom)
    );

    let saved: Row;
    if (covering && String(covering.effective_from) === input.effectiveFrom) {
      const res = await ctx.db
        .from("targets")
        .update({ target_value: input.value, period: input.period, reason: input.reason, updated_by: ctx.actor.userId })
        .eq("id", String(covering.id))
        .select("*")
        .single();
      saved = unwrapSupabaseError(res, "Unable to update target") as Row;
    } else {
      const res = await ctx.db
        .from("targets")
        .insert({
          kpi_code: input.kpiCode,
          applicable_role: input.scope === "role" ? role : null,
          user_id: input.scope === "employee" ? input.userId : null,
          period: input.period,
          effective_from: input.effectiveFrom,
          effective_to: covering?.effective_to ?? null,
          target_value: input.value,
          red_threshold: 0,
          green_threshold: 0,
          reason: input.reason,
          created_by: ctx.actor.userId
        })
        .select("*")
        .single();
      saved = unwrapSupabaseError(res, "Unable to save target") as Row;
      if (covering) {
        await ctx.db
          .from("targets")
          .update({ effective_to: addDays(input.effectiveFrom, -1), superseded_by: String(saved.id), updated_by: ctx.actor.userId })
          .eq("id", String(covering.id));
      }
    }

    await AuditService.record(ctx, {
      action: input.isCorrection ? "kpi.target_corrected" : covering ? "kpi.target_modified" : "kpi.target_created",
      entityType: "target",
      entityId: String(saved.id),
      reason: input.reason,
      beforeData: covering ? { target_value: covering.target_value, period: covering.period, effective_from: covering.effective_from } : undefined,
      afterData: { kpi_code: input.kpiCode, scope: input.scope, user_id: input.userId ?? null, role, value: input.value, period: input.period, effective_from: input.effectiveFrom }
    });
    return saved;
  }

  /** Admin: KPI weight / active flag. */
  static async updateKpiConfig(ctx: ServiceContext, raw: unknown) {
    requirePermission(ctx.actor, "kpi:configure");
    const parsed = updateKpiConfigSchema.safeParse(raw);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid KPI configuration.", 400);
    const input = parsed.data;
    const metric = getKpiMetric(input.kpiCode);
    if (!metric) throw new AppError("VALIDATION_ERROR", "Unknown KPI.", 400);
    const before = await ctx.db.from("kpi_definitions").select("weight, is_active").eq("code", input.kpiCode).maybeSingle();
    const patch: Row = {};
    if (input.weight !== undefined) patch.weight = input.weight;
    if (input.isActive !== undefined) patch.is_active = input.isActive;
    const res = await ctx.db.from("kpi_definitions").update(patch).eq("code", input.kpiCode).select("code, weight, is_active").maybeSingle();
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to update KPI configuration.", 500, res.error.message);
    invalidateRefCache("ref:kpi_definitions");
    await AuditService.record(ctx, {
      action: "kpi.config_updated",
      entityType: "kpi_definition",
      reason: input.reason,
      beforeData: (before.data as Row | null) ?? undefined,
      afterData: { code: input.kpiCode, ...patch }
    });
    return res.data;
  }

  // -------------------------------------------------------------------------
  // Improvement plans, actions, feedback, blockers
  // -------------------------------------------------------------------------

  static async listImprovementPlans(ctx: ServiceContext, employeeId?: string) {
    const id = employeeId ? assertValidUuid(employeeId, "employee") : ctx.actor.userId;
    const dir = await loadDirectory(ctx);
    assertCanView(ctx, dir, id);
    const plansRes = await ctx.db
      .from("improvement_plans")
      .select("*")
      .eq("employee_id", id)
      .order("created_at", { ascending: false })
      .limit(50);
    const plans = (plansRes.data ?? []) as Row[];
    const planIds = plans.map((p) => String(p.id));
    const actionsRes = planIds.length
      ? await ctx.db.from("improvement_actions").select("*").in("plan_id", planIds)
      : { data: [] as Row[] };
    const actions = (actionsRes.data ?? []) as Row[];
    const workIds = actions.map((a) => a.work_item_id).filter(Boolean).map(String);
    const workRes = workIds.length
      ? await ctx.db.from("work_items").select("id, list_key, completed_at, due_date, priority").in("id", workIds)
      : { data: [] as Row[] };
    const work = new Map(((workRes.data ?? []) as Row[]).map((w) => [String(w.id), w]));
    const today = toIstDateString();
    return plans.map((p) => {
      const planActions = actions
        .filter((a) => String(a.plan_id) === String(p.id))
        .map((a) => {
          const w = a.work_item_id ? work.get(String(a.work_item_id)) : undefined;
          const done = Boolean(w?.completed_at) || w?.list_key === "done";
          const due = (a.due_date as string | null) ?? (w?.due_date as string | null) ?? null;
          return {
            id: String(a.id),
            title: String(a.title),
            dueDate: due,
            workItemId: (a.work_item_id as string | null) ?? null,
            isCompleted: done,
            isOverdue: !done && due != null && due < today
          };
        });
      return {
        id: String(p.id),
        employeeId: String(p.employee_id),
        managerId: (p.manager_id as string | null) ?? null,
        managerName: p.manager_id ? (dir.byId.get(String(p.manager_id))?.fullName ?? null) : null,
        kpiCode: (p.kpi_code as string | null) ?? null,
        improvementArea: String(p.improvement_area),
        currentPerformance: (p.current_performance as string | null) ?? null,
        expectedPerformance: String(p.expected_performance),
        startDate: String(p.start_date),
        reviewDate: String(p.review_date),
        status: String(p.status) as ImprovementPlanStatus,
        // Progress is derived from linked actions when there are any; otherwise the recorded value.
        progress: planActions.length
          ? Math.round((planActions.filter((a) => a.isCompleted).length / planActions.length) * 100)
          : Number(p.progress ?? 0),
        employeeFeedback: (p.employee_feedback as string | null) ?? null,
        managerFeedback: (p.manager_feedback as string | null) ?? null,
        createdAt: String(p.created_at),
        actions: planActions,
        reviewOverdue: p.status !== "completed" && String(p.review_date) < today
      };
    });
  }

  static async createImprovementPlan(ctx: ServiceContext, raw: unknown) {
    const parsed = createImprovementPlanSchema.safeParse(raw);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid improvement plan.", 400);
    const input = parsed.data;
    const dir = await loadDirectory(ctx);
    const selfPlan = input.employeeId === ctx.actor.userId;
    if (selfPlan) requirePermission(ctx.actor, "kpi:read");
    else assertCanCoach(ctx, dir, input.employeeId);
    const employee = dir.byId.get(input.employeeId);
    if (!employee) throw new AppError("NOT_FOUND", "Employee not found or inactive.", 404);
    if (input.kpiCode && !getKpiMetric(input.kpiCode)) throw new AppError("VALIDATION_ERROR", "Unknown KPI.", 400);

    const res = await ctx.db
      .from("improvement_plans")
      .insert({
        employee_id: input.employeeId,
        manager_id: selfPlan ? employee.reportingManagerId : ctx.actor.userId,
        kpi_code: input.kpiCode || null,
        improvement_area: input.improvementArea,
        current_performance: input.currentPerformance,
        expected_performance: input.expectedPerformance,
        start_date: input.startDate,
        review_date: input.reviewDate,
        status: "not_started",
        progress: 0,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    const plan = unwrapSupabaseError(res, "Unable to create improvement plan") as Row;

    for (const action of input.actions) {
      await PerformanceService.addImprovementActionInternal(ctx, plan, employee, action.title, action.dueDate ?? null);
    }

    await AuditService.record(ctx, {
      action: "performance.improvement_plan_created",
      entityType: "improvement_plan",
      entityId: String(plan.id),
      afterData: { employee_id: input.employeeId, kpi_code: input.kpiCode ?? null, review_date: input.reviewDate }
    });
    if (!selfPlan) {
      await NotificationService.dispatch(ctx, {
        recipientId: input.employeeId,
        category: "performance",
        eventType: "improvement_plan_created",
        title: "A development plan was shared with you",
        message: `${ctx.actor.fullName} shared a plan for "${input.improvementArea}". Review date: ${input.reviewDate}. Add your own input on My Performance.`,
        entityType: "improvement_plan",
        entityId: String(plan.id),
        actionPath: "/my-performance#plans"
      }).catch(() => undefined);
    }
    return plan;
  }

  private static async getPlanForWrite(ctx: ServiceContext, planId: string) {
    assertValidUuid(planId, "improvement plan");
    const res = await ctx.db.from("improvement_plans").select("*").eq("id", planId).maybeSingle();
    const plan = res.data as Row | null;
    if (!plan) throw new AppError("NOT_FOUND", "Improvement plan not found.", 404);
    const dir = await loadDirectory(ctx);
    const employeeId = String(plan.employee_id);
    const isEmployee = employeeId === ctx.actor.userId;
    if (!isEmployee) assertCanCoach(ctx, dir, employeeId);
    return { plan, dir, isEmployee, employee: dir.byId.get(employeeId) };
  }

  static async updateImprovementPlan(ctx: ServiceContext, planId: string, raw: unknown) {
    const parsed = updateImprovementPlanSchema.safeParse(raw);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid update.", 400);
    const input = parsed.data;
    const { plan, isEmployee } = await PerformanceService.getPlanForWrite(ctx, planId);
    const patch: Row = {};
    if (isEmployee) {
      // Employees participate: progress, own feedback, and moving work forward / to review.
      if (input.managerFeedback != null) throw new AppError("FORBIDDEN", "Manager feedback is recorded by your manager.", 403);
      if (input.status && !["in_progress", "under_review"].includes(input.status)) {
        throw new AppError("FORBIDDEN", "Your manager completes or revises the plan after review.", 403);
      }
      if (input.reviewDate) throw new AppError("FORBIDDEN", "Your manager sets the review date.", 403);
      if (input.employeeFeedback != null) patch.employee_feedback = input.employeeFeedback;
    } else {
      if (input.employeeFeedback != null) throw new AppError("FORBIDDEN", "Employee feedback is written by the employee.", 403);
      if (input.managerFeedback != null) patch.manager_feedback = input.managerFeedback;
      if (input.reviewDate) {
        if (input.reviewDate < String(plan.start_date)) throw new AppError("VALIDATION_ERROR", "Review date must be on or after the start date.", 400);
        patch.review_date = input.reviewDate;
      }
    }
    if (input.status) {
      if (!(IMPROVEMENT_PLAN_STATUSES as readonly string[]).includes(input.status)) throw new AppError("VALIDATION_ERROR", "Invalid status.", 400);
      patch.status = input.status;
      patch.completed_at = input.status === "completed" ? new Date().toISOString() : null;
    }
    if (input.progress !== undefined) patch.progress = input.progress;
    if (Object.keys(patch).length === 0) return plan;

    const res = await ctx.db.from("improvement_plans").update(patch).eq("id", planId).select("*").single();
    const updated = unwrapSupabaseError(res, "Unable to update improvement plan") as Row;
    await AuditService.record(ctx, {
      action: input.status === "completed" ? "performance.review_completed" : "performance.improvement_plan_updated",
      entityType: "improvement_plan",
      entityId: planId,
      beforeData: { status: plan.status, progress: plan.progress },
      afterData: patch
    });
    const notifyId = isEmployee ? (plan.manager_id as string | null) : String(plan.employee_id);
    if (notifyId && (input.status || input.managerFeedback || input.employeeFeedback)) {
      await NotificationService.dispatch(ctx, {
        recipientId: notifyId,
        category: "performance",
        eventType: "improvement_plan_updated",
        title: input.status === "under_review" ? "Development plan ready for review" : "Development plan updated",
        message: `${ctx.actor.fullName} updated "${String(plan.improvement_area)}".`,
        entityType: "improvement_plan",
        entityId: planId,
        actionPath: isEmployee ? `/performance/${String(plan.employee_id)}#plans` : "/my-performance#plans"
      }).catch(() => undefined);
    }
    return updated;
  }

  /** Adds an action and its Board card (owned by the employee, so it also shows on Planner by due date). */
  static async addImprovementAction(ctx: ServiceContext, planId: string, raw: unknown) {
    const parsed = addImprovementActionSchema.safeParse(raw);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid action.", 400);
    const { plan, employee } = await PerformanceService.getPlanForWrite(ctx, planId);
    if (!employee) throw new AppError("NOT_FOUND", "Employee not found or inactive.", 404);
    return PerformanceService.addImprovementActionInternal(ctx, plan, employee, parsed.data.title, parsed.data.dueDate ?? null);
  }

  private static async addImprovementActionInternal(
    ctx: ServiceContext,
    plan: Row,
    employee: PerformanceEmployee,
    title: string,
    dueDate: string | null
  ) {
    const card = await WorkItemService.create(ctx, {
      title: `Development: ${title}`.slice(0, 200),
      description: `Improvement plan action — ${String(plan.improvement_area)}.\nReview date: ${String(plan.review_date)}.`,
      listKey: "todo",
      itemKind: "task",
      priority: "medium",
      dueDate: dueDate ?? undefined,
      ownerId: employee.id === ctx.actor.userId ? null : employee.id,
      isPrivate: false
    });
    const res = await ctx.db
      .from("improvement_actions")
      .insert({ plan_id: String(plan.id), title, due_date: dueDate, work_item_id: card.id, created_by: ctx.actor.userId })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to add improvement action");
  }

  static async listFeedback(ctx: ServiceContext, employeeId?: string) {
    const id = employeeId ? assertValidUuid(employeeId, "employee") : ctx.actor.userId;
    const dir = await loadDirectory(ctx);
    assertCanView(ctx, dir, id);
    const res = await ctx.db
      .from("performance_feedback")
      .select("*")
      .eq("employee_id", id)
      .order("created_at", { ascending: false })
      .limit(30);
    return ((res.data ?? []) as Row[]).map((f) => ({
      id: String(f.id),
      authorId: String(f.author_id),
      authorName: dir.byId.get(String(f.author_id))?.fullName ?? "Manager",
      planId: (f.plan_id as string | null) ?? null,
      strengths: (f.strengths as string | null) ?? null,
      improvementArea: (f.improvement_area as string | null) ?? null,
      supportingEvidence: (f.supporting_evidence as string | null) ?? null,
      expectedOutcome: (f.expected_outcome as string | null) ?? null,
      agreedAction: (f.agreed_action as string | null) ?? null,
      reviewDate: (f.review_date as string | null) ?? null,
      employeeResponse: (f.employee_response as string | null) ?? null,
      createdAt: String(f.created_at)
    }));
  }

  static async createFeedback(ctx: ServiceContext, raw: unknown) {
    const parsed = createPerformanceFeedbackSchema.safeParse(raw);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid feedback.", 400);
    const input = parsed.data;
    const dir = await loadDirectory(ctx);
    assertCanCoach(ctx, dir, input.employeeId);
    const res = await ctx.db
      .from("performance_feedback")
      .insert({
        employee_id: input.employeeId,
        author_id: ctx.actor.userId,
        plan_id: input.planId ?? null,
        period_start: `${toIstDateString().slice(0, 7)}-01`,
        strengths: input.strengths,
        improvement_area: input.improvementArea,
        supporting_evidence: input.supportingEvidence,
        expected_outcome: input.expectedOutcome,
        agreed_action: input.agreedAction,
        review_date: input.reviewDate ?? null
      })
      .select("*")
      .single();
    const saved = unwrapSupabaseError(res, "Unable to save feedback") as Row;
    await AuditService.record(ctx, {
      action: "performance.feedback_recorded",
      entityType: "performance_feedback",
      entityId: String(saved.id),
      afterData: { employee_id: input.employeeId, has_review_date: Boolean(input.reviewDate) }
    });
    await NotificationService.dispatch(ctx, {
      recipientId: input.employeeId,
      category: "performance",
      eventType: "performance_feedback",
      title: "New feedback from your manager",
      message: `${ctx.actor.fullName} shared feedback. You can respond on My Performance.`,
      entityType: "performance_feedback",
      entityId: String(saved.id),
      actionPath: "/my-performance#feedback"
    }).catch(() => undefined);
    return saved;
  }

  static async respondToFeedback(ctx: ServiceContext, feedbackId: string, raw: unknown) {
    assertValidUuid(feedbackId, "feedback");
    const parsed = respondPerformanceFeedbackSchema.safeParse(raw);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid response.", 400);
    const existing = (await ctx.db.from("performance_feedback").select("id, employee_id, author_id").eq("id", feedbackId).maybeSingle()).data as Row | null;
    if (!existing) throw new AppError("NOT_FOUND", "Feedback not found.", 404);
    if (String(existing.employee_id) !== ctx.actor.userId) throw new AppError("FORBIDDEN", "Only the employee can respond to this feedback.", 403);
    const res = await ctx.db
      .from("performance_feedback")
      .update({ employee_response: parsed.data.response, employee_responded_at: new Date().toISOString() })
      .eq("id", feedbackId)
      .select("*")
      .single();
    const saved = unwrapSupabaseError(res, "Unable to save response");
    await NotificationService.dispatch(ctx, {
      recipientId: String(existing.author_id),
      category: "performance",
      eventType: "performance_feedback_response",
      title: `${ctx.actor.fullName} responded to your feedback`,
      message: parsed.data.response.slice(0, 160),
      entityType: "performance_feedback",
      entityId: feedbackId,
      actionPath: `/performance/${ctx.actor.userId}#feedback`
    }).catch(() => undefined);
    return saved;
  }

  static async listBlockers(ctx: ServiceContext, employeeId?: string) {
    const id = employeeId ? assertValidUuid(employeeId, "employee") : ctx.actor.userId;
    const dir = await loadDirectory(ctx);
    assertCanView(ctx, dir, id);
    const res = await ctx.db
      .from("performance_blockers")
      .select("*")
      .eq("employee_id", id)
      .order("created_at", { ascending: false })
      .limit(20);
    return ((res.data ?? []) as Row[]).map((b) => ({
      id: String(b.id),
      kpiCode: (b.kpi_code as string | null) ?? null,
      blockerType: String(b.blocker_type),
      description: String(b.description),
      status: String(b.status),
      createdAt: String(b.created_at)
    }));
  }

  static async reportBlocker(ctx: ServiceContext, raw: unknown) {
    requirePermission(ctx.actor, "kpi:read");
    const parsed = reportPerformanceBlockerSchema.safeParse(raw);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid blocker.", 400);
    const res = await ctx.db
      .from("performance_blockers")
      .insert({
        employee_id: ctx.actor.userId,
        kpi_code: parsed.data.kpiCode || null,
        blocker_type: parsed.data.blockerType,
        description: parsed.data.description,
        status: "open"
      })
      .select("*")
      .single();
    const saved = unwrapSupabaseError(res, "Unable to record blocker") as Row;
    if (ctx.actor.reportingManagerId) {
      await NotificationService.dispatch(ctx, {
        recipientId: ctx.actor.reportingManagerId,
        category: "performance",
        eventType: "performance_blocker_reported",
        title: `${ctx.actor.fullName} reported a work blocker`,
        message: parsed.data.description.slice(0, 160),
        entityType: "performance_blocker",
        entityId: String(saved.id),
        actionPath: `/performance/${ctx.actor.userId}#blockers`
      }).catch(() => undefined);
    }
    return saved;
  }

  static async reviewBlocker(ctx: ServiceContext, blockerId: string, raw: unknown) {
    assertValidUuid(blockerId, "blocker");
    const parsed = reviewPerformanceBlockerSchema.safeParse(raw);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Invalid status.", 400);
    const existing = (await ctx.db.from("performance_blockers").select("id, employee_id, status").eq("id", blockerId).maybeSingle()).data as Row | null;
    if (!existing) throw new AppError("NOT_FOUND", "Blocker not found.", 404);
    const dir = await loadDirectory(ctx);
    const own = String(existing.employee_id) === ctx.actor.userId;
    if (!own) assertCanCoach(ctx, dir, String(existing.employee_id));
    if (own && parsed.data.status !== "resolved") throw new AppError("FORBIDDEN", "Your manager verifies blockers.", 403);
    const res = await ctx.db
      .from("performance_blockers")
      .update({ status: parsed.data.status, reviewed_by: ctx.actor.userId, reviewed_at: new Date().toISOString() })
      .eq("id", blockerId)
      .select("*")
      .single();
    const saved = unwrapSupabaseError(res, "Unable to update blocker");
    await AuditService.record(ctx, {
      action: "performance.blocker_reviewed",
      entityType: "performance_blocker",
      entityId: blockerId,
      beforeData: { status: existing.status },
      afterData: { status: parsed.data.status }
    });
    return saved;
  }

  // -------------------------------------------------------------------------
  // Exports
  // -------------------------------------------------------------------------

  /** Flat rows for CSV/Excel export: exactly the values shown on screen. */
  static async getExportRows(ctx: ServiceContext, opts: { period?: unknown; filters?: TeamPerformanceFilters; employeeId?: string } = {}) {
    const scope = requirePermission(ctx.actor, "report:export");
    const kpiScope = getPermissionScope(ctx.actor.role, "kpi:read");
    const cc = await computeContext(ctx);
    const period = resolvePeriodFromQuery(opts.period, cc.today);
    let employees: PerformanceEmployee[];
    if (opts.employeeId || scope === "own" || kpiScope === "own") {
      const id = opts.employeeId ?? ctx.actor.userId;
      assertCanView(ctx, cc.dir, id);
      employees = [cc.dir.byId.get(id)].filter(Boolean) as PerformanceEmployee[];
    } else {
      const summary = await PerformanceService.getTeamPerformance(ctx, { period: opts.period, filters: opts.filters });
      employees = summary.rows.map((r) => r.employee);
    }
    const computed = await computeForEmployees(ctx, cc, employees, period);
    const out: Array<Record<string, string | number | null>> = [];
    for (const c of computed) {
      for (const k of c.kpis) {
        const e = k.evaluation;
        out.push({
          Employee: c.employee.fullName,
          "Employee ID": c.employee.employeeCode,
          Role: c.employee.role,
          Team: c.employee.teamName,
          "Reporting Period": period.label,
          KPI: k.name,
          Weight: k.weight,
          "Assigned Target": e.target != null ? Math.round(e.target * 100) / 100 : null,
          "Actual Achievement": e.actual != null ? Math.round(e.actual * 100) / 100 : null,
          "Expected To Date": e.expectedToDate != null ? Math.round(e.expectedToDate * 100) / 100 : null,
          "Remaining Target": e.remaining != null ? Math.round(e.remaining * 100) / 100 : null,
          "Achievement %": displayPercent(e.achievementPct),
          "Pace %": displayPercent(e.pacePct),
          Classification: e.label,
          "Previous Period Score %": displayPercent(k.previous?.score ?? null),
          Trend: e.trend.direction,
          "Overall Score %": displayPercent(c.overall.score),
          "Overall Classification": c.overall.label,
          Note: e.reason
        });
      }
    }
    return { period, rows: out };
  }

  /** Formula-injection-safe CSV of exactly the values shown on screen. */
  static async exportCsv(ctx: ServiceContext, opts: { period?: unknown; filters?: TeamPerformanceFilters; employeeId?: string } = {}) {
    const { period, rows } = await PerformanceService.getExportRows(ctx, opts);
    const headers = [
      "Employee", "Employee ID", "Role", "Team", "Reporting Period", "KPI", "Weight", "Assigned Target",
      "Actual Achievement", "Expected To Date", "Remaining Target", "Achievement %", "Pace %", "Classification",
      "Previous Period Score %", "Trend", "Overall Score %", "Overall Classification", "Note"
    ];
    await AuditService.record(ctx, {
      action: "performance.exported",
      entityType: "performance_report",
      afterData: { period: period.label, rows: rows.length, employee_id: opts.employeeId ?? null }
    }).catch(() => undefined);
    return {
      filename: `eos-performance-${period.start}-to-${period.end}.csv`,
      csv: generateSafeCsv(headers, rows.map((r) => headers.map((h) => r[h] ?? "")))
    };
  }

  // -------------------------------------------------------------------------
  // Scheduled jobs (service-role context, no end-user permission checks)
  // -------------------------------------------------------------------------

  /** Persists monthly KPI + overall snapshots for every active employee (idempotent upserts). */
  static async persistSnapshots(systemCtx: ServiceContext): Promise<number> {
    const cc = await computeContext(systemCtx);
    const period = resolveReportingPeriod("month", cc.today);
    const employees = cc.dir.employees.filter((e) => kpiMetricsForRole(e.role).length > 0);
    const computed = await computeForEmployees(systemCtx, cc, employees, period);
    let n = 0;
    for (const c of computed) {
      const kpiRows = c.kpis
        .filter((k) => cc.definitions.has(k.code))
        .map((k) => ({
          user_id: c.employee.id,
          kpi_code: k.code,
          period: "monthly",
          period_start: period.start,
          period_end: period.end,
          actual_value: k.evaluation.actual ?? 0,
          target_value: k.evaluation.target ?? 0,
          expected_to_date: k.evaluation.expectedToDate ?? 0,
          rag_status: k.evaluation.traffic === "gray" ? null : k.evaluation.traffic,
          achievement_pct: k.evaluation.achievementPct,
          pace_pct: k.evaluation.pacePct,
          score: k.evaluation.score,
          level: k.evaluation.level,
          evaluation_status: k.evaluation.status,
          computed_at: new Date().toISOString()
        }));
      if (kpiRows.length) {
        await systemCtx.db.from("kpi_snapshots").upsert(kpiRows, { onConflict: "user_id,kpi_code,period,period_start" });
      }
      await systemCtx.db.from("performance_snapshots").upsert(
        {
          user_id: c.employee.id,
          period_type: "month",
          period_start: period.start,
          period_end: period.end,
          overall_score: c.overall.score,
          level: c.overall.level,
          status: c.overall.status,
          completeness: c.overall.completeness,
          details: { explanation: c.overall.explanation, adjustments: c.calendar.adjustments },
          computed_at: new Date().toISOString()
        },
        { onConflict: "user_id,period_type,period_start" }
      );
      n += 1;
    }
    return n;
  }

  /**
   * Constructive, de-duplicated notifications. Thresholds are deliberately
   * conservative: at least 5 completed working days before any "behind pace"
   * message, at most one per KPI per ISO week; managers only hear about
   * sustained gaps (red this period AND not green last period).
   */
  static async runNotifications(systemCtx: ServiceContext): Promise<number> {
    const cc = await computeContext(systemCtx);
    const period = resolveReportingPeriod("month", cc.today);
    const week = resolveReportingPeriod("week", cc.today).start;
    const employees = cc.dir.employees.filter((e) => kpiMetricsForRole(e.role).length > 0);
    const computed = await computeForEmployees(systemCtx, cc, employees, period);
    let sent = 0;
    const send = async (input: Parameters<typeof NotificationService.dispatch>[1]) => {
      const created = await NotificationService.dispatch(systemCtx, input).catch(() => false);
      if (created) sent += 1;
    };

    for (const c of computed) {
      if (c.calendar.elapsedEligibleDays < 5) continue;
      for (const k of c.kpis) {
        const e = k.evaluation;
        if (k.weight <= 0 || e.status !== "evaluated") continue;
        if (e.basis === "pace" && (e.level === "below_target" || e.level === "critical") && e.remaining != null && e.remaining > 0) {
          const remaining = Math.ceil(e.remaining);
          await send({
            recipientId: c.employee.id,
            category: "performance",
            eventType: "kpi_behind_pace",
            title: `${k.name} is behind the expected pace`,
            message: `Your ${k.name.toLowerCase()} target is currently behind the expected pace. You have ${remaining} remaining${e.requiredDailyPace ? ` (about ${e.requiredDailyPace} per working day)` : ""}. ${k.recommendation}`,
            actionPath: k.action?.href ?? "/my-performance",
            dedupeKey: `perf:behind:${k.code}:${week}`
          });
        }
        if (e.achievementPct != null && e.achievementPct >= 100 && k.direction !== "lower_is_better") {
          await send({
            recipientId: c.employee.id,
            category: "performance",
            eventType: "kpi_target_achieved",
            title: `${k.name} target achieved`,
            message: `You have reached your ${k.name.toLowerCase()} target for ${period.label}.`,
            actionPath: "/my-performance",
            dedupeKey: `perf:achieved:${k.code}:${period.start}`
          });
        }
      }
      const prevTraffic = c.previousOverall ? toTrafficLight(c.previousOverall.level) : "gray";
      if (c.overall.traffic === "red" && prevTraffic !== "green" && prevTraffic !== "gray" && c.employee.reportingManagerId) {
        await send({
          recipientId: c.employee.reportingManagerId,
          category: "performance",
          eventType: "employee_needs_support",
          title: `${c.employee.fullName} may need additional support`,
          message: `Performance has been below expectations for two consecutive periods. Review the supporting records before discussing next steps.`,
          actionPath: `/performance/${c.employee.id}`,
          dedupeKey: `perf:support:${c.employee.id}:${period.start}`
        });
      }
    }

    // Overdue plan reviews → the plan's manager, at most weekly.
    const overdue = ((await systemCtx.db
      .from("improvement_plans")
      .select("id, manager_id, employee_id, improvement_area, review_date, status")
      .lt("review_date", cc.today)
      .not("status", "in", "(completed)")
      .limit(500)).data ?? []) as Row[];
    for (const p of overdue) {
      if (!p.manager_id) continue;
      const name = cc.dir.byId.get(String(p.employee_id))?.fullName ?? "an employee";
      await send({
        recipientId: String(p.manager_id),
        category: "performance",
        eventType: "improvement_review_overdue",
        title: "Development plan review is overdue",
        message: `The review for ${name} ("${String(p.improvement_area)}") was due on ${String(p.review_date)}.`,
        entityType: "improvement_plan",
        entityId: String(p.id),
        actionPath: `/performance/${String(p.employee_id)}#plans`,
        dedupeKey: `perf:review_overdue:${String(p.id)}:${week}`
      });
    }
    return sent;
  }
}

function pendingWorkOpportunities(p: PendingWork, role: AppRole): ImprovementOpportunity[] {
  const out: ImprovementOpportunity[] = [];
  if (p.missingDailyReports > 0) {
    out.push({
      id: "pending:daily_reports",
      kpiCode: "daily_report_compliance",
      title: `${p.missingDailyReports} daily report${p.missingDailyReports === 1 ? "" : "s"} not submitted this period`,
      priority: p.missingDailyReports >= 3 ? "high" : "medium",
      evidence: "Completed working days without a submitted daily update.",
      recommendation: "Complete pending daily reports.",
      action: { label: "Open daily updates", href: "/daily-updates" },
      kind: "pending_work"
    });
  }
  if (p.overdueFollowUps > 0 && role !== "hr") {
    out.push({
      id: "pending:follow_ups",
      kpiCode: null,
      title: `${p.overdueFollowUps} overdue follow-up${p.overdueFollowUps === 1 ? "" : "s"}`,
      priority: p.overdueFollowUps >= 5 ? "high" : "medium",
      evidence: "Leads you handle whose next follow-up date has passed.",
      recommendation: "Complete overdue follow-ups, starting with the oldest.",
      action: { label: "Review overdue follow-ups", href: "/activities?view=overdue" },
      kind: "pending_work"
    });
  }
  if (p.overdueTasks > 0) {
    out.push({
      id: "pending:tasks",
      kpiCode: null,
      title: `${p.overdueTasks} overdue task${p.overdueTasks === 1 ? "" : "s"} on your Board`,
      priority: p.overdueTasks >= 5 ? "high" : "low",
      evidence: "Open Board cards past their due date.",
      recommendation: "Review overdue and blocked tasks and resolve dependencies.",
      action: { label: "Review overdue tasks", href: "/board?due=overdue" },
      kind: "pending_work"
    });
  }
  if (p.pendingApprovals > 0) {
    out.push({
      id: "pending:approvals",
      kpiCode: "mgr_overdue_approvals",
      title: `${p.pendingApprovals} transfer approval${p.pendingApprovals === 1 ? "" : "s"} waiting over 24 hours`,
      priority: "high",
      evidence: "Team client transfers pending your approval.",
      recommendation: "Resolve approvals pending for more than 24 hours.",
      action: { label: "Open transfers", href: "/transfers" },
      kind: "pending_work"
    });
  }
  return out;
}

export { PERFORMANCE_LEVEL_ORDER };
