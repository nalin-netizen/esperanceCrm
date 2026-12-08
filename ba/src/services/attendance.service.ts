import { requirePermission } from "@ba/authorization";
import { APP_TIMEZONE } from "@ba/config";
import type {
  AttendanceStatus,
  LogoutType,
  PaginatedResult,
  WorkLocationStatus
} from "@ba/types";
import { AppError, toIstDateString } from "@ba/utils";
import {
  attendanceCheckInSchema,
  attendanceCheckOutSchema,
  reviewRequestSchema,
  startBreakSchema,
  submitAttendanceCorrectionSchema,
  upsertHolidaySchema,
  upsertWorkScheduleSchema
} from "@ba/validation";
import { formatInTimeZone, toZonedTime } from "date-fns-tz";
import { AuditService } from "./audit.service";
import { assertValidOptionalUuid, assertValidUuid, getTeamMemberIds, LIST_LIMIT, type ServiceContext, unwrapSupabaseError } from "./base";
import { NotificationService } from "./notification.service";

export interface WorkScheduleRule {
  id: string | null;
  name: string;
  code: string;
  shiftStartTime: string; // HH:MM
  shiftEndTime: string;   // HH:MM
  graceMinutes: number;
  halfDayMinutes: number;
  fullDayMinutes: number;
  weeklyOffDays: number[]; // 0=Sun..6=Sat
  allowWfh: boolean;
  requireLocationSelection: boolean;
}

const DEFAULT_SCHEDULE_RULE: WorkScheduleRule = {
  id: null,
  name: "General Shift (IST)",
  code: "GENERAL-IST",
  shiftStartTime: "09:30",
  shiftEndTime: "18:30",
  graceMinutes: 15,
  halfDayMinutes: 240,
  fullDayMinutes: 480,
  weeklyOffDays: [0, 6],
  allowWfh: true,
  requireLocationSelection: false
};

export interface IntervalInput {
  check_in_at: string;
  check_out_at?: string | null;
}

export interface BreakInput {
  started_at: string;
  ended_at?: string | null;
  duration_minutes?: number | null;
}

/**
 * Computes non-overlapping working minutes from possibly multiple intervals minus
 * breaks. Never fabricates missing checkouts: open intervals are measured up to
 * `asOf` only for live UI display unless finalized.
 */
export function computeWorkingDurations(
  intervals: IntervalInput[],
  breaks: BreakInput[],
  asOf: Date = new Date()
): {
  grossMinutes: number;
  breakMinutes: number;
  netMinutes: number;
  firstCheckInAt: string | null;
  lastCheckOutAt: string | null;
  hasOpenInterval: boolean;
  hasOpenBreak: boolean;
} {
  const nowMs = asOf.getTime();
  const ranges: Array<[number, number]> = [];
  let firstMs: number | null = null;
  let lastClosedMs: number | null = null;
  let hasOpenInterval = false;

  for (const iv of intervals) {
    const startMs = new Date(iv.check_in_at).getTime();
    if (!Number.isFinite(startMs)) continue;
    if (firstMs === null || startMs < firstMs) firstMs = startMs;
    if (iv.check_out_at) {
      const endMs = Math.max(startMs, new Date(iv.check_out_at).getTime());
      if (lastClosedMs === null || endMs > lastClosedMs) lastClosedMs = endMs;
      ranges.push([startMs, endMs]);
    } else {
      hasOpenInterval = true;
      ranges.push([startMs, Math.max(startMs, nowMs)]);
    }
  }

  // Merge overlapping working intervals so duplicate intervals never double-count.
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [s, e] of ranges) {
    const prev = merged[merged.length - 1];
    if (!prev || s > prev[1]) {
      merged.push([s, e]);
    } else if (e > prev[1]) {
      prev[1] = e;
    }
  }
  const grossMs = merged.reduce((sum, [s, e]) => sum + Math.max(0, e - s), 0);

  let hasOpenBreak = false;
  const breakRanges: Array<[number, number]> = [];
  for (const b of breaks) {
    const bStart = new Date(b.started_at).getTime();
    if (!Number.isFinite(bStart)) continue;
    const bEnd = b.ended_at ? new Date(b.ended_at).getTime() : Math.max(bStart, nowMs);
    if (!b.ended_at) hasOpenBreak = true;
    breakRanges.push([bStart, Math.max(bStart, bEnd)]);
  }
  breakRanges.sort((a, b) => a[0] - b[0]);
  const mergedBreaks: Array<[number, number]> = [];
  for (const [s, e] of breakRanges) {
    const prev = mergedBreaks[mergedBreaks.length - 1];
    if (!prev || s > prev[1]) mergedBreaks.push([s, e]);
    else if (e > prev[1]) prev[1] = e;
  }
  const breakMs = mergedBreaks.reduce((sum, [s, e]) => sum + Math.max(0, e - s), 0);

  const grossMinutes = Math.round(grossMs / 60000);
  const breakMinutes = Math.round(breakMs / 60000);
  const netMinutes = Math.max(0, grossMinutes - breakMinutes);

  return {
    grossMinutes,
    breakMinutes,
    netMinutes,
    firstCheckInAt: firstMs !== null ? new Date(firstMs).toISOString() : null,
    lastCheckOutAt: !hasOpenInterval && lastClosedMs !== null ? new Date(lastClosedMs).toISOString() : null,
    hasOpenInterval,
    hasOpenBreak
  };
}

function parseMinutesSinceMidnight(hhmm: string): number {
  const parts = hhmm.split(":").map(Number);
  const h = parts[0] ?? 9;
  const m = parts[1] ?? 0;
  return (Number.isFinite(h) ? h : 9) * 60 + (Number.isFinite(m) ? m : 0);
}

function getIstMinutesOfDay(isoString: string): number {
  const zoned = toZonedTime(new Date(isoString), APP_TIMEZONE);
  return zoned.getHours() * 60 + zoned.getMinutes();
}

export function getIstWeekdayNumber(dateStr: string): number {
  // Date string YYYY-MM-DD at midday IST prevents DST/timezone boundary shifts
  const d = new Date(`${dateStr}T12:00:00+05:30`);
  return toZonedTime(d, APP_TIMEZONE).getDay();
}

export function determineAttendanceStatus(params: {
  attendanceDate: string;
  todayDate: string;
  schedule: WorkScheduleRule;
  isHoliday: boolean;
  hasApprovedLeave: boolean;
  isHalfDayLeave?: boolean;
  firstCheckInAt: string | null;
  lastCheckOutAt: string | null;
  isCheckedIn: boolean;
  netMinutes: number;
}): {
  status: AttendanceStatus;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  needsReview: boolean;
} {
  const weekday = getIstWeekdayNumber(params.attendanceDate);
  const isWeeklyOff = params.schedule.weeklyOffDays.includes(weekday);

  if (params.isHoliday && !params.firstCheckInAt) {
    return { status: "holiday", lateMinutes: 0, earlyLeaveMinutes: 0, overtimeMinutes: 0, needsReview: false };
  }
  if (isWeeklyOff && !params.firstCheckInAt) {
    return { status: "weekly_off", lateMinutes: 0, earlyLeaveMinutes: 0, overtimeMinutes: 0, needsReview: false };
  }
  if (params.hasApprovedLeave && !params.isHalfDayLeave && !params.firstCheckInAt) {
    return { status: "on_leave", lateMinutes: 0, earlyLeaveMinutes: 0, overtimeMinutes: 0, needsReview: false };
  }
  if (!params.firstCheckInAt) {
    const isPastDay = params.attendanceDate < params.todayDate;
    return {
      status: isPastDay ? "absent" : "pending_review",
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
      needsReview: false
    };
  }

  const shiftStart = parseMinutesSinceMidnight(params.schedule.shiftStartTime);
  const shiftEnd = parseMinutesSinceMidnight(params.schedule.shiftEndTime);
  const checkInMin = getIstMinutesOfDay(params.firstCheckInAt);
  const lateMinutes = Math.max(0, checkInMin - (shiftStart + params.schedule.graceMinutes));
  const checkOutMin = params.lastCheckOutAt ? getIstMinutesOfDay(params.lastCheckOutAt) : null;
  const earlyLeaveMinutes =
    checkOutMin !== null && params.netMinutes < params.schedule.fullDayMinutes
      ? Math.max(0, shiftEnd - checkOutMin)
      : 0;
  const overtimeMinutes = Math.max(0, params.netMinutes - params.schedule.fullDayMinutes);

  // If checked in on a previous day and still not checked out -> Pending Review (never fabricate checkout!)
  if (params.isCheckedIn && params.attendanceDate < params.todayDate) {
    return { status: "pending_review", lateMinutes, earlyLeaveMinutes: 0, overtimeMinutes: 0, needsReview: true };
  }

  if (params.isCheckedIn) {
    return {
      status: lateMinutes > 0 ? "late_check_in" : "present",
      lateMinutes,
      earlyLeaveMinutes: 0,
      overtimeMinutes,
      needsReview: false
    };
  }

  if (params.isHalfDayLeave || (params.netMinutes > 0 && params.netMinutes < params.schedule.halfDayMinutes)) {
    return { status: "half_day", lateMinutes, earlyLeaveMinutes, overtimeMinutes, needsReview: false };
  }
  if (lateMinutes > 0) {
    return { status: "late_check_in", lateMinutes, earlyLeaveMinutes, overtimeMinutes, needsReview: false };
  }
  if (earlyLeaveMinutes > 15 && params.netMinutes < params.schedule.fullDayMinutes) {
    return { status: "early_check_out", lateMinutes, earlyLeaveMinutes, overtimeMinutes, needsReview: false };
  }
  return { status: "present", lateMinutes: 0, earlyLeaveMinutes: 0, overtimeMinutes, needsReview: false };
}

export class AttendanceService {
  static async resolveScheduleForUser(
    ctx: Pick<ServiceContext, "db">,
    userId: string,
    teamId: string | null
  ): Promise<WorkScheduleRule> {
    const res = await ctx.db
      .from("work_schedules")
      .select("*")
      .eq("is_active", true)
      .limit(50);

    if (res.error || !res.data || res.data.length === 0) return DEFAULT_SCHEDULE_RULE;
    const rows = res.data as Array<Record<string, unknown>>;
    const matched =
      rows.find((r) => r.user_id === userId) ??
      rows.find((r) => teamId && r.team_id === teamId && !r.user_id) ??
      rows.find((r) => r.is_default === true) ??
      rows[0];
    if (!matched) return DEFAULT_SCHEDULE_RULE;

    return {
      id: matched.id ? String(matched.id) : null,
      name: String(matched.name ?? DEFAULT_SCHEDULE_RULE.name),
      code: String(matched.code ?? DEFAULT_SCHEDULE_RULE.code),
      shiftStartTime: String(matched.shift_start_time ?? "09:30"),
      shiftEndTime: String(matched.shift_end_time ?? "18:30"),
      graceMinutes: Number(matched.grace_minutes ?? 15),
      halfDayMinutes: Number(matched.half_day_minutes ?? 240),
      fullDayMinutes: Number(matched.full_day_minutes ?? 480),
      weeklyOffDays: Array.isArray(matched.weekly_off_days) ? matched.weekly_off_days.map(Number) : [0, 6],
      allowWfh: Boolean(matched.allow_wfh ?? true),
      requireLocationSelection: Boolean(matched.require_location_selection ?? false)
    };
  }

  /** Called on authentication login (non-blocking helper). */
  static async recordLoginSession(
    db: ServiceContext["db"],
    userId: string,
    meta: { ipAddress?: string | null; userAgent?: string | null; sessionKey?: string | null } = {}
  ) {
    const now = new Date().toISOString();
    const res = await db
      .from("employee_sessions")
      .insert({
        user_id: userId,
        session_key: meta.sessionKey ?? null,
        login_at: now,
        last_confirmed_activity_at: now,
        logout_at: null,
        logout_type: null,
        ip_address: meta.ipAddress ?? null,
        user_agent: meta.userAgent ?? null,
        is_active: true
      })
      .select("id")
      .single();

    const sessionId = res.data?.id ? String((res.data as { id: string }).id) : null;

    // Ensure status state reflects authenticated presence
    const existingState = await db.from("employee_status_state").select("*").eq("user_id", userId).maybeSingle();
    const curr = (existingState.data as Record<string, unknown> | null) ?? null;
    const isCheckedIn = Boolean(curr?.is_checked_in ?? false);
    const onBreak = Boolean(curr?.on_break ?? false);
    const availabilityStatus = !isCheckedIn
      ? "checked_out"
      : onBreak
        ? "on_break"
        : String(curr?.availability_override ?? "available");

    await db.from("employee_status_state").upsert(
      {
        user_id: userId,
        presence_status: "online",
        work_location: String(curr?.work_location ?? "not_confirmed"),
        availability_status: availabilityStatus,
        is_checked_in: isCheckedIn,
        on_break: onBreak,
        active_session_id: sessionId,
        last_seen_at: now,
        last_heartbeat_at: now
      },
      { onConflict: "user_id" }
    );
    return sessionId;
  }

  /** Called ONLY on explicit logout or admin session revocation — never fabricates unconfirmed logout. */
  static async recordLogoutSession(
    db: ServiceContext["db"],
    userId: string,
    logoutType: LogoutType = "explicit_logout"
  ) {
    const now = new Date().toISOString();
    await db
      .from("employee_sessions")
      .update({
        logout_at: now,
        logout_type: logoutType,
        is_active: false
      })
      .eq("user_id", userId)
      .eq("is_active", true);

    const existingState = await db.from("employee_status_state").select("is_checked_in, on_break").eq("user_id", userId).maybeSingle();
    const isCheckedIn = Boolean((existingState.data as Record<string, unknown> | null)?.is_checked_in ?? false);

    await db.from("employee_status_state").upsert(
      {
        user_id: userId,
        presence_status: "offline",
        availability_status: isCheckedIn ? "unavailable" : "checked_out",
        active_session_id: null,
        last_seen_at: now
      },
      { onConflict: "user_id" }
    );
  }

  static async getMyTodaySummary(ctx: ServiceContext) {
    requirePermission(ctx.actor, "attendance:self");
    const todayIst = toIstDateString();
    const userId = ctx.actor.userId;

    const [recordRes, intervalsRes, breaksRes, holidayRes, leaveRes, arrRes, stateRes, schedule, sessionRes] =
      await Promise.all([
        ctx.db.from("attendance_records").select("*").eq("user_id", userId).eq("attendance_date", todayIst).maybeSingle(),
        ctx.db.from("attendance_intervals").select("*").eq("user_id", userId).eq("attendance_date", todayIst).order("check_in_at", { ascending: true }),
        ctx.db.from("attendance_breaks").select("*").eq("user_id", userId).eq("attendance_date", todayIst).order("started_at", { ascending: true }),
        ctx.db.from("company_holidays").select("*").eq("holiday_date", todayIst).maybeSingle(),
        ctx.db
          .from("leave_requests")
          .select("*")
          .eq("user_id", userId)
          .eq("status", "approved")
          .lte("start_date", todayIst)
          .gte("end_date", todayIst)
          .limit(5),
        ctx.db
          .from("work_arrangements")
          .select("*")
          .eq("user_id", userId)
          .eq("status", "approved")
          .lte("start_date", todayIst)
          .gte("end_date", todayIst)
          .limit(5),
        ctx.db.from("employee_status_state").select("*").eq("user_id", userId).maybeSingle(),
        this.resolveScheduleForUser(ctx, userId, ctx.actor.teamId),
        ctx.db.from("employee_sessions").select("*").eq("user_id", userId).eq("is_active", true).order("login_at", { ascending: false }).limit(1).maybeSingle()
      ]);

    const intervals = (intervalsRes.data ?? []) as Array<Record<string, unknown>>;
    const breaks = (breaksRes.data ?? []) as Array<Record<string, unknown>>;
    const live = computeWorkingDurations(
      intervals as unknown as IntervalInput[],
      breaks as unknown as BreakInput[]
    );
    const activeBreak = breaks.find((b) => !b.ended_at) ?? null;
    const openInterval = intervals.find((iv) => !iv.check_out_at) ?? null;
    const approvedLeave = ((leaveRes.data ?? [])[0] as Record<string, unknown> | undefined) ?? null;
    const approvedArrangement = ((arrRes.data ?? [])[0] as Record<string, unknown> | undefined) ?? null;
    const holiday = (holidayRes.data as Record<string, unknown> | null) ?? null;
    const record = (recordRes.data as Record<string, unknown> | null) ?? null;
    const statusState = (stateRes.data as Record<string, unknown> | null) ?? null;

    const statusEval = determineAttendanceStatus({
      attendanceDate: todayIst,
      todayDate: todayIst,
      schedule,
      isHoliday: Boolean(holiday),
      hasApprovedLeave: Boolean(approvedLeave),
      isHalfDayLeave: Boolean(approvedLeave?.is_half_day),
      firstCheckInAt: live.firstCheckInAt,
      lastCheckOutAt: live.lastCheckOutAt,
      isCheckedIn: live.hasOpenInterval,
      netMinutes: live.netMinutes
    });

    const suggestedLocation: WorkLocationStatus = approvedLeave && !approvedLeave.is_half_day
      ? "on_leave"
      : approvedArrangement
        ? (String(approvedArrangement.arrangement_type) === "onsite_visit"
            ? "client_location"
            : (String(approvedArrangement.arrangement_type) as WorkLocationStatus))
        : (String(record?.work_location ?? statusState?.work_location ?? "not_confirmed") as WorkLocationStatus);

    return {
      todayDate: todayIst,
      schedule,
      record,
      intervals,
      breaks,
      openInterval,
      activeBreak,
      liveDurations: live,
      computedStatus: statusEval.status,
      lateMinutes: statusEval.lateMinutes,
      earlyLeaveMinutes: statusEval.earlyLeaveMinutes,
      overtimeMinutes: statusEval.overtimeMinutes,
      holiday,
      approvedLeave,
      approvedArrangement,
      activeSession: sessionRes.data ?? null,
      statusState: {
        presenceStatus: String(statusState?.presence_status ?? "online"),
        workLocation: suggestedLocation,
        availabilityStatus: String(statusState?.availability_status ?? (live.hasOpenInterval ? (live.hasOpenBreak ? "on_break" : "available") : "checked_out")),
        availabilityOverride: statusState?.availability_override ? String(statusState.availability_override) : null,
        manualStatusNote: statusState?.manual_status_note ? String(statusState.manual_status_note) : null,
        isCheckedIn: live.hasOpenInterval,
        onBreak: live.hasOpenBreak
      }
    };
  }

  private static async recalculateDayRecord(
    ctx: ServiceContext,
    userId: string,
    attendanceDate: string,
    explicitLocation?: WorkLocationStatus
  ) {
    const userRes = await ctx.db.from("profiles").select("team_id").eq("id", userId).maybeSingle();
    const teamId = userRes.data?.team_id ? String(userRes.data.team_id) : null;
    const schedule = await this.resolveScheduleForUser(ctx, userId, teamId);

    const [recRes, intervalsRes, breaksRes, holidayRes, leaveRes] = await Promise.all([
      ctx.db.from("attendance_records").select("*").eq("user_id", userId).eq("attendance_date", attendanceDate).maybeSingle(),
      ctx.db.from("attendance_intervals").select("*").eq("user_id", userId).eq("attendance_date", attendanceDate).order("check_in_at", { ascending: true }),
      ctx.db.from("attendance_breaks").select("*").eq("user_id", userId).eq("attendance_date", attendanceDate).order("started_at", { ascending: true }),
      ctx.db.from("company_holidays").select("id").eq("holiday_date", attendanceDate).maybeSingle(),
      ctx.db
        .from("leave_requests")
        .select("is_half_day")
        .eq("user_id", userId)
        .eq("status", "approved")
        .lte("start_date", attendanceDate)
        .gte("end_date", attendanceDate)
        .limit(1)
    ]);

    const intervals = (intervalsRes.data ?? []) as Array<Record<string, unknown>>;
    const breaks = (breaksRes.data ?? []) as Array<Record<string, unknown>>;
    const dur = computeWorkingDurations(intervals as unknown as IntervalInput[], breaks as unknown as BreakInput[]);
    const approvedLeave = ((leaveRes.data ?? [])[0] as { is_half_day?: boolean } | undefined) ?? null;

    const statusEval = determineAttendanceStatus({
      attendanceDate,
      todayDate: toIstDateString(),
      schedule,
      isHoliday: Boolean(holidayRes.data),
      hasApprovedLeave: Boolean(approvedLeave),
      isHalfDayLeave: Boolean(approvedLeave?.is_half_day),
      firstCheckInAt: dur.firstCheckInAt,
      lastCheckOutAt: dur.lastCheckOutAt,
      isCheckedIn: dur.hasOpenInterval,
      netMinutes: dur.netMinutes
    });

    const existing = recRes.data as Record<string, unknown> | null;
    const location =
      explicitLocation ??
      (existing?.work_location ? (String(existing.work_location) as WorkLocationStatus) : "in_office");

    const upsertRes = await ctx.db
      .from("attendance_records")
      .upsert(
        {
          id: existing?.id,
          user_id: userId,
          attendance_date: attendanceDate,
          schedule_id: schedule.id,
          first_check_in_at: dur.firstCheckInAt,
          last_check_out_at: dur.lastCheckOutAt,
          is_checked_in: dur.hasOpenInterval,
          gross_work_minutes: dur.grossMinutes,
          break_minutes: dur.breakMinutes,
          net_work_minutes: dur.netMinutes,
          overtime_minutes: statusEval.overtimeMinutes,
          late_minutes: statusEval.lateMinutes,
          early_leave_minutes: statusEval.earlyLeaveMinutes,
          status: statusEval.status,
          work_location: location,
          needs_review: statusEval.needsReview
        },
        { onConflict: "user_id,attendance_date" }
      )
      .select("*")
      .single();

    return unwrapSupabaseError(upsertRes, "Unable to recalculate attendance record");
  }

  static async checkIn(ctx: ServiceContext, rawInput: unknown = {}) {
    requirePermission(ctx.actor, "attendance:self");
    const parsed = attendanceCheckInSchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid check-in payload.", 400);
    }
    const input = parsed.data;
    const todayIst = toIstDateString();
    const userId = ctx.actor.userId;

    // Prevent concurrent open check-in
    const existingOpen = await ctx.db
      .from("attendance_intervals")
      .select("id")
      .eq("user_id", userId)
      .is("check_out_at", null)
      .maybeSingle();
    if (existingOpen.data) {
      throw new AppError("ALREADY_CHECKED_IN", "You are already checked in. Check out before starting a new session.", 409);
    }

    const now = new Date().toISOString();
    // Ensure parent record exists for today
    const recRes = await ctx.db
      .from("attendance_records")
      .upsert(
        {
          user_id: userId,
          attendance_date: todayIst,
          work_location: input.workLocation,
          is_checked_in: true,
          status: "present"
        },
        { onConflict: "user_id,attendance_date" }
      )
      .select("*")
      .single();
    const record = unwrapSupabaseError<Record<string, unknown>>(recRes, "Unable to open daily attendance record");

    const ivRes = await ctx.db
      .from("attendance_intervals")
      .insert({
        attendance_id: record.id,
        user_id: userId,
        attendance_date: todayIst,
        check_in_at: now,
        check_out_at: null,
        work_location: input.workLocation,
        source: input.source,
        notes: input.notes ?? null
      })
      .select("*")
      .single();
    unwrapSupabaseError(ivRes, "Unable to record check-in timestamp");

    const savedRecord = await this.recalculateDayRecord(ctx, userId, todayIst, input.workLocation);

    const existingState = await ctx.db.from("employee_status_state").select("availability_override").eq("user_id", userId).maybeSingle();
    const override = (existingState.data as { availability_override?: string | null } | null)?.availability_override;
    const nextAvail = override === "do_not_disturb" || override === "in_meeting" || override === "busy" ? override : "available";

    await ctx.db.from("employee_status_state").upsert(
      {
        user_id: userId,
        presence_status: "online",
        work_location: input.workLocation,
        location_confirmed_at: now,
        availability_status: nextAvail,
        is_checked_in: true,
        on_break: false,
        last_seen_at: now,
        last_heartbeat_at: now
      },
      { onConflict: "user_id" }
    );

    await AuditService.record(ctx, {
      action: "attendance.checked_in",
      entityType: "attendance_record",
      entityId: String((savedRecord as Record<string, unknown>).id),
      afterData: { attendance_date: todayIst, check_in_at: now, work_location: input.workLocation }
    });

    return savedRecord;
  }

  static async checkOut(ctx: ServiceContext, rawInput: unknown = {}) {
    requirePermission(ctx.actor, "attendance:self");
    const parsed = attendanceCheckOutSchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid check-out payload.", 400);
    }
    const userId = ctx.actor.userId;

    const openRes = await ctx.db
      .from("attendance_intervals")
      .select("*")
      .eq("user_id", userId)
      .is("check_out_at", null)
      .order("check_in_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const openIv = openRes.data as Record<string, unknown> | null;
    if (!openIv) {
      throw new AppError("NOT_CHECKED_IN", "You are not currently checked in.", 409);
    }

    const now = new Date().toISOString();

    // Auto-close active break cleanly if employee checks out while on break
    const openBreakRes = await ctx.db
      .from("attendance_breaks")
      .select("*")
      .eq("user_id", userId)
      .is("ended_at", null)
      .maybeSingle();
    if (openBreakRes.data) {
      const ob = openBreakRes.data as Record<string, unknown>;
      const durMin = Math.max(0, Math.round((new Date(now).getTime() - new Date(String(ob.started_at)).getTime()) / 60000));
      await ctx.db
        .from("attendance_breaks")
        .update({ ended_at: now, duration_minutes: durMin })
        .eq("id", ob.id);
    }

    const closeRes = await ctx.db
      .from("attendance_intervals")
      .update({
        check_out_at: now,
        ...(parsed.data.notes ? { notes: parsed.data.notes } : {})
      })
      .eq("id", openIv.id)
      .select("*")
      .single();
    unwrapSupabaseError(closeRes, "Unable to save check-out timestamp");

    const ivDate = String(openIv.attendance_date);
    const savedRecord = await this.recalculateDayRecord(ctx, userId, ivDate);

    await ctx.db.from("employee_status_state").upsert(
      {
        user_id: userId,
        availability_status: "checked_out",
        availability_override: null,
        is_checked_in: false,
        on_break: false,
        last_seen_at: now
      },
      { onConflict: "user_id" }
    );

    await AuditService.record(ctx, {
      action: "attendance.checked_out",
      entityType: "attendance_record",
      entityId: String((savedRecord as Record<string, unknown>).id),
      afterData: { attendance_date: ivDate, check_out_at: now }
    });

    return savedRecord;
  }

  static async startBreak(ctx: ServiceContext, rawInput: unknown = {}) {
    requirePermission(ctx.actor, "attendance:self");
    const parsed = startBreakSchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid break request.", 400);
    }
    const userId = ctx.actor.userId;

    const openIvRes = await ctx.db
      .from("attendance_intervals")
      .select("id, attendance_id, attendance_date")
      .eq("user_id", userId)
      .is("check_out_at", null)
      .maybeSingle();
    if (!openIvRes.data) {
      throw new AppError("NOT_CHECKED_IN", "Check in first before starting a break.", 409);
    }
    const openBreak = await ctx.db
      .from("attendance_breaks")
      .select("id")
      .eq("user_id", userId)
      .is("ended_at", null)
      .maybeSingle();
    if (openBreak.data) {
      throw new AppError("BREAK_ALREADY_ACTIVE", "A break is already in progress. End your current break first.", 409);
    }

    const now = new Date().toISOString();
    const iv = openIvRes.data as { attendance_id: string; attendance_date: string };
    const insRes = await ctx.db
      .from("attendance_breaks")
      .insert({
        attendance_id: iv.attendance_id,
        user_id: userId,
        attendance_date: iv.attendance_date,
        break_type: parsed.data.breakType,
        started_at: now,
        ended_at: null,
        duration_minutes: 0,
        notes: parsed.data.notes ?? null
      })
      .select("*")
      .single();
    const createdBreak = unwrapSupabaseError(insRes, "Unable to start break");

    await ctx.db.from("employee_status_state").upsert(
      {
        user_id: userId,
        availability_status: "on_break",
        on_break: true,
        is_checked_in: true,
        last_seen_at: now
      },
      { onConflict: "user_id" }
    );

    await AuditService.record(ctx, {
      action: "attendance.break_started",
      entityType: "attendance_break",
      entityId: String((createdBreak as Record<string, unknown>).id),
      afterData: { break_type: parsed.data.breakType, started_at: now }
    });

    return createdBreak;
  }

  static async endBreak(ctx: ServiceContext) {
    requirePermission(ctx.actor, "attendance:self");
    const userId = ctx.actor.userId;
    const openRes = await ctx.db
      .from("attendance_breaks")
      .select("*")
      .eq("user_id", userId)
      .is("ended_at", null)
      .maybeSingle();
    const openBreak = openRes.data as Record<string, unknown> | null;
    if (!openBreak) {
      throw new AppError("NO_ACTIVE_BREAK", "No active break found to end.", 409);
    }

    const now = new Date().toISOString();
    const durMin = Math.max(0, Math.round((new Date(now).getTime() - new Date(String(openBreak.started_at)).getTime()) / 60000));
    const updRes = await ctx.db
      .from("attendance_breaks")
      .update({ ended_at: now, duration_minutes: durMin })
      .eq("id", openBreak.id)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(updRes, "Unable to end break");

    await this.recalculateDayRecord(ctx, userId, String(openBreak.attendance_date));

    const stateRes = await ctx.db.from("employee_status_state").select("availability_override, is_checked_in").eq("user_id", userId).maybeSingle();
    const state = stateRes.data as { availability_override?: string | null; is_checked_in?: boolean } | null;
    const override = state?.availability_override;
    const restoredAvail = !state?.is_checked_in
      ? "checked_out"
      : override === "do_not_disturb" || override === "in_meeting" || override === "busy"
        ? override
        : "available";

    await ctx.db.from("employee_status_state").upsert(
      {
        user_id: userId,
        availability_status: restoredAvail,
        on_break: false,
        last_seen_at: now
      },
      { onConflict: "user_id" }
    );

    await AuditService.record(ctx, {
      action: "attendance.break_ended",
      entityType: "attendance_break",
      entityId: String(openBreak.id),
      afterData: { ended_at: now, duration_minutes: durMin }
    });

    return updated;
  }

  static async listMyAttendanceHistory(
    ctx: ServiceContext,
    filters: { fromDate?: string; toDate?: string; page?: number; pageSize?: number; userId?: string } = {}
  ): Promise<PaginatedResult<Record<string, unknown>>> {
    let targetUserId = ctx.actor.userId;
    if (filters.userId && filters.userId !== ctx.actor.userId) {
      assertValidUuid(filters.userId, "employee");
      const scope = requirePermission(ctx.actor, "attendance:read_team");
      if (scope === "team") {
        const members = await getTeamMemberIds(ctx);
        if (!members.includes(filters.userId)) {
          throw new AppError("FORBIDDEN", "You can only view attendance for your own team.", 403);
        }
      }
      targetUserId = filters.userId;
    } else {
      requirePermission(ctx.actor, "attendance:self");
    }

    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25));
    const offset = (page - 1) * pageSize;

    let query = ctx.db
      .from("attendance_records")
      .select("*", { count: "exact" })
      .eq("user_id", targetUserId)
      .order("attendance_date", { ascending: false })
      .range(offset, offset + pageSize - 1);

    if (filters.fromDate) query = query.gte("attendance_date", filters.fromDate);
    if (filters.toDate) query = query.lte("attendance_date", filters.toDate);

    const res = await query;
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load attendance history.", 500, res.error.message);
    const total = res.count ?? 0;
    return {
      items: (res.data ?? []) as Record<string, unknown>[],
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize))
    };
  }

  static async listTeamAttendance(
    ctx: ServiceContext,
    filters: { date?: string; teamId?: string; status?: AttendanceStatus; workLocation?: WorkLocationStatus; search?: string } = {}
  ) {
    const scope = requirePermission(ctx.actor, "attendance:read_team");
    assertValidOptionalUuid(filters.teamId, "team");
    const targetDate = filters.date || toIstDateString();

    let profilesQ = ctx.db
      .from("profiles")
      .select("id, employee_code, full_name, email, role, department, designation, team_id, reporting_manager_id, employment_status")
      .in("employment_status", ["active", "on_notice"])
      .order("full_name", { ascending: true });

    if (scope === "team") {
      if (ctx.actor.teamId) {
        profilesQ = profilesQ.or(`team_id.eq.${ctx.actor.teamId},reporting_manager_id.eq.${ctx.actor.userId},id.eq.${ctx.actor.userId}`);
      } else {
        profilesQ = profilesQ.or(`reporting_manager_id.eq.${ctx.actor.userId},id.eq.${ctx.actor.userId}`);
      }
    }
    if (filters.teamId) profilesQ = profilesQ.eq("team_id", filters.teamId);

    const profilesRes = await profilesQ;
    if (profilesRes.error) throw new AppError("DATABASE_ERROR", "Unable to load employee directory.", 500, profilesRes.error.message);
    let profiles = (profilesRes.data ?? []) as Array<Record<string, unknown>>;

    if (filters.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      profiles = profiles.filter(
        (p) =>
          String(p.full_name ?? "").toLowerCase().includes(q) ||
          String(p.employee_code ?? "").toLowerCase().includes(q) ||
          String(p.email ?? "").toLowerCase().includes(q)
      );
    }

    const userIds = profiles.map((p) => String(p.id));
    if (userIds.length === 0) return { date: targetDate, items: [], summary: { total: 0, present: 0, late: 0, absent: 0, onLeave: 0, wfh: 0, checkedInNow: 0, pendingReview: 0 } };

    const [recordsRes, leavesRes, arrRes, statesRes, holidayRes, schedulesRes] = await Promise.all([
      ctx.db.from("attendance_records").select("*").eq("attendance_date", targetDate).in("user_id", userIds),
      ctx.db.from("leave_requests").select("*").eq("status", "approved").lte("start_date", targetDate).gte("end_date", targetDate).in("user_id", userIds),
      ctx.db.from("work_arrangements").select("*").eq("status", "approved").lte("start_date", targetDate).gte("end_date", targetDate).in("user_id", userIds),
      ctx.db.from("employee_status_state").select("*").in("user_id", userIds),
      ctx.db.from("company_holidays").select("*").eq("holiday_date", targetDate).maybeSingle(),
      ctx.db.from("work_schedules").select("*").eq("is_active", true)
    ]);

    const recordMap = new Map((recordsRes.data ?? []).map((r) => [String((r as Record<string, unknown>).user_id), r as Record<string, unknown>]));
    const leaveMap = new Map((leavesRes.data ?? []).map((l) => [String((l as Record<string, unknown>).user_id), l as Record<string, unknown>]));
    const arrMap = new Map((arrRes.data ?? []).map((a) => [String((a as Record<string, unknown>).user_id), a as Record<string, unknown>]));
    const stateMap = new Map((statesRes.data ?? []).map((s) => [String((s as Record<string, unknown>).user_id), s as Record<string, unknown>]));
    const isHoliday = Boolean(holidayRes.data);
    const schedules = (schedulesRes.data ?? []) as Array<Record<string, unknown>>;
    const defaultSchedRow = schedules.find((s) => s.is_default) ?? schedules[0];
    const baseSched: WorkScheduleRule = defaultSchedRow
      ? {
          id: String(defaultSchedRow.id),
          name: String(defaultSchedRow.name),
          code: String(defaultSchedRow.code),
          shiftStartTime: String(defaultSchedRow.shift_start_time ?? "09:30"),
          shiftEndTime: String(defaultSchedRow.shift_end_time ?? "18:30"),
          graceMinutes: Number(defaultSchedRow.grace_minutes ?? 15),
          halfDayMinutes: Number(defaultSchedRow.half_day_minutes ?? 240),
          fullDayMinutes: Number(defaultSchedRow.full_day_minutes ?? 480),
          weeklyOffDays: Array.isArray(defaultSchedRow.weekly_off_days) ? defaultSchedRow.weekly_off_days.map(Number) : [0, 6],
          allowWfh: Boolean(defaultSchedRow.allow_wfh ?? true),
          requireLocationSelection: Boolean(defaultSchedRow.require_location_selection ?? false)
        }
      : DEFAULT_SCHEDULE_RULE;

    const todayIst = toIstDateString();
    let items = profiles.map((p) => {
      const uid = String(p.id);
      const rec = recordMap.get(uid);
      const lv = leaveMap.get(uid);
      const arr = arrMap.get(uid);
      const st = stateMap.get(uid);

      const evaluated = determineAttendanceStatus({
        attendanceDate: targetDate,
        todayDate: todayIst,
        schedule: baseSched,
        isHoliday,
        hasApprovedLeave: Boolean(lv),
        isHalfDayLeave: Boolean(lv?.is_half_day),
        firstCheckInAt: rec?.first_check_in_at ? String(rec.first_check_in_at) : null,
        lastCheckOutAt: rec?.last_check_out_at ? String(rec.last_check_out_at) : null,
        isCheckedIn: Boolean(rec?.is_checked_in ?? false),
        netMinutes: Number(rec?.net_work_minutes ?? 0)
      });

      const status = (rec?.status ? String(rec.status) : evaluated.status) as AttendanceStatus;
      const workLocation = (rec?.work_location
        ? String(rec.work_location)
        : lv && !lv.is_half_day
          ? "on_leave"
          : arr
            ? String(arr.arrangement_type === "onsite_visit" ? "client_location" : arr.arrangement_type)
            : st?.work_location
              ? String(st.work_location)
              : "not_confirmed") as WorkLocationStatus;

      return {
        userId: uid,
        employeeCode: String(p.employee_code),
        fullName: String(p.full_name),
        email: String(p.email),
        role: String(p.role),
        department: p.department ? String(p.department) : null,
        teamId: p.team_id ? String(p.team_id) : null,
        attendanceDate: targetDate,
        status,
        workLocation,
        firstCheckInAt: rec?.first_check_in_at ? String(rec.first_check_in_at) : null,
        lastCheckOutAt: rec?.last_check_out_at ? String(rec.last_check_out_at) : null,
        isCheckedIn: Boolean(rec?.is_checked_in ?? false),
        grossWorkMinutes: Number(rec?.gross_work_minutes ?? 0),
        breakMinutes: Number(rec?.break_minutes ?? 0),
        netWorkMinutes: Number(rec?.net_work_minutes ?? 0),
        lateMinutes: Number(rec?.late_minutes ?? evaluated.lateMinutes),
        earlyLeaveMinutes: Number(rec?.early_leave_minutes ?? evaluated.earlyLeaveMinutes),
        overtimeMinutes: Number(rec?.overtime_minutes ?? evaluated.overtimeMinutes),
        presenceStatus: String(st?.presence_status ?? "offline"),
        availabilityStatus: String(st?.availability_status ?? "checked_out"),
        onBreak: Boolean(st?.on_break ?? false),
        needsReview: Boolean(rec?.needs_review ?? evaluated.needsReview)
      };
    });

    if (filters.status) items = items.filter((i) => i.status === filters.status);
    if (filters.workLocation) items = items.filter((i) => i.workLocation === filters.workLocation);

    const summary = {
      total: items.length,
      present: items.filter((i) => i.status === "present" || i.status === "late_check_in" || i.status === "early_check_out").length,
      late: items.filter((i) => i.status === "late_check_in").length,
      absent: items.filter((i) => i.status === "absent").length,
      onLeave: items.filter((i) => i.status === "on_leave").length,
      wfh: items.filter((i) => i.workLocation === "work_from_home").length,
      checkedInNow: items.filter((i) => i.isCheckedIn).length,
      pendingReview: items.filter((i) => i.status === "pending_review" || i.needsReview).length
    };

    return { date: targetDate, items, summary };
  }

  static async getMonthlyRegister(
    ctx: ServiceContext,
    params: { yearMonth?: string; teamId?: string; onlySelf?: boolean } = {}
  ) {
    const scope = params.onlySelf ? "own" : requirePermission(ctx.actor, "attendance:read_team");
    const ym = params.yearMonth && /^\d{4}-\d{2}$/.test(params.yearMonth) ? params.yearMonth : toIstDateString().slice(0, 7);
    const [yr, mo] = ym.split("-").map(Number);
    const daysInMonth = new Date(Date.UTC(yr!, mo!, 0)).getUTCDate();
    const fromDate = `${ym}-01`;
    const toDate = `${ym}-${String(daysInMonth).padStart(2, "0")}`;

    let profQ = ctx.db
      .from("profiles")
      .select("id, employee_code, full_name, role, team_id, reporting_manager_id")
      .in("employment_status", ["active", "on_notice"])
      .order("full_name", { ascending: true });

    if (scope === "own") {
      profQ = profQ.eq("id", ctx.actor.userId);
    } else if (scope === "team") {
      if (ctx.actor.teamId) profQ = profQ.or(`team_id.eq.${ctx.actor.teamId},reporting_manager_id.eq.${ctx.actor.userId},id.eq.${ctx.actor.userId}`);
      else profQ = profQ.or(`reporting_manager_id.eq.${ctx.actor.userId},id.eq.${ctx.actor.userId}`);
    }
    if (params.teamId && scope !== "own") profQ = profQ.eq("team_id", params.teamId);

    const profRes = await profQ;
    const employees = (profRes.data ?? []) as Array<Record<string, unknown>>;
    const userIds = employees.map((e) => String(e.id));
    if (userIds.length === 0) return { yearMonth: ym, daysInMonth, rows: [] };

    const [recRes, holidayRes, leaveRes] = await Promise.all([
      ctx.db.from("attendance_records").select("*").gte("attendance_date", fromDate).lte("attendance_date", toDate).in("user_id", userIds),
      ctx.db.from("company_holidays").select("*").gte("holiday_date", fromDate).lte("holiday_date", toDate),
      ctx.db.from("leave_requests").select("*").eq("status", "approved").lte("start_date", toDate).gte("end_date", fromDate).in("user_id", userIds)
    ]);

    const holidaySet = new Set((holidayRes.data ?? []).map((h) => String((h as Record<string, unknown>).holiday_date)));
    const recIndex = new Map<string, Record<string, unknown>>();
    for (const r of (recRes.data ?? []) as Array<Record<string, unknown>>) {
      recIndex.set(`${r.user_id}:${r.attendance_date}`, r);
    }
    const leaves = (leaveRes.data ?? []) as Array<Record<string, unknown>>;
    const todayIst = toIstDateString();

    const rows = employees.map((emp) => {
      const uid = String(emp.id);
      let presentDays = 0;
      let lateDays = 0;
      let halfDays = 0;
      let absentDays = 0;
      let leaveDays = 0;
      let totalNetMinutes = 0;
      const days: Array<{ date: string; day: number; code: string; status: string; netMinutes: number }> = [];

      for (let d = 1; d <= daysInMonth; d++) {
        const date = `${ym}-${String(d).padStart(2, "0")}`;
        const rec = recIndex.get(`${uid}:${date}`);
        const lv = leaves.find((l) => String(l.user_id) === uid && String(l.start_date) <= date && String(l.end_date) >= date);
        const weekday = getIstWeekdayNumber(date);
        const isWeeklyOff = weekday === 0 || weekday === 6;

        let status: AttendanceStatus | "upcoming" = "upcoming";
        if (rec?.status) status = String(rec.status) as AttendanceStatus;
        else if (holidaySet.has(date)) status = "holiday";
        else if (isWeeklyOff) status = "weekly_off";
        else if (lv) status = lv.is_half_day ? "half_day" : "on_leave";
        else if (date < todayIst) status = "absent";

        const netMin = Number(rec?.net_work_minutes ?? 0);
        totalNetMinutes += netMin;

        let code = "·";
        if (status === "present" || status === "early_check_out") {
          code = "P";
          presentDays += 1;
        } else if (status === "late_check_in") {
          code = "L";
          presentDays += 1;
          lateDays += 1;
        } else if (status === "half_day") {
          code = "HD";
          halfDays += 1;
        } else if (status === "absent") {
          code = "A";
          absentDays += 1;
        } else if (status === "on_leave") {
          code = "LVE";
          leaveDays += 1;
        } else if (status === "holiday") {
          code = "H";
        } else if (status === "weekly_off") {
          code = "WO";
        } else if (status === "pending_review") {
          code = "PR";
        }

        days.push({ date, day: d, code, status, netMinutes: netMin });
      }

      return {
        userId: uid,
        employeeCode: String(emp.employee_code),
        fullName: String(emp.full_name),
        role: String(emp.role),
        days,
        totals: { presentDays, lateDays, halfDays, absentDays, leaveDays, totalNetMinutes }
      };
    });

    return { yearMonth: ym, daysInMonth, rows };
  }

  static async listSessions(
    ctx: ServiceContext,
    filters: { userId?: string; page?: number; pageSize?: number } = {}
  ): Promise<PaginatedResult<Record<string, unknown>>> {
    let targetUserId = filters.userId;
    if (!targetUserId || targetUserId === ctx.actor.userId) {
      requirePermission(ctx.actor, "attendance:self");
    } else {
      assertValidUuid(targetUserId, "employee");
      const scope = requirePermission(ctx.actor, "attendance:read_team");
      if (scope === "team") {
        const members = await getTeamMemberIds(ctx);
        if (!members.includes(targetUserId)) {
          throw new AppError("FORBIDDEN", "You can only inspect sessions for your team.", 403);
        }
      }
    }

    const scopeAll = !targetUserId && ["admin", "hr", "ops_manager"].includes(ctx.actor.role);
    if (!targetUserId && !scopeAll) targetUserId = ctx.actor.userId;

    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25));
    const offset = (page - 1) * pageSize;

    let query = ctx.db
      .from("employee_sessions")
      .select("*, employee:profiles!employee_sessions_user_id_fkey(id, employee_code, full_name, role)", { count: "exact" })
      .order("login_at", { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (targetUserId) query = query.eq("user_id", targetUserId);

    const res = await query;
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load login sessions.", 500, res.error.message);
    const total = res.count ?? 0;
    return {
      items: (res.data ?? []) as Record<string, unknown>[],
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize))
    };
  }

  static async listCorrections(ctx: ServiceContext, filters: { status?: string; onlySelf?: boolean } = {}) {
    const scope = filters.onlySelf ? "own" : requirePermission(ctx.actor, "attendance:read_team");
    let query = ctx.db
      .from("attendance_corrections")
      .select("*, employee:profiles!attendance_corrections_user_id_fkey(id, employee_code, full_name, role, team_id)")
      .order("created_at", { ascending: false })
      .limit(LIST_LIMIT);

    if (scope === "own") query = query.eq("user_id", ctx.actor.userId);
    else if (scope === "team") {
      const members = await getTeamMemberIds(ctx);
      query = query.in("user_id", members);
    }
    if (filters.status) query = query.eq("status", filters.status);

    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load attendance corrections");
  }

  static async submitCorrection(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "attendance:self");
    const parsed = submitAttendanceCorrectionSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid correction request.", 400);
    }
    const input = parsed.data;
    const recRes = await ctx.db
      .from("attendance_records")
      .select("id")
      .eq("user_id", ctx.actor.userId)
      .eq("attendance_date", input.attendanceDate)
      .maybeSingle();

    const insRes = await ctx.db
      .from("attendance_corrections")
      .insert({
        attendance_id: (recRes.data as { id?: string } | null)?.id ?? null,
        user_id: ctx.actor.userId,
        attendance_date: input.attendanceDate,
        requested_check_in_at: input.requestedCheckInAt ?? null,
        requested_check_out_at: input.requestedCheckOutAt ?? null,
        requested_break_minutes: input.requestedBreakMinutes ?? null,
        requested_location: input.requestedLocation ?? null,
        reason: input.reason,
        status: "pending"
      })
      .select("*")
      .single();
    const created = unwrapSupabaseError<Record<string, unknown>>(insRes, "Unable to submit attendance correction");

    await AuditService.record(ctx, {
      action: "attendance.correction_submitted",
      entityType: "attendance_correction",
      entityId: String(created.id),
      afterData: { attendance_date: input.attendanceDate, reason: input.reason }
    });

    const recipientIds: string[] = [];
    if (ctx.actor.reportingManagerId) recipientIds.push(ctx.actor.reportingManagerId);
    const hrRes = await ctx.db.from("profiles").select("id").in("role", ["admin", "hr"]).in("employment_status", ["active", "on_notice"]).limit(10);
    for (const r of hrRes.data ?? []) {
      const id = String((r as { id: string }).id);
      if (id !== ctx.actor.userId && !recipientIds.includes(id)) recipientIds.push(id);
    }
    if (recipientIds.length > 0) {
      await Promise.all(
        recipientIds.map((rid) =>
          NotificationService.dispatch(ctx, {
            recipientId: rid,
            category: "attendance",
            eventType: "attendance_correction_requested",
            title: `Attendance Correction: ${ctx.actor.fullName}`,
            message: `${ctx.actor.fullName} requested a correction for ${input.attendanceDate}.`,
            entityType: "attendance_correction",
            entityId: String(created.id),
            actionPath: rid === ctx.actor.reportingManagerId ? "/manager/team-attendance" : "/admin/attendance"
          })
        )
      );
    }

    return created;
  }

  static async reviewCorrection(ctx: ServiceContext, correctionId: string, rawInput: unknown) {
    assertValidUuid(correctionId, "attendance correction");
    const scope = requirePermission(ctx.actor, "attendance:approve_requests");
    const parsed = reviewRequestSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid review decision.", 400);
    }
    const { decision, reviewNotes } = parsed.data;
    if (decision === "cancel") {
      throw new AppError("VALIDATION_ERROR", "Use approve or reject for correction reviews.", 400);
    }

    const existingRes = await ctx.db.from("attendance_corrections").select("*").eq("id", correctionId).single();
    const existing = unwrapSupabaseError<Record<string, unknown>>(existingRes, "Attendance correction not found");
    if (String(existing.status) !== "pending") {
      throw new AppError("INVALID_STATE", "Only pending correction requests can be reviewed.", 409);
    }
    if (scope === "team") {
      const members = await getTeamMemberIds(ctx);
      if (!members.includes(String(existing.user_id))) {
        throw new AppError("FORBIDDEN", "You can only review corrections for your own team.", 403);
      }
    }

    const nextStatus = decision === "approve" ? "approved" : "rejected";
    const updRes = await ctx.db
      .from("attendance_corrections")
      .update({
        status: nextStatus,
        reviewed_by: ctx.actor.userId,
        reviewed_at: new Date().toISOString(),
        review_notes: reviewNotes ?? null
      })
      .eq("id", correctionId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError<Record<string, unknown>>(updRes, "Unable to update correction");

    if (nextStatus === "approved") {
      const targetUserId = String(existing.user_id);
      const attDate = String(existing.attendance_date);
      const location = existing.requested_location ? (String(existing.requested_location) as WorkLocationStatus) : undefined;

      // Apply requested check-in / check-out by replacing/creating a corrected interval if supplied
      if (existing.requested_check_in_at || existing.requested_check_out_at) {
        const rec = await this.recalculateDayRecord(ctx, targetUserId, attDate, location);
        const recId = String((rec as Record<string, unknown>).id);
        const existingIntervals = await ctx.db
          .from("attendance_intervals")
          .select("*")
          .eq("user_id", targetUserId)
          .eq("attendance_date", attDate)
          .order("check_in_at", { ascending: true });
        const firstIv = ((existingIntervals.data ?? [])[0] as Record<string, unknown> | undefined) ?? null;

        if (firstIv) {
          await ctx.db
            .from("attendance_intervals")
            .update({
              check_in_at: existing.requested_check_in_at ? String(existing.requested_check_in_at) : String(firstIv.check_in_at),
              check_out_at: existing.requested_check_out_at ? String(existing.requested_check_out_at) : (firstIv.check_out_at ? String(firstIv.check_out_at) : null),
              source: "correction",
              ...(location ? { work_location: location } : {})
            })
            .eq("id", firstIv.id);
        } else if (existing.requested_check_in_at) {
          await ctx.db.from("attendance_intervals").insert({
            attendance_id: recId,
            user_id: targetUserId,
            attendance_date: attDate,
            check_in_at: String(existing.requested_check_in_at),
            check_out_at: existing.requested_check_out_at ? String(existing.requested_check_out_at) : null,
            work_location: location ?? "in_office",
            source: "correction"
          });
        }
      }

      if (typeof existing.requested_break_minutes === "number") {
        // Store manual break adjustment directly on attendance record after recalculation
        const rec = await this.recalculateDayRecord(ctx, targetUserId, attDate, location);
        const gross = Number((rec as Record<string, unknown>).gross_work_minutes ?? 0);
        const brk = Number(existing.requested_break_minutes);
        await ctx.db
          .from("attendance_records")
          .update({ break_minutes: brk, net_work_minutes: Math.max(0, gross - brk), reviewed_by: ctx.actor.userId, reviewed_at: new Date().toISOString() })
          .eq("id", (rec as Record<string, unknown>).id);
      } else {
        await this.recalculateDayRecord(ctx, targetUserId, attDate, location);
      }

      // If corrected for today and now closed, ensure live status isn't stuck checked in
      if (attDate === toIstDateString() && existing.requested_check_out_at) {
        const openNow = await ctx.db
          .from("attendance_intervals")
          .select("id")
          .eq("user_id", targetUserId)
          .is("check_out_at", null)
          .maybeSingle();
        if (!openNow.data) {
          await ctx.db.from("employee_status_state").upsert(
            { user_id: targetUserId, is_checked_in: false, on_break: false, availability_status: "checked_out" },
            { onConflict: "user_id" }
          );
        }
      }
    }

    await AuditService.record(ctx, {
      action: `attendance.correction_${nextStatus}`,
      entityType: "attendance_correction",
      entityId: correctionId,
      reason: reviewNotes ?? undefined,
      beforeData: { status: "pending" },
      afterData: { status: nextStatus }
    });

    await NotificationService.dispatch(ctx, {
      recipientId: String(existing.user_id),
      category: "attendance",
      eventType: `attendance_correction_${nextStatus}`,
      title: `Attendance Correction ${nextStatus === "approved" ? "Approved" : "Rejected"}`,
      message: `Your correction request for ${String(existing.attendance_date)} was ${nextStatus}.`,
      entityType: "attendance_correction",
      entityId: correctionId,
      actionPath: "/my-attendance"
    });

    return updated;
  }

  static async listWorkSchedules(ctx: ServiceContext) {
    requirePermission(ctx.actor, "attendance:self");
    const res = await ctx.db.from("work_schedules").select("*").order("is_default", { ascending: false });
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load work schedules");
  }

  static async upsertWorkSchedule(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "schedule:manage");
    const parsed = upsertWorkScheduleSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid schedule configuration.", 400);
    }
    const input = parsed.data;
    const payload = {
      ...(input.id ? { id: input.id } : {}),
      name: input.name,
      code: input.code.toUpperCase(),
      team_id: input.teamId ?? null,
      user_id: input.userId ?? null,
      is_default: input.isDefault,
      timezone: APP_TIMEZONE,
      shift_start_time: input.shiftStartTime,
      shift_end_time: input.shiftEndTime,
      grace_minutes: input.graceMinutes,
      half_day_minutes: input.halfDayMinutes,
      full_day_minutes: input.fullDayMinutes,
      weekly_off_days: input.weeklyOffDays,
      allow_wfh: input.allowWfh,
      require_location_selection: input.requireLocationSelection,
      is_active: input.isActive,
      created_by: ctx.actor.userId
    };

    const res = await ctx.db.from("work_schedules").upsert(payload, { onConflict: "code" }).select("*").single();
    const saved = unwrapSupabaseError<Record<string, unknown>>(res, "Unable to save work schedule");

    await AuditService.record(ctx, {
      action: "attendance.schedule_saved",
      entityType: "work_schedule",
      entityId: String(saved.id),
      afterData: { code: saved.code, shift_start_time: saved.shift_start_time, shift_end_time: saved.shift_end_time }
    });
    return saved;
  }

  static async listHolidays(ctx: ServiceContext, year?: number) {
    requirePermission(ctx.actor, "attendance:self");
    let query = ctx.db.from("company_holidays").select("*").order("holiday_date", { ascending: true });
    if (year && Number.isInteger(year)) {
      query = query.gte("holiday_date", `${year}-01-01`).lte("holiday_date", `${year}-12-31`);
    }
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load company holidays");
  }

  static async upsertHoliday(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "schedule:manage");
    const parsed = upsertHolidaySchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid holiday details.", 400);
    }
    const input = parsed.data;
    const res = await ctx.db
      .from("company_holidays")
      .upsert(
        {
          holiday_date: input.holidayDate,
          name: input.name,
          holiday_type: input.holidayType,
          is_mandatory: input.isMandatory,
          description: input.description ?? null,
          created_by: ctx.actor.userId
        },
        { onConflict: "holiday_date" }
      )
      .select("*")
      .single();
    const saved = unwrapSupabaseError<Record<string, unknown>>(res, "Unable to save holiday");

    // Keep working_calendars synced when mandatory public/company holiday
    if (input.isMandatory) {
      await ctx.db.from("working_calendars").upsert(
        {
          calendar_date: input.holidayDate,
          is_working_day: false,
          holiday_name: input.name,
          created_by: ctx.actor.userId
        },
        { onConflict: "calendar_date" }
      );
    }

    await AuditService.record(ctx, {
      action: "attendance.holiday_saved",
      entityType: "company_holiday",
      entityId: String(saved.id),
      afterData: { holiday_date: input.holidayDate, name: input.name }
    });
    return saved;
  }

  static async deleteHoliday(ctx: ServiceContext, holidayId: string) {
    requirePermission(ctx.actor, "schedule:manage");
    assertValidUuid(holidayId, "holiday");
    const res = await ctx.db.from("company_holidays").delete().eq("id", holidayId).select("*").single();
    return unwrapSupabaseError(res, "Unable to delete holiday");
  }
}

export function formatMinutesAsHoursLabel(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}
