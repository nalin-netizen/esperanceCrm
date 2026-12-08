import type { Metadata } from "next";
import { PresenceService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { AvailabilityDirectoryView } from "@/features/attendance/availability-directory-view";

export const metadata: Metadata = { title: "Employee Availability" };
export const dynamic = "force-dynamic";

export default async function AdminEmployeeAvailabilityPage() {
  const ctx = await requireServiceContext({
    requiredAction: "availability:read",
    allowedRoles: ["admin", "hr", "ops_manager", "manager"]
  });

  const directory = await PresenceService.getAvailabilityDirectory(ctx);
  return <AvailabilityDirectoryView initialData={directory} />;
}
