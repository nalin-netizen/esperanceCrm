import type { Metadata } from "next";
import { canPerform, HrOnboardingService, TeamService, UserService } from "@esperance/ba";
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
  const [records, departments, designations, teams, managers] = await Promise.all([
    HrOnboardingService.listOnboarding(ctx),
    HrOnboardingService.listDepartments(ctx),
    HrOnboardingService.listDesignations(ctx),
    TeamService.listTeams(ctx),
    UserService.listActiveManagers(ctx)
  ]);

  return (
    <HrOnboardingView
      initialRecords={records as Array<Record<string, unknown>>}
      departments={departments as Array<Record<string, unknown>>}
      designations={designations as Array<Record<string, unknown>>}
      teams={teams}
      managers={managers}
      canActivate={canActivate}
    />
  );
}
