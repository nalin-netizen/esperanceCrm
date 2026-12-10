import type { Metadata } from "next";
import { PresenceService } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { AvailabilityDirectoryView } from "@/features/attendance/availability-directory-view";

export const metadata: Metadata = { title: "Employee Availability" };
export const dynamic = "force-dynamic";

export default async function AdminEmployeeAvailabilityPage() {
  const ctx = await requirePageAccess("/admin/employee-availability");

  const directory = await PresenceService.getAvailabilityDirectory(ctx);
  return <AvailabilityDirectoryView initialData={directory} />;
}
