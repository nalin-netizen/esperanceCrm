import type { Metadata } from "next";
import Link from "next/link";
import { ALL_ROLES, CustomRoleService, PERMISSION_MATRIX, ROLE_LABELS, ALL_PERMISSION_ACTIONS } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/kpi-card";
import { ButtonLink } from "@/components/ui/button-link";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState } from "@/components/ui/primitives";
import { RoleStatusButton } from "@/features/admin/access-controls";

export const metadata: Metadata = { title: "Roles & Permissions" };
export const dynamic = "force-dynamic";

export default async function RolesPage() {
  const ctx = await requirePageAccess("/admin/roles");
  const roles = await CustomRoleService.listRoles(ctx);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Roles & Permissions"
        description="Template roles ship with EOS; custom roles are built here and assigned per employee. Every page, menu item and service check reads the same resolver."
        actions={<ButtonLink href="/admin/roles/new">New custom role</ButtonLink>}
      />

      <Card>
        <CardHeader>
          <CardTitle>Custom roles ({roles.length})</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {roles.length === 0 ? (
            <div className="p-6">
              <EmptyState title="No custom roles yet" description="Create one to give a group of employees exactly the access they need." />
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Role</th>
                  <th className="px-4 py-2 font-medium">Template floor</th>
                  <th className="px-4 py-2 font-medium">Permissions</th>
                  <th className="px-4 py-2 font-medium">Assignees</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Revision</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {roles.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2">
                      <Link className="font-medium hover:underline" href={`/admin/roles/new?id=${r.id}`}>
                        {r.name}
                      </Link>
                      {r.description ? <div className="text-xs text-muted-foreground">{r.description}</div> : null}
                    </td>
                    <td className="px-4 py-2">{ROLE_LABELS[r.templateRole]}</td>
                    <td className="px-4 py-2">{r.permissions.length}</td>
                    <td className="px-4 py-2">{r.assigneeCount}</td>
                    <td className="px-4 py-2">
                      <Badge tone={r.status === "active" ? "success" : "neutral"}>{r.status}</Badge>
                    </td>
                    <td className="px-4 py-2">{r.revision}</td>
                    <td className="px-4 py-2 text-right">
                      <RoleStatusButton roleId={r.id} roleName={r.name} status={r.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Template roles</CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            Built-in roles. Admin is protected: its security capabilities cannot be removed and it cannot be given to a custom role. Edit template scopes in{" "}
            <Link className="underline" href="/settings">
              Settings → Role permissions
            </Link>
            .
          </p>
        </CardHeader>
        <CardContent className="p-0">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-border">
              {ALL_ROLES.map((role) => {
                const granted = ALL_PERMISSION_ACTIONS.filter((a) => PERMISSION_MATRIX[a][role] !== "none").length;
                return (
                  <tr key={role}>
                    <td className="px-4 py-2 font-medium">
                      {ROLE_LABELS[role]} {role === "admin" ? <Badge tone="warning">Protected</Badge> : null}
                    </td>
                    <td className="px-4 py-2 text-muted-foreground">{granted} baseline permissions</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
