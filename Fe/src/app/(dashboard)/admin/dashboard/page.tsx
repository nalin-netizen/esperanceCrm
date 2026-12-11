import type { Metadata } from "next";
import { requirePageAccess } from "@/lib/supabase/server";
import { RoleDashboardView } from "@/features/dashboard/role-dashboards";

export const metadata: Metadata = { title: "Admin Dashboard" };
export const dynamic = "force-dynamic";

export default async function AdminDashboardPage() {
  const ctx = await requirePageAccess("/admin/dashboard");
  return <RoleDashboardView ctx={ctx} />;
}
