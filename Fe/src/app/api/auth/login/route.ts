import { NextResponse, type NextRequest } from "next/server";
import {
  AttendanceService,
  authenticateLocalDevUser,
  checkLoginRateLimit,
  clearLoginRateLimit,
  createLocalDevSupabaseShim,
  createServiceRoleSupabaseClient,
  getDefaultDashboardPath,
  isSupabaseConfigured,
  loginSchema,
  recordFailedLoginAttempt,
  signLocalDevSessionCookie,
  type AppRole,
  type EmploymentStatus
} from "@esperance/ba";
import { createServerAuthSupabaseClient } from "@/lib/supabase/server";

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "Invalid request payload." } },
      { status: 400 }
    );
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message || "Enter a valid work email and password."
        }
      },
      { status: 400 }
    );
  }

  const email = parsed.data.email.toLowerCase();
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rateKey = `${ip}:${email}`;

  const limit = checkLoginRateLimit(rateKey);
  if (!limit.allowed) {
    return NextResponse.json(
      {
        error: {
          code: "RATE_LIMITED",
          message: `Too many failed sign-in attempts. Please wait ${Math.ceil(limit.retryAfterSeconds / 60)} minute(s) before trying again.`
        }
      },
      { status: 429 }
    );
  }

  // Development-only local preview mode when Supabase is not yet configured
  if (!isSupabaseConfigured()) {
    if (process.env.NODE_ENV === "production") {
      return NextResponse.json(
        { error: { code: "AUTH_UNAVAILABLE", message: "Authentication service is not configured." } },
        { status: 503 }
      );
    }

    const devResult = authenticateLocalDevUser(email, parsed.data.password);
    if (!devResult) {
      recordFailedLoginAttempt(rateKey);
      return NextResponse.json(
        { error: { code: "INVALID_CREDENTIALS", message: "Invalid work email or password." } },
        { status: 401 }
      );
    }

    if (devResult.errorCode === "ACCOUNT_DISABLED") {
      return NextResponse.json(
        { error: { code: "ACCOUNT_DISABLED", message: "Your employee account has been disabled." } },
        { status: 403 }
      );
    }

    clearLoginRateLimit(rateKey);
    try {
      await AttendanceService.recordLoginSession(createLocalDevSupabaseShim(), devResult.actor.userId, {
        ipAddress: ip,
        userAgent: req.headers.get("user-agent")
      });
    } catch {
      // Non-blocking: never fail authentication on session telemetry
    }
    const redirectTo = getDefaultDashboardPath(devResult.actor.role, devResult.actor.mustChangePassword);
    const res = NextResponse.json({
      redirectTo,
      role: devResult.actor.role,
      mustChangePassword: devResult.actor.mustChangePassword
    });
    res.cookies.set("eos_dev_session", signLocalDevSessionCookie(devResult.actor.userId), {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 7
    });
    return res;
  }

  // Live Supabase Authentication
  const supabase = await createServerAuthSupabaseClient();
  if (!supabase) {
    return NextResponse.json(
      { error: { code: "AUTH_UNAVAILABLE", message: "Authentication service unavailable." } },
      { status: 503 }
    );
  }

  const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({
    email,
    password: parsed.data.password
  });

  if (authErr || !authData.user) {
    recordFailedLoginAttempt(rateKey);
    return NextResponse.json(
      { error: { code: "INVALID_CREDENTIALS", message: "Invalid work email or password." } },
      { status: 401 }
    );
  }

  const { data: profile, error: profErr } = await supabase
    .from("profiles")
    .select("id, role, employment_status, account_status, archived_at, must_change_password")
    .eq("id", authData.user.id)
    .single<{
      id: string;
      role: AppRole;
      employment_status: EmploymentStatus;
      account_status?: string | null;
      archived_at?: string | null;
      must_change_password: boolean;
    }>();

  if (profErr || !profile) {
    await supabase.auth.signOut();
    return NextResponse.json(
      { error: { code: "ACCESS_DENIED", message: "No active employee profile found for this account." } },
      { status: 403 }
    );
  }

  const acctStatus = profile.account_status ?? "active";
  if (
    profile.employment_status === "inactive" ||
    profile.employment_status === "exited" ||
    profile.employment_status === "invited" ||
    Boolean(profile.archived_at) ||
    acctStatus === "disabled" ||
    acctStatus === "suspended" ||
    acctStatus === "revoked" ||
    acctStatus === "not_created"
  ) {
    await supabase.auth.signOut();
    return NextResponse.json(
      {
        error: {
          code: "ACCOUNT_DISABLED",
          message: "Your employee account has been disabled or suspended. Contact your administrator."
        }
      },
      { status: 403 }
    );
  }

  clearLoginRateLimit(rateKey);
  try {
    const db = createServiceRoleSupabaseClient();
    await AttendanceService.recordLoginSession(db, profile.id, {
      ipAddress: ip,
      userAgent: req.headers.get("user-agent")
    });
  } catch {
    // Non-blocking: never fail authentication if session log write fails
  }
  const redirectTo = getDefaultDashboardPath(profile.role, Boolean(profile.must_change_password));

  return NextResponse.json({
    redirectTo,
    role: profile.role,
    mustChangePassword: Boolean(profile.must_change_password)
  });
}
