import { NextResponse, type NextRequest } from "next/server";
import {
  checkLoginRateLimit,
  forgotPasswordSchema,
  isSupabaseConfigured,
  recordFailedLoginAttempt
} from "@esperance/ba";
import { createServerAuthSupabaseClient } from "@/lib/supabase/server";

/**
 * "Forgot password": asks Supabase Auth to email a one-time reset link.
 *
 * - The reply is the same whether or not the email belongs to an account, so
 *   the form cannot be used to discover employee emails.
 * - Requests are counted per IP + email and per IP (8 per 15 minutes), on top
 *   of Supabase's own email rate limits.
 * - The link lands on /auth/confirm, which signs the user in for this one
 *   purpose and sends them to /change-password. Disabled or archived accounts
 *   are still refused there by the normal session checks.
 * - No password ever passes through this route.
 */
const GENERIC_REPLY = {
  ok: true,
  message:
    "If that email belongs to an active EOS account, a password reset link is on its way. Check your inbox and spam folder."
};

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const parsed = forgotPasswordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message || "Please enter a valid work email address."
        }
      },
      { status: 400 }
    );
  }

  const email = parsed.data.email;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const keys = [`reset:${ip}:${email}`, `reset-ip:${ip}`];
  for (const key of keys) {
    const limit = checkLoginRateLimit(key);
    if (!limit.allowed) {
      return NextResponse.json(
        {
          error: {
            code: "RATE_LIMITED",
            message: `Too many reset requests. Please wait ${Math.ceil(limit.retryAfterSeconds / 60)} minute(s) and try again.`
          }
        },
        { status: 429 }
      );
    }
  }
  keys.forEach((key) => recordFailedLoginAttempt(key));

  if (!isSupabaseConfigured()) {
    // Local preview mode has no email service; reply the same way.
    return NextResponse.json(GENERIC_REPLY);
  }

  const supabase = await createServerAuthSupabaseClient();
  if (!supabase) {
    return NextResponse.json(
      { error: { code: "AUTH_UNAVAILABLE", message: "Authentication service unavailable." } },
      { status: 503 }
    );
  }

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/+$/, "");
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${appUrl}/auth/confirm`
  });

  if (error) {
    // Supabase's own throttle is worth telling the user about; anything else
    // stays generic so the reply never reveals whether the account exists.
    if (error.status === 429) {
      return NextResponse.json(
        {
          error: {
            code: "RATE_LIMITED",
            message: "Too many reset emails were requested. Please wait a few minutes and try again."
          }
        },
        { status: 429 }
      );
    }
    console.warn("[auth] password reset email request failed", { status: error.status, code: error.code });
  }

  return NextResponse.json(GENERIC_REPLY);
}
