import type { Metadata } from "next";
import Link from "next/link";
import { CustomRoleService, ROLE_LABELS, routes } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/kpi-card";
import { ButtonLink } from "@/components/ui/button-link";
import { Badge, Card, CardContent, EmptyState } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Managers" };
export const dynamic = "force-dynamic";

export default async function ManagersPage() {
  const ctx = await requirePageAccess("/admin/managers");
  const [people, assignments] = await Promise.all([CustomRoleService.listPeople(ctx), CustomRoleService.listAssignments(ctx)]);
  const live = people.filter((p) => !p.archived_at);
  const byId = new Map(live.map((p) => [p.id, p]));
  const reports = new Map<string, typeof live>();
  for (const p of live) {
    if (p.reporting_manager_id && byId.has(p.reporting_manager_id)) {
      reports.set(p.reporting_manager_id, [...(reports.get(p.reporting_manager_id) ?? []), p]);
    }
  }
  const managers = live
    .filter((p) => reports.has(p.id) || p.role === "manager" || p.role === "ops_manager")
    .sort((a, b) => (reports.get(b.id)?.length ?? 0) - (reports.get(a.id)?.length ?? 0));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Managers"
        description="Everyone with direct reports, plus Manager and Operations Manager template holders. Team-scoped permissions follow these reporting lines."
        actions={<ButtonLink href="/admin/managers/new">Assign reports</ButtonLink>}
      />
      <Card>
        <CardContent className="p-0">
          {managers.length === 0 ? (
            <div className="p-6">
              <EmptyState title="No managers yet" description="Assign reporting lines to give managers team-scoped access." />
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Manager</th>
                  <th className="px-4 py-2 font-medium">Role</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Direct reports</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {managers.map((m) => {
                  const list = reports.get(m.id) ?? [];
                  return (
                    <tr key={m.id}>
                      <td className="px-4 py-2 font-medium">
                        <Link className="hover:underline" href={routes.employee({ id: m.id, code: m.employee_code })}>
                          {m.full_name}
                        </Link>
                      </td>
                      <td className="px-4 py-2">{assignments[m.id]?.roleName ?? ROLE_LABELS[m.role]}</td>
                      <td className="px-4 py-2">
                        <Badge tone={m.employment_status === "active" ? "success" : "neutral"}>{m.employment_status}</Badge>
                      </td>
                      <td className="px-4 py-2">
                        {list.length === 0 ? <span className="text-muted-foreground">None</span> : list.map((r) => r.full_name).join(", ")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
