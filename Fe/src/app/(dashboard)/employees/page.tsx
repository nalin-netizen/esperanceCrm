import type { Metadata } from "next";
import { ALL_ROLES, canPerform, PresenceService, TeamService, UserService, type EmployeeStatusSnapshot, type EmploymentStatus } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { firstParam, oneOf, parsePageParam, parsePageSizeParam } from "@/lib/list-params";
import { PageHeader } from "@/components/shared/kpi-card";
import { AdminCreateEmployeePanel } from "@/features/hr/admin-create-employee-panel";
import { EmployeesDirectoryView } from "@/features/hr/employees-directory-view";

export const metadata: Metadata = { title: "Employees" };
export const dynamic = "force-dynamic";

const STATUS_KEYS: readonly EmploymentStatus[] = ["active", "on_notice", "inactive", "exited"];

export default async function EmployeesPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireServiceContext({
    requiredAction: "employee:read_directory",
    allowedRoles: ["admin", "ops_manager", "manager", "hr"]
  });
  const params = await searchParams;
  const pageSize = parsePageSizeParam(params.psize);
  const search = firstParam(params.q);
  const roleFilter = oneOf(params.role, ALL_ROLES);
  const statusFilter = oneOf(params.status, STATUS_KEYS);
  const canCreateUsers = canPerform(ctx.actor, "user:create");

  const [employeesPage, teams, managers] = await Promise.all([
    UserService.listEmployeesPage(ctx, {
      search,
      role: roleFilter,
      status: statusFilter,
      page: parsePageParam(params.page),
      pageSize
    }),
    canCreateUsers ? TeamService.listTeams(ctx) : Promise.resolve([]),
    canCreateUsers ? UserService.listActiveManagers(ctx) : Promise.resolve([])
  ]);

  const statusMap: Record<string, EmployeeStatusSnapshot> = await PresenceService.getStatusMapForUsers(
    ctx,
    employeesPage.items.map((e) => e.id)
  ).catch(() => ({}));

  const employeesWithStatus = employeesPage.items.map((emp) => ({
    ...emp,
    liveStatus: statusMap[emp.id] ?? null
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employees"
        description="Server-paged employee directory with reporting lines, roles, and access status."
      />

      {canCreateUsers ? <AdminCreateEmployeePanel teams={teams} managers={managers} /> : null}

      <EmployeesDirectoryView
        employees={employeesWithStatus}
        total={employeesPage.total}
        page={employeesPage.page}
        pageSize={employeesPage.pageSize}
        search={search}
        roleFilter={roleFilter ?? "all"}
        statusFilter={statusFilter ?? "all"}
      />
    </div>
  );
}
