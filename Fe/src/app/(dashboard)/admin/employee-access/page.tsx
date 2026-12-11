import type { Metadata } from "next";
import Link from "next/link";
import { CustomRoleService, PERMISSION_CATALOG, ROLE_LABELS, routes, type PermissionSource } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/kpi-card";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState } from "@/components/ui/primitives";
import { AssignRoleForm, EmployeePicker } from "@/features/admin/access-controls";

export const metadata: Metadata = { title: "Employee Access" };
export const dynamic = "force-dynamic";

const SOURCE_LABEL: Record<PermissionSource, string> = {
  eligibility: "Account not active",
  protected_rule: "Protected rule",
  employee_deny: "Employee deny",
  employee_grant: "Employee grant",
  custom_role: "Custom role",
  role_template: "Template role",
  default_deny: "Default deny",
  feature_disabled: "Feature turned off"
};

export default async function EmployeeAccessPage({ searchParams }: { searchParams: Promise<{ employee?: string }> }) {
  const ctx = await requirePageAccess("/admin/employee-access");
  const { employee } = await searchParams;
  const [people, roles, assignments] = await Promise.all([
    CustomRoleService.listPeople(ctx),
    CustomRoleService.listRoles(ctx),
    CustomRoleService.listAssignments(ctx)
  ]);
  const preview = employee ? await CustomRoleService.getAccessPreview(ctx, employee).catch(() => null) : null;
  const pickerPeople = people.map((p) => ({
    id: p.id,
    label: `${p.full_name}${p.employee_code ? ` · ${p.employee_code}` : ""} · ${assignments[p.id]?.roleName ?? ROLE_LABELS[p.role]}${
      p.employment_status !== "active" ? ` (${p.employment_status})` : ""
    }`
  }));
  const modules = Array.from(new Set(PERMISSION_CATALOG.map((c) => c.module)));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Employee Access"
        description="Assign custom roles and preview exactly which pages and capabilities an employee gets, and why. No salary, bank or identity values are shown here."
      />
      <Card>
        <CardContent className="pt-5">
          <EmployeePicker people={pickerPeople} selected={employee ?? null} />
        </CardContent>
      </Card>

      {!employee ? null : !preview ? (
        <EmptyState title="Employee not found" description="Choose another employee." />
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2">
                <Link className="hover:underline" href={routes.employee({ id: preview.profile.id, code: preview.profile.employeeCode })}>
                  {preview.profile.fullName}
                </Link>
                <Badge tone="neutral">Template: {ROLE_LABELS[preview.profile.templateRole]}</Badge>
                {preview.customRole ? <Badge tone="brand">Custom role: {preview.customRole.name}</Badge> : null}
                <Badge tone={preview.eligible ? "success" : "danger"}>
                  {preview.eligible ? "Active" : `Not active (${preview.profile.employmentStatus} / ${preview.profile.accountStatus ?? "n/a"})`}
                </Badge>
                <Badge tone="neutral">Permission revision {preview.permissionRevision}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <AssignRoleForm
                userId={preview.profile.id}
                currentRoleId={preview.customRole?.id ?? null}
                roles={roles.filter((r) => r.status === "active").map((r) => ({ id: r.id, name: r.name }))}
                disabledReason={
                  preview.profile.templateRole === "admin"
                    ? "Admin profiles keep the protected Admin role and cannot take a custom role."
                    : preview.profile.id === ctx.actor.userId
                      ? "You cannot change your own role."
                      : null
                }
              />
              <p className="text-xs text-muted-foreground">
                Per-capability grants, denials and temporary access are managed on the employee&apos;s profile (Access tab). They take precedence over roles.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Pages</CardTitle>
              {!preview.eligible ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  This account is not active, so it can open nothing now. &quot;If active&quot; shows what its role would allow once activated.
                </p>
              ) : null}
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-sm" data-testid="access-pages">
                <thead className="border-b border-border text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">Page</th>
                    <th className="px-4 py-2 font-medium">Module</th>
                    <th className="px-4 py-2 font-medium">Now</th>
                    <th className="px-4 py-2 font-medium">If active</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {preview.pages.map((pg) => (
                    <tr key={pg.path} data-path={pg.path} data-allowed-if-active={pg.allowedIfActive}>
                      <td className="px-4 py-1.5">
                        {pg.label} <code className="text-xs text-muted-foreground">{pg.path}</code>
                      </td>
                      <td className="px-4 py-1.5 capitalize">{pg.module}</td>
                      <td className="px-4 py-1.5">{pg.allowedNow ? <Badge tone="success">Allowed</Badge> : <Badge tone="neutral">Denied</Badge>}</td>
                      <td className="px-4 py-1.5">{pg.allowedIfActive ? <Badge tone="success">Allowed</Badge> : <Badge tone="neutral">Denied</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Capabilities (if active)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {modules.map((module) => {
                const items = PERMISSION_CATALOG.filter((c) => c.module === module);
                return (
                  <details key={module} className="rounded-md border border-border">
                    <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">
                      {module} ({items.filter((c) => preview.decisionsIfActive[c.action].scope !== "none").length}/{items.length} granted)
                    </summary>
                    <table className="w-full text-sm">
                      <tbody className="divide-y divide-border">
                        {items.map((c) => {
                          const d = preview.decisionsIfActive[c.action];
                          return (
                            <tr key={c.action}>
                              <td className="px-3 py-1.5">
                                {c.label} <code className="text-xs text-muted-foreground">{c.action}</code>
                              </td>
                              <td className="px-3 py-1.5">{d.scope === "none" ? <Badge tone="neutral">none</Badge> : <Badge tone="success">{d.scope}</Badge>}</td>
                              <td className="px-3 py-1.5 text-xs text-muted-foreground">
                                {SOURCE_LABEL[d.source]}
                                {d.detail ? ` · ${d.detail}` : ""}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </details>
                );
              })}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
