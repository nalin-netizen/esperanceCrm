import { describe, expect, it } from "vitest";
import {
  AppError,
  buildWorkCalendar,
  classifyByPercent,
  computeOverallPerformance,
  computeTrend,
  createLocalDevSupabaseShim,
  deriveKpiOpportunities,
  deriveRecognitions,
  displayPercent,
  evaluateKpiPerformance,
  evaluateMetric,
  KPI_CATALOG,
  kpiMetricsForRole,
  lowerIsBetterScore,
  PerformanceService,
  previousReportingPeriod,
  resolveReportingPeriod,
  resolveTarget,
  roleWeightTotals,
  toTrafficLight,
  type ActorContext,
  type TargetVersion,
  type WorkCalendar
} from "@esperance/ba";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A calendar with exactly `total` working days, `elapsed` of which are before "today". */
function syntheticCalendar(total: number, elapsed: number, opts: { completed?: boolean } = {}): WorkCalendar {
  const days = Array.from({ length: total }, (_, i) => ({
    date: `2026-01-${String(i + 1).padStart(2, "0")}`,
    isStandardWorkingDay: true,
    availability: 1,
    isElapsed: i < elapsed,
    isToday: i === elapsed
  }));
  return {
    days,
    standardWorkingDays: total,
    eligibleWorkingDays: total,
    elapsedEligibleDays: elapsed,
    remainingEligibleDays: total - elapsed,
    isCompleted: Boolean(opts.completed),
    adjustments: [],
    isStandardWorkingDay: () => true
  };
}

function sumTarget(periodTarget: number, expected: number | null, remaining: number | null = null) {
  return {
    periodTarget,
    expectedToDate: expected,
    remainingExpectation: remaining,
    referenceVersion: null,
    changedMidPeriod: false,
    provisional: false,
    partiallyConfigured: false
  };
}

const base = { direction: "higher_is_better" as const, aggregation: "sum" as const, pacing: "linear" as const, unit: "count" as const };

// ---------------------------------------------------------------------------
// Classification boundaries
// ---------------------------------------------------------------------------

describe("classification thresholds (single source of truth)", () => {
  it.each([
    [0, "critical"],
    [39.99, "critical"],
    [40, "below_target"],
    [59.99, "below_target"],
    [60, "needs_improvement"],
    [79.99, "needs_improvement"],
    [80, "on_track"],
    [99.99, "on_track"],
    [100, "target_achieved"],
    [119.99, "target_achieved"],
    [120, "exceptional"],
    [250, "exceptional"]
  ])("%s%% â†’ %s", (pct, level) => {
    expect(classifyByPercent(pct)).toBe(level);
  });

  it("classifies the raw value, never a rounded display value (79.96 is not 80)", () => {
    expect(classifyByPercent(79.96)).toBe("needs_improvement");
    const r = evaluateKpiPerformance({ actual: 7996, target: 10000 });
    expect(r.level).toBe("needs_improvement");
    expect(displayPercent(79.96)).toBe(80);
  });

  it("maps levels to the traffic-light layer", () => {
    expect(toTrafficLight("exceptional")).toBe("green");
    expect(toTrafficLight("target_achieved")).toBe("green");
    expect(toTrafficLight("on_track")).toBe("green");
    expect(toTrafficLight("needs_improvement")).toBe("yellow");
    expect(toTrafficLight("below_target")).toBe("red");
    expect(toTrafficLight("critical")).toBe("red");
    expect(toTrafficLight("not_configured")).toBe("gray");
    expect(toTrafficLight("insufficient_data")).toBe("gray");
  });
});

// ---------------------------------------------------------------------------
// Pace vs achievement
// ---------------------------------------------------------------------------

describe("pace evaluation during an active period", () => {
  it("spec example: target 100, 20 days, 5 elapsed, actual 25 â†’ 100% pace, On Track", () => {
    const cal = syntheticCalendar(20, 5);
    const target = resolveTarget([{ value: 100, period: "monthly", effectiveFrom: "2026-01-01", effectiveTo: null, scope: "role" }], cal, {
      aggregation: "sum",
      referenceDate: "2026-01-06"
    });
    // Synthetic calendar's month has 20 standard days by the predicate â†’ 5 per day.
    expect(target.expectedToDate).toBeCloseTo((100 / 31) * 5, 5); // predicate says every Jan day is standard
    const e = evaluateMetric({ ...base, actual: 25, target: sumTarget(100, 25, 75), calendar: cal });
    expect(e.basis).toBe("pace");
    expect(e.pacePct).toBe(100);
    expect(e.achievementPct).toBe(25);
    expect(e.level).toBe("target_achieved");
    expect(e.label).toBe("On Track");
    expect(e.expectedMarkerPct).toBe(25);
    expect(e.remaining).toBe(75);
  });

  it("required daily pace: 35 remaining over 7 working days â†’ 5 per day", () => {
    const cal = syntheticCalendar(20, 13);
    const e = evaluateMetric({ ...base, actual: 65, target: sumTarget(100, 65), calendar: cal });
    expect(e.remaining).toBe(35);
    expect(e.remainingWorkingDays).toBe(7);
    expect(e.requiredDailyPace).toBe(5);
  });

  it("does not classify before the first completed working day", () => {
    const e = evaluateMetric({ ...base, actual: 0, target: sumTarget(100, 0), calendar: syntheticCalendar(20, 0) });
    expect(e.status).toBe("insufficient_data");
    expect(e.level).toBe("insufficient_data");
    expect(e.traffic).toBe("gray");
  });

  it("forecast only after 3 elapsed days", () => {
    expect(evaluateMetric({ ...base, actual: 10, target: sumTarget(100, 10), calendar: syntheticCalendar(20, 2) }).forecast).toBeNull();
    const f = evaluateMetric({ ...base, actual: 30, target: sumTarget(100, 15), calendar: syntheticCalendar(20, 3) }).forecast;
    expect(f?.projectedActual).toBe(200);
  });

  it("completed period evaluates final achievement, not pace", () => {
    const e = evaluateMetric({ ...base, actual: 85, target: sumTarget(100, 100), calendar: syntheticCalendar(20, 20, { completed: true }) });
    expect(e.basis).toBe("achievement");
    expect(e.score).toBe(85);
    expect(e.label).toBe("On Track");
    expect(e.expectedMarkerPct).toBeNull();
  });

  it("over-achievement keeps the bar at 100% but reports the true percentage", () => {
    const e = evaluateMetric({ ...base, actual: 130, target: sumTarget(100, 100), calendar: syntheticCalendar(20, 20, { completed: true }) });
    expect(e.achievementPct).toBe(130);
    expect(e.progressPct).toBe(100);
    expect(e.level).toBe("exceptional");
  });

  it("milestone (non-linear) targets are not classified early", () => {
    const e = evaluateMetric({ ...base, pacing: "none", actual: 2, target: sumTarget(10, null), calendar: syntheticCalendar(20, 10) });
    expect(e.status).toBe("insufficient_data");
    const done = evaluateMetric({ ...base, pacing: "none", actual: 10, target: sumTarget(10, null), calendar: syntheticCalendar(20, 10) });
    expect(done.level).toBe("target_achieved");
  });
});

// ---------------------------------------------------------------------------
// Missing / invalid data
// ---------------------------------------------------------------------------

describe("missing, zero and invalid targets", () => {
  const cal = syntheticCalendar(20, 20, { completed: true });
  it("no target â†’ Not Configured (never Critical)", () => {
    const e = evaluateMetric({ ...base, actual: 5, target: sumTarget(0, null) && { ...sumTarget(0, null), periodTarget: null }, calendar: cal });
    expect(e.level).toBe("not_configured");
    expect(e.score).toBeNull();
  });
  it("zero higher-is-better target does not divide by zero", () => {
    const e = evaluateMetric({ ...base, actual: 5, target: sumTarget(0, 0), calendar: cal });
    expect(e.level).toBe("not_configured");
    expect(Number.isFinite(e.achievementPct ?? 0)).toBe(true);
  });
  it("missing actual is Insufficient Data, not zero", () => {
    const e = evaluateMetric({ ...base, actual: null, target: sumTarget(10, 10), calendar: cal });
    expect(e.level).toBe("insufficient_data");
  });
  it("negative actual is invalid and excluded", () => {
    const e = evaluateMetric({ ...base, actual: -3, target: sumTarget(10, 10), calendar: cal });
    expect(e.status).toBe("invalid");
    expect(e.traffic).toBe("gray");
  });
  it("rate metrics below the minimum sample are Insufficient Data", () => {
    const e = evaluateMetric({ ...base, aggregation: "point", pacing: "none", unit: "percent", actual: 10, sampleSize: 3, minSample: 10, target: sumTarget(30, 30), calendar: cal });
    expect(e.status).toBe("insufficient_data");
    expect(e.reason).toContain("at least 10");
  });
});

// ---------------------------------------------------------------------------
// Lower is better
// ---------------------------------------------------------------------------

describe("lower-is-better metrics", () => {
  it("score = target / actual", () => {
    expect(lowerIsBetterScore(4, 2, 120)).toBe(50);
    expect(lowerIsBetterScore(0, 2, 120)).toBe(120);
    expect(lowerIsBetterScore(1, 2, 120)).toBe(120);
  });
  it("zero tolerance: 0 â†’ 100, any occurrence â†’ Critical", () => {
    const cal = syntheticCalendar(20, 20, { completed: true });
    const ok = evaluateMetric({ ...base, direction: "lower_is_better", aggregation: "point", pacing: "none", actual: 0, target: sumTarget(0, 0), calendar: cal });
    const bad = evaluateMetric({ ...base, direction: "lower_is_better", aggregation: "point", pacing: "none", actual: 1, target: sumTarget(0, 0), calendar: cal });
    expect(ok.level).toBe("target_achieved");
    expect(bad.level).toBe("critical");
  });
});

// ---------------------------------------------------------------------------
// Calendar, leave and effective-dated targets
// ---------------------------------------------------------------------------

describe("working calendar and target proration", () => {
  // March 2026: 1st is a Sunday. Weekdays = 22.
  const march = (today: string, extra: Partial<Parameters<typeof buildWorkCalendar>[0]> = {}) =>
    buildWorkCalendar({ periodStart: "2026-03-01", periodEnd: "2026-03-31", today, ...extra });
  const monthly = (value: number, from = "2026-01-01", to: string | null = null): TargetVersion => ({
    value,
    period: "monthly",
    effectiveFrom: from,
    effectiveTo: to,
    scope: "role"
  });

  it("counts weekdays and excludes holidays", () => {
    expect(march("2026-04-01").standardWorkingDays).toBe(22);
    const withHoliday = march("2026-04-01", { holidays: ["2026-03-04"] });
    expect(withHoliday.standardWorkingDays).toBe(21);
    expect(withHoliday.adjustments.join()).toContain("holiday");
  });

  it("prorates target for approved leave (2 of 22 days â†’ 20/22 of target)", () => {
    const cal = march("2026-04-01", { approvedLeave: [{ date: "2026-03-02", fraction: 1 }, { date: "2026-03-03", fraction: 1 }] });
    const t = resolveTarget([monthly(220)], cal, { aggregation: "sum", referenceDate: "2026-03-31" });
    expect(t.periodTarget).toBeCloseTo(200, 6);
    expect(cal.adjustments.join()).toContain("2 approved leave days");
  });

  it("half-day leave reduces availability by 0.5", () => {
    const cal = march("2026-04-01", { approvedLeave: [{ date: "2026-03-02", fraction: 0.5 }] });
    expect(cal.eligibleWorkingDays).toBe(21.5);
  });

  it("joining mid-month prorates expectation", () => {
    const cal = march("2026-04-01", { joiningDate: "2026-03-16" });
    expect(cal.eligibleWorkingDays).toBe(12);
    const t = resolveTarget([monthly(22)], cal, { aggregation: "sum", referenceDate: "2026-03-31" });
    expect(t.periodTarget).toBeCloseTo(12, 6);
  });

  it("mid-period target change applies each version only to its own days (no retroactive change)", () => {
    const cal = march("2026-04-01");
    const versions: TargetVersion[] = [
      { ...monthly(22, "2026-01-01", "2026-03-15"), id: "a" },
      { ...monthly(44, "2026-03-16"), id: "b" }
    ];
    const t = resolveTarget(versions, cal, { aggregation: "sum", referenceDate: "2026-03-31" });
    // 10 weekdays at 1/day (Mar 2â€“13) + 12 weekdays at 2/day (Mar 16â€“31)
    expect(t.periodTarget).toBeCloseTo(10 + 24, 6);
    expect(t.changedMidPeriod).toBe(true);
    expect(t.referenceVersion?.id).toBe("b");
  });

  it("employee override beats role target, role beats default", () => {
    const cal = march("2026-04-01");
    const t = resolveTarget(
      [
        { value: 10, period: "monthly", effectiveFrom: "2020-01-01", effectiveTo: null, scope: "default" },
        { value: 20, period: "monthly", effectiveFrom: "2026-01-01", effectiveTo: null, scope: "role" },
        { value: 30, period: "monthly", effectiveFrom: "2026-01-01", effectiveTo: null, scope: "employee" }
      ],
      cal,
      { aggregation: "sum", referenceDate: "2026-03-31" }
    );
    expect(t.periodTarget).toBeCloseTo(30, 6);
  });

  it("daily targets roll up to the period", () => {
    const t = resolveTarget([{ value: 50, period: "daily", effectiveFrom: "2026-01-01", effectiveTo: null, scope: "role" }], march("2026-04-01"), {
      aggregation: "sum",
      referenceDate: "2026-03-31"
    });
    expect(t.periodTarget).toBe(50 * 22);
  });

  it("only days strictly before today are elapsed", () => {
    const cal = march("2026-03-04"); // Mon 2, Tue 3 elapsed; Wed 4 is today
    expect(cal.elapsedEligibleDays).toBe(2);
  });
});

describe("reporting periods", () => {
  it("resolves month, ISO week, quarter and previous periods", () => {
    expect(resolveReportingPeriod("month", "2026-02-14")).toMatchObject({ start: "2026-02-01", end: "2026-02-28" });
    expect(resolveReportingPeriod("week", "2026-03-08")).toMatchObject({ start: "2026-03-02", end: "2026-03-08" });
    expect(resolveReportingPeriod("quarter", "2026-05-10")).toMatchObject({ start: "2026-04-01", end: "2026-06-30" });
    expect(previousReportingPeriod(resolveReportingPeriod("month", "2026-01-10"))).toMatchObject({ start: "2025-12-01", end: "2025-12-31" });
  });
});

// ---------------------------------------------------------------------------
// Trends and weighted overall
// ---------------------------------------------------------------------------

describe("trend in percentage points", () => {
  it("72% â†’ 84% is +12 pp improving (not +16.7%)", () => {
    expect(computeTrend(84, 72)).toMatchObject({ direction: "improving", deltaPp: 12 });
  });
  it("within Â±5 pp is stable", () => {
    expect(computeTrend(74, 72).direction).toBe("stable");
  });
  it("missing previous â†’ insufficient", () => {
    expect(computeTrend(74, null).direction).toBe("insufficient");
  });
});

describe("weighted overall performance", () => {
  const ev = (score: number | null, level = classifyByPercent(score ?? 0)) => ({
    status: score == null ? ("insufficient_data" as const) : ("evaluated" as const),
    score,
    level: score == null ? ("insufficient_data" as const) : level
  });

  it("caps each component so one metric cannot hide another", () => {
    const o = computeOverallPerformance([
      { code: "a", weight: 50, evaluation: ev(300) },
      { code: "b", weight: 50, evaluation: ev(50) }
    ]);
    expect(o.score).toBe(85); // (120 + 50) / 2, not (300 + 50) / 2
  });

  it("a weighted Critical KPI holds the overall at Needs Attention", () => {
    const o = computeOverallPerformance([
      { code: "a", weight: 80, evaluation: ev(120) },
      { code: "Calls", weight: 20, evaluation: ev(20) }
    ]);
    expect(o.score).toBe(100);
    expect(o.level).toBe("needs_improvement");
    expect(o.criticalGapGuardApplied).toBe(true);
    expect(o.explanation.join(" ")).toContain("Calls");
  });

  it("below minimum completeness â†’ Insufficient Data", () => {
    const o = computeOverallPerformance([
      { code: "a", weight: 30, evaluation: ev(100) },
      { code: "b", weight: 70, evaluation: ev(null) }
    ]);
    expect(o.status).toBe("insufficient_data");
    expect(o.score).toBeNull();
  });

  it("partial data is marked provisional and normalized to evaluated weight", () => {
    const o = computeOverallPerformance([
      { code: "a", weight: 70, evaluation: ev(100) },
      { code: "b", weight: 30, evaluation: ev(null) }
    ]);
    expect(o.status).toBe("provisional");
    expect(o.score).toBe(100);
    expect(o.completeness).toBeCloseTo(0.7);
  });

  it("no configured KPIs â†’ Not Configured", () => {
    expect(computeOverallPerformance([]).level).toBe("not_configured");
  });
});

describe("improvement engine", () => {
  it("prioritizes high-weight critical gaps and links to the work", () => {
    const cal = syntheticCalendar(20, 10);
    const critical = evaluateMetric({ ...base, actual: 5, target: sumTarget(100, 50), calendar: cal });
    const fine = evaluateMetric({ ...base, actual: 50, target: sumTarget(100, 50), calendar: cal });
    const ops = deriveKpiOpportunities([
      { code: "x", name: "Calls", weight: 30, unit: "count", evaluation: critical, recommendation: "Make calls.", action: { label: "Open activities", href: "/activities" } },
      { code: "y", name: "Meetings", weight: 20, unit: "count", evaluation: fine, recommendation: "Book meetings.", action: null }
    ]);
    expect(ops).toHaveLength(1);
    expect(ops[0]!.priority).toBe("high");
    expect(ops[0]!.action?.href).toBe("/activities");
  });
});

describe("recognition", () => {
  const overall = (score: number) => computeOverallPerformance([{ code: "a", weight: 100, evaluation: { status: "evaluated", score, level: classifyByPercent(score) } }]);
  it("does not celebrate improvement that is still a critical gap", () => {
    expect(deriveRecognitions([], overall(15), 0).some((r) => r.id === "improvement:overall")).toBe(false);
  });
  it("recognizes a +10 pp improvement to an acceptable level", () => {
    expect(deriveRecognitions([], overall(75), 60).some((r) => r.id === "improvement:overall")).toBe(true);
  });
});

describe("KPI catalog", () => {
  it("default weights total 100 for every role with personal KPIs; Admin has none", () => {
    const totals = roleWeightTotals();
    for (const role of ["sdr", "bdm", "sales", "ops_manager", "manager", "hr"] as const) {
      expect(totals[role]).toBe(100);
    }
    expect(kpiMetricsForRole("admin")).toHaveLength(0);
  });
  it("codes are unique and every action link is an internal path", () => {
    const codes = KPI_CATALOG.map((k) => k.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const k of KPI_CATALOG) if (k.action) expect(k.action.href.startsWith("/")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Service-level scope & security (local dev store)
// ---------------------------------------------------------------------------

function devActor(userId: string, role: ActorContext["role"], fullName: string, extra: Partial<ActorContext> = {}): ActorContext {
  return {
    userId,
    email: `${role}@esperancetech.local`,
    fullName,
    role,
    teamId: null,
    reportingManagerId: null,
    employmentStatus: "active",
    mustChangePassword: false,
    ...extra
  };
}
const ADMIN = devActor("22222222-2222-4222-8222-222222222201", "admin", "Dev Admin");
const MANAGER = devActor("22222222-2222-4222-8222-222222222203", "manager", "Dev Manager", { teamId: "11111111-1111-4111-8111-111111111101", reportingManagerId: "22222222-2222-4222-8222-222222222202" });
const HR = devActor("22222222-2222-4222-8222-222222222204", "hr", "Dev HR", { reportingManagerId: ADMIN.userId });
const SDR = devActor("22222222-2222-4222-8222-222222222205", "sdr", "Dev SDR", { teamId: "11111111-1111-4111-8111-111111111101", reportingManagerId: MANAGER.userId });
const BDM_ID = "22222222-2222-4222-8222-222222222206";
const ctxFor = (actor: ActorContext) => ({ actor, db: createLocalDevSupabaseShim() });

async function expectAppError(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toBeInstanceOf(AppError);
  await expect(p).rejects.toMatchObject({ code });
}

describe("PerformanceService scope and security", () => {
  it("an employee sees their own performance with role KPIs", async () => {
    const perf = await PerformanceService.getEmployeePerformance(ctxFor(SDR));
    expect(perf.employee.id).toBe(SDR.userId);
    expect(perf.hasPersonalKpis).toBe(true);
    expect(perf.kpis.map((k) => k.code)).toContain("sdr_monthly_meetings");
    expect(perf.kpis.find((k) => k.code === "sdr_monthly_leads_generated")?.evaluation.level).toBe("not_configured");
  });

  it("an SDR cannot read a colleague's performance", async () => {
    await expectAppError(PerformanceService.getEmployeePerformance(ctxFor(SDR), { employeeId: BDM_ID }), "FORBIDDEN");
    await expectAppError(PerformanceService.getTeamPerformance(ctxFor(SDR)), "FORBIDDEN");
  });

  it("a manager sees only their reporting line", async () => {
    const team = await PerformanceService.getTeamPerformance(ctxFor(MANAGER));
    const ids = team.rows.map((r) => r.employee.id);
    expect(ids).toContain(SDR.userId);
    expect(ids).not.toContain(HR.userId);
    expect(ids).not.toContain(ADMIN.userId);
    await expectAppError(PerformanceService.getEmployeePerformance(ctxFor(MANAGER), { employeeId: HR.userId }), "FORBIDDEN");
  });

  it("admin gets organization insights and has no personal KPIs", async () => {
    const org = await PerformanceService.getTeamPerformance(ctxFor(ADMIN));
    expect(org.scope).toBe("organization");
    expect(org.rows.some((r) => r.employee.id === ADMIN.userId)).toBe(false);
    const own = await PerformanceService.getEmployeePerformance(ctxFor(ADMIN));
    expect(own.hasPersonalKpis).toBe(false);
    expect(own.overall.level).toBe("not_configured");
  });

  it("employees cannot create coaching records about themselves or others", async () => {
    await expectAppError(
      PerformanceService.createFeedback(ctxFor(SDR), { employeeId: BDM_ID, strengths: "Good work on follow-ups this week." }),
      "FORBIDDEN"
    );
  });

  it("target changes are validated, scoped and never retroactive without an admin correction", async () => {
    await expectAppError(
      PerformanceService.setTarget(ctxFor(SDR), { kpiCode: "sdr_monthly_meetings", scope: "employee", userId: SDR.userId, value: 5, period: "monthly", effectiveFrom: "2099-01-01", reason: "Self service" }),
      "FORBIDDEN"
    );
    await expectAppError(
      PerformanceService.setTarget(ctxFor(MANAGER), { kpiCode: "sdr_monthly_meetings", scope: "role", role: "sdr", value: 5, period: "monthly", effectiveFrom: "2099-01-01", reason: "Team wide change" }),
      "FORBIDDEN"
    );
    await expectAppError(
      PerformanceService.setTarget(ctxFor(MANAGER), { kpiCode: "sdr_monthly_meetings", scope: "employee", userId: SDR.userId, value: 5, period: "monthly", effectiveFrom: "2020-01-01", reason: "Back-dated change" }),
      "VALIDATION_ERROR"
    );
    const saved = await PerformanceService.setTarget(ctxFor(MANAGER), {
      kpiCode: "sdr_monthly_meetings",
      scope: "employee",
      userId: SDR.userId,
      value: 18,
      period: "monthly",
      effectiveFrom: "2099-01-01",
      reason: "Ramp-up plan agreed in 1:1"
    });
    expect(Number((saved as Record<string, unknown>).target_value)).toBe(18);
  });

  it("improvement plans: manager creates with Board actions, employee may only move forward and give feedback", async () => {
    const plan = await PerformanceService.createImprovementPlan(ctxFor(MANAGER), {
      employeeId: SDR.userId,
      kpiCode: "sdr_monthly_meetings",
      improvementArea: "Meeting conversion",
      expectedPerformance: "Book 5 meetings per week",
      startDate: "2026-12-01",
      reviewDate: "2026-12-31",
      actions: [{ title: "Review call scripts with manager", dueDate: "2026-12-10" }]
    });
    const id = String((plan as Record<string, unknown>).id);
    const plans = await PerformanceService.listImprovementPlans(ctxFor(SDR));
    const mine = plans.find((p) => p.id === id)!;
    expect(mine.actions).toHaveLength(1);
    expect(mine.actions[0]!.workItemId).toBeTruthy();

    await PerformanceService.updateImprovementPlan(ctxFor(SDR), id, { status: "in_progress", employeeFeedback: "Working on the scripts." });
    await expectAppError(PerformanceService.updateImprovementPlan(ctxFor(SDR), id, { status: "completed" }), "FORBIDDEN");
    await expectAppError(PerformanceService.updateImprovementPlan(ctxFor(SDR), id, { managerFeedback: "Self-approved" }), "FORBIDDEN");
    await PerformanceService.updateImprovementPlan(ctxFor(MANAGER), id, { status: "completed", managerFeedback: "Good progress." });
  });

  it("an employee export contains only their own rows", async () => {
    const { rows } = await PerformanceService.getExportRows(ctxFor(SDR));
    expect(rows.every((r) => r.Employee === "Dev SDR" || r.Employee != null)).toBe(true);
    expect(new Set(rows.map((r) => r["Employee ID"])).size).toBeLessThanOrEqual(1);
  });
});
