import { requirePermission } from "@ba/authorization";
import { AppError } from "@ba/utils";
import { AuditService } from "./audit.service";
import { assertValidUuid, getTeamMemberIds, LIST_LIMIT, type ServiceContext, unwrapSupabaseError } from "./base";
import { NotificationService } from "./notification.service";

export class LeavePolicyService {
  static async listLeaveTypes(ctx: ServiceContext) {
    const res = await ctx.db
      .from("leave_types")
      .select("*")
      .order("is_paid", { ascending: false })
      .order("name", { ascending: true });
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load leave types");
  }

  static async upsertLeaveType(
    ctx: ServiceContext,
    input: {
      code: string;
      name: string;
      isPaid: boolean;
      annualQuotaDays: number;
      monthlyAccrualDays: number;
      maxCarryForwardDays: number;
      allowHalfDay: boolean;
      requiresDocument?: boolean;
      isActive?: boolean;
      description?: string | null;
    }
  ) {
    requirePermission(ctx.actor, "leave_policy:manage");
    const code = input.code.trim().toLowerCase().replace(/[^a-z0-9_]/g, "_");
    if (code.length < 2 || input.name.trim().length < 2) {
      throw new AppError("VALIDATION_ERROR", "Valid leave type code and name are required.", 400);
    }
    const res = await ctx.db
      .from("leave_types")
      .upsert(
        {
          code,
          name: input.name.trim(),
          is_paid: input.isPaid,
          annual_quota_days: Math.max(0, input.annualQuotaDays),
          monthly_accrual_days: Math.max(0, input.monthlyAccrualDays),
          max_carry_forward_days: Math.max(0, input.maxCarryForwardDays),
          allow_half_day: input.allowHalfDay,
          requires_document: Boolean(input.requiresDocument),
          is_active: input.isActive ?? true,
          description: input.description?.trim() || null
        },
        { onConflict: "code" }
      )
      .select("*")
      .single();
    const saved = unwrapSupabaseError(res, "Unable to save leave policy");
    await AuditService.record(ctx, {
      action: "hr.leave_type_saved",
      entityType: "leave_type",
      afterData: { code, annual_quota_days: input.annualQuotaDays, is_paid: input.isPaid }
    });
    return saved;
  }

  static async ensureAndGetBalances(
    ctx: ServiceContext,
    employeeId: string,
    year: number = new Date().getUTCFullYear()
  ) {
    assertValidUuid(employeeId, "employee");
    const isSelf = employeeId === ctx.actor.userId;
    if (!isSelf && ctx.actor.role !== "admin" && ctx.actor.role !== "hr" && ctx.actor.role !== "ops_manager") {
      if (ctx.actor.role === "manager") {
        const team = await getTeamMemberIds(ctx);
        if (!team.includes(employeeId)) {
          throw new AppError("FORBIDDEN", "You can only view leave balances for your team.", 403);
        }
      } else {
        throw new AppError("FORBIDDEN", "Not authorized to inspect employee leave balances.", 403);
      }
    }

    const [balRes, types] = await Promise.all([
      ctx.db
        .from("leave_balances")
        .select("*, type_info:leave_types(code, name, is_paid, allow_half_day)")
        .eq("user_id", employeeId)
        .eq("year", year),
      LeavePolicyService.listLeaveTypes(ctx)
    ]);

    const existing = (balRes.data ?? []) as Array<Record<string, unknown>>;
    const existingCodes = new Set(existing.map((b) => String(b.leave_type)));
    const activeTypes = (types as Array<Record<string, unknown>>).filter((t) => t.is_active !== false);

    // Initialize missing active leave types lazily when HR/Admin or employee opens balances
    const missing = activeTypes.filter((t) => !existingCodes.has(String(t.code)));
    if (missing.length > 0 && (ctx.actor.role === "admin" || ctx.actor.role === "hr" || isSelf)) {
      await ctx.db.from("leave_balances").upsert(
        missing.map((t) => ({
          user_id: employeeId,
          leave_type: String(t.code),
          year,
          opening_balance: Number(t.annual_quota_days ?? 0)
        })),
        { onConflict: "user_id,leave_type,year" }
      );
      const reloaded = await ctx.db
        .from("leave_balances")
        .select("*, type_info:leave_types(code, name, is_paid, allow_half_day)")
        .eq("user_id", employeeId)
        .eq("year", year);
      return unwrapSupabaseError({ data: reloaded.data ?? [], error: reloaded.error }, "Unable to load leave balances");
    }

    return existing;
  }

  static async listAllLeaveBalances(ctx: ServiceContext, year: number = new Date().getUTCFullYear()) {
    const scope = requirePermission(ctx.actor, "attendance:read_team");
    let query = ctx.db
      .from("leave_balances")
      .select("*, employee:profiles!leave_balances_user_id_fkey(id, employee_code, full_name, department), type_info:leave_types(code, name, is_paid)")
      .eq("year", year)
      .order("leave_type", { ascending: true })
      .limit(LIST_LIMIT);
    if (scope === "team") {
      const teamIds = await getTeamMemberIds(ctx);
      if (teamIds.length === 0) return [];
      query = query.in("user_id", teamIds);
    } else if (scope === "own") {
      query = query.eq("user_id", ctx.actor.userId);
    }
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load leave balances");
  }

  static async adjustBalance(
    ctx: ServiceContext,
    input: {
      employeeId: string;
      leaveType: string;
      year: number;
      daysDelta: number;
      transactionType?: "opening" | "accrual" | "adjustment" | "carry_forward" | "comp_off_credit" | "encashment";
      reason: string;
    }
  ) {
    requirePermission(ctx.actor, "leave_balance:adjust");
    assertValidUuid(input.employeeId, "employee");
    if (!Number.isFinite(input.daysDelta) || input.daysDelta === 0) {
      throw new AppError("VALIDATION_ERROR", "Adjustment delta must be non-zero.", 400);
    }
    if (input.reason.trim().length < 3) {
      throw new AppError("VALIDATION_ERROR", "Adjustment reason is required.", 400);
    }

    await LeavePolicyService.ensureAndGetBalances(ctx, input.employeeId, input.year);
    const curRes = await ctx.db
      .from("leave_balances")
      .select("*")
      .eq("user_id", input.employeeId)
      .eq("leave_type", input.leaveType)
      .eq("year", input.year)
      .single();
    const cur = unwrapSupabaseError<Record<string, unknown>>(curRes, "Leave balance record not found");

    const nextAdjusted = Number(cur.adjusted_days ?? 0) + input.daysDelta;
    const totalAvailable =
      Number(cur.opening_balance ?? 0) +
      Number(cur.accrued_days ?? 0) +
      Number(cur.carry_forwarded_days ?? 0) +
      nextAdjusted -
      Number(cur.used_days ?? 0);

    await ctx.db
      .from("leave_balances")
      .update({ adjusted_days: nextAdjusted })
      .eq("id", String(cur.id));

    const txRes = await ctx.db
      .from("leave_transactions")
      .insert({
        user_id: input.employeeId,
        leave_type: input.leaveType,
        year: input.year,
        transaction_type: input.transactionType ?? "adjustment",
        days_delta: input.daysDelta,
        balance_after: totalAvailable,
        reason: input.reason.trim(),
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    const tx = unwrapSupabaseError(txRes, "Unable to record leave transaction");

    await AuditService.record(ctx, {
      action: "hr.leave_balance_adjusted",
      entityType: "leave_balance",
      entityId: String(cur.id),
      reason: input.reason,
      afterData: { employee_id: input.employeeId, leave_type: input.leaveType, delta: input.daysDelta, balance_after: totalAvailable }
    });
    return tx;
  }

  static async listLeaveTransactions(ctx: ServiceContext, employeeId: string, year?: number) {
    assertValidUuid(employeeId, "employee");
    if (employeeId !== ctx.actor.userId) {
      requirePermission(ctx.actor, "leave_balance:adjust");
    }
    let query = ctx.db
      .from("leave_transactions")
      .select("*")
      .eq("user_id", employeeId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (year) query = query.eq("year", year);
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load leave ledger");
  }

  static async requestCompOff(
    ctx: ServiceContext,
    input: { workedDate: string; hoursWorked: number; daysRequested: 0.5 | 1; reason: string }
  ) {
    requirePermission(ctx.actor, "attendance:self");
    const res = await ctx.db
      .from("comp_off_requests")
      .insert({
        user_id: ctx.actor.userId,
        worked_date: input.workedDate,
        hours_worked: input.hoursWorked,
        days_requested: input.daysRequested,
        reason: input.reason.trim(),
        status: "pending"
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to submit compensatory off request");
  }

  static async listCompOffRequests(ctx: ServiceContext, onlySelf = false) {
    let query = ctx.db
      .from("comp_off_requests")
      .select("*, employee:profiles!comp_off_requests_user_id_fkey(id, employee_code, full_name)")
      .order("worked_date", { ascending: false })
      .limit(LIST_LIMIT);
    if (onlySelf || (ctx.actor.role !== "admin" && ctx.actor.role !== "hr" && ctx.actor.role !== "ops_manager")) {
      query = query.eq("user_id", ctx.actor.userId);
    }
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load comp-off requests");
  }

  static async reviewCompOff(
    ctx: ServiceContext,
    id: string,
    decision: "approved" | "rejected",
    reviewNotes?: string | null
  ) {
    const scope = requirePermission(ctx.actor, "attendance:approve_requests");
    assertValidUuid(id, "comp-off request");
    const reqRes = await ctx.db.from("comp_off_requests").select("*").eq("id", id).single();
    const existing = unwrapSupabaseError<Record<string, unknown>>(reqRes, "Comp-off request not found");
    if (String(existing.user_id) === ctx.actor.userId && ctx.actor.role !== "admin") {
      throw new AppError("FORBIDDEN", "You cannot approve your own compensatory off request.", 403);
    }
    if (scope === "team") {
      const teamIds = await getTeamMemberIds(ctx);
      if (!teamIds.includes(String(existing.user_id))) {
        throw new AppError("FORBIDDEN", "Not authorized to review comp-off outside your team.", 403);
      }
    } else if (scope === "own") {
      throw new AppError("FORBIDDEN", "Your role cannot approve comp-off requests.", 403);
    }
    if (existing.status !== "pending") {
      throw new AppError("INVALID_STATE", "Only pending comp-off requests can be reviewed.", 409);
    }
    const upd = await ctx.db
      .from("comp_off_requests")
      .update({
        status: decision,
        reviewed_by: ctx.actor.userId,
        reviewed_at: new Date().toISOString(),
        review_notes: reviewNotes?.trim() || null
      })
      .eq("id", id)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(upd, "Unable to update comp-off request");

    if (decision === "approved") {
      const yr = Number(String(existing.worked_date).slice(0, 4)) || new Date().getUTCFullYear();
      await LeavePolicyService.adjustBalance(ctx, {
        employeeId: String(existing.user_id),
        leaveType: "compensatory",
        year: yr,
        daysDelta: Number(existing.days_requested ?? 1),
        transactionType: "comp_off_credit",
        reason: `Approved Comp-Off for ${String(existing.worked_date)}`
      }).catch(() => undefined);
    }

    await NotificationService.dispatch(ctx, {
      recipientId: String(existing.user_id),
      category: "attendance",
      eventType: `comp_off_${decision}`,
      title: `Comp-Off ${decision === "approved" ? "Approved" : "Rejected"}`,
      message: `Your comp-off request for ${String(existing.worked_date)} was ${decision}.`,
      entityType: "comp_off_request",
      entityId: id,
      actionPath: "/my-hr"
    });
    return updated;
  }

  static async createHoliday(
    ctx: ServiceContext,
    input: { holidayDate: string; name: string; holidayType?: "public" | "company" | "optional"; isMandatory?: boolean; description?: string | null }
  ) {
    requirePermission(ctx.actor, "leave_policy:manage");
    const res = await ctx.db
      .from("company_holidays")
      .upsert(
        {
          holiday_date: input.holidayDate,
          name: input.name.trim(),
          holiday_type: input.holidayType ?? "public",
          is_mandatory: input.isMandatory ?? true,
          description: input.description?.trim() || null,
          created_by: ctx.actor.userId
        },
        { onConflict: "holiday_date" }
      )
      .select("*")
      .single();
    const saved = unwrapSupabaseError(res, "Unable to save company holiday");
    await AuditService.record(ctx, {
      action: "hr.holiday_saved",
      entityType: "company_holiday",
      afterData: { holiday_date: input.holidayDate, name: input.name }
    });
    return saved;
  }
}
