import type { Metadata } from "next";
import { canPerform, HrOnboardingService, TeamService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/kpi-card";
import { ButtonLink } from "@/components/ui/button-link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { CreateTeamCard, TeamsDirectoryGrid } from "@/features/admin/admin-controls";

export const metadata: Metadata = { title: "Departments & Teams" };
export const dynamic = "force-dynamic";

export default async function TeamsPage() {
  const ctx = await requireServiceContext({
    requiredAction: "employee:read_directory",
    allowedRoles: ["admin", "ops_manager", "manager", "hr"]
  });
  const [teams, departments] = await Promise.all([
    TeamService.listTeams(ctx),
    HrOnboardingService.listDepartments(ctx).catch(() => [])
  ]);
  const canManage = canPerform(ctx.actor, "team:manage");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Departments & Teams"
        description="Canonical Supabase departments and organizational teams with assigned managers."
        actions={
          <div className="flex gap-2">
            <ButtonLink href="/organization/hierarchy" variant="outline" size="sm">Organization Hierarchy</ButtonLink>
            <ButtonLink href="/employees" variant="outline" size="sm">Employee Directory</ButtonLink>
          </div>
        }
      />

      <Card>
        <CardHeader><CardTitle>Departments ({departments.length})</CardTitle></CardHeader>
        <CardContent>
          {departments.length === 0 ? (
            <p className="text-sm text-muted-foreground">No active departments configured in Supabase.</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {(departments as Array<Record<string, unknown>>).map((dept) => (
                <div key={String(dept.id)} className="rounded-lg border border-border p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">{String(dept.name)}</span>
                    <span className="font-mono text-muted-foreground">{String(dept.code ?? "")}</span>
                  </div>
                  {dept.description ? (
                    <p className="mt-1 line-clamp-2 text-muted-foreground">{String(dept.description)}</p>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {canManage ? <CreateTeamCard /> : null}
      <TeamsDirectoryGrid teams={teams} canManage={canManage} />
    </div>
  );
}
