import { redirect } from "next/navigation";
import { getDefaultDashboardPath } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Legacy `/dashboard` bookmark redirects directly to the actor's role dashboard. */
export default async function DashboardEntryPage() {
  const ctx = await requireServiceContext();
  redirect(getDefaultDashboardPath(ctx.actor.role, false));
}
