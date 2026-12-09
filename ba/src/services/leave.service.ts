import { requirePermission } from "@ba/authorization";
import { AppError, toIstDateString } from "@ba/utils";
import { createLeaveRequestSchema, createWorkArrangementSchema, reviewRequestSchema } from "@ba/validation";
import { AuditService } from "./audit.service";
import { assertValidUuid, getTeamMemberIds, LIST_LIMIT, type ServiceContext, unwrapSupabaseError } from "./base";
import { NotificationService } from "./notification.service";

function countInclusiveDays(startDate: string, endDate: string): number {
  const s = new Date(`${startDate}T00:00:00Z`).getTime();
  const e = new Date(`${endDate}T00:00:00Z`).getTime();
  return Math.max(1, Math.round((e - s) / 86_400_000) + 1);
}

export class LeaveService {
  static async listLeaveRequests(
    ctx: ServiceContext,
    filters: { status?: string; onlySelf?: boolean; userId?: string } = {}
  ) {
    const scope = filters.onlySelf ? "own" : requirePermission(ctx.actor, "attendance:read_team");
    let query = ctx.db
      .from("leave_requests")
      .select("*, employee:profiles!leave_requests_user_id_fkey(id, employee_code, full_name, role, team_id)")
      .order("start_date", { ascending: false })
      .limit(LIST_LIMIT);

    if (scope === "own") {
      query = query.eq("user_id", ctx.actor.userId);
    } else if (scope === "team") {
      const members = await getTeamMemberIds(ctx);
      query = query.in("user_id", members);
    }
    if (filters.userId && scope !== "own") {
      assertValidUuid(filters.userId, "employee");
      query = query.eq("user_id", filters.userId);
    }
    if (filters.status) query = query.eq("status", filters.status);

    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load leave requests");
  }

  static async createLeaveRequest(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "attendance:self");
    const parsed = createLeaveRequestSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid leave request details.", 400);
    }
    const input = parsed.data;

    // Prevent duplicate overlapping pending/approved leave
    const overlapRes = await ctx.db
      .from("leave_requests")
      .select("id, start_date, end_date")
      .eq("user_id", ctx.actor.userId)
      .in("status", ["pending", "approved"])
      .lte("start_date", input.endDate)
      .gte("end_date", input.startDate)
      .limit(1);
    if ((overlapRes.data ?? []).length > 0) {
      throw new AppError("OVERLAPPING_LEAVE", "You already have a pending or approved leave covering these dates.", 409);
    }

    const s = new Date(`${input.startDate}T00:00:00Z`);
    const e = new Date(`${input.endDate}T00:00:00Z`);
    let count = 0;
    const holidays = await ctx.db
      .from("company_holidays")
      .select("holiday_date")
      .gte("holiday_date", input.startDate)
      .lte("holiday_date", input.endDate);
    const holidaySet = new Set((holidays.data ?? []).map((h) => String((h as { holiday_date: string }).holiday_date)));
    const sched = await ctx.db.from("work_schedules").select("weekly_off_days").eq("is_default", true).maybeSingle();
    const offDays = new Set<number>(Array.isArray((sched.data as { weekly_off_days?: number[] } | null)?.weekly_off_days) ? (sched.data as { weekly_off_days: number[] }).weekly_off_days : [0, 6]);
    for (let d = new Date(s); d <= e; d.setUTCDate(d.getUTCDate() + 1)) {
      const iso = d.toISOString().slice(0, 10);
      if (!offDays.has(d.getUTCDay()) && !holidaySet.has(iso)) count += 1;
    }
    const totalDays = input.isHalfDay ? 0.5 : Math.max(1, count || countInclusiveDays(input.startDate, input.endDate));
    const insRes = await ctx.db
      .from("leave_requests")
      .insert({
        user_id: ctx.actor.userId,
        leave_type: input.leaveType,
        start_date: input.startDate,
        end_date: input.endDate,
        is_half_day: input.isHalfDay,
        half_day_part: input.isHalfDay ? (input.halfDayPart ?? "first_half") : null,
        total_days: totalDays,
        reason: input.reason,
        status: "pending",
        approver_id: ctx.actor.reportingManagerId ?? null
      })
      .select("*")
      .single();
    const created = unwrapSupabaseError<Record<string, unknown>>(insRes, "Unable to submit leave request");

    const yr = Number(input.startDate.slice(0, 4)) || new Date().getUTCFullYear();
    const balCur = await ctx.db.from("leave_balances").select("id, pending_days").eq("user_id", ctx.actor.userId).eq("leave_type", input.leaveType).eq("year", yr).maybeSingle();
    if (balCur.data) {
      await ctx.db
        .from("leave_balances")
        .update({ pending_days: Number((balCur.data as { pending_days?: number }).pending_days ?? 0) + totalDays })
        .eq("id", String((balCur.data as { id: string }).id));
    }

    await AuditService.record(ctx, {
      action: "leave.requested",
      entityType: "leave_request",
      entityId: String(created.id),
      afterData: { leave_type: input.leaveType, start_date: input.startDate, end_date: input.endDate, total_days: totalDays }
    });

    await this.notifyApprovers(ctx, {
      category: "attendance",
      eventType: "leave_requested",
      title: `Leave Request: ${ctx.actor.fullName}`,
      message: `${ctx.actor.fullName} requested ${totalDays} day(s) of ${input.leaveType.replace("_", " ")} leave (${input.startDate} to ${input.endDate}).`,
      entityType: "leave_request",
      entityId: String(created.id)
    });

    return created;
  }

  static async reviewLeaveRequest(ctx: ServiceContext, leaveId: string, rawInput: unknown) {
    assertValidUuid(leaveId, "leave request");
    const parsed = reviewRequestSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid leave decision.", 400);
    }
    const { decision, reviewNotes } = parsed.data;

    const existingRes = await ctx.db.from("leave_requests").select("*").eq("id", leaveId).single();
    const existing = unwrapSupabaseError<Record<string, unknown>>(existingRes, "Leave request not found");
    const ownerId = String(existing.user_id);

    if (decision === "cancel") {
      requirePermission(ctx.actor, "attendance:self");
      if (ownerId !== ctx.actor.userId && ctx.actor.role !== "admin" && ctx.actor.role !== "hr") {
        throw new AppError("FORBIDDEN", "Only the requesting employee or HR/Admin can cancel this leave request.", 403);
      }
      if (!["pending", "approved"].includes(String(existing.status))) {
        throw new AppError("INVALID_STATE", "This leave request can no longer be cancelled.", 409);
      }
      const res = await ctx.db
        .from("leave_requests")
        .update({ status: "cancelled", review_notes: reviewNotes ?? null })
        .eq("id", leaveId)
        .select("*")
        .single();
      const yr = Number(String(existing.start_date).slice(0, 4)) || new Date().getUTCFullYear();
      const days = Number(existing.total_days ?? 0);
      const balRes = await ctx.db
        .from("leave_balances")
        .select("*")
        .eq("user_id", ownerId)
        .eq("leave_type", String(existing.leave_type))
        .eq("year", yr)
        .maybeSingle();
      if (balRes.data && days > 0) {
        const b = balRes.data as Record<string, unknown>;
        if (existing.status === "pending") {
          await ctx.db.from("leave_balances").update({ pending_days: Math.max(0, Number(b.pending_days ?? 0) - days) }).eq("id", String(b.id));
        } else if (existing.status === "approved") {
          const nextUsed = Math.max(0, Number(b.used_days ?? 0) - days);
          const availAfter = Number(b.opening_balance ?? 0) + Number(b.accrued_days ?? 0) + Number(b.carry_forwarded_days ?? 0) + Number(b.adjusted_days ?? 0) - nextUsed;
          await ctx.db.from("leave_balances").update({ used_days: nextUsed }).eq("id", String(b.id));
          await ctx.db.from("leave_transactions").insert({
            user_id: ownerId,
            leave_type: String(existing.leave_type),
            year: yr,
            transaction_type: "reversal",
            days_delta: days,
            balance_after: availAfter,
            leave_request_id: leaveId,
            reason: "Approved leave cancelled — balance restored",
            created_by: ctx.actor.userId
          });
        }
      }
      await ctx.db.from("work_items").update({ status: "cancelled" }).eq("entity_type", "leave_request").eq("entity_id", leaveId);
      return unwrapSupabaseError(res, "Unable to cancel leave request");
    }

    const scope = requirePermission(ctx.actor, "attendance:approve_requests");
    if (String(existing.status) !== "pending") {
      throw new AppError("INVALID_STATE", "Only pending leave requests can be approved or rejected.", 409);
    }
    if (scope === "team") {
      const members = await getTeamMemberIds(ctx);
      if (!members.includes(ownerId)) {
        throw new AppError("FORBIDDEN", "You can only review leave requests from your team.", 403);
      }
    }

    const nextStatus = decision === "approve" ? "approved" : "rejected";
    const updRes = await ctx.db
      .from("leave_requests")
      .update({
        status: nextStatus,
        reviewed_by: ctx.actor.userId,
        reviewed_at: new Date().toISOString(),
        review_notes: reviewNotes ?? null
      })
      .eq("id", leaveId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError<Record<string, unknown>>(updRes, "Unable to update leave request");

    const yr = Number(String(existing.start_date).slice(0, 4)) || new Date().getUTCFullYear();
    const days = Number(existing.total_days ?? 0);
    const balRes = await ctx.db
      .from("leave_balances")
      .select("*")
      .eq("user_id", ownerId)
      .eq("leave_type", String(existing.leave_type))
      .eq("year", yr)
      .maybeSingle();
    if (balRes.data && days > 0) {
      const b = balRes.data as Record<string, unknown>;
      const nextPending = Math.max(0, Number(b.pending_days ?? 0) - days);
      const nextUsed = nextStatus === "approved" ? Number(b.used_days ?? 0) + days : Number(b.used_days ?? 0);
      const availAfter = Number(b.opening_balance ?? 0) + Number(b.accrued_days ?? 0) + Number(b.carry_forwarded_days ?? 0) + Number(b.adjusted_days ?? 0) - nextUsed;
      await ctx.db.from("leave_balances").update({ pending_days: nextPending, used_days: nextUsed }).eq("id", String(b.id));
      if (nextStatus === "approved") {
        await ctx.db.from("leave_transactions").insert({
          user_id: ownerId,
          leave_type: String(existing.leave_type),
          year: yr,
          transaction_type: "debit",
          days_delta: -days,
          balance_after: availAfter,
          leave_request_id: leaveId,
          reason: `Approved ${String(existing.leave_type)} leave (${String(existing.start_date)} to ${String(existing.end_date)})`,
          created_by: ctx.actor.userId
        });
      }
    }
    if (nextStatus === "approved") {
      await ctx.db.from("work_items").insert({
        owner_id: ownerId,
        title: `Leave: ${String(existing.leave_type).replace(/_/g, " ")} (${String(existing.total_days)}d)`,
        item_type: "event",
        status: "scheduled",
        priority: "medium",
        start_at: `${String(existing.start_date)}T09:30:00+05:30`,
        due_at: `${String(existing.end_date)}T18:30:00+05:30`,
        entity_type: "leave_request",
        entity_id: leaveId,
        created_by: ctx.actor.userId
      });
    }

    const todayIst = toIstDateString();
    if (nextStatus === "approved" && String(existing.start_date) <= todayIst && String(existing.end_date) >= todayIst && !existing.is_half_day) {
      const stateRes = await ctx.db.from("employee_status_state").select("is_checked_in").eq("user_id", ownerId).maybeSingle();
      if (!(stateRes.data as { is_checked_in?: boolean } | null)?.is_checked_in) {
        await ctx.db.from("employee_status_state").upsert(
          { user_id: ownerId, work_location: "on_leave", availability_status: "unavailable" },
          { onConflict: "user_id" }
        );
        await ctx.db.from("attendance_records").upsert(
          { user_id: ownerId, attendance_date: todayIst, status: "on_leave", work_location: "on_leave", is_checked_in: false },
          { onConflict: "user_id,attendance_date" }
        );
      }
    }

    await AuditService.record(ctx, {
      action: `leave.${nextStatus}`,
      entityType: "leave_request",
      entityId: leaveId,
      reason: reviewNotes ?? undefined,
      beforeData: { status: "pending" },
      afterData: { status: nextStatus }
    });

    await NotificationService.dispatch(ctx, {
      recipientId: ownerId,
      category: "attendance",
      eventType: `leave_${nextStatus}`,
      title: `Leave Request ${nextStatus === "approved" ? "Approved" : "Rejected"}`,
      message: `Your leave request (${String(existing.start_date)} to ${String(existing.end_date)}) was ${nextStatus}.`,
      entityType: "leave_request",
      entityId: leaveId,
      actionPath: "/my-attendance"
    });

    return updated;
  }

  static async listWorkArrangements(
    ctx: ServiceContext,
    filters: { status?: string; onlySelf?: boolean; arrangementType?: string } = {}
  ) {
    const scope = filters.onlySelf ? "own" : requirePermission(ctx.actor, "attendance:read_team");
    let query = ctx.db
      .from("work_arrangements")
      .select("*, employee:profiles!work_arrangements_user_id_fkey(id, employee_code, full_name, role, team_id)")
      .order("start_date", { ascending: false })
      .limit(LIST_LIMIT);

    if (scope === "own") query = query.eq("user_id", ctx.actor.userId);
    else if (scope === "team") {
      const members = await getTeamMemberIds(ctx);
      query = query.in("user_id", members);
    }
    if (filters.status) query = query.eq("status", filters.status);
    if (filters.arrangementType) query = query.eq("arrangement_type", filters.arrangementType);

    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load work arrangements");
  }

  static async createWorkArrangement(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "attendance:self");
    const parsed = createWorkArrangementSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid work arrangement request.", 400);
    }
    const input = parsed.data;

    const insRes = await ctx.db
      .from("work_arrangements")
      .insert({
        user_id: ctx.actor.userId,
        arrangement_type: input.arrangementType,
        start_date: input.startDate,
        end_date: input.endDate,
        start_time: input.startTime ?? null,
        end_time: input.endTime ?? null,
        location_label: input.locationLabel ?? null,
        reason: input.reason,
        status: "pending",
        approver_id: ctx.actor.reportingManagerId ?? null
      })
      .select("*")
      .single();
    const created = unwrapSupabaseError<Record<string, unknown>>(insRes, "Unable to submit work arrangement");

    await AuditService.record(ctx, {
      action: "work_arrangement.requested",
      entityType: "work_arrangement",
      entityId: String(created.id),
      afterData: { type: input.arrangementType, start_date: input.startDate, end_date: input.endDate }
    });

    await this.notifyApprovers(ctx, {
      category: "attendance",
      eventType: "work_arrangement_requested",
      title: `${input.arrangementType.replace(/_/g, " ").toUpperCase()} Request: ${ctx.actor.fullName}`,
      message: `${ctx.actor.fullName} requested ${input.arrangementType.replace(/_/g, " ")} (${input.startDate} to ${input.endDate}).`,
      entityType: "work_arrangement",
      entityId: String(created.id)
    });

    return created;
  }

  static async reviewWorkArrangement(ctx: ServiceContext, arrangementId: string, rawInput: unknown) {
    assertValidUuid(arrangementId, "work arrangement");
    const parsed = reviewRequestSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid review decision.", 400);
    }
    const { decision, reviewNotes } = parsed.data;

    const existingRes = await ctx.db.from("work_arrangements").select("*").eq("id", arrangementId).single();
    const existing = unwrapSupabaseError<Record<string, unknown>>(existingRes, "Work arrangement not found");
    const ownerId = String(existing.user_id);

    if (decision === "cancel") {
      requirePermission(ctx.actor, "attendance:self");
      if (ownerId !== ctx.actor.userId && ctx.actor.role !== "admin" && ctx.actor.role !== "hr") {
        throw new AppError("FORBIDDEN", "Only the requesting employee or HR/Admin can cancel this request.", 403);
      }
      const res = await ctx.db.from("work_arrangements").update({ status: "cancelled", review_notes: reviewNotes ?? null }).eq("id", arrangementId).select("*").single();
      return unwrapSupabaseError(res, "Unable to cancel work arrangement");
    }

    const scope = requirePermission(ctx.actor, "attendance:approve_requests");
    if (String(existing.status) !== "pending") {
      throw new AppError("INVALID_STATE", "Only pending requests can be approved or rejected.", 409);
    }
    if (scope === "team") {
      const members = await getTeamMemberIds(ctx);
      if (!members.includes(ownerId)) {
        throw new AppError("FORBIDDEN", "You can only review team work arrangement requests.", 403);
      }
    }

    const nextStatus = decision === "approve" ? "approved" : "rejected";
    const updRes = await ctx.db
      .from("work_arrangements")
      .update({
        status: nextStatus,
        reviewed_by: ctx.actor.userId,
        reviewed_at: new Date().toISOString(),
        review_notes: reviewNotes ?? null
      })
      .eq("id", arrangementId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError<Record<string, unknown>>(updRes, "Unable to update work arrangement");

    const todayIst = toIstDateString();
    if (nextStatus === "approved" && String(existing.start_date) <= todayIst && String(existing.end_date) >= todayIst) {
      const mappedLoc = String(existing.arrangement_type) === "onsite_visit" ? "client_location" : String(existing.arrangement_type);
      await ctx.db.from("employee_status_state").upsert(
        { user_id: ownerId, work_location: mappedLoc },
        { onConflict: "user_id" }
      );
    }

    await AuditService.record(ctx, {
      action: `work_arrangement.${nextStatus}`,
      entityType: "work_arrangement",
      entityId: arrangementId,
      reason: reviewNotes ?? undefined,
      beforeData: { status: "pending" },
      afterData: { status: nextStatus }
    });

    await NotificationService.dispatch(ctx, {
      recipientId: ownerId,
      category: "attendance",
      eventType: `work_arrangement_${nextStatus}`,
      title: `Work Arrangement ${nextStatus === "approved" ? "Approved" : "Rejected"}`,
      message: `Your ${String(existing.arrangement_type).replace(/_/g, " ")} request (${String(existing.start_date)}) was ${nextStatus}.`,
      entityType: "work_arrangement",
      entityId: arrangementId,
      actionPath: "/my-attendance"
    });

    return updated;
  }

  private static async notifyApprovers(
    ctx: ServiceContext,
    payload: { category: string; eventType: string; title: string; message: string; entityType: string; entityId: string }
  ) {
    const recipientIds: string[] = [];
    if (ctx.actor.reportingManagerId) recipientIds.push(ctx.actor.reportingManagerId);
    const hrRes = await ctx.db.from("profiles").select("id").in("role", ["admin", "hr"]).in("employment_status", ["active", "on_notice"]).limit(8);
    for (const r of hrRes.data ?? []) {
      const id = String((r as { id: string }).id);
      if (id !== ctx.actor.userId && !recipientIds.includes(id)) recipientIds.push(id);
    }
    if (recipientIds.length === 0) return;
    await Promise.all(
      recipientIds.map((rid) =>
        NotificationService.dispatch(ctx, {
          recipientId: rid,
          category: payload.category,
          eventType: payload.eventType,
          title: payload.title,
          message: payload.message,
          entityType: payload.entityType,
          entityId: payload.entityId,
          actionPath: rid === ctx.actor.reportingManagerId ? "/manager/team-attendance" : "/admin/attendance"
        })
      )
    );
  }
}
