import type { Metadata } from "next";
import { canPerform, HrLifecycleService, UserService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { HrOffboardingView } from "@/features/hr/hr-offboarding-view";

export const metadata: Metadata = { title: "Assets, Reviews & Offboarding" };
export const dynamic = "force-dynamic";

export default async function HrOffboardingPage({
  searchParams
}: {
  searchParams: Promise<{ resignationId?: string }>;
}) {
  const ctx = await requireServiceContext({
    requiredAction: "offboarding:manage",
    allowedRoles: ["admin", "hr", "ops_manager"]
  });
  const params = await searchParams;

  const canManageRoles = canPerform(ctx.actor, "user:manage_roles");
  const canReadPayroll = canPerform(ctx.actor, "payroll:read");
  const canViewAppraisals = canPerform(ctx.actor, "appraisal:manage");

  const [assetsData, rawLifecycleData, resignations, employees] = await Promise.all([
    HrLifecycleService.listAssets(ctx),
    canViewAppraisals ? HrLifecycleService.listProbationAndAppraisals(ctx) : Promise.resolve({ probationReviews: [], appraisals: [], trainings: [] }),
    HrLifecycleService.listResignations(ctx),
    UserService.listEmployees(ctx)
  ]);

  const lifecycleData = ctx.actor.role === "ops_manager" && !canReadPayroll
    ? { probationReviews: [], appraisals: [], trainings: rawLifecycleData.trainings }
    : rawLifecycleData;

  const requestedId = params.resignationId;
  const activeResignationId =
    (requestedId && resignations.some((r) => String((r as { id: string }).id) === requestedId) ? requestedId : null) ??
    (resignations[0] ? String((resignations[0] as { id: string }).id) : null);

  const rawDetail = activeResignationId
    ? await HrLifecycleService.getResignationDetails(ctx, activeResignationId).catch(() => null)
    : null;
  const resignationDetail = rawDetail && !canReadPayroll ? { ...rawDetail, settlement: null } : rawDetail;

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
