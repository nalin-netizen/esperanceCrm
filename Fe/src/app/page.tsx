import { redirect } from "next/navigation";
import { getDefaultDashboardPath } from "@esperance/ba";
import { getOptionalServiceContext } from "@/lib/supabase/server";

export default async function HomePage() {
  const ctx = await getOptionalServiceContext();
  redirect(ctx ? getDefaultDashboardPath(ctx.actor.role, ctx.actor.mustChangePassword) : "/login");
}
