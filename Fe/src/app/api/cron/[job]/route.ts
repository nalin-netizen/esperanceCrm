import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { runScheduledJob, type ScheduledJobName } from "@esperance/ba";
import { handleApiError } from "@/lib/api-helpers";

const ALLOWED_JOBS = new Set<ScheduledJobName>([
  "daily_update_reminder_6pm",
  "daily_update_deadline_7pm",
  "missed_update_alert_9pm",
  "daily_kpi_snapshot_11pm",
  "performance_notifications_daily",
  "monthly_kpi_rollover",
  "weekly_kpi_digest",
  "attendance_end_of_day_finalize",
  "reminders_due_dispatch"
]);

function isValidCronToken(authHeader: string | null, secret: string | undefined): boolean {
  if (!authHeader || !secret?.trim()) return false;
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(authHeader, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ job: string }> }
) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  if (!isValidCronToken(auth, secret)) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Invalid cron authorization token." } },
      { status: 401 }
    );
  }

  try {
    const { job } = await context.params;
    if (!ALLOWED_JOBS.has(job as ScheduledJobName)) {
      return NextResponse.json(
        { error: { code: "UNKNOWN_JOB", message: `Unknown job "${job}".` } },
        { status: 400 }
      );
    }
    const result = await runScheduledJob(job as ScheduledJobName);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
