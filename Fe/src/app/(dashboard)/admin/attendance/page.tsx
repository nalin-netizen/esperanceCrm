import type { Metadata } from "next";
import { AttendanceService, canPerform, LeaveService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { TeamAttendanceView } from "@/features/attendance/team-attendance-view";

export const metadata: Metadata = { title: "Attendance & Operations" };
export const dynamic = "force-dynamic";

export default async function AdminAttendancePage() {
  const ctx = await requireServiceContext({
    requiredAction: "attendance:read_team",
    allowedRoles: ["admin", "hr", "ops_manager"]
  });

  const canManageSchedules = canPerform(ctx.actor, "schedule:manage");
  const [daily, register, leaves, arrangements, corrections, schedules, holidays, sessions] = await Promise.all([
    AttendanceService.listTeamAttendance(ctx),
    AttendanceService.getMonthlyRegister(ctx),
    LeaveService.listLeaveRequests(ctx),
    LeaveService.listWorkArrangements(ctx),
    AttendanceService.listCorrections(ctx),
    canManageSchedules ? AttendanceService.listWorkSchedules(ctx) : Promise.resolve([]),
    canManageSchedules ? AttendanceService.listHolidays(ctx) : Promise.resolve([]),
    AttendanceService.listSessions(ctx, { pageSize: 30 })
  ]);

  return (
    <TeamAttendanceView
      title="Organization Attendance & Schedules"
      description="Daily register, leave & WFH approvals, shift rules, company holidays, corrections, and confirmed session audits."
      canApprove={canPerform(ctx.actor, "attendance:approve_requests")}
      canManageSchedules={canManageSchedules}
      canExportReports={canPerform(ctx.actor, "report:export")}
      initialDaily={daily}
      initialRegister={register}
      initialLeaves={leaves as Array<Record<string, unknown>>}
      initialArrangements={arrangements as Array<Record<string, unknown>>}
      initialCorrections={corrections as Array<Record<string, unknown>>}
      initialSchedules={schedules as Array<Record<string, unknown>>}
      initialHolidays={holidays as Array<Record<string, unknown>>}
      initialSessions={sessions.items}
    />
  );
}
