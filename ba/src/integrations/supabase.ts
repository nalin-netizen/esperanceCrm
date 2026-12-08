import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getServerEnv } from "@ba/config";
import { AppError } from "@ba/utils";

/**
 * True when requests should use Supabase. False selects the in-memory
 * local-dev store (non-production only): either no Supabase env is set, or
 * EOS_LOCAL_DEV_STORE=true forces it while the remote schema is not ready.
 */
export function isSupabaseConfigured(): boolean {
  const env = getServerEnv();
  if (env.EOS_LOCAL_DEV_STORE) return false;
  return Boolean(env.NEXT_PUBLIC_SUPABASE_URL && env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

export function createUserScopedSupabaseClient(accessToken: string): SupabaseClient {
  const env = getServerEnv();
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    throw new AppError(
      "SUPABASE_UNCONFIGURED",
      "Supabase environment variables are not configured.",
      503
    );
  }
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`
      }
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  });
}

/**
 * Privileged service-role client strictly for server-side cron jobs,
 * transactional RPCs after server authorization, and invite provisioning.
 * NEVER import or expose to browser/client components.
 */
export function createServiceRoleSupabaseClient(): SupabaseClient {
  if (typeof (globalThis as { window?: unknown }).window !== "undefined") {
    throw new AppError("FORBIDDEN", "The privileged Supabase client is server-only.", 500);
  }
  const env = getServerEnv();
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new AppError(
      "SUPABASE_SERVICE_UNCONFIGURED",
      "Supabase service-role credentials are not configured.",
      503
    );
  }
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  });
}
