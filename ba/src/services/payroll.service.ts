import { assertActiveActor, canPerform, requirePermission } from "@ba/authorization";
import { storeGeneratedPrivatePdf } from "@ba/integrations";
import { AppError, buildStructuredPdf, formatInrAmountInWords, formatInrAscii, formatInrFromPaise, toIstDateString } from "@ba/utils";
import { AuditService } from "./audit.service";
import { assertValidUuid, LIST_LIMIT, type ServiceContext, unwrapSupabaseError } from "./base";
import { NotificationService } from "./notification.service";

export interface SalaryComponentSpec {
  code: string;
  name: string;
  type: "earning" | "deduction" | "employer_contribution" | "reimbursement";
  mode: "fixed" | "percent_of_ctc" | "percent_of_basic" | "balancing";
  value: number;
}

export function computeMonthlyBreakdownFromCtc(
  annualCtcPaise: number,
  components: SalaryComponentSpec[]
): Array<{ code: string; name: string; type: string; monthlyPaise: number }> {
  const monthlyTotal = Math.round(annualCtcPaise / 12);
  let basicPaise = Math.round(monthlyTotal * 0.4);
  const explicitBasic = components.find((c) => c.code === "BASIC");
  if (explicitBasic) {
    basicPaise =
      explicitBasic.mode === "fixed"
        ? Math.round(explicitBasic.value * 100)
        : Math.round((monthlyTotal * explicitBasic.value) / 100);
  }

  let assignedEarnings = 0;
  const rows: Array<{ code: string; name: string; type: string; monthlyPaise: number; balancing?: boolean }> = [];

  for (const comp of components) {
    if (comp.type !== "earning") continue;
    if (comp.mode === "balancing") {
      rows.push({ code: comp.code, name: comp.name, type: comp.type, monthlyPaise: 0, balancing: true });
      continue;
    }
    let paise = 0;
    if (comp.code === "BASIC") paise = basicPaise;
    else if (comp.mode === "fixed") paise = Math.round(comp.value * 100);
    else if (comp.mode === "percent_of_ctc") paise = Math.round((monthlyTotal * comp.value) / 100);
    else if (comp.mode === "percent_of_basic") paise = Math.round((basicPaise * comp.value) / 100);
    assignedEarnings += paise;
    rows.push({ code: comp.code, name: comp.name, type: comp.type, monthlyPaise: paise });
  }

  const balancingRow = rows.find((r) => r.balancing);
  if (balancingRow) {
    balancingRow.monthlyPaise = Math.max(0, monthlyTotal - assignedEarnings);
  } else if (rows.length === 0) {
    rows.push({ code: "BASIC", name: "Consolidated Pay", type: "earning", monthlyPaise: monthlyTotal });
  }

  return rows.map(({ code, name, type, monthlyPaise }) => ({ code, name, type, monthlyPaise }));
}

export class PayrollService {
  static async listSalaryComponents(ctx: ServiceContext) {
    requirePermission(ctx.actor, "salary:read");
    const res = await ctx.db.from("salary_components").select("*").order("display_order", { ascending: true });
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load salary components");
  }

  static async listSalaryStructures(ctx: ServiceContext) {
    requirePermission(ctx.actor, "salary:read");
    const res = await ctx.db.from("salary_structures").select("*").order("name", { ascending: true });
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load salary structures");
  }

  static async createSalaryStructure(
    ctx: ServiceContext,
    input: { code: string; name: string; description?: string | null; components: SalaryComponentSpec[] }
  ) {
    requirePermission(ctx.actor, "salary:manage");
    const code = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "-");
    if (code.length < 2 || input.name.trim().length < 2) {
      throw new AppError("VALIDATION_ERROR", "Structure code and name are required.", 400);
    }
    const res = await ctx.db
      .from("salary_structures")
      .insert({
        code,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        components: input.components,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to create salary structure");
  }

  static async listStatutoryRules(ctx: ServiceContext) {
    requirePermission(ctx.actor, "payroll:read");
    const res = await ctx.db.from("payroll_statutory_rules").select("*").order("rule_code", { ascending: true });
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load statutory rules");
  }

  static async updateStatutoryRule(
    ctx: ServiceContext,
    ruleCode: string,
    input: { config: Record<string, unknown>; isEnabled: boolean; effectiveFrom?: string | null }
  ) {
    requirePermission(ctx.actor, "payroll:approve");
    const res = await ctx.db
      .from("payroll_statutory_rules")
      .update({
        config: input.config,
        is_enabled: input.isEnabled,
        is_configured_by_admin: true,
        effective_from: input.effectiveFrom || toIstDateString(),
        updated_by: ctx.actor.userId
      })
      .eq("rule_code", ruleCode.toUpperCase())
      .select("*")
      .single();
    const updated = unwrapSupabaseError(res, "Statutory rule not found");
    await AuditService.record(ctx, {
      action: "payroll.statutory_rule_updated",
      entityType: "payroll_statutory_rule",
      entityId: String(updated.id),
      afterData: { rule_code: ruleCode, is_enabled: input.isEnabled }
    });
    return updated;
  }

  static async listEmployeeCompensations(ctx: ServiceContext, employeeId?: string) {
    assertActiveActor(ctx.actor);
    if (employeeId && employeeId === ctx.actor.userId) {
      // Self can read own compensation
    } else {
      requirePermission(ctx.actor, "salary:read");
    }
    let query = ctx.db
      .from("employee_compensation")
      .select("*, employee:profiles!employee_compensation_employee_id_fkey(id, employee_code, full_name, designation, department, employment_status), structure:salary_structures(id, code, name)")
      .order("effective_from", { ascending: false })
      .limit(LIST_LIMIT);
    if (employeeId) {
      assertValidUuid(employeeId, "employee");
      query = query.eq("employee_id", employeeId);
    }
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load employee compensation");
  }

  static async assignEmployeeCompensation(
    ctx: ServiceContext,
    input: {
      employeeId: string;
      structureId?: string | null;
      annualCtcRupees: number;
      effectiveFrom: string;
      revisionReason: string;
    }
  ) {
    requirePermission(ctx.actor, "salary:manage");
    assertValidUuid(input.employeeId, "employee");
    if (!Number.isFinite(input.annualCtcRupees) || input.annualCtcRupees < 0) {
      throw new AppError("VALIDATION_ERROR", "Annual CTC must be zero or positive.", 400);
    }
    const annualCtcPaise = Math.round(input.annualCtcRupees * 100);
    let specs: SalaryComponentSpec[] = [
      { code: "BASIC", name: "Basic Pay", type: "earning", mode: "percent_of_ctc", value: 40 },
      { code: "HRA", name: "House Rent Allowance", type: "earning", mode: "percent_of_basic", value: 50 },
      { code: "SPECIAL", name: "Special Allowance", type: "earning", mode: "balancing", value: 0 }
    ];
    if (input.structureId) {
      assertValidUuid(input.structureId, "salary structure");
      const sRes = await ctx.db.from("salary_structures").select("components").eq("id", input.structureId).single();
      if (sRes.data && Array.isArray(sRes.data.components)) {
        specs = sRes.data.components as SalaryComponentSpec[];
      }
    }
    const breakdown = computeMonthlyBreakdownFromCtc(annualCtcPaise, specs);
    const monthlyGrossPaise = breakdown.reduce((s, r) => s + r.monthlyPaise, 0);

    // Deactivate prior active compensation records for this employee cleanly
    await ctx.db
      .from("employee_compensation")
      .update({ is_active: false, effective_to: input.effectiveFrom })
      .eq("employee_id", input.employeeId)
      .eq("is_active", true);

    const ins = await ctx.db
      .from("employee_compensation")
      .insert({
        employee_id: input.employeeId,
        structure_id: input.structureId ?? null,
        annual_ctc_paise: annualCtcPaise,
        monthly_gross_paise: monthlyGrossPaise,
        components_breakdown: breakdown,
        effective_from: input.effectiveFrom,
        is_active: true,
        revision_reason: input.revisionReason.trim(),
        approved_by: ctx.actor.userId,
        approved_at: new Date().toISOString(),
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    const created = unwrapSupabaseError(ins, "Unable to assign salary structure");

    await ctx.db
      .from("employee_private")
      .upsert({ employee_id: input.employeeId, salary_ctc_paise: annualCtcPaise, created_by: ctx.actor.userId }, { onConflict: "employee_id" });

    await AuditService.record(ctx, {
      action: "payroll.compensation_assigned",
      entityType: "employee_compensation",
      entityId: String(created.id),
      reason: input.revisionReason,
      afterData: { employee_id: input.employeeId, annual_ctc_paise: annualCtcPaise, effective_from: input.effectiveFrom }
    });
    return created;
  }

  static async listPayrollPeriods(ctx: ServiceContext) {
    requirePermission(ctx.actor, "payroll:read");
    const res = await ctx.db
      .from("payroll_periods")
      .select("*")
      .order("year", { ascending: false })
      .order("month", { ascending: false })
      .limit(36);
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load payroll periods");
  }

  static async createPayrollPeriod(ctx: ServiceContext, input: { year: number; month: number; workingDays?: number; notes?: string | null }) {
    requirePermission(ctx.actor, "payroll:manage");
    const year = Number(input.year);
    const month = Number(input.month);
    if (!Number.isInteger(year) || year < 2020 || !Number.isInteger(month) || month < 1 || month > 12) {
      throw new AppError("VALIDATION_ERROR", "Valid year and month (1-12) are required.", 400);
    }
    const startDate = `${year}-${String(month).padStart(2, "0")}-01`;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const endDate = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
    const periodCode = `${year}-${String(month).padStart(2, "0")}`;

    const res = await ctx.db
      .from("payroll_periods")
      .insert({
        period_code: periodCode,
        year,
        month,
        start_date: startDate,
        end_date: endDate,
        working_days: input.workingDays ?? 22,
        status: "draft",
        notes: input.notes?.trim() || null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    const created = unwrapSupabaseError(res, "Unable to create payroll period");
    await AuditService.record(ctx, {
      action: "payroll.period_created",
      entityType: "payroll_period",
      entityId: String(created.id),
      afterData: { period_code: periodCode }
    });
    return created;
  }

  static async getPayrollPeriodDetails(ctx: ServiceContext, periodId: string) {
    requirePermission(ctx.actor, "payroll:read");
    assertValidUuid(periodId, "payroll period");
    const [periodRes, itemsRes, payslipsRes] = await Promise.all([
      ctx.db.from("payroll_periods").select("*").eq("id", periodId).single(),
      ctx.db
        .from("payroll_items")
        .select("*, employee:profiles!payroll_items_employee_id_fkey(id, employee_code, full_name, department, designation)")
        .eq("payroll_period_id", periodId)
        .order("created_at", { ascending: true }),
      ctx.db.from("payslips").select("id, payslip_number, employee_id, file_id, published_at").eq("payroll_period_id", periodId)
    ]);
    return {
      period: unwrapSupabaseError(periodRes, "Payroll period not found"),
      items: unwrapSupabaseError({ data: itemsRes.data ?? [], error: itemsRes.error }, "Unable to load payroll items"),
      payslips: payslipsRes.data ?? []
    };
  }

  /**
   * Computes draft payroll items cleanly from Supabase active employee compensations,
   * attendance intervals/records, unpaid leaves, approved reimbursements, and Admin-enabled statutory rules.
   */
  static async calculatePayrollPeriod(ctx: ServiceContext, periodId: string) {
    requirePermission(ctx.actor, "payroll:manage");
    assertValidUuid(periodId, "payroll period");

    const periodRes = await ctx.db.from("payroll_periods").select("*").eq("id", periodId).single();
    const period = unwrapSupabaseError<Record<string, unknown>>(periodRes, "Payroll period not found");
    if (["locked", "paid", "published"].includes(String(period.status))) {
      throw new AppError("PAYROLL_LOCKED", "Cannot recalculate a locked or published payroll period.", 409);
    }

    const startDate = String(period.start_date);
    const endDate = String(period.end_date);
    const calendarDays = Math.max(1, Math.round((new Date(`${endDate}T00:00:00Z`).getTime() - new Date(`${startDate}T00:00:00Z`).getTime()) / 86_400_000) + 1);

    const [empRes, compRes, attRes, leaveRes, reimbRes, statRes, existingItemsRes] = await Promise.all([
      ctx.db.from("profiles").select("id, employee_code, full_name, role, employment_status, joining_date, exit_date").in("employment_status", ["active", "on_notice"]),
      ctx.db.from("employee_compensation").select("*").eq("is_active", true),
      ctx.db.from("attendance_records").select("user_id, attendance_date, status, overtime_minutes").gte("attendance_date", startDate).lte("attendance_date", endDate),
      ctx.db.from("leave_requests").select("user_id, leave_type, total_days, status").eq("status", "approved").lte("start_date", endDate).gte("end_date", startDate),
      ctx.db.from("reimbursement_claims").select("id, employee_id, amount_paise").eq("status", "approved").is("payroll_item_id", null),
      ctx.db.from("payroll_statutory_rules").select("rule_code, is_enabled, is_configured_by_admin, config"),
      ctx.db.from("payroll_items").select("*").eq("payroll_period_id", periodId)
    ]);

    const employees = (empRes.data ?? []) as Array<Record<string, unknown>>;
    const compMap = new Map<string, Record<string, unknown>>();
    for (const c of (compRes.data ?? []) as Array<Record<string, unknown>>) {
      compMap.set(String(c.employee_id), c);
    }
    const existingMap = new Map<string, Record<string, unknown>>();
    for (const it of (existingItemsRes.data ?? []) as Array<Record<string, unknown>>) {
      existingMap.set(String(it.employee_id), it);
    }

    const statRules = new Map<string, { enabled: boolean; config: Record<string, unknown> }>();
    for (const s of (statRes.data ?? []) as Array<Record<string, unknown>>) {
      statRules.set(String(s.rule_code), {
        enabled: Boolean(s.is_enabled && s.is_configured_by_admin),
        config: (s.config ?? {}) as Record<string, unknown>
      });
    }

    const attByUser = new Map<string, Array<Record<string, unknown>>>();
    for (const a of (attRes.data ?? []) as Array<Record<string, unknown>>) {
      const uid = String(a.user_id);
      if (!attByUser.has(uid)) attByUser.set(uid, []);
      attByUser.get(uid)!.push(a);
    }

    const leaveByUser = new Map<string, { paid: number; lop: number }>();
    for (const l of (leaveRes.data ?? []) as Array<Record<string, unknown>>) {
      const uid = String(l.user_id);
      const cur = leaveByUser.get(uid) ?? { paid: 0, lop: 0 };
      const d = Number(l.total_days ?? 0);
      if (String(l.leave_type) === "unpaid") cur.lop += d;
      else cur.paid += d;
      leaveByUser.set(uid, cur);
    }

    const reimbByUser = new Map<string, Array<{ id: string; amount: number }>>();
    for (const r of (reimbRes.data ?? []) as Array<Record<string, unknown>>) {
      const uid = String(r.employee_id);
      if (!reimbByUser.has(uid)) reimbByUser.set(uid, []);
      reimbByUser.get(uid)!.push({ id: String(r.id), amount: Number(r.amount_paise ?? 0) });
    }

    let processedCount = 0;
    for (const emp of employees) {
      const empId = String(emp.id);
      const comp = compMap.get(empId);
      const prev = existingMap.get(empId);
      const attRows = attByUser.get(empId) ?? [];
      const leaves = leaveByUser.get(empId) ?? { paid: 0, lop: 0 };

      let presentDays = 0;
      let overtimeMinutes = 0;
      let explicitAbsences = 0;
      for (const a of attRows) {
        const st = String(a.status);
        overtimeMinutes += Number(a.overtime_minutes ?? 0);
        if (st === "present" || st === "late_check_in" || st === "early_check_out") presentDays += 1;
        else if (st === "half_day") presentDays += 0.5;
        else if (st === "absent") explicitAbsences += 1;
      }

      const lopDays = Math.min(calendarDays, leaves.lop + explicitAbsences);
      const payableDays = Math.max(0, calendarDays - lopDays);
      const baseMonthlyGross = Number(comp?.monthly_gross_paise ?? 0);
      const rawBreakdown = Array.isArray(comp?.components_breakdown)
        ? (comp!.components_breakdown as Array<{ code: string; name: string; type: string; monthlyPaise: number }>)
        : [];

      const prorationRatio = payableDays / calendarDays;
      const earnings: Array<{ code: string; name: string; amountPaise: number }> = rawBreakdown.map((b) => ({
        code: b.code,
        name: b.name,
        amountPaise: Math.round(Number(b.monthlyPaise ?? 0) * prorationRatio)
      }));

      const bonusPaise = Number(prev?.bonus_paise ?? 0);
      const arrearsPaise = Number(prev?.arrears_paise ?? 0);
      const otherDedPaise = Number(prev?.other_deductions_paise ?? 0);
      const tdsPaise = Number(prev?.tds_paise ?? 0);
      const reimbs = reimbByUser.get(empId) ?? [];
      const reimbursementsPaise = reimbs.reduce((s, x) => s + x.amount, 0);

      if (bonusPaise > 0) earnings.push({ code: "BONUS", name: "Bonus / Variable Pay", amountPaise: bonusPaise });
      if (arrearsPaise > 0) earnings.push({ code: "ARREARS", name: "Salary Arrears", amountPaise: arrearsPaise });
      if (reimbursementsPaise > 0) earnings.push({ code: "REIMBURSEMENT", name: "Approved Reimbursements", amountPaise: reimbursementsPaise });

      const proratedBasic = earnings.find((e) => e.code === "BASIC")?.amountPaise ?? 0;
      const grossEarnings = earnings.reduce((s, e) => s + e.amountPaise, 0);
      const lopDeductionPaise = Math.max(0, baseMonthlyGross - rawBreakdown.reduce((s, b) => s + Math.round(Number(b.monthlyPaise ?? 0) * prorationRatio), 0));

      const deductions: Array<{ code: string; name: string; amountPaise: number }> = [];
      const epfRule = statRules.get("EPF");
      if (epfRule?.enabled && proratedBasic > 0) {
        const pct = Number(epfRule.config.employee_pct ?? 0);
        const cap = Number(epfRule.config.wage_ceiling_paise ?? proratedBasic);
        const pfWage = cap > 0 ? Math.min(proratedBasic, cap) : proratedBasic;
        const amt = Math.round((pfWage * pct) / 100);
        if (amt > 0) deductions.push({ code: "EPF_EMP", name: "Provident Fund (EPF)", amountPaise: amt });
      }
      const esicRule = statRules.get("ESIC");
      if (esicRule?.enabled && grossEarnings > 0) {
        const ceiling = Number(esicRule.config.gross_ceiling_paise ?? 2100000);
        const pct = Number(esicRule.config.employee_pct ?? 0);
        if (grossEarnings <= ceiling) {
          const amt = Math.round((grossEarnings * pct) / 100);
          if (amt > 0) deductions.push({ code: "ESIC_EMP", name: "ESIC Contribution", amountPaise: amt });
        }
      }
      const ptRule = statRules.get("PT");
      if (ptRule?.enabled && grossEarnings > 0) {
        const amt = Math.round(Number(ptRule.config.monthly_fixed_paise ?? 0));
        if (amt > 0) deductions.push({ code: "PROF_TAX", name: "Professional Tax", amountPaise: amt });
      }
      if (tdsPaise > 0) deductions.push({ code: "TDS", name: "TDS Withholding", amountPaise: tdsPaise });
      if (otherDedPaise > 0) deductions.push({ code: "OTHER_DED", name: "Other Authorized Deduction", amountPaise: otherDedPaise });

      const totalDeductions = deductions.reduce((s, d) => s + d.amountPaise, 0);
      const netPay = Math.max(0, grossEarnings - totalDeductions);

      const upsertRes = await ctx.db
        .from("payroll_items")
        .upsert(
          {
            payroll_period_id: periodId,
            employee_id: empId,
            compensation_id: comp ? String(comp.id) : null,
            calendar_days: calendarDays,
            payable_days: payableDays,
            present_days: presentDays,
            paid_leave_days: leaves.paid,
            lop_days: lopDays,
            overtime_minutes: overtimeMinutes,
            earnings,
            deductions,
            reimbursements_paise: reimbursementsPaise,
            arrears_paise: arrearsPaise,
            bonus_paise: bonusPaise,
            other_deductions_paise: otherDedPaise,
            tds_paise: tdsPaise,
            lop_deduction_paise: lopDeductionPaise,
            gross_earnings_paise: grossEarnings,
            total_deductions_paise: totalDeductions,
            net_pay_paise: netPay,
            calculation_notes: comp ? null : "No active compensation structure assigned yet"
          },
          { onConflict: "payroll_period_id,employee_id" }
        )
        .select("id")
        .single();

      if (upsertRes.data && reimbs.length > 0) {
        await ctx.db
          .from("reimbursement_claims")
          .update({ payroll_item_id: String((upsertRes.data as { id: string }).id) })
          .in("id", reimbs.map((r) => r.id));
      }
      processedCount += 1;
    }

    await ctx.db
      .from("payroll_periods")
      .update({ status: "calculated", calculated_by: ctx.actor.userId, calculated_at: new Date().toISOString() })
      .eq("id", periodId);

    await AuditService.record(ctx, {
      action: "payroll.calculated",
      entityType: "payroll_period",
      entityId: periodId,
      afterData: { period_code: period.period_code, employees_processed: processedCount }
    });
    return { periodId, employeesProcessed: processedCount };
  }

  static async updatePayrollItemAdjustment(
    ctx: ServiceContext,
    itemId: string,
    input: { bonusRupees?: number; arrearsRupees?: number; otherDeductionsRupees?: number; tdsRupees?: number; isHeld?: boolean; holdReason?: string | null }
  ) {
    requirePermission(ctx.actor, "payroll:manage");
    assertValidUuid(itemId, "payroll item");

    const curRes = await ctx.db
      .from("payroll_items")
      .select("*, period:payroll_periods(status)")
      .eq("id", itemId)
      .single();
    const cur = unwrapSupabaseError<Record<string, unknown>>(curRes, "Payroll item not found");
    const periodStatus = String((cur.period as { status?: string } | null)?.status ?? "draft");
    if (["locked", "paid", "published"].includes(periodStatus)) {
      throw new AppError("PAYROLL_LOCKED", "Locked payroll items cannot be edited.", 409);
    }

    const bonusPaise = input.bonusRupees !== undefined ? Math.round(input.bonusRupees * 100) : Number(cur.bonus_paise ?? 0);
    const arrearsPaise = input.arrearsRupees !== undefined ? Math.round(input.arrearsRupees * 100) : Number(cur.arrears_paise ?? 0);
    const otherDedPaise = input.otherDeductionsRupees !== undefined ? Math.round(input.otherDeductionsRupees * 100) : Number(cur.other_deductions_paise ?? 0);
    const tdsPaise = input.tdsRupees !== undefined ? Math.round(input.tdsRupees * 100) : Number(cur.tds_paise ?? 0);
    for (const val of [bonusPaise, arrearsPaise, otherDedPaise, tdsPaise]) {
      if (!Number.isFinite(val) || val < 0) {
        throw new AppError("VALIDATION_ERROR", "Payroll adjustments must be non-negative finite amounts.", 400);
      }
    }

    const baseEarnings = ((cur.earnings as Array<{ code: string; name: string; amountPaise: number }>) ?? []).filter(
      (e) => e.code !== "BONUS" && e.code !== "ARREARS"
    );
    if (bonusPaise > 0) baseEarnings.push({ code: "BONUS", name: "Bonus / Variable Pay", amountPaise: bonusPaise });
    if (arrearsPaise > 0) baseEarnings.push({ code: "ARREARS", name: "Salary Arrears", amountPaise: arrearsPaise });

    const baseDeds = ((cur.deductions as Array<{ code: string; name: string; amountPaise: number }>) ?? []).filter(
      (d) => d.code !== "OTHER_DED" && d.code !== "TDS"
    );
    if (tdsPaise > 0) baseDeds.push({ code: "TDS", name: "TDS Withholding", amountPaise: tdsPaise });
    if (otherDedPaise > 0) baseDeds.push({ code: "OTHER_DED", name: "Other Authorized Deduction", amountPaise: otherDedPaise });

    const gross = baseEarnings.reduce((s, e) => s + Number(e.amountPaise ?? 0), 0);
    const totalDed = baseDeds.reduce((s, d) => s + Number(d.amountPaise ?? 0), 0);
    const net = Math.max(0, gross - totalDed);

    const upd = await ctx.db
      .from("payroll_items")
      .update({
        bonus_paise: bonusPaise,
        arrears_paise: arrearsPaise,
        other_deductions_paise: otherDedPaise,
        tds_paise: tdsPaise,
        earnings: baseEarnings,
        deductions: baseDeds,
        gross_earnings_paise: gross,
        total_deductions_paise: totalDed,
        net_pay_paise: net,
        is_held: input.isHeld !== undefined ? input.isHeld : Boolean(cur.is_held),
        hold_reason: input.holdReason !== undefined ? input.holdReason : cur.hold_reason
      })
      .eq("id", itemId)
      .select("*")
      .single();
    return unwrapSupabaseError(upd, "Unable to update payroll adjustment");
  }

  static async transitionPayrollPeriod(
    ctx: ServiceContext,
    periodId: string,
    action: "submit_approval" | "approve" | "lock" | "mark_paid" | "publish"
  ) {
    assertValidUuid(periodId, "payroll period");
    const periodRes = await ctx.db.from("payroll_periods").select("*").eq("id", periodId).single();
    const period = unwrapSupabaseError<Record<string, unknown>>(periodRes, "Payroll period not found");
    const status = String(period.status);
    const nowIso = new Date().toISOString();

    if (action === "submit_approval") {
      requirePermission(ctx.actor, "payroll:manage");
      if (status !== "calculated") throw new AppError("INVALID_STATE", "Calculate payroll first.", 409);
      const upd = await ctx.db.from("payroll_periods").update({ status: "pending_approval" }).eq("id", periodId).select("*").single();
      return unwrapSupabaseError(upd, "Unable to submit payroll for approval");
    }

    if (action === "approve") {
      requirePermission(ctx.actor, "payroll:approve");
      if (status !== "pending_approval" && status !== "calculated") {
        throw new AppError("INVALID_STATE", "Only calculated/pending periods can be approved.", 409);
      }
      const upd = await ctx.db
        .from("payroll_periods")
        .update({ status: "approved", approved_by: ctx.actor.userId, approved_at: nowIso })
        .eq("id", periodId)
        .select("*")
        .single();
      const approved = unwrapSupabaseError(upd, "Unable to approve payroll");
      await AuditService.record(ctx, { action: "payroll.approved", entityType: "payroll_period", entityId: periodId });
      return approved;
    }

    if (action === "lock") {
      requirePermission(ctx.actor, "payroll:approve");
      if (status !== "approved") throw new AppError("INVALID_STATE", "Payroll must be approved before locking.", 409);
      const upd = await ctx.db
        .from("payroll_periods")
        .update({ status: "locked", locked_by: ctx.actor.userId, locked_at: nowIso })
        .eq("id", periodId)
        .select("*")
        .single();
      const locked = unwrapSupabaseError(upd, "Unable to lock payroll");
      await AuditService.record(ctx, { action: "payroll.locked", entityType: "payroll_period", entityId: periodId });
      return locked;
    }

    if (action === "mark_paid") {
      requirePermission(ctx.actor, "payroll:publish");
      if (status !== "locked") throw new AppError("INVALID_STATE", "Lock payroll before marking paid.", 409);
      const itemsRes = await ctx.db.from("payroll_items").select("id").eq("payroll_period_id", periodId);
      const itemIds = (itemsRes.data ?? []).map((x) => String((x as { id: string }).id));
      if (itemIds.length > 0) {
        await ctx.db.from("reimbursement_claims").update({ status: "paid" }).in("payroll_item_id", itemIds);
      }
      const upd = await ctx.db.from("payroll_periods").update({ status: "paid", paid_at: nowIso }).eq("id", periodId).select("*").single();
      return unwrapSupabaseError(upd, "Unable to mark payroll paid");
    }

    // Publish payslips -> generates official PDF files & uploads each to Cloudflare R2
    requirePermission(ctx.actor, "payroll:publish");
    if (status !== "locked" && status !== "paid" && status !== "published") {
      throw new AppError("INVALID_STATE", "Payroll must be locked or paid before publishing payslips.", 409);
    }

    const itemsRes = await ctx.db
      .from("payroll_items")
      .select("*, employee:profiles!payroll_items_employee_id_fkey(id, employee_code, full_name, designation, department, joining_date)")
      .eq("payroll_period_id", periodId)
      .eq("is_held", false);
    const items = (itemsRes.data ?? []) as Array<Record<string, unknown>>;

    let generated = 0;
    for (const item of items) {
      const empId = String(item.employee_id);
      const emp = (item.employee ?? {}) as Record<string, unknown>;
      const empCode = String(emp.employee_code ?? empId.slice(0, 8));
      const periodCode = String(period.period_code);

      const existingSlip = await ctx.db.from("payslips").select("id").eq("payroll_item_id", String(item.id)).maybeSingle();
      if (existingSlip.data) continue;

      const privRes = await ctx.db
        .from("employee_private")
        .select("bank_name, bank_account_last4, pan_number, uan_number")
        .eq("employee_id", empId)
        .maybeSingle<Record<string, unknown>>();
      const priv = privRes.data ?? {};
      const maskedPan = typeof priv.pan_number === "string" && priv.pan_number.length >= 6
        ? `${priv.pan_number.slice(0, 2)}****${priv.pan_number.slice(-2)}`
        : "Not Provided";

      const slipNum = `PS-${periodCode.replace("-", "")}-${empCode}`;
      const earnings = (item.earnings ?? []) as Array<{ name: string; amountPaise: number }>;
      const deductions = (item.deductions ?? []) as Array<{ name: string; amountPaise: number }>;
      const maxRows = Math.max(earnings.length, deductions.length, 1);
      const tableRows = Array.from({ length: maxRows }, (_, i) => ({
        leftLabel: earnings[i]?.name ?? "",
        leftValue: earnings[i] ? formatInrAscii(earnings[i].amountPaise) : "",
        rightLabel: deductions[i]?.name ?? "",
        rightValue: deductions[i] ? formatInrAscii(deductions[i].amountPaise) : ""
      }));
      tableRows.push({
        leftLabel: "Gross Earnings",
        leftValue: formatInrAscii(Number(item.gross_earnings_paise ?? 0)),
        rightLabel: "Total Deductions",
        rightValue: formatInrAscii(Number(item.total_deductions_paise ?? 0)),
        isTotal: true
      } as never);

      const pdfBytes = buildStructuredPdf({
        companyName: "Esperance Tech Pvt. Ltd.",
        companySubtitle: "Esperance Operating System (EOS) · Payroll Division",
        documentTitle: `PAYSLIP — ${periodCode}`,
        referenceLabel: `Slip No: ${slipNum}`,
        badgeText: "CONFIDENTIAL",
        metadataPairs: [
          { label: "Employee Name", value: String(emp.full_name ?? "Employee") },
          { label: "Employee ID", value: empCode },
          { label: "Department", value: String(emp.department ?? "-") },
          { label: "Designation", value: String(emp.designation ?? "-") },
          { label: "Payable Days", value: `${String(item.payable_days)} / ${String(item.calendar_days)} (LOP: ${String(item.lop_days)})` },
          { label: "PAN (Masked)", value: maskedPan },
          { label: "Bank Account", value: priv.bank_name ? `${String(priv.bank_name)} ·••${String(priv.bank_account_last4 ?? "")}` : "Not Recorded" },
          { label: "UAN", value: String(priv.uan_number ?? "N/A") }
        ],
        table: {
          leftHeader: "EARNINGS",
          rightHeader: "DEDUCTIONS",
          rows: tableRows
        },
        highlightBox: {
          label: "NET PAYABLE AMOUNT",
          primaryValue: formatInrAscii(Number(item.net_pay_paise ?? 0)),
          secondaryText: `${formatInrAmountInWords(Number(item.net_pay_paise ?? 0))} (${String(period.start_date)} to ${String(period.end_date)})`
        },
        footerLines: [
          `Generated by Esperance Operating System on ${toIstDateString()} IST. Reference: ${slipNum}`,
          "This is a system-verified digital payslip stored securely in private EOS storage."
        ]
      });

      const stored = await storeGeneratedPrivatePdf({
        db: ctx.db,
        actorId: ctx.actor.userId,
        ownerId: empId,
        scope: "hr_confidential",
        entityType: "payslip",
        entityId: String(item.id),
        subfolder: "payroll",
        filename: `${slipNum}.pdf`,
        bytes: pdfBytes
      });

      await ctx.db.from("payslips").insert({
        payslip_number: slipNum,
        payroll_item_id: String(item.id),
        payroll_period_id: periodId,
        employee_id: empId,
        period_code: periodCode,
        r2_file_key: stored.objectKey,
        file_id: stored.fileId,
        snapshot: {
          employee_code: empCode,
          full_name: emp.full_name,
          gross_earnings_paise: item.gross_earnings_paise,
          total_deductions_paise: item.total_deductions_paise,
          net_pay_paise: item.net_pay_paise,
          payable_days: item.payable_days,
          lop_days: item.lop_days
        },
        published_by: ctx.actor.userId,
        published_at: nowIso
      });

      await NotificationService.dispatch(ctx, {
        recipientId: empId,
        category: "payroll",
        eventType: "payslip_published",
        title: `Payslip Published (${periodCode})`,
        message: `Your payslip ${slipNum} (${formatInrFromPaise(Number(item.net_pay_paise ?? 0))}) is ready in My HR.`,
        entityType: "payslip",
        entityId: String(item.id),
        actionPath: "/my-hr"
      });
      generated += 1;
    }

    await ctx.db
      .from("payroll_periods")
      .update({ status: "published", published_by: ctx.actor.userId, published_at: nowIso })
      .eq("id", periodId);

    await AuditService.record(ctx, {
      action: "payroll.payslips_published",
      entityType: "payroll_period",
      entityId: periodId,
      afterData: { generated_payslips: generated }
    });
    return { periodId, payslipsGenerated: generated };
  }

  static async listPayslips(ctx: ServiceContext, employeeId?: string) {
    const scope = requirePermission(ctx.actor, "payslip:read");
    let query = ctx.db
      .from("payslips")
      .select("*, employee:profiles!payslips_employee_id_fkey(id, employee_code, full_name, department)")
      .order("period_code", { ascending: false })
      .limit(LIST_LIMIT);
    if (scope === "own") {
      query = query.eq("employee_id", ctx.actor.userId);
    } else if (employeeId) {
      assertValidUuid(employeeId, "employee");
      query = query.eq("employee_id", employeeId);
    }
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load payslips");
  }

  static async listReimbursements(ctx: ServiceContext, onlySelf = false) {
    assertActiveActor(ctx.actor);
    let query = ctx.db
      .from("reimbursement_claims")
      .select("*, employee:profiles!reimbursement_claims_employee_id_fkey(id, employee_code, full_name, department)")
      .order("expense_date", { ascending: false })
      .limit(LIST_LIMIT);
    if (onlySelf || !canPerform(ctx.actor, "reimbursement:manage")) {
      query = query.eq("employee_id", ctx.actor.userId);
    }
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load reimbursement claims");
  }

  static async submitReimbursement(
    ctx: ServiceContext,
    input: { category: string; expenseDate: string; amountRupees: number; description: string; receiptFileId?: string | null; receiptR2Key?: string | null }
  ) {
    assertActiveActor(ctx.actor);
    if (!Number.isFinite(input.amountRupees) || input.amountRupees <= 0) {
      throw new AppError("VALIDATION_ERROR", "Reimbursement amount must be greater than zero.", 400);
    }
    const res = await ctx.db
      .from("reimbursement_claims")
      .insert({
        employee_id: ctx.actor.userId,
        category: input.category,
        expense_date: input.expenseDate,
        amount_paise: Math.round(input.amountRupees * 100),
        description: input.description.trim(),
        receipt_file_id: input.receiptFileId ?? null,
        receipt_r2_key: input.receiptR2Key ?? null,
        status: "pending"
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to submit reimbursement claim");
  }

  static async reviewReimbursement(
    ctx: ServiceContext,
    claimId: string,
    decision: "approved" | "rejected",
    reviewNotes?: string | null
  ) {
    requirePermission(ctx.actor, "reimbursement:manage");
    assertValidUuid(claimId, "reimbursement claim");
    const curRes = await ctx.db.from("reimbursement_claims").select("*").eq("id", claimId).single();
    const cur = unwrapSupabaseError<Record<string, unknown>>(curRes, "Reimbursement claim not found");
    if (cur.status !== "pending") {
      throw new AppError("INVALID_STATE", "Only pending claims can be reviewed.", 409);
    }
    const upd = await ctx.db
      .from("reimbursement_claims")
      .update({
        status: decision,
        reviewed_by: ctx.actor.userId,
        reviewed_at: new Date().toISOString(),
        review_notes: reviewNotes?.trim() || null
      })
      .eq("id", claimId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(upd, "Unable to review reimbursement claim");
    await NotificationService.dispatch(ctx, {
      recipientId: String(cur.employee_id),
      category: "payroll",
      eventType: `reimbursement_${decision}`,
      title: `Reimbursement ${decision === "approved" ? "Approved" : "Rejected"}`,
      message: `Your expense claim (${formatInrFromPaise(Number(cur.amount_paise ?? 0))}) was ${decision}.`,
      entityType: "reimbursement_claim",
      entityId: claimId,
      actionPath: "/my-hr"
    });
    return updated;
  }
}
