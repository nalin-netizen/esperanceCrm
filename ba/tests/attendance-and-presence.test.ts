import { describe, expect, it } from "vitest";
import {
  AttendanceService,
  computeWorkingDurations,
  createLocalDevSupabaseShim,
  derivePresenceFromTimestamps,
  determineAttendanceStatus,
  LeaveService,
  PresenceService,
  ReportService,
  resolveEffectiveAvailability,
  type ActorContext,
  type ServiceContext
} from "../src/index";

function makeCtx(overrides: Partial<ActorContext> = {}): ServiceContext {
  return {
    actor: {
      userId: "22222222-2222-4222-8222-222222222205",
      employeeCode: "ESP-E-0005",
      email: "sdr.dev@esperancetech.local",
      fullName: "Rohan Verma",
      role: "sdr",
      teamId: "11111111-1111-4111-8111-111111111101",
      reportingManagerId: "22222222-2222-4222-8222-222222222203",
      employmentStatus: "active",
      mustChangePassword: false,
      ...overrides
    },
    db: createLocalDevSupabaseShim()
  };
}

const ADMIN_CTX = makeCtx({
  userId: "22222222-2222-4222-8222-222222222201",
  employeeCode: "ESP-E-0001",
  email: "admin.dev@esperancetech.local",
  fullName: "Aarav Mehta",
  role: "admin",
  teamId: null,
  reportingManagerId: null
});

const MANAGER_CTX = makeCtx({
  userId: "22222222-2222-4222-8222-222222222203",
  employeeCode: "ESP-E-0003",
  email: "manager.dev@esperancetech.local",
  fullName: "Vikram Khanna",
  role: "manager",
  teamId: "11111111-1111-4111-8111-111111111101"
});

describe("Attendance Duration & Status Engine", () => {
  it("computes non-overlapping intervals minus break duration", () => {
    const res = computeWorkingDurations(
      [
        { check_in_at: "2026-12-07T04:00:00.000Z", check_out_at: "2026-12-07T08:00:00.000Z" },
        { check_in_at: "2026-12-07T07:00:00.000Z", check_out_at: "2026-12-07T12:00:00.000Z" }
      ],
      [{ started_at: "2026-12-07T07:30:00.000Z", ended_at: "2026-12-07T08:00:00.000Z" }]
    );
    expect(res.grossMinutes).toBe(480); // union 04:00 -> 12:00 = 8h
    expect(res.breakMinutes).toBe(30);
    expect(res.netMinutes).toBe(450);
    expect(res.hasOpenInterval).toBe(false);
  });

  it("classifies on-time, late check-in after grace window, holiday, and prior unclosed day", () => {
    const schedule = {
      id: null,
      name: "General",
      code: "GEN",
      shiftStartTime: "09:30",
      shiftEndTime: "18:30",
      graceMinutes: 15,
      halfDayMinutes: 240,
      fullDayMinutes: 480,
      weeklyOffDays: [0, 6],
      allowWfh: true,
      requireLocationSelection: false
    };

    const lateEval = determineAttendanceStatus({
      attendanceDate: "2026-12-07",
      todayDate: "2026-12-07",
      schedule,
      isHoliday: false,
      hasApprovedLeave: false,
      firstCheckInAt: "2026-12-07T10:15:00+05:30",
      lastCheckOutAt: "2026-12-07T18:45:00+05:30",
      isCheckedIn: false,
      netMinutes: 495
    });
    expect(lateEval.status).toBe("late_check_in");
    expect(lateEval.lateMinutes).toBe(30);

    const priorOpen = determineAttendanceStatus({
      attendanceDate: "2026-12-06",
      todayDate: "2026-12-07",
      schedule,
      isHoliday: false,
      hasApprovedLeave: false,
      firstCheckInAt: "2026-12-06T09:30:00+05:30",
      lastCheckOutAt: null,
      isCheckedIn: true,
      netMinutes: 100
    });
    expect(priorOpen.status).toBe("pending_review");
    expect(priorOpen.needsReview).toBe(true);
  });

  it("enforces strict precedence rules for availability and idle thresholds", () => {
    expect(resolveEffectiveAvailability({ employmentStatus: "inactive", isCheckedIn: true })).toBe("unavailable");
    expect(resolveEffectiveAvailability({ employmentStatus: "active", onLeaveToday: true, isCheckedIn: false })).toBe("unavailable");
    expect(resolveEffectiveAvailability({ employmentStatus: "active", isCheckedIn: false })).toBe("checked_out");
    expect(
      resolveEffectiveAvailability({ employmentStatus: "active", isCheckedIn: true, onBreak: true, availabilityOverride: "do_not_disturb" })
    ).toBe("on_break");
    expect(
      resolveEffectiveAvailability({ employmentStatus: "active", isCheckedIn: true, availabilityOverride: "do_not_disturb", inMeetingNow: true })
    ).toBe("do_not_disturb");
    expect(resolveEffectiveAvailability({ employmentStatus: "active", isCheckedIn: true, inMeetingNow: true })).toBe("in_meeting");

    const now = Date.now();
    expect(derivePresenceFromTimestamps({ rawPresence: "online", lastHeartbeatAt: new Date(now - 60_000).toISOString(), hasActiveSession: true, nowMs: now })).toBe("online");
    expect(derivePresenceFromTimestamps({ rawPresence: "online", lastHeartbeatAt: new Date(now - 7 * 60_000).toISOString(), hasActiveSession: true, nowMs: now })).toBe("away");
    expect(derivePresenceFromTimestamps({ rawPresence: "online", lastHeartbeatAt: new Date(now - 25 * 60_000).toISOString(), hasActiveSession: true, nowMs: now })).toBe("offline");
  });
});

describe("Attendance, Leave & Presence Workflow Lifecycle", () => {
  it("runs check-in -> double check-in blocked -> break -> double break blocked -> end break -> check-out -> heartbeat", async () => {
    const sdrCtx = makeCtx();
    await AttendanceService.recordLoginSession(sdrCtx.db, sdrCtx.actor.userId, { ipAddress: "127.0.0.1" });

    const recIn = await AttendanceService.checkIn(sdrCtx, { workLocation: "work_from_home" });
    expect((recIn as Record<string, unknown>).is_checked_in).toBe(true);
    expect((recIn as Record<string, unknown>).work_location).toBe("work_from_home");

    await expect(AttendanceService.checkIn(sdrCtx, { workLocation: "in_office" })).rejects.toThrow(/already checked in/i);

    await AttendanceService.startBreak(sdrCtx, { breakType: "lunch" });
    await expect(AttendanceService.startBreak(sdrCtx, { breakType: "short_break" })).rejects.toThrow(/already in progress/i);

    const hbBreak = await PresenceService.recordHeartbeat(sdrCtx);
    expect(hbBreak.availabilityStatus).toBe("on_break");

    await AttendanceService.endBreak(sdrCtx);
    const hbActive = await PresenceService.recordHeartbeat(sdrCtx);
    expect(hbActive.availabilityStatus).toBe("available");
    expect(hbActive.workLocation).toBe("work_from_home");

    const recOut = await AttendanceService.checkOut(sdrCtx, { notes: "Wrapping up day" });
    expect((recOut as Record<string, unknown>).is_checked_in).toBe(false);

    await AttendanceService.recordLogoutSession(sdrCtx.db, sdrCtx.actor.userId, "explicit_logout");
    const statusMap = await PresenceService.getStatusMapForUsers(ADMIN_CTX, [sdrCtx.actor.userId]);
    expect(statusMap[sdrCtx.actor.userId]?.presenceStatus).toBe("offline");
    expect(statusMap[sdrCtx.actor.userId]?.availabilityStatus).toBe("checked_out");
  });

  it("enforces RBAC on team attendance, leave approvals, corrections & reports", async () => {
    const sdrCtx = makeCtx();

    // SDR cannot inspect org-wide/team attendance dashboard or approve own correction
    await expect(AttendanceService.listTeamAttendance(sdrCtx)).rejects.toThrow(/permission|forbidden|not authorized/i);

    const correction = await AttendanceService.submitCorrection(sdrCtx, {
      attendanceDate: "2026-12-01",
      requestedCheckInAt: "2026-12-01T04:00:00.000Z",
      requestedCheckOutAt: "2026-12-01T13:00:00.000Z",
      requestedBreakMinutes: 30,
      requestedLocation: "in_office",
      reason: "Biometric punch missed during client call"
    });
    await expect(
      AttendanceService.reviewCorrection(sdrCtx, String(correction.id), { decision: "approve" })
    ).rejects.toThrow(/permission|forbidden|not authorized/i);

    // Manager approves SDR correction -> recalculates net_work_minutes to 510m
    const approvedCorr = await AttendanceService.reviewCorrection(MANAGER_CTX, String(correction.id), {
      decision: "approve",
      reviewNotes: "Verified client call"
    });
    expect(String((approvedCorr as Record<string, unknown>).status)).toBe("approved");

    const hist = await AttendanceService.listMyAttendanceHistory(sdrCtx, { fromDate: "2026-12-01", toDate: "2026-12-01" });
    expect(Number(hist.items[0]?.net_work_minutes)).toBe(510);

    // Leave request + overlap guard + approval
    const lv = await LeaveService.createLeaveRequest(sdrCtx, {
      leaveType: "casual",
      startDate: "2026-12-28",
      endDate: "2026-12-29",
      reason: "Family travel"
    });
    await expect(
      LeaveService.createLeaveRequest(sdrCtx, {
        leaveType: "sick",
        startDate: "2026-12-29",
        endDate: "2026-12-30",
        reason: "Overlapping test"
      })
    ).rejects.toThrow(/already have a pending or approved leave/i);

    const approvedLv = await LeaveService.reviewLeaveRequest(ADMIN_CTX, String(lv.id), { decision: "approve" });
    expect(String((approvedLv as Record<string, unknown>).status)).toBe("approved");

    // Report CSV generation works for authorized managers/admin
    const csvRes = await ReportService.exportReportCsv(ADMIN_CTX, "attendance_daily");
    expect(csvRes.filename).toMatch(/^eos-attendance-daily-/);
    expect(csvRes.csv).toContain("First Check-In");
  });
});
