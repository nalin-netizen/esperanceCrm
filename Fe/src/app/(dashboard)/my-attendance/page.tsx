import type { Metadata } from "next";
import { AttendanceService, LeavePolicyService, LeaveService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { MyAttendanceView } from "@/features/attendance/my-attendance-view";

export const metadata: Metadata = { title: "My Attendance" };
export const dynamic = "force-dynamic";

export default async function MyAttendancePage() {
  const ctx = await requireServiceContext({ requiredAction: "attendance:self" });

  const [today, history, leaves, arrangements, corrections, holidays, register, sessions, leaveTypes] = await Promise.all([
    AttendanceService.getMyTodaySummary(ctx),
    AttendanceService.listMyAttendanceHistory(ctx, { pageSize: 30 }),
    LeaveService.listLeaveRequests(ctx, { onlySelf: true }),
    LeaveService.listWorkArrangements(ctx, { onlySelf: true }),
    AttendanceService.listCorrections(ctx, { onlySelf: true }),
    AttendanceService.listHolidays(ctx),
    AttendanceService.getMonthlyRegister(ctx, { onlySelf: true }),
    AttendanceService.listSessions(ctx, { userId: ctx.actor.userId, pageSize: 15 }),
    LeavePolicyService.listLeaveTypes(ctx)
  ]);

  return (
    <MyAttendanceView
      initialToday={today as unknown as Record<string, unknown>}
      initialHistory={history.items}
      initialLeaves={leaves as Array<Record<string, unknown>>}
      initialArrangements={arrangements as Array<Record<string, unknown>>}
      initialCorrections={corrections as Array<Record<string, unknown>>}
      initialHolidays={holidays as Array<Record<string, unknown>>}
      initialRegister={register}
      initialSessions={sessions.items}
      leaveTypes={leaveTypes as Array<{ code: string; name: string }>}
    />
  );
}
