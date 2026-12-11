import type { Metadata } from "next";
import { HrOnboardingService, ServiceCatalogService, TeamService, UserService } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { PageContainer, PageHeader } from "@/components/shared/kpi-card";
import { ErrorState } from "@/components/ui/primitives";
import { AdminServicesView } from "@/features/services/admin-services-view";

export const metadata: Metadata = { title: "Service Management" };
export const dynamic = "force-dynamic";

export default async function AdminServicesPage() {
  const ctx = await requirePageAccess("/admin/services");

  try {
    const [{ categories, uncategorised }, history, depts, teams, employees] = await Promise.all([
      ServiceCatalogService.list(ctx, { selectable: false, withUsage: true }),
      ServiceCatalogService.history(ctx, 100),
      HrOnboardingService.listDepartments(ctx).catch(() => []),
      TeamService.listTeams(ctx).catch(() => []),
      UserService.listEmployees(ctx, { status: "active" }).catch(() => [])
    ]);

    return (
      <PageContainer>
        <PageHeader
          title="Service Management"
          description="Central service catalogue connecting Leads, Prospects, Deals, Proposals, Projects, Work Allocation, and Business Reporting."
          breadcrumb={[
            { label: "Administration", href: "/admin/dashboard" },
            { label: "Service Management" }
          ]}
        />
        <AdminServicesView
          initialCategories={categories}
          initialUncategorised={uncategorised}
          initialHistory={history}
          departments={depts.map((d) => ({ id: String(d.id), name: String(d.name) }))}
          teams={teams.map((t) => ({ id: String(t.id), name: String(t.name) }))}
          employees={employees.map((e) => ({
            id: e.id,
            fullName: e.full_name,
            role: e.role,
            employeeCode: e.employee_code ?? null
          }))}
        />
      </PageContainer>
    );
  } catch (err) {
    return (
      <PageContainer>
        <PageHeader title="Service Management" />
        <ErrorState message={err instanceof Error ? err.message : "Unable to load service catalogue."} />
      </PageContainer>
    );
  }
}
