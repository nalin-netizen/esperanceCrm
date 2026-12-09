import type { Metadata } from "next";
import { canPerform, PayrollService, UserService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { HrPayrollView } from "@/features/hr/hr-payroll-view";

export const metadata: Metadata = { title: "Payroll & Compensation" };
export const dynamic = "force-dynamic";

export default async function HrPayrollPage() {
  const ctx = await requireServiceContext({
    requiredAction: "payroll:read",
    allowedRoles: ["admin", "hr"]
  });

  const canApprove = canPerform(ctx.actor, "payroll:approve");
  const canPublish = canPerform(ctx.actor, "payroll:publish");

  const [periods, structures, compensations, statutoryRules, reimbursements, payslips, employees] = await Promise.all([
    PayrollService.listPayrollPeriods(ctx),
    PayrollService.listSalaryStructures(ctx),
    PayrollService.listEmployeeCompensations(ctx),
    PayrollService.listStatutoryRules(ctx),
    PayrollService.listReimbursements(ctx),
    PayrollService.listPayslips(ctx),
    UserService.listEmployees(ctx)
  ]);

  const latestPeriodId = periods[0] ? String((periods[0] as { id: string }).id) : null;
  const activePeriodDetails = latestPeriodId ? await PayrollService.getPayrollPeriodDetails(ctx, latestPeriodId) : null;

  return (
    <HrPayrollView
      periods={periods as Array<Record<string, unknown>>}
      activePeriodDetails={activePeriodDetails as never}
      structures={structures as Array<Record<string, unknown>>}
      compensations={compensations as Array<Record<string, unknown>>}
      statutoryRules={statutoryRules as Array<Record<string, unknown>>}
      reimbursements={reimbursements as Array<Record<string, unknown>>}
      payslips={payslips as Array<Record<string, unknown>>}
      employees={employees.map((e) => ({ id: e.id, employee_code: e.employee_code, full_name: e.full_name }))}
      canApprove={canApprove}
      canPublish={canPublish}
    />
  );
}
