import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createServerClient } from "@supabase/ssr";
import {
  AppError,
  assertFeatureAvailable,
  AuthService,
  canAccessPageDefinition,
  canPerform,
  findPageDefinition,
  getHomePath,
  ROLE_DASHBOARD_PATHS,
  createLocalDevSupabaseShim,
  createUserScopedSupabaseClient,
  isSupabaseConfigured,
  isTransientAuthError,
  resolveLocalDevActorFromCookie,
  type PermissionAction,
  type ServiceContext
} from "@esperance/ba";
import { getSupabasePublicEnv } from "./env";

/**
 * Request-scoped, cookie-backed Supabase client (publishable key + the
 * signed-in user's session). Used for sign-in/sign-out and session reads.
 * Data access goes through `ServiceContext.db`, a user-scoped client bound to
 * the verified access token, so RLS always applies as the employee.
 */
export async function createServerAuthSupabaseClient() {
  const env = getSupabasePublicEnv();
  if (!env) {
    return null;
  }

  const cookieStore = await cookies();
  return createServerClient(env.url, env.publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: Array<{ name: string; value: string; options?: Record<string, unknown> }>) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        } catch {
          // Safe no-op in Server Components when cookies cannot be mutated
        }
      }
    }
  });
}

/**
 * Request-scoped memoization: the dashboard layout and the page (plus any nested
 * server components) all need the actor during the same render. React `cache()`
 * scopes the result to a single server request, so the token verification and
 * profile lookup run once per request instead of once per caller. Nothing is
 * shared across requests or users.
 */
export const getOptionalServiceContext = cache(resolveServiceContext);

async function resolveServiceContext(): Promise<ServiceContext | null> {
  if (!isSupabaseConfigured()) {
    if (process.env.NODE_ENV === "production") return null;
    const cookieStore = await cookies();
    const devCookie = cookieStore.get("eos_dev_session")?.value;
    const actor = resolveLocalDevActorFromCookie(devCookie);
    if (!actor) return null;
    return { actor, db: createLocalDevSupabaseShim(actor.userId) };
  }
  const authClient = await createServerAuthSupabaseClient();
  if (!authClient) return null;

  let sessionData: { session: { access_token?: string } | null } = { session: null };
  let sessionErr: unknown = null;
  try {
    const res = await authClient.auth.getSession();
    sessionData = res.data;
    sessionErr = res.error;
  } catch (err) {
    sessionErr = err;
  }

  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    const errObj = sessionErr as { code?: string; message?: string } | null;
    const isStaleRefresh =
      Boolean(errObj) &&
      (errObj?.code === "refresh_token_not_found" ||
        /refresh token not found|invalid refresh token/i.test(String(errObj?.message ?? "")));
    if (isStaleRefresh) {
      await authClient.auth.signOut({ scope: "local" }).catch(() => undefined);
      return null;
    }
    // An expired token whose refresh failed on the network keeps its cookies;
    // report that as unavailable rather than bouncing the user to /login.
    if (sessionErr && isTransientAuthError(sessionErr)) {
      throw new AppError("AUTH_UNAVAILABLE", "Authentication service is temporarily unavailable.", 503);
    }
    return null;
  }

  const actor = await AuthService.resolveActorFromToken(accessToken);
  const db = createUserScopedSupabaseClient(accessToken);
  return { actor, db };
}

/**
 * The signed-in context, or a redirect: no session -> /login, a session Supabase
 * no longer accepts (revoked, email changed, user removed) -> /session-expired,
 * a deactivated account -> /account-disabled. Auth outages stay a retryable error.
 */
export async function getServiceContextOrRedirect(): Promise<ServiceContext> {
  let ctx: ServiceContext | null = null;
  try {
    ctx = await getOptionalServiceContext();
  } catch (err) {
    if (err instanceof Error && /deactivated|disabled/i.test(err.message)) {
      redirect("/account-disabled");
    }
    if (isTransientAuthFailure(err)) {
      // A network blip or Supabase outage is not an expired session: surface a
      // retryable error instead of signing the user out. Access stays denied.
      throw new Error(AUTH_UNAVAILABLE_MESSAGE);
    }
    redirect("/session-expired");
  }
  if (!ctx) {
    redirect("/login");
  }
  return ctx;
}

export async function requireServiceContext(options?: {
  requiredAction?: PermissionAction;
  requiredAnyAction?: PermissionAction[];
  /** Feature Control key that must be available (e.g. "work"); refused with FEATURE_DISABLED. */
  feature?: string;
}): Promise<ServiceContext> {
  const ctx = await getServiceContextOrRedirect();
  // A temporary password must be replaced before any page or server action
  // runs (the change-password page posts to its own API route instead).
  if (ctx.actor.mustChangePassword) {
    redirect("/change-password");
  }

  if (options?.feature) assertFeatureAvailable(ctx.actor, options.feature);
  if (options?.requiredAction && !canPerform(ctx.actor, options.requiredAction)) {
    redirect("/access-denied");
  }
  if (
    options?.requiredAnyAction &&
    options.requiredAnyAction.length > 0 &&
    !options.requiredAnyAction.some((act) => canPerform(ctx.actor, act))
  ) {
    redirect("/access-denied");
  }

  return ctx;
}

/**
 * Page guard backed by the central page registry (`PAGE_REGISTRY` in
 * @esperance/ba). Unregistered routes are denied. A per-role template
 * dashboard the actor cannot open sends them to their own home page instead.
 */
export async function requirePageAccess(pagePath: string): Promise<ServiceContext> {
  const ctx = await requireServiceContext();
  const page = findPageDefinition(pagePath);
  if (!page || !canAccessPageDefinition(ctx.actor, page)) {
    if (page?.templateRoles) {
      redirect(getHomePath(ctx.actor, ROLE_DASHBOARD_PATHS));
    }
    redirect("/access-denied");
  }
  return ctx;
}

export const AUTH_UNAVAILABLE_MESSAGE =
  "We couldn't reach the authentication service. Check your connection and try again.";

/**
 * Failures that say nothing about whether the session is valid: an explicit
 * 503 from AuthService, or a raw fetch/network error from the Supabase client.
 */
function isTransientAuthFailure(err: unknown): boolean {
  if (err instanceof AppError) return err.statusCode === 503;
  if (!(err instanceof Error)) return false;
  return err.name === "AuthRetryableFetchError" || /fetch failed|network|ECONNRESET|ETIMEDOUT|ENOTFOUND/i.test(err.message);
}

export function isForbiddenAppError(err: unknown): boolean {
  return err instanceof AppError && err.statusCode === 403;
}
