import type { Metadata } from "next";
import { canPerform, ImportService, type ImportMode } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { ExcelUploadWizard } from "@/features/imports/excel-upload-wizard";

export const metadata: Metadata = { title: "Import Leads" };
export const dynamic = "force-dynamic";

export default async function UploadsPage({
  searchParams
}: {
  searchParams: Promise<{ mode?: string }>;
}) {
  const ctx = await requireServiceContext({ requiredAnyAction: ["lead:import", "work:import"] });
  const params = await searchParams;
  const canImportLeads = canPerform(ctx.actor, "lead:import");
  const canImportActivities = canPerform(ctx.actor, "work:import");
  const requestedMode: ImportMode = params.mode === "activity_import" ? "activity_import" : "lead_import";
  const initialMode: ImportMode =
    requestedMode === "lead_import" && !canImportLeads && canImportActivities
      ? "activity_import"
      : requestedMode === "activity_import" && !canImportActivities && canImportLeads
        ? "lead_import"
        : requestedMode;

  const [leadBatches, activityBatches] = await Promise.all([
    canImportLeads ? ImportService.listBatches(ctx, "lead_import") : Promise.resolve([]),
    canImportActivities ? ImportService.listBatches(ctx, "activity_import") : Promise.resolve([])
  ]);

  return (
    <ExcelUploadWizard
      initialMode={initialMode}
      leadBatches={leadBatches}
      activityBatches={activityBatches}
      canImportLeads={canImportLeads}
      canImportActivities={canImportActivities}
    />
  );
}
