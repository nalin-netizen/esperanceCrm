import type { Metadata } from "next";
import { CustomRoleService } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/kpi-card";
import { Card, CardContent } from "@/components/ui/primitives";
import { AssignManagerForm } from "@/features/admin/access-controls";

export const metadata: Metadata = { title: "Assign Reports" };
export const dynamic = "force-dynamic";

export default async function NewManagerPage() {
  const ctx = await requirePageAccess("/admin/managers/new");
  const people = (await CustomRoleService.listPeople(ctx)).filter((p) => !p.archived_at);
  const names = new Map(people.map((p) => [p.id, p.full_name]));
  const active = people.filter((p) => p.employment_status === "active" || p.employment_status === "on_notice");
  return (
    <div className="space-y-5">
      <PageHeader
        title="Assign reports to a manager"
        description="Sets each selected employee's reporting manager. Circular or inactive reporting lines are rejected; every change is audited."
        breadcrumb={[{ label: "Managers", href: "/admin/managers" }, { label: "Assign reports" }]}
      />
      <Card>
        <CardContent className="pt-5">
          <AssignManagerForm
            managers={active.map((p) => ({ id: p.id, label: p.full_name }))}
            employees={people.map((p) => ({
              id: p.id,
              label: `${p.full_name}${p.employment_status !== "active" ? ` (${p.employment_status})` : ""}`,
              currentManager: p.reporting_manager_id ? (names.get(p.reporting_manager_id) ?? null) : null
            }))}
          />
        </CardContent>
      </Card>
    </div>
  );
}
