import type { Metadata } from "next";
import { canPerform, TeamService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/kpi-card";
import { CreateTeamCard, TeamsDirectoryGrid } from "@/features/admin/admin-controls";

export const metadata: Metadata = { title: "Teams" };
export const dynamic = "force-dynamic";

export default async function TeamsPage() {
  const ctx = await requireServiceContext({
    requiredAction: "employee:read_directory",
    allowedRoles: ["admin", "ops_manager", "manager", "hr"]
  });
  const teams = await TeamService.listTeams(ctx);
  const canManage = canPerform(ctx.actor, "team:manage");

  return (
    <div className="space-y-6">
      <PageHeader title="Teams & Organizational Structure" description="Sales, SDR, and commercial teams with assigned managers." />
      {canManage ? <CreateTeamCard /> : null}
      <TeamsDirectoryGrid teams={teams} canManage={canManage} />
    </div>
  );
}
