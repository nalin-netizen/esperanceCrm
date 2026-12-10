import { redirect } from "next/navigation";
import { getHomePath, ROLE_DASHBOARD_PATHS } from "@esperance/ba";
import { getOptionalServiceContext } from "@/lib/supabase/server";

export default async function HomePage() {
  const ctx = await getOptionalServiceContext();
  if (!ctx) redirect("/login");
  redirect(ctx.actor.mustChangePassword ? "/change-password" : getHomePath(ctx.actor, ROLE_DASHBOARD_PATHS));
}
