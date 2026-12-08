import type { Metadata } from "next";
import { KPIService, PermissionService, SettingsService, TagService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/kpi-card";
import { SettingsWorkspace } from "@/features/admin/admin-controls";

export const metadata: Metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const ctx = await requireServiceContext({ requiredAction: "settings:manage" });
  const [settings, services, terms, tags, kpiThresholds, roleMatrix] = await Promise.all([
    SettingsService.listSettings(ctx),
    SettingsService.listServiceCatalogue(ctx),
    SettingsService.listTermsTemplates(ctx),
    TagService.listTags(ctx, { includeInactive: true, includeArchived: true }),
    KPIService.getKpiThresholds(ctx),
    PermissionService.listRoleMatrix(ctx)
  ]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Settings"
        description="Structured administration for transfer policies, role permissions, import limits, tag registry, KPI thresholds, service catalogue, and security."
      />
      <SettingsWorkspace
        settings={settings}
        services={services}
        terms={terms}
        initialTags={tags}
        initialKpiThresholds={kpiThresholds}
        roleMatrix={roleMatrix}
      />
    </div>
  );
}
