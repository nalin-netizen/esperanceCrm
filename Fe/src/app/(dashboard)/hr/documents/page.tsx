import type { Metadata } from "next";
import { canPerform, HRService, UserService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { HrDocumentsView } from "@/features/hr/hr-documents-view";

export const metadata: Metadata = { title: "HR Document Vault" };
export const dynamic = "force-dynamic";

export default async function HrDocumentsPage() {
  const ctx = await requireServiceContext({
    requiredAction: "hr_document:manage",
    allowedRoles: ["admin", "hr"]
  });

  const canVerify = canPerform(ctx.actor, "hr_document:manage");
  const [documents, categories, employees] = await Promise.all([
    HRService.listOrgEmployeeDocuments(ctx),
    HRService.listDocumentCategories(ctx),
    UserService.listEmployees(ctx)
  ]);

  return (
    <HrDocumentsView
      documents={documents as Array<Record<string, unknown>>}
      categories={categories as Array<Record<string, unknown>>}
      employees={employees.map((e) => ({ id: e.id, employee_code: e.employee_code, full_name: e.full_name }))}
      canVerify={canVerify}
    />
  );
}
