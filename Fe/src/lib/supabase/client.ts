"use client";

import { createBrowserClient } from "@supabase/ssr";
import { getSupabasePublicEnv } from "./env";

/** Browser Supabase client. Uses only the publishable key; RLS applies. */
export function createBrowserSupabaseClient() {
  const env = getSupabasePublicEnv();
  if (!env) {
    throw new Error("Supabase public environment variables are not configured.");
  }
  return createBrowserClient(env.url, env.publishableKey);
}

export function isBrowserSupabaseConfigured(): boolean {
  return getSupabasePublicEnv() !== null;
}
