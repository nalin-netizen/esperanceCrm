import { redirect } from "next/navigation";
import { getHomePath, ROLE_DASHBOARD_PATHS } from "@esperance/ba";
import { getServiceContextOrRedirect } from "@/lib/supabase/server";

export default async function HomePage() {
  // Same session handling as every dashboard page: a revoked session goes to
  // /session-expired instead of crashing the root route.
  const ctx = await getServiceContextOrRedirect();
  redirect(ctx.actor.mustChangePassword ? "/change-password" : getHomePath(ctx.actor, ROLE_DASHBOARD_PATHS));
}
