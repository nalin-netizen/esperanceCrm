import type { Metadata } from "next";
import { UserPlus } from "lucide-react";
import {
  ALL_ROLES,
  canPerform,
  HrOnboardingService,
  TeamService,
  UserService,
  type EmployeeAccountStatus,
  type EmploymentStatus
} from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { firstParam, oneOf, parsePageParam, parsePageSizeParam } from "@/lib/list-params";
import { PageHeader } from "@/components/shared/kpi-card";
import { ButtonLink } from "@/components/ui/button-link";
import { AdminCreateEmployeePanel } from "@/features/hr/admin-create-employee-panel";
import { EmployeesDirectoryView } from "@/features/hr/employees-directory-view";

export const metadata: Metadata = { title: "Employees" };
export const dynamic = "force-dynamic";

const STATUS_KEYS: readonly EmploymentStatus[] = ["active", "on_notice", "inactive", "exited", "invited"];
const ACCOUNT_STATUS_KEYS: readonly EmployeeAccountStatus[] = [
  "active",
  "password_setup_required",
  "pending_activation",
  "not_created",
  "suspended",
  "disabled",
  "revoked"
];
const SORT_KEYS = ["full_name", "employee_code", "joining_date", "role", "employment_status"] as const;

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
  const accountStatusFilter = oneOf(params.account_status, ACCOUNT_STATUS_KEYS);
  const departmentFilter = firstParam(params.department);
  const archivedOnly = firstParam(params.archived) === "1";
  const sortBy = oneOf(params.sort, SORT_KEYS) ?? "full_name";
  const sortDir = firstParam(params.dir) === "desc" ? "desc" : "asc";

  const canCreateUsers = canPerform(ctx.actor, "user:create");
  const canStartOnboarding = canPerform(ctx.actor, "onboarding:manage");
  const canManageLifecycle = canPerform(ctx.actor, "user:manage_roles");
  const canEditHr = canPerform(ctx.actor, "employee:manage_hr");

  const [employeesPage, stats, teams, managers, departments, designations] = await Promise.all([
    UserService.listEmployeesPage(ctx, {
      search,
      role: roleFilter,
      status: statusFilter,
      accountStatus: accountStatusFilter,
      department: departmentFilter || undefined,
      archivedOnly,
      sortBy,
      sortDir,
      page: parsePageParam(params.page),
      pageSize
    }),
    UserService.getEmployeeDirectoryStats(ctx).catch(() => ({
      active: 0,
      onboarding: 0,
      pendingActivation: 0,
      archived: 0
    })),
    TeamService.listTeams(ctx).catch(() => []),
    UserService.listActiveManagers(ctx).catch(() => []),
    HrOnboardingService.listDepartments(ctx).catch(() => []),
    HrOnboardingService.listDesignations(ctx).catch(() => [])
  ]);

  const teamNameMap = new Map(teams.map((t) => [t.id, t.name]));
  const managerMap = new Map(managers.map((m) => [m.id, { id: m.id, full_name: m.full_name, employee_code: m.employee_code }]));

  const employeesWithRefs = employeesPage.items.map((emp) => ({
    ...emp,
    team_name: emp.team_id ? (teamNameMap.get(emp.team_id) ?? null) : null,
    reporting_manager_name: emp.reporting_manager_id ? (managerMap.get(emp.reporting_manager_id)?.full_name ?? null) : null,
    reporting_manager_code: emp.reporting_manager_id ? (managerMap.get(emp.reporting_manager_id)?.employee_code ?? null) : null
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employees"
        description="Single authoritative Supabase employee directory, lifecycle governance, and access control."
        actions={
          !canCreateUsers && canStartOnboarding ? (
            <ButtonLink href="/hr/onboarding" size="sm">
              <UserPlus className="h-4 w-4" /> Add Employee (Onboarding)
            </ButtonLink>
          ) : undefined
        }
      />

      {canCreateUsers ? (
        <AdminCreateEmployeePanel
          teams={teams}
          managers={managers}
          departments={departments as Array<{ id: string; name: string }>}
          designations={designations as Array<{ id: string; name: string }>}
        />
      ) : null}

      <EmployeesDirectoryView
        employees={employeesWithRefs}
        stats={stats}
        total={employeesPage.total}
        page={employeesPage.page}
        pageSize={employeesPage.pageSize}
        search={search}
        roleFilter={roleFilter ?? "all"}
        statusFilter={statusFilter ?? "all"}
        accountStatusFilter={accountStatusFilter ?? "all"}
        departmentFilter={departmentFilter || "all"}
        archivedOnly={archivedOnly}
        sortBy={sortBy}
        sortDir={sortDir}
        departments={departments as Array<{ id: string; name: string }>}
        currentActorId={ctx.actor.userId}
        canManageLifecycle={canManageLifecycle}
        canEditHr={canEditHr}
      />
    </div>
  );
}
