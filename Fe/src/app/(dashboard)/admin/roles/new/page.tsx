import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CustomRoleService, customRolePermissionCatalog, SENSITIVE_FIELD_PERMISSIONS } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/kpi-card";
import { RoleEditor } from "@/features/admin/role-editor";

export const metadata: Metadata = { title: "Custom Role" };
export const dynamic = "force-dynamic";

export default async function NewRolePage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const ctx = await requirePageAccess("/admin/roles/new");
  const { id } = await searchParams;
  const sensitive = new Set<string>(SENSITIVE_FIELD_PERMISSIONS.map((s) => s.action));
  const catalog = customRolePermissionCatalog().map((c) => ({
    action: c.action,
    module: c.module,
    label: c.label,
    assignable: c.assignable,
    sensitive: sensitive.has(c.action)
  }));
  const role = id ? await CustomRoleService.getRole(ctx, id).catch(() => null) : null;
  if (id && !role) notFound();

  return (
    <div className="space-y-5">
      <PageHeader
        title={role ? `Edit ${role.name}` : "New custom role"}
        description="Grant each capability with a record scope. Everything left ungranted is denied."
        breadcrumb={[{ label: "Roles & Permissions", href: "/admin/roles" }, { label: role ? role.name : "New" }]}
      />
      <RoleEditor
        catalog={catalog}
        initial={
          role
            ? {
                id: role.id,
                name: role.name,
                description: role.description,
                templateRole: role.templateRole,
                permissions: role.permissions,
                revision: role.revision
              }
            : undefined
        }
      />
    </div>
  );
}
