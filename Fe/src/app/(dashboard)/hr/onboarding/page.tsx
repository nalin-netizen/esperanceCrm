import type { Metadata } from "next";
import {
  canPerform,
  getPermissionScope,
  HrLettersAndPoliciesService,
  HrOnboardingService,
  HRService,
  LeavePolicyService,
  PayrollService,
  TeamService,
  UserService
} from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { OnboardingFormView } from "@/features/hr/onboarding/onboarding-form-view";

export const metadata: Metadata = { title: "Employee Onboarding" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function HrOnboardingPage({ searchParams }: { searchParams: Promise<{ id?: string; new?: string }> }) {
  const ctx = await requireServiceContext({
    requiredAction: "onboarding:read",
    allowedRoles: ["admin", "hr"]
  });
  const params = await searchParams;
  const can = (a: Parameters<typeof canPerform>[1]) => canPerform(ctx.actor, a);

  const [records, departments, designations, workLocations, workSchedules, documentCategories, teams, managers, leaveTypes, statutoryRules, letterTemplates] =
    await Promise.all([
      HrOnboardingService.listOnboarding(ctx),
      HrOnboardingService.listDepartments(ctx),
      HrOnboardingService.listDesignations(ctx),
      HrOnboardingService.listWorkLocations(ctx).catch(() => []),
      HrOnboardingService.listWorkSchedules(ctx).catch(() => []),
      HRService.listDocumentCategories(ctx).catch(() => []),
      TeamService.listTeams(ctx),
      UserService.listActiveManagers(ctx),
      LeavePolicyService.listLeaveTypes(ctx).catch(() => []),
      can("payroll:read") ? PayrollService.listStatutoryRules(ctx).catch(() => []) : Promise.resolve([]),
      can("hr_letter:manage") ? HrLettersAndPoliciesService.listLetterTemplates(ctx).catch(() => []) : Promise.resolve([])
    ]);

  // Resume the requested draft; otherwise the most recent unfinished one; `?new=1` starts blank.
  const rows = records as Array<Record<string, unknown>>;
  const requested = params.id && UUID.test(params.id) ? params.id : null;
  const resumeId =
    requested ?? (params.new ? null : (rows.find((r) => r.status !== "completed" && r.status !== "cancelled")?.id as string | undefined) ?? null);
  const details = resumeId ? await HrOnboardingService.getOnboardingDetails(ctx, resumeId).catch(() => null) : null;

  return (
    <OnboardingFormView
      key={resumeId ?? "new"}
      records={rows}
      initialDetails={
        details
          ? {
              record: details.record as Record<string, unknown>,
              education: details.education as Array<Record<string, unknown>>,
              experience: details.experience as Array<Record<string, unknown>>,
              documents: details.documents as Array<Record<string, unknown>>,
              bankAccounts: details.bankAccounts as unknown as Array<Record<string, unknown>>
            }
          : null
      }
      departments={departments as Array<Record<string, unknown>>}
      designations={designations as Array<Record<string, unknown>>}
      workLocations={workLocations as Array<Record<string, unknown>>}
      workSchedules={workSchedules as Array<Record<string, unknown>>}
      documentCategories={documentCategories as Array<Record<string, unknown>>}
      teams={teams}
      managers={managers}
      leaveTypes={leaveTypes as Array<Record<string, unknown>>}
      statutoryRules={statutoryRules as Array<Record<string, unknown>>}
      letterTemplates={letterTemplates as Array<Record<string, unknown>>}
      permissions={{
        actorRole: ctx.actor.role,
        canActivate: can("employee:activate"),
        canVerify: getPermissionScope(ctx.actor, "hr_document:manage") === "all",
        canDeleteDocs: getPermissionScope(ctx.actor, "hr_document:manage") === "all",
        canApproveSalary: can("payroll:approve"),
        canManageLetters: can("hr_letter:manage"),
        canGenerateCard: getPermissionScope(ctx.actor, "id_card:generate") === "all"
      }}
    />
  );
}
