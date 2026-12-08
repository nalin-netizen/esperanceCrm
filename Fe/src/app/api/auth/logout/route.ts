import { NextResponse, type NextRequest } from "next/server";
import {
  AttendanceService,
  createLocalDevSupabaseShim,
  createServiceRoleSupabaseClient,
  isSupabaseConfigured,
  resolveLocalDevActorFromCookie
} from "@esperance/ba";
import { createServerAuthSupabaseClient } from "@/lib/supabase/server";

export async function POST(req: NextRequest) {
  if (!isSupabaseConfigured()) {
    try {
      const devCookie = req.cookies.get("eos_dev_session")?.value;
      const actor = resolveLocalDevActorFromCookie(devCookie);
      if (actor) {
        await AttendanceService.recordLogoutSession(createLocalDevSupabaseShim(), actor.userId, "explicit_logout");
      }
    } catch {
      // Non-blocking logout tracking
    }
  } else {
    try {
      const supabase = await createServerAuthSupabaseClient();
      const { data: userData } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
      if (userData?.user?.id) {
        try {
          await AttendanceService.recordLogoutSession(
            createServiceRoleSupabaseClient(),
            userData.user.id,
            "explicit_logout"
          );
        } catch {
          // Non-blocking logout tracking
        }
      }
      await supabase?.auth.signOut();
    } catch {
      // ignore sign-out error
    }
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.delete("eos_dev_session");
  return res;
}
