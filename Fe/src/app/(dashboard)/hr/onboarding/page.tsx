import type { Metadata } from "next";
import { canPerform, HrOnboardingService, HRService, TeamService, UserService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { HrOnboardingView } from "@/features/hr/hr-onboarding-view";

export const metadata: Metadata = { title: "Employee Onboarding" };
export const dynamic = "force-dynamic";

export default async function HrOnboardingPage() {
  const ctx = await requireServiceContext({
    requiredAction: "onboarding:read",
    allowedRoles: ["admin", "hr"]
  });

  const canActivate = canPerform(ctx.actor, "employee:activate");
  const canVerify = ctx.actor.role === "admin" || ctx.actor.role === "hr";
  const [records, departments, designations, workLocations, workSchedules, documentCategories, teams, managers] = await Promise.all([
    HrOnboardingService.listOnboarding(ctx),
    HrOnboardingService.listDepartments(ctx),
    HrOnboardingService.listDesignations(ctx),
    HrOnboardingService.listWorkLocations(ctx).catch(() => []),
    HrOnboardingService.listWorkSchedules(ctx).catch(() => []),
    HRService.listDocumentCategories(ctx).catch(() => []),
    TeamService.listTeams(ctx),
    UserService.listActiveManagers(ctx)
  ]);

  const firstId = records[0]?.id ? String(records[0].id) : null;
  const initialDetails = firstId ? await HrOnboardingService.getOnboardingDetails(ctx, firstId).catch(() => null) : null;

  return (
    <HrOnboardingView
      initialRecords={records as Array<Record<string, unknown>>}
      initialDetails={initialDetails as Record<string, unknown> | null}
      departments={departments as Array<Record<string, unknown>>}
      designations={designations as Array<Record<string, unknown>>}
      workLocations={workLocations as Array<Record<string, unknown>>}
      workSchedules={workSchedules as Array<Record<string, unknown>>}
      documentCategories={documentCategories as Array<Record<string, unknown>>}
      teams={teams}
      managers={managers}
      canActivate={canActivate}
      canVerify={canVerify}
    />
  );
}
