import { createServiceRoleSupabaseClient } from "@ba/integrations";
import { PerformanceService, ReminderService, type ServiceContext } from "@ba/services";
import { toIstDateString } from "@ba/utils";

/**
 * Service-role context for scheduled jobs. The actor is a non-login system
 * identity; jobs never perform user-facing authorization decisions with it.
 */
function systemContext(db: ServiceContext["db"]): ServiceContext {
  return {
    db,
    actor: {
      userId: "00000000-0000-0000-0000-000000000000",
      email: "system@eos.local",
      fullName: "EOS System",
      role: "admin",
      teamId: null,
      reportingManagerId: null,
      employmentStatus: "active",
      mustChangePassword: false
    }
  };
}

export type ScheduledJobName =
  | "performance_notifications_daily"
  | "daily_update_reminder_6pm"
  | "daily_update_deadline_7pm"
  | "missed_update_alert_9pm"
  | "daily_kpi_snapshot_11pm"
  | "monthly_kpi_rollover"
  | "weekly_kpi_digest"
  | "attendance_end_of_day_finalize"
  | "reminders_due_dispatch";

/** Jobs that run many times a day: their idempotency key is per run slot, not per day. */
const FREQUENT_JOBS: ReadonlySet<ScheduledJobName> = new Set(["reminders_due_dispatch"]);

export async function runScheduledJob(jobName: ScheduledJobName) {
  const db = createServiceRoleSupabaseClient();
  const todayIst = toIstDateString();
  // Frequent jobs key on a 5-minute slot; each item is also de-duplicated individually.
  const runKey = FREQUENT_JOBS.has(jobName)
    ? `${jobName}:${new Date(Math.floor(Date.now() / 300_000) * 300_000).toISOString()}`
    : `${jobName}:${todayIst}`;

  // Idempotency guard against duplicate execution
  const existing = await db
    .from("job_execution_history")
    .select("id, status")
    .eq("run_key", runKey)
    .maybeSingle();

  if (existing.data?.status === "succeeded") {
    return { skipped: true, reason: "Already executed for period", runKey };
  }

  await db.from("job_execution_history").upsert(
    { job_name: jobName, run_key: runKey, status: "running", started_at: new Date().toISOString() },
    { onConflict: "run_key" }
  );

  try {
    let recordsProcessed = 0;

    if (jobName === "daily_update_reminder_6pm") {
      const { data: activeUsers } = await db
        .from("profiles")
        .select("id")
        .in("employment_status", ["active", "on_notice"]);
      const { data: submitted } = await db
        .from("daily_updates")
        .select("user_id")
        .eq("work_date", todayIst)
        .neq("status", "not_submitted");

      const submittedIds = new Set((submitted ?? []).map((s) => s.user_id));
      const pending = (activeUsers ?? []).filter((u) => !submittedIds.has(u.id));

      if (pending.length > 0) {
        await db.from("notifications").insert(
          pending.map((u) => ({
            recipient_id: u.id,
            category: "daily_updates",
            event_type: "daily_update_reminder",
            title: "Daily Work Update due at 7:00 PM IST",
            message: "Submit your 2-minute daily summary before the 7:00 PM IST deadline.",
            action_url: "/daily-updates"
          }))
        );
      }
      recordsProcessed = pending.length;
    } else if (jobName === "daily_update_deadline_7pm") {
      const rpcRes = await db.rpc("cron_mark_missed_daily_updates");
      recordsProcessed = Number(rpcRes.data ?? 0);
    } else if (jobName === "missed_update_alert_9pm") {
      const { data: missed } = await db
        .from("daily_updates")
        .select("user_id, profile:profiles!daily_updates_user_id_fkey(full_name, reporting_manager_id)")
        .eq("work_date", todayIst)
        .eq("status", "not_submitted");

      const notifications = (missed ?? [])
        .filter((m: Record<string, unknown>) => Boolean((m.profile as { reporting_manager_id?: string } | null)?.reporting_manager_id))
        .map((m: Record<string, unknown>) => {
          const prof = m.profile as { full_name: string; reporting_manager_id: string };
          return {
            recipient_id: prof.reporting_manager_id,
            category: "daily_updates",
            event_type: "missed_daily_update",
            title: `Missed Daily Update: ${prof.full_name}`,
            message: `${prof.full_name} did not submit their daily work update for ${todayIst}.`,
            action_url: "/daily-updates"
          };
        });

      if (notifications.length > 0) {
        await db.from("notifications").insert(notifications);
      }
      recordsProcessed = notifications.length;
    } else if (jobName === "daily_kpi_snapshot_11pm") {
      // Single source of truth: the centralized performance engine (configured,
      // effective-dated targets; leave/holiday-adjusted pace). No hardcoded targets.
      recordsProcessed = await PerformanceService.persistSnapshots(systemContext(db));
    } else if (jobName === "reminders_due_dispatch") {
      recordsProcessed = await ReminderService.dispatchDue(systemContext(db));
    } else if (jobName === "performance_notifications_daily") {
      recordsProcessed = await PerformanceService.runNotifications(systemContext(db));
    } else if (jobName === "attendance_end_of_day_finalize") {
      // Flag open check-in intervals from prior days as Pending Review (never fabricate checkout times!)
      const { data: openPrior } = await db
        .from("attendance_intervals")
        .select("id, user_id, attendance_id, attendance_date")
        .lt("attendance_date", todayIst)
        .is("check_out_at", null);

      for (const row of openPrior ?? []) {
        const rec = row as { id: string; user_id: string; attendance_id: string; attendance_date: string };
        await db
          .from("attendance_records")
          .update({ status: "pending_review", needs_review: true })
          .eq("id", rec.attendance_id);
        await db.from("notifications").insert({
          recipient_id: rec.user_id,
          category: "attendance",
          event_type: "attendance_missing_checkout",
          title: `Missing Check-out for ${rec.attendance_date}`,
          message: `You have an unclosed check-in from ${rec.attendance_date}. Please submit an attendance correction.`,
          action_url: "/my-attendance"
        });
        recordsProcessed += 1;
      }

      // Timeout stale active sessions (> 12h without heartbeat) cleanly with timeout logout_type
      const cutoffIso = new Date(Date.now() - 12 * 3600_000).toISOString();
      await db
        .from("employee_sessions")
        .update({ is_active: false, logout_type: "timeout" })
        .eq("is_active", true)
        .lt("last_confirmed_activity_at", cutoffIso);
    }

    await db
      .from("job_execution_history")
      .update({ status: "succeeded", records_processed: recordsProcessed, finished_at: new Date().toISOString() })
      .eq("run_key", runKey);

    return { skipped: false, runKey, recordsProcessed };
  } catch (err) {
    await db
      .from("job_execution_history")
      .update({
        status: "failed",
        error_message: err instanceof Error ? err.message : "Unknown error",
        finished_at: new Date().toISOString()
      })
      .eq("run_key", runKey);
    throw err;
  }
}
