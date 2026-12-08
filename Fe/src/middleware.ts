import { NextResponse, type NextRequest } from "next/server";
import { getSupabasePublicEnv } from "@/lib/supabase/env";

/**
 * Supabase session cookie refresh.
 *
 * Server Components cannot write cookies, so without this middleware an expired
 * access token is refreshed (network round trip) on EVERY server render but the
 * rotated tokens are never persisted. That adds latency to every navigation once
 * the access token expires and eventually trips refresh-token reuse detection,
 * signing employees out.
 *
 * `@supabase/ssr` is loaded lazily only when Supabase is configured AND a session
 * cookie is present, keeping static/unauthenticated/local-dev requests fast and
 * trimming eager Middleware weight.
 */
export async function middleware(request: NextRequest) {
  const env = getSupabasePublicEnv();
  if (!env) return NextResponse.next();

  // Fast path: no Supabase auth cookie -> nothing to refresh.
  const hasAuthCookie = request.cookies.getAll().some((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token"));
  if (!hasAuthCookie) return NextResponse.next();

  let response = NextResponse.next({ request });

  const { createServerClient } = await import("@supabase/ssr");
  const supabase = createServerClient(env.url, env.publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: Array<{ name: string; value: string; options?: Record<string, unknown> }>) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      }
    }
  });

  // getClaims() refreshes an expired access token (persisting the rotated
  // cookies via setAll above) and then verifies the JWT signature, unlike
  // getSession(), which trusts the cookie as-is. Authorization still happens
  // per request in requireServiceContext (getUser() + active profile check).
  await supabase.auth.getClaims();
  return response;
}

export const config = {
  matcher: [
    // Skip static assets, image optimizer, health probe, and public files.
    "/((?!_next/static|_next/image|api/health|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|woff2?)$).*)"
  ]
};
