import type { Metadata } from "next";
import { AttendanceService, canPerform, LeaveService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { TeamAttendanceView } from "@/features/attendance/team-attendance-view";

export const metadata: Metadata = { title: "Team Attendance" };
export const dynamic = "force-dynamic";

export default async function ManagerTeamAttendancePage() {
  const ctx = await requireServiceContext({
    requiredAction: "attendance:read_team",
    allowedRoles: ["manager", "admin", "ops_manager", "hr"]
  });

  const [daily, register, leaves, arrangements, corrections, sessions] = await Promise.all([
    AttendanceService.listTeamAttendance(ctx),
    AttendanceService.getMonthlyRegister(ctx),
    LeaveService.listLeaveRequests(ctx),
    LeaveService.listWorkArrangements(ctx),
    AttendanceService.listCorrections(ctx),
    AttendanceService.listSessions(ctx, { pageSize: 25 })
  ]);

  return (
    <TeamAttendanceView
      title="Team Attendance & Approvals"
      description="Monitor your team's daily attendance, check-in timestamps, WFH/leave requests, and correction approvals."
      canApprove={canPerform(ctx.actor, "attendance:approve_requests")}
      canManageSchedules={false}
      canExportReports={canPerform(ctx.actor, "report:export")}
      initialDaily={daily}
      initialRegister={register}
      initialLeaves={leaves as Array<Record<string, unknown>>}
      initialArrangements={arrangements as Array<Record<string, unknown>>}
      initialCorrections={corrections as Array<Record<string, unknown>>}
      initialSchedules={[]}
      initialHolidays={[]}
      initialSessions={sessions.items}
    />
  );
}
