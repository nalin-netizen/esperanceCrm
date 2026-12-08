import { NextResponse } from "next/server";
import { isR2Configured, isSupabaseConfigured } from "@esperance/ba";

export async function GET() {
  return NextResponse.json({
    service: "esperance-operating-system",
    version: "1.1.0",
    status: "ok",
    timezone: process.env.APP_TIMEZONE || "Asia/Kolkata",
    integrations: {
      supabaseConfigured: isSupabaseConfigured(),
      r2Configured: isR2Configured(),
      resendConfigured: Boolean(process.env.RESEND_API_KEY)
    }
  });
}
