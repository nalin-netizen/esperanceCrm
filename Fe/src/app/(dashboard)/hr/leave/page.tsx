import type { Metadata } from "next";
import { AttendanceService, LeavePolicyService, LeaveService, UserService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { HrLeaveView } from "@/features/hr/hr-leave-view";

export const metadata: Metadata = { title: "Leave & Policies" };
export const dynamic = "force-dynamic";

export default async function HrLeavePage() {
  const ctx = await requireServiceContext({
    requiredAction: "leave_policy:manage",
    allowedRoles: ["admin", "hr"]
  });

  const [leaveTypes, balances, leaveRequests, compOffs, holidays, employees] = await Promise.all([
    LeavePolicyService.listLeaveTypes(ctx),
    LeavePolicyService.listAllLeaveBalances(ctx),
    LeaveService.listLeaveRequests(ctx),
    LeavePolicyService.listCompOffRequests(ctx),
    AttendanceService.listHolidays(ctx),
    UserService.listEmployees(ctx)
  ]);

  return (
    <HrLeaveView
      leaveTypes={leaveTypes as Array<Record<string, unknown>>}
      balances={balances as Array<Record<string, unknown>>}
      leaveRequests={leaveRequests as Array<Record<string, unknown>>}
      compOffs={compOffs as Array<Record<string, unknown>>}
      holidays={holidays as Array<Record<string, unknown>>}
      employees={employees.map((e) => ({ id: e.id, employee_code: e.employee_code, full_name: e.full_name }))}
    />
  );
}
