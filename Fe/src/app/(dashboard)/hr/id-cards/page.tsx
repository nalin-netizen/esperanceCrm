import type { Metadata } from "next";
import { canPerform, CompanySettingsService, IdCardService, UserService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { HrIdCardsView } from "@/features/hr/hr-id-cards-view";

export const metadata: Metadata = { title: "Employee ID Cards" };
export const dynamic = "force-dynamic";

export default async function HrIdCardsPage() {
  const ctx = await requireServiceContext({
    requiredAction: "id_card:generate",
    allowedRoles: ["admin", "hr"]
  });

  const [cards, templates, companySettings, employees] = await Promise.all([
    IdCardService.listCards(ctx),
    IdCardService.listTemplates(ctx),
    CompanySettingsService.getSettings(ctx),
    UserService.listEmployees(ctx)
  ]);

  return (
    <HrIdCardsView
      initialCards={cards as Array<Record<string, unknown>>}
      templates={templates as Array<Record<string, unknown>>}
      companySettings={companySettings as Record<string, unknown>}
      employees={employees.map((e) => ({
        id: e.id,
        employee_code: e.employee_code,
        full_name: e.full_name,
        designation: (e as Record<string, unknown>).designation as string | null,
        department: (e as Record<string, unknown>).department as string | null,
        work_location: "Hyderabad",
        avatar_file_id: (e as Record<string, unknown>).avatar_file_id as string | null
      }))}
      canEditTemplates={canPerform(ctx.actor, "id_card:manage_templates")}
      canEditCompanySettings={canPerform(ctx.actor, "settings:manage")}
    />
  );
}
