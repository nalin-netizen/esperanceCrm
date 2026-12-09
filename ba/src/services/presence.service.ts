import { requirePermission } from "@ba/authorization";
import type {
  AvailabilityStatus,
  EmployeeStatusSnapshot,
  EmploymentStatus,
  PresenceStatus,
  WorkLocationStatus
} from "@ba/types";
import { AppError, toIstDateString } from "@ba/utils";
import { updateMyStatusSchema } from "@ba/validation";
import { AuditService } from "./audit.service";
import type { ServiceContext } from "./base";

const AWAY_THRESHOLD_MS = 5 * 60 * 1000;     // 5 minutes -> Away
const OFFLINE_THRESHOLD_MS = 20 * 60 * 1000; // 20 minutes -> Offline

export function derivePresenceFromTimestamps(params: {
  rawPresence?: string | null;
  presenceOverride?: string | null;
  lastHeartbeatAt?: string | null;
  hasActiveSession?: boolean;
  nowMs?: number;
}): PresenceStatus {
  if (params.presenceOverride === "away" || params.presenceOverride === "offline") {
    return params.presenceOverride;
  }
  if (!params.hasActiveSession && params.rawPresence === "offline") return "offline";
  const hbMs = params.lastHeartbeatAt ? new Date(params.lastHeartbeatAt).getTime() : NaN;
  if (!Number.isFinite(hbMs)) {
    return (params.rawPresence as PresenceStatus) || "offline";
  }
  const age = (params.nowMs ?? Date.now()) - hbMs;
  if (age > OFFLINE_THRESHOLD_MS) return "offline";
  if (age > AWAY_THRESHOLD_MS) return "away";
  return (params.rawPresence === "away" ? "away" : "online");
}

/**
 * Precedence rule for employee availability:
 * 1. Inactive / Exited -> unavailable
 * 2. Full-day approved leave (when not checked in) -> unavailable
 * 3. Not checked in -> checked_out
 * 4. On Break -> on_break
 * 5. Do Not Disturb -> do_not_disturb
 * 6. In a Meeting (scheduled now or manual override) -> in_meeting
 * 7. Busy -> busy
 * 8. Otherwise -> available
 */
export function resolveEffectiveAvailability(params: {
  employmentStatus: EmploymentStatus | string;
  onLeaveToday?: boolean;
  isCheckedIn?: boolean;
  onBreak?: boolean;
  inMeetingNow?: boolean;
  availabilityOverride?: string | null;
}): AvailabilityStatus {
  if (params.employmentStatus === "inactive" || params.employmentStatus === "exited") {
    return "unavailable";
  }
  if (params.onLeaveToday && !params.isCheckedIn) {
    return "unavailable";
  }
  if (!params.isCheckedIn) {
    return "checked_out";
  }
  if (params.onBreak) {
    return "on_break";
  }
  if (params.availabilityOverride === "do_not_disturb") {
    return "do_not_disturb";
  }
  if (params.inMeetingNow || params.availabilityOverride === "in_meeting") {
    return "in_meeting";
  }
  if (params.availabilityOverride === "busy") {
    return "busy";
  }
  return "available";
}

export class PresenceService {
  static async recordHeartbeat(
    ctx: ServiceContext,
    input: { isIdle?: boolean } = {}
  ): Promise<EmployeeStatusSnapshot> {
    requirePermission(ctx.actor, "attendance:self");
    const now = new Date();
    const nowIso = now.toISOString();
    const todayIst = toIstDateString(now);
    const userId = ctx.actor.userId;

    // Update active session heartbeat timestamp (never clears logout_at or fabricates logs)
    const activeSessRes = await ctx.db
      .from("employee_sessions")
      .select("id")
      .eq("user_id", userId)
      .eq("is_active", true)
      .order("login_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    let sessionId: string | null = activeSessRes.data ? String((activeSessRes.data as { id: string }).id) : null;
    if (sessionId) {
      await ctx.db
        .from("employee_sessions")
        .update({ last_confirmed_activity_at: nowIso })
        .eq("id", sessionId);
    }

    const [stateRes, openIvRes, openBrkRes, leaveRes, meetingsRes] = await Promise.all([
      ctx.db.from("employee_status_state").select("*").eq("user_id", userId).maybeSingle(),
      ctx.db.from("attendance_intervals").select("id, work_location").eq("user_id", userId).is("check_out_at", null).maybeSingle(),
      ctx.db.from("attendance_breaks").select("id").eq("user_id", userId).is("ended_at", null).maybeSingle(),
      ctx.db.from("leave_requests").select("id, is_half_day").eq("user_id", userId).eq("status", "approved").lte("start_date", todayIst).gte("end_date", todayIst).limit(1),
      ctx.db
        .from("meetings")
        .select("id, scheduled_at, duration_minutes, status")
        .eq("organizer_id", userId)
        .in("status", ["scheduled", "rescheduled"])
        .gte("scheduled_at", new Date(now.getTime() - 2 * 3600_000).toISOString())
        .lte("scheduled_at", nowIso)
        .limit(5)
    ]);

    const prev = (stateRes.data as Record<string, unknown> | null) ?? null;
    const isCheckedIn = Boolean(openIvRes.data);
    const onBreak = Boolean(openBrkRes.data);
    const leaveRow = ((leaveRes.data ?? [])[0] as { is_half_day?: boolean } | undefined) ?? null;
    const onLeaveToday = Boolean(leaveRow && !leaveRow.is_half_day);

    const nowMs = now.getTime();
    const inMeetingNow = (meetingsRes.data ?? []).some((m) => {
      const start = new Date(String((m as { scheduled_at: string }).scheduled_at)).getTime();
      const durMs = Math.max(15, Number((m as { duration_minutes?: number }).duration_minutes ?? 30)) * 60_000;
      return nowMs >= start && nowMs <= start + durMs;
    });

    const overridePresence = prev?.presence_override ? String(prev.presence_override) : null;
    const presenceStatus: PresenceStatus =
      overridePresence === "away" || overridePresence === "offline"
        ? (overridePresence as PresenceStatus)
        : input.isIdle
          ? "away"
          : "online";

    const workLocation = (
      onLeaveToday && !isCheckedIn
        ? "on_leave"
        : (openIvRes.data as { work_location?: string } | null)?.work_location ??
          prev?.work_location ??
          "not_confirmed"
    ) as WorkLocationStatus;

    const availabilityStatus = resolveEffectiveAvailability({
      employmentStatus: ctx.actor.employmentStatus,
      onLeaveToday,
      isCheckedIn,
      onBreak,
      inMeetingNow,
      availabilityOverride: prev?.availability_override ? String(prev.availability_override) : null
    });

    await ctx.db.from("employee_status_state").upsert(
      {
        user_id: userId,
        presence_status: presenceStatus,
        work_location: workLocation,
        availability_status: availabilityStatus,
        is_checked_in: isCheckedIn,
        on_break: onBreak,
        active_session_id: sessionId,
        last_seen_at: nowIso,
        last_heartbeat_at: nowIso
      },
      { onConflict: "user_id" }
    );

    return {
      userId,
      presenceStatus,
      workLocation,
      availabilityStatus,
      isCheckedIn,
      onBreak,
      manualStatusNote: prev?.manual_status_note ? String(prev.manual_status_note) : null,
      lastSeenAt: nowIso,
      lastHeartbeatAt: nowIso
    };
  }

  static async updateMyStatus(ctx: ServiceContext, rawInput: unknown): Promise<EmployeeStatusSnapshot> {
    requirePermission(ctx.actor, "attendance:self");
    const parsed = updateMyStatusSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid status update.", 400);
    }
    const input = parsed.data;
    const userId = ctx.actor.userId;
    const nowIso = new Date().toISOString();
    const todayIst = toIstDateString();

    const [prevRes, openIvRes, openBrkRes] = await Promise.all([
      ctx.db.from("employee_status_state").select("*").eq("user_id", userId).maybeSingle(),
      ctx.db.from("attendance_intervals").select("id, attendance_id").eq("user_id", userId).is("check_out_at", null).maybeSingle(),
      ctx.db.from("attendance_breaks").select("id").eq("user_id", userId).is("ended_at", null).maybeSingle()
    ]);

    const prev = (prevRes.data as Record<string, unknown> | null) ?? null;
    const isCheckedIn = Boolean(openIvRes.data);
    const onBreak = Boolean(openBrkRes.data);

    const nextWorkLocation = (input.workLocation ?? prev?.work_location ?? "not_confirmed") as WorkLocationStatus;
    const nextPresenceOverride =
      input.presenceOverride !== undefined ? input.presenceOverride : (prev?.presence_override as PresenceStatus | null) ?? null;
    const nextAvailabilityOverride =
      input.availabilityOverride !== undefined
        ? input.availabilityOverride
        : (prev?.availability_override as AvailabilityStatus | null) ?? null;
    const nextNote =
      input.manualStatusNote !== undefined ? input.manualStatusNote : (prev?.manual_status_note as string | null) ?? null;

    const effectivePresence: PresenceStatus = nextPresenceOverride ?? "online";
    const effectiveAvailability = resolveEffectiveAvailability({
      employmentStatus: ctx.actor.employmentStatus,
      isCheckedIn,
      onBreak,
      availabilityOverride: nextAvailabilityOverride
    });

    await ctx.db.from("employee_status_state").upsert(
      {
        user_id: userId,
        presence_status: effectivePresence,
        presence_override: nextPresenceOverride,
        work_location: nextWorkLocation,
        ...(input.workLocation ? { location_confirmed_at: nowIso } : {}),
        availability_status: effectiveAvailability,
        availability_override: nextAvailabilityOverride,
        manual_status_note: nextNote,
        is_checked_in: isCheckedIn,
        on_break: onBreak,
        last_seen_at: nowIso,
        last_heartbeat_at: nowIso
      },
      { onConflict: "user_id" }
    );

    if (input.workLocation && isCheckedIn) {
      await ctx.db
        .from("attendance_records")
        .update({ work_location: input.workLocation })
        .eq("user_id", userId)
        .eq("attendance_date", todayIst);
    }

    await AuditService.record(ctx, {
      action: "presence.status_updated",
      entityType: "employee_status_state",
      entityId: userId,
      afterData: {
        presence_status: effectivePresence,
        work_location: nextWorkLocation,
        availability_status: effectiveAvailability
      }
    });

    return {
      userId,
      presenceStatus: effectivePresence,
      workLocation: nextWorkLocation,
      availabilityStatus: effectiveAvailability,
      isCheckedIn,
      onBreak,
      manualStatusNote: nextNote,
      lastSeenAt: nowIso,
      lastHeartbeatAt: nowIso
    };
  }

  static async getAvailabilityDirectory(
    ctx: ServiceContext,
    filters: {
      teamId?: string;
      role?: string;
      presence?: PresenceStatus;
      workLocation?: WorkLocationStatus;
      availability?: AvailabilityStatus;
      search?: string;
    } = {}
  ) {
    const scope = requirePermission(ctx.actor, "availability:read");
    const todayIst = toIstDateString();
    const nowMs = Date.now();

    let profQ = ctx.db
      .from("profiles")
      .select("id, employee_code, full_name, email, role, department, designation, team_id, reporting_manager_id, employment_status")
      .in("employment_status", ["active", "on_notice"])
      .order("full_name", { ascending: true });

    if (scope === "team") {
      if (ctx.actor.teamId) {
        profQ = profQ.or(`team_id.eq.${ctx.actor.teamId},reporting_manager_id.eq.${ctx.actor.userId},id.eq.${ctx.actor.userId}`);
      } else {
        profQ = profQ.or(`reporting_manager_id.eq.${ctx.actor.userId},id.eq.${ctx.actor.userId}`);
      }
    }
    if (filters.teamId) profQ = profQ.eq("team_id", filters.teamId);
    if (filters.role) profQ = profQ.eq("role", filters.role);

    const profRes = await profQ;
    if (profRes.error) throw new AppError("DATABASE_ERROR", "Unable to load employee availability.", 500, profRes.error.message);
    let profiles = (profRes.data ?? []) as Array<Record<string, unknown>>;

    if (filters.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      profiles = profiles.filter(
        (p) =>
          String(p.full_name ?? "").toLowerCase().includes(q) ||
          String(p.employee_code ?? "").toLowerCase().includes(q) ||
          String(p.department ?? "").toLowerCase().includes(q)
      );
    }

    const userIds = profiles.map((p) => String(p.id));
    if (userIds.length === 0) return { date: todayIst, items: [], summary: { online: 0, away: 0, offline: 0, available: 0, onBreak: 0, inMeeting: 0, wfh: 0, inOffice: 0, onLeave: 0 } };

    const [statesRes, sessionsRes, leavesRes, arrRes, attRes] = await Promise.all([
      ctx.db.from("employee_status_state").select("*").in("user_id", userIds),
      ctx.db.from("employee_sessions").select("id, user_id, is_active, last_confirmed_activity_at, login_at").eq("is_active", true).in("user_id", userIds),
      ctx.db.from("leave_requests").select("user_id, is_half_day").eq("status", "approved").lte("start_date", todayIst).gte("end_date", todayIst).in("user_id", userIds),
      ctx.db.from("work_arrangements").select("user_id, arrangement_type").eq("status", "approved").lte("start_date", todayIst).gte("end_date", todayIst).in("user_id", userIds),
      ctx.db.from("attendance_records").select("user_id, first_check_in_at, last_check_out_at, net_work_minutes, status").eq("attendance_date", todayIst).in("user_id", userIds)
    ]);

    const stateMap = new Map((statesRes.data ?? []).map((s) => [String((s as Record<string, unknown>).user_id), s as Record<string, unknown>]));
    const activeSessSet = new Set((sessionsRes.data ?? []).map((s) => String((s as Record<string, unknown>).user_id)));
    const leaveMap = new Map((leavesRes.data ?? []).map((l) => [String((l as Record<string, unknown>).user_id), l as Record<string, unknown>]));
    const arrMap = new Map((arrRes.data ?? []).map((a) => [String((a as Record<string, unknown>).user_id), a as Record<string, unknown>]));
    const attMap = new Map((attRes.data ?? []).map((r) => [String((r as Record<string, unknown>).user_id), r as Record<string, unknown>]));

    let items = profiles.map((p) => {
      const uid = String(p.id);
      const st = stateMap.get(uid);
      const lv = leaveMap.get(uid);
      const arr = arrMap.get(uid);
      const att = attMap.get(uid);

      const isCheckedIn = Boolean(st?.is_checked_in ?? false);
      const onBreak = Boolean(st?.on_break ?? false);
      const onLeaveToday = Boolean(lv && !lv.is_half_day);

      const presenceStatus = derivePresenceFromTimestamps({
        rawPresence: st?.presence_status ? String(st.presence_status) : "offline",
        presenceOverride: st?.presence_override ? String(st.presence_override) : null,
        lastHeartbeatAt: st?.last_heartbeat_at ? String(st.last_heartbeat_at) : null,
        hasActiveSession: activeSessSet.has(uid),
        nowMs
      });

      const workLocation = (
        onLeaveToday && !isCheckedIn
          ? "on_leave"
          : st?.work_location
            ? String(st.work_location)
            : arr
              ? (String(arr.arrangement_type) === "onsite_visit" ? "client_location" : String(arr.arrangement_type))
              : "not_confirmed"
      ) as WorkLocationStatus;

      const availabilityStatus = resolveEffectiveAvailability({
        employmentStatus: String(p.employment_status),
        onLeaveToday,
        isCheckedIn,
        onBreak,
        availabilityOverride: st?.availability_override ? String(st.availability_override) : null
      });

      return {
        userId: uid,
        employeeCode: String(p.employee_code),
        fullName: String(p.full_name),
        email: String(p.email),
        role: String(p.role),
        department: p.department ? String(p.department) : null,
        designation: p.designation ? String(p.designation) : null,
        teamId: p.team_id ? String(p.team_id) : null,
        presenceStatus,
        workLocation,
        availabilityStatus,
        isCheckedIn,
        onBreak,
        manualStatusNote: st?.manual_status_note ? String(st.manual_status_note) : null,
        lastSeenAt: st?.last_seen_at ? String(st.last_seen_at) : null,
        firstCheckInAt: att?.first_check_in_at ? String(att.first_check_in_at) : null,
        lastCheckOutAt: att?.last_check_out_at ? String(att.last_check_out_at) : null,
        netWorkMinutes: Number(att?.net_work_minutes ?? 0),
        attendanceStatus: att?.status ? String(att.status) : onLeaveToday ? "on_leave" : "pending_review"
      };
    });

    if (filters.presence) items = items.filter((i) => i.presenceStatus === filters.presence);
    if (filters.workLocation) items = items.filter((i) => i.workLocation === filters.workLocation);
    if (filters.availability) items = items.filter((i) => i.availabilityStatus === filters.availability);

    return {
      date: todayIst,
      items,
      summary: {
        online: items.filter((i) => i.presenceStatus === "online").length,
        away: items.filter((i) => i.presenceStatus === "away").length,
        offline: items.filter((i) => i.presenceStatus === "offline").length,
        available: items.filter((i) => i.availabilityStatus === "available").length,
        onBreak: items.filter((i) => i.availabilityStatus === "on_break").length,
        inMeeting: items.filter((i) => i.availabilityStatus === "in_meeting").length,
        wfh: items.filter((i) => i.workLocation === "work_from_home").length,
        inOffice: items.filter((i) => i.workLocation === "in_office").length,
        onLeave: items.filter((i) => i.workLocation === "on_leave").length
      }
    };
  }

  static async getStatusMapForUsers(
    ctx: ServiceContext,
    userIds: string[]
  ): Promise<Record<string, EmployeeStatusSnapshot>> {
    requirePermission(ctx.actor, "availability:read");
    const cleanIds = [...new Set(userIds.filter(Boolean))];
    if (cleanIds.length === 0) return {};
    const nowMs = Date.now();
    const todayIst = toIstDateString();

    const [statesRes, sessionsRes, leavesRes] = await Promise.all([
      ctx.db.from("employee_status_state").select("*").in("user_id", cleanIds),
      ctx.db.from("employee_sessions").select("user_id").eq("is_active", true).in("user_id", cleanIds),
      ctx.db.from("leave_requests").select("user_id, is_half_day").eq("status", "approved").lte("start_date", todayIst).gte("end_date", todayIst).in("user_id", cleanIds)
    ]);

    const stateMap = new Map((statesRes.data ?? []).map((s) => [String((s as Record<string, unknown>).user_id), s as Record<string, unknown>]));
    const activeSessSet = new Set((sessionsRes.data ?? []).map((s) => String((s as Record<string, unknown>).user_id)));
    const leaveMap = new Map((leavesRes.data ?? []).map((l) => [String((l as Record<string, unknown>).user_id), l as Record<string, unknown>]));

    const result: Record<string, EmployeeStatusSnapshot> = {};
    for (const uid of cleanIds) {
      const st = stateMap.get(uid);
      const lv = leaveMap.get(uid);
      const onLeaveToday = Boolean(lv && !lv.is_half_day);
      const isCheckedIn = Boolean(st?.is_checked_in ?? false);
      const onBreak = Boolean(st?.on_break ?? false);

      result[uid] = {
        userId: uid,
        presenceStatus: derivePresenceFromTimestamps({
          rawPresence: st?.presence_status ? String(st.presence_status) : "offline",
          presenceOverride: st?.presence_override ? String(st.presence_override) : null,
          lastHeartbeatAt: st?.last_heartbeat_at ? String(st.last_heartbeat_at) : null,
          hasActiveSession: activeSessSet.has(uid),
          nowMs
        }),
        workLocation: (onLeaveToday && !isCheckedIn ? "on_leave" : st?.work_location ?? "not_confirmed") as WorkLocationStatus,
        availabilityStatus: resolveEffectiveAvailability({
          employmentStatus: "active",
          onLeaveToday,
          isCheckedIn,
          onBreak,
          availabilityOverride: st?.availability_override ? String(st.availability_override) : null
        }),
        isCheckedIn,
        onBreak,
        manualStatusNote: st?.manual_status_note ? String(st.manual_status_note) : null,
        lastSeenAt: st?.last_seen_at ? String(st.last_seen_at) : null,
        lastHeartbeatAt: st?.last_heartbeat_at ? String(st.last_heartbeat_at) : null
      };
    }
    return result;
  }
}
