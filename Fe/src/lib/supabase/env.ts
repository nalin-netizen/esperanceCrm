/**
 * Single source of truth for the public Supabase connection values used by the
 * browser client, the request-scoped server client and the middleware.
 *
 * NEXT_PUBLIC_* values must be referenced literally so Next.js can inline them
 * into client bundles. The publishable key (sb_publishable_...) is preferred;
 * the legacy anon JWT is accepted as a fallback.
 *
 * Returns null when Supabase is not configured, or (outside production) when
 * EOS_LOCAL_DEV_STORE=true forces the in-memory local-dev store. That flag is
 * server-only; in the browser it is undefined and has no effect.
 */
export function getSupabasePublicEnv(): { url: string; publishableKey: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !publishableKey) return null;
  if (process.env.NODE_ENV !== "production" && process.env.EOS_LOCAL_DEV_STORE === "true") return null;
  return { url, publishableKey };
}
