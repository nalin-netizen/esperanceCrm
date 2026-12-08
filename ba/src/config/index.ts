import { z } from "zod";
import type { AppRole } from "@ba/types";

const envSchema = z.object({
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1).optional(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1).optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
  EOS_LOCAL_DEV_STORE: z.boolean().default(false),
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_PRIVATE_BUCKET: z.string().default("esperance-os-private"),
  R2_HR_BUCKET: z.string().default("esperance-os-hr-confidential"),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("Esperance OS <noreply@esperancetech.example>"),
  CRON_SECRET: z.string().optional(),
  APP_TIMEZONE: z.string().default("Asia/Kolkata")
});

export type ServerEnv = z.infer<typeof envSchema>;

export function getServerEnv(): ServerEnv {
  return envSchema.parse({
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL || undefined,
    // Client key used by server code: publishable key preferred, legacy anon JWT as fallback.
    NEXT_PUBLIC_SUPABASE_ANON_KEY:
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || undefined,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || undefined,
    // Server-only privileged key: new sb_secret_ key or legacy service_role JWT.
    SUPABASE_SERVICE_ROLE_KEY:
      process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || undefined,
    EOS_LOCAL_DEV_STORE: process.env.NODE_ENV !== "production" && process.env.EOS_LOCAL_DEV_STORE === "true",
    R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID || undefined,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID || undefined,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY || undefined,
    R2_PRIVATE_BUCKET: process.env.R2_PRIVATE_BUCKET || "esperance-os-private",
    R2_HR_BUCKET: process.env.R2_HR_BUCKET || "esperance-os-hr-confidential",
    RESEND_API_KEY: process.env.RESEND_API_KEY || undefined,
    EMAIL_FROM: process.env.EMAIL_FROM || "Esperance OS <noreply@esperancetech.example>",
    CRON_SECRET: process.env.CRON_SECRET || undefined,
    APP_TIMEZONE: process.env.APP_TIMEZONE || "Asia/Kolkata"
  });
}

export const APP_TIMEZONE = "Asia/Kolkata";
export const SIGNED_URL_TTL_SECONDS = 300; // 5 minutes per Architecture V1.1
export const DAILY_UPDATE_DEADLINE_HOUR_IST = 19; // 7:00 PM IST

export * from "./semantic-registry";
export * from "./performance-engine";
export * from "./kpi-catalog";
export const ALL_ROLES: readonly AppRole[] = [
  "admin",
  "ops_manager",
  "manager",
  "hr",
  "sdr",
  "bdm",
  "sales"
] as const;

export * from "./terminology";

export const TRANSFER_ELIGIBLE_RECIPIENT_ROLES: readonly AppRole[] = [
  "manager",
  "bdm",
  "sales",
  "ops_manager",
  "admin"
] as const;

export const COMMERCIAL_CLOSER_ROLES: readonly AppRole[] = [
  "admin",
  "ops_manager",
  "manager",
  "bdm",
  "sales"
] as const;

export const DEFAULT_SDR_KPI_TARGETS = {
  dailyCalls: { target: 50, redBelow: 35, greenAtLeast: 50 },
  monthlyMeetings: { target: 20, redBelow: 15, greenAtLeast: 20 }
} as const;
