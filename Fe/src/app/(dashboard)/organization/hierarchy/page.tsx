import type { Metadata } from "next";
import { UserService } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/kpi-card";
import { ButtonLink } from "@/components/ui/button-link";
import { OrganizationHierarchyView } from "@/features/hr/organization-hierarchy-view";

export const metadata: Metadata = { title: "Organization Hierarchy" };
export const dynamic = "force-dynamic";

export default async function OrganizationHierarchyPage() {
  const ctx = await requirePageAccess("/organization/hierarchy");

  const hierarchy = await UserService.getOrganizationHierarchy(ctx);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Organization Hierarchy"
        description="Authoritative reporting tree from Supabase across departments, teams, and direct reports."
        actions={
          <div className="flex gap-2">
            <ButtonLink href="/teams" variant="outline" size="sm">Departments & Teams</ButtonLink>
            <ButtonLink href="/employees" variant="outline" size="sm">Employee Directory</ButtonLink>
          </div>
        }
      />
      <OrganizationHierarchyView
        members={hierarchy.members}
        teams={hierarchy.teams}
        departments={hierarchy.departments}
      />
    </div>
  );
}
