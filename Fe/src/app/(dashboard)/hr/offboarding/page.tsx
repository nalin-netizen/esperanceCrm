import type { Metadata } from "next";
import { canPerform, HrLifecycleService, UserService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { HrOffboardingView } from "@/features/hr/hr-offboarding-view";

export const metadata: Metadata = { title: "Assets, Reviews & Offboarding" };
export const dynamic = "force-dynamic";

export default async function HrOffboardingPage() {
  const ctx = await requireServiceContext({
    requiredAction: "offboarding:manage",
    allowedRoles: ["admin", "hr", "ops_manager"]
  });

  const canManageRoles = canPerform(ctx.actor, "user:manage_roles");
  const [assetsData, lifecycleData, resignations, employees] = await Promise.all([
    HrLifecycleService.listAssets(ctx),
    HrLifecycleService.listProbationAndAppraisals(ctx),
    HrLifecycleService.listResignations(ctx),
    UserService.listEmployees(ctx)
  ]);

  const firstResignationId = resignations[0] ? String((resignations[0] as { id: string }).id) : null;
  const resignationDetail = firstResignationId
    ? await HrLifecycleService.getResignationDetails(ctx, firstResignationId).catch(() => null)
    : null;

  return (
    <HrOffboardingView
      assetsData={assetsData as never}
      lifecycleData={lifecycleData as never}
      resignations={resignations as Array<Record<string, unknown>>}
      resignationDetail={resignationDetail as never}
      employees={employees.map((e) => ({ id: e.id, employee_code: e.employee_code, full_name: e.full_name }))}
      canManageRoles={canManageRoles}
    />
  );
}
