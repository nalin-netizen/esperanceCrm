import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createServerAuthSupabaseClient } from "@/lib/supabase/server";

/**
 * Landing route for the password reset email.
 *
 * Supabase sends the user here with either `?code=` (PKCE, the default for the
 * server client that requested the email) or `?token_hash=&type=recovery`
 * (if the email template is switched to token hashes). Either one is swapped
 * for a normal session cookie, then the user goes to /change-password to pick
 * a new password. The destination is fixed, so this route cannot be used as an
 * open redirect. Disabled or archived accounts are still refused by the
 * session checks on /api/auth/change-password.
 */
export async function GET(req: NextRequest) {
  const url = req.nextUrl;
  const origin = url.origin;
  const fail = (status: "expired" | "invalid") =>
    NextResponse.redirect(new URL(`/forgot-password?status=${status}`, origin));

  const errorCode = url.searchParams.get("error_code") || url.searchParams.get("error");
  if (errorCode) return fail(/expired/i.test(errorCode) ? "expired" : "invalid");

  const supabase = await createServerAuthSupabaseClient();
  if (!supabase) return fail("invalid");

  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;

  let error: { code?: string; message?: string } | null = null;
  if (code) {
    ({ error } = await supabase.auth.exchangeCodeForSession(code));
  } else if (tokenHash && type === "recovery") {
    ({ error } = await supabase.auth.verifyOtp({ type: "recovery", token_hash: tokenHash }));
  } else {
    return fail("invalid");
  }

  if (error) {
    return fail(/expired|otp_expired/i.test(`${error.code ?? ""} ${error.message ?? ""}`) ? "expired" : "invalid");
  }

  return NextResponse.redirect(new URL("/change-password?reason=reset", origin));
}
