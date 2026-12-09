import type { Metadata } from "next";
import { canPerform, HrLettersAndPoliciesService, UserService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { HrLettersAndPoliciesView } from "@/features/hr/hr-letters-policies-view";

export const metadata: Metadata = { title: "HR Letters & Policies" };
export const dynamic = "force-dynamic";

export default async function HrLettersPage() {
  const ctx = await requireServiceContext({
    requiredAction: "hr_letter:manage",
    allowedRoles: ["admin", "hr"]
  });

  const [templates, letters, policies, acknowledgements, employees] = await Promise.all([
    HrLettersAndPoliciesService.listLetterTemplates(ctx, true),
    HrLettersAndPoliciesService.listLetters(ctx),
    HrLettersAndPoliciesService.listPoliciesWithAcknowledgements(ctx),
    HrLettersAndPoliciesService.listAllPolicyAcknowledgements(ctx),
    UserService.listEmployees(ctx)
  ]);

  return (
    <HrLettersAndPoliciesView
      templates={templates as Array<Record<string, unknown>>}
      letters={letters as Array<Record<string, unknown>>}
      policies={policies as Array<Record<string, unknown>>}
      acknowledgements={acknowledgements as Array<Record<string, unknown>>}
      employees={employees.map((e) => ({ id: e.id, employee_code: e.employee_code, full_name: e.full_name }))}
      canManageTemplates={canPerform(ctx.actor, "template:manage")}
    />
  );
}
