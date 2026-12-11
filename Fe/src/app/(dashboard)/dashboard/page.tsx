import { redirect } from "next/navigation";
import { getHomePath, ROLE_DASHBOARD_PATHS } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** `/dashboard` resolves to the actor's home: template dashboard, or My Workspace for custom roles. */
export default async function DashboardEntryPage() {
  const ctx = await requirePageAccess("/dashboard");
  redirect(getHomePath(ctx.actor, ROLE_DASHBOARD_PATHS));
}
