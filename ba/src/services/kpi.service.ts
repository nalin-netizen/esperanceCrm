import { requirePermission, requireRecordOwnershipOrScope } from "@ba/authorization";
import {
  DEFAULT_KPI_THRESHOLDS,
  DEFAULT_SDR_KPI_TARGETS,
  evaluateKpiPerformance,
  type KpiEvaluationInput,
  type KpiEvaluationResult,
  type KpiThresholdsConfig
} from "@ba/config";
import type { SalesWorkStats } from "@ba/types";
import {
  AppError,
  cachedRefValue,
  calculateMonthlyPacing,
  getIstMonthlyWorkingDayProgress,
  invalidateRefCache,
  isBeforeDailyDeadlineIst,
  toIstDateString
} from "@ba/utils";
import { reviewDailyUpdateSchema, submitDailyUpdateSchema, updateKpiThresholdsSchema } from "@ba/validation";
import { aggregateSalesWorkStats } from "./aggregates";
import { AuditService } from "./audit.service";
import { assertValidIsoTimestamp, assertValidOptionalUuid, assertValidUuid, getManagedEmployeeIds, type ServiceContext, unwrapSupabaseError } from "./base";

export class KPIService {
  /**
   * Computes validated Sales Work Statistics from committed, deduplicated DB tables
   * via the consolidated `rpc_sales_work_stats` SECURITY INVOKER RPC (1 DB round-trip).
   */
  static async getSalesWorkStats(
    ctx: ServiceContext,
    filters: { employeeId?: string; fromDateIso?: string; toDateIso?: string } = {}
  ): Promise<SalesWorkStats> {
    const scope = requirePermission(ctx.actor, "kpi:read");
    assertValidOptionalUuid(filters.employeeId, "employee");
    assertValidIsoTimestamp(filters.fromDateIso, "start date");
    assertValidIsoTimestamp(filters.toDateIso, "end date");

    let targetUserId = scope === "own" ? ctx.actor.userId : filters.employeeId || undefined;
    const targetTeamId = scope === "team" ? ctx.actor.teamId : undefined;
    if (scope === "team") {
      if (!ctx.actor.teamId) {
        if (filters.employeeId && filters.employeeId !== ctx.actor.userId) {
          throw new AppError("FORBIDDEN", "Employee is outside your authorized team scope.", 403);
        }
        targetUserId = ctx.actor.userId;
      } else if (filters.employeeId && filters.employeeId !== ctx.actor.userId) {
        const empRes = await ctx.db
          .from("profiles")
          .select("team_id")
          .eq("id", filters.employeeId)
          .maybeSingle<{ team_id: string | null }>();
        if (!empRes.data || empRes.data.team_id !== ctx.actor.teamId) {
          throw new AppError("FORBIDDEN", "Employee is outside your authorized team scope.", 403);
        }
      }
    }
    const hideCommercial = ctx.actor.role === "sdr" || ctx.actor.role === "hr";

    const raw = await aggregateSalesWorkStats(ctx, {
      employeeId: targetUserId,
      teamId: targetTeamId ?? null,
      fromDateIso: filters.fromDateIso ?? null,
      toDateIso: filters.toDateIso ?? null
    });

    const totalLeadsUploaded = raw.uploads.totalRows;
    const validLeads = raw.uploads.validRows;
    const duplicateLeads = raw.uploads.duplicateRows;
    const failedRecords = raw.uploads.failedRows;

    const dealStages = hideCommercial ? [] : raw.dealStages;
    const won = dealStages.find((s) => s.stage === "won");
    const dealsWon = hideCommercial ? 0 : (won?.count ?? 0);
    const wonDealValuePaise = hideCommercial ? 0 : (won?.totalValuePaise ?? 0);
    const totalDeals = dealStages.reduce((s, g) => s + g.count, 0);

    const pct = (num: number, den: number) => (den > 0 ? Number(((num / den) * 100).toFixed(1)) : 0);

    return {
      totalLeadsUploaded,
      validLeads,
      duplicateLeads,
      failedRecords,
      newLeadsCreated: raw.newLeadsCreated,
      hotLeads: raw.hotLeads,
      interestedClients: raw.interestedClients,
      callsCompleted: raw.callsCompleted,
      connectedCalls: raw.connectedCalls,
      unansweredCalls: raw.unansweredCalls,
      followUpsScheduled: raw.followUpsScheduled,
      meetingsScheduled: raw.meetingsScheduled,
      meetingsAttended: raw.meetingsAttended,
      proposalsSent: hideCommercial ? 0 : raw.proposalsSent,
      dealsWon,
      wonDealValuePaise,
      uploadSuccessRate: pct(validLeads, totalLeadsUploaded),
      callConnectionRate: pct(raw.connectedCalls, raw.callsCompleted),
      leadQualificationRate: pct(raw.hotLeads, raw.newLeadsCreated),
      meetingConversionRate: pct(raw.meetingsAttended, raw.meetingsScheduled),
      dealConversionRate: hideCommercial ? 0 : pct(dealsWon, totalDeals),
      dealStages
    };
  }

  static async getKpiThresholds(ctx: ServiceContext): Promise<KpiThresholdsConfig> {
    return cachedRefValue("ref:settings:kpi_thresholds", 60_000, async () => {
      const res = await ctx.db
        .from("application_settings")
        .select("value")
        .eq("key", "kpi_thresholds")
        .maybeSingle();
      const raw = res.data?.value as Partial<KpiThresholdsConfig> | undefined;
      const parsed = updateKpiThresholdsSchema.safeParse({
        ...DEFAULT_KPI_THRESHOLDS,
        ...(raw ?? {})
      });
      return parsed.success ? parsed.data : DEFAULT_KPI_THRESHOLDS;
    });
  }

  static async updateKpiThresholds(ctx: ServiceContext, rawInput: unknown, reason: string): Promise<KpiThresholdsConfig> {
    requirePermission(ctx.actor, "kpi:configure");
    const parsed = updateKpiThresholdsSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid KPI thresholds.", 400);
    }
    const res = await ctx.db
      .from("application_settings")
      .upsert({
        key: "kpi_thresholds",
        value: parsed.data,
        description: "Default achievement percentage thresholds for higher-is-better KPI evaluation",
        updated_by: ctx.actor.userId,
        updated_at: new Date().toISOString()
      })
      .select("value")
      .single();
    unwrapSupabaseError(res, "Unable to save KPI thresholds");
    invalidateRefCache("ref:settings");

    await AuditService.record(ctx, {
      action: "kpi.thresholds_updated",
      entityType: "application_settings",
      reason: reason.trim() || "Admin KPI threshold update",
      afterData: parsed.data
    });
    return parsed.data;
  }

  static async evaluateMetric(ctx: ServiceContext, input: Omit<KpiEvaluationInput, "thresholds">): Promise<KpiEvaluationResult> {
    const thresholds = await KPIService.getKpiThresholds(ctx);
    return evaluateKpiPerformance({ ...input, thresholds });
  }

  static getSdrDailyCallRag(callsToday: number): {
    actual: number;
    target: number;
    ragStatus: "red" | "yellow" | "green";
  } {
    const { target, redBelow, greenAtLeast } = DEFAULT_SDR_KPI_TARGETS.dailyCalls;
    const ragStatus = callsToday < redBelow ? "red" : callsToday >= greenAtLeast ? "green" : "yellow";
    return {
      actual: callsToday,
      target,
      ragStatus
    };
  }

  static getMonthlyMeetingPacing(actualMeetings: number, elapsedWorkingDays: number, totalWorkingDays: number) {
    const { target, redBelow, greenAtLeast } = DEFAULT_SDR_KPI_TARGETS.monthlyMeetings;
    return calculateMonthlyPacing({
      actual: actualMeetings,
      monthlyTarget: target,
      redThreshold: redBelow,
      greenThreshold: greenAtLeast,
      elapsedWorkingDays,
      totalWorkingDays
    });
  }

  /** Working-day progress for the current IST month (independent of KPI data). */
  static async getCurrentMonthWorkingDayProgress(ctx: ServiceContext) {
    const todayIst = toIstDateString();
    const monthPrefix = `${todayIst.slice(0, 7)}-01`;
    const overrides = await cachedRefValue(`ref:workcal:${monthPrefix}`, 60_000, async () => {
      const calRes = await ctx.db
        .from("working_calendars")
        .select("calendar_date, is_working_day")
        .gte("calendar_date", monthPrefix);
      return (calRes.data as Array<{ calendar_date: string; is_working_day: boolean }>) ?? [];
    });
    return getIstMonthlyWorkingDayProgress(new Date(), overrides);
  }

  /**
   * Pass `progress` when it was already fetched concurrently with the KPI stats
   * to avoid a sequential round trip.
   */
  static async getCurrentMonthlyMeetingPacing(
    ctx: ServiceContext,
    actualMeetings: number,
    progress?: { elapsedWorkingDays: number; totalWorkingDays: number }
  ) {
    const { elapsedWorkingDays, totalWorkingDays } =
      progress ?? (await KPIService.getCurrentMonthWorkingDayProgress(ctx));
    return {
      ...KPIService.getMonthlyMeetingPacing(actualMeetings, elapsedWorkingDays, totalWorkingDays),
      elapsedWorkingDays,
      totalWorkingDays
    };
  }
}

export class DailyUpdateService {
  static async computeAutoCounts(ctx: ServiceContext, userId: string, workDate: string) {
    const dayStart = `${workDate}T00:00:00+05:30`;
    const dayEnd = `${workDate}T23:59:59+05:30`;

    const [actRes, mtgRes, leadRes, clientRes, trfRes, dealRes, workDoneRes, workSubRes] = await Promise.all([
      ctx.db.from("activities").select("activity_type, call_outcome, upload_batch_id").eq("performer_id", userId).gte("work_at", dayStart).lte("work_at", dayEnd),
      ctx.db.from("meetings").select("status").eq("organizer_id", userId).gte("scheduled_at", dayStart).lte("scheduled_at", dayEnd),
      ctx.db.from("leads").select("status").eq("original_generator_id", userId).gte("created_at", dayStart).lte("created_at", dayEnd),
      ctx.db.from("clients").select("id").eq("original_generator_id", userId).gte("created_at", dayStart).lte("created_at", dayEnd),
      ctx.db.from("client_transfers").select("id").eq("initiated_by", userId).eq("status", "accepted").gte("accepted_at", dayStart).lte("accepted_at", dayEnd),
      ctx.db.from("deals").select("stage").eq("owner_id", userId).gte("won_at", dayStart).lte("won_at", dayEnd),
      ctx.db.from("work_items").select("id").eq("owner_id", userId).is("archived_at", null).gte("completed_at", dayStart).lte("completed_at", dayEnd),
      ctx.db.from("work_item_submissions").select("id").eq("submitted_by", userId).gte("submitted_at", dayStart).lte("submitted_at", dayEnd)
    ]);

    const acts = actRes.data ?? [];
    const calls = acts.filter((a) => a.activity_type === "call");
    return {
      tasksCompletedToday: (workDoneRes.data ?? []).length,
      workSubmittedForReview: (workSubRes.data ?? []).length,
      callsCompleted: calls.length,
      connectedCalls: calls.filter((a) => a.call_outcome === "connected" || a.call_outcome === "interested").length,
      meetingsScheduled: (mtgRes.data ?? []).length,
      meetingsAttended: (mtgRes.data ?? []).filter((m) => m.status === "completed").length,
      hotLeadsGenerated: (leadRes.data ?? []).filter((l) => l.status === "hot").length,
      clientsRegistered: (clientRes.data ?? []).length,
      transfersCompleted: (trfRes.data ?? []).length,
      dealsWon: (dealRes.data ?? []).filter((d) => d.stage === "won").length,
      validatedImportedActivities: acts.filter((a) => Boolean(a.upload_batch_id)).length
    };
  }

  static async submitUpdate(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "daily_update:submit");
    const parsed = submitDailyUpdateSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid daily update fields.", 400, parsed.error.flatten());
    }
    const input = parsed.data;
    const autoCounts = await DailyUpdateService.computeAutoCounts(ctx, ctx.actor.userId, input.workDate);

    const todayIst = toIstDateString();
    const isOnTime = input.workDate > todayIst || (input.workDate === todayIst && isBeforeDailyDeadlineIst());
    const status = isOnTime ? "submitted_on_time" : "submitted_late";

    const res = await ctx.db
      .from("daily_updates")
      .upsert(
        {
          user_id: ctx.actor.userId,
          work_date: input.workDate,
          role: ctx.actor.role,
          auto_counts: autoCounts,
          summary: input.summary,
          accomplishments: input.accomplishments,
          blockers: input.blockers ?? null,
          tomorrow_plan: input.tomorrowPlan,
          status,
          submitted_at: new Date().toISOString(),
          created_by: ctx.actor.userId
        },
        { onConflict: "user_id,work_date" }
      )
      .select("*")
      .single();

    return unwrapSupabaseError(res, "Unable to submit daily work update");
  }

  /** Lists daily updates visible to the signed-in employee's scope (own / team / all). */
  static async listVisibleUpdates(ctx: ServiceContext, limit = 30) {
    requirePermission(ctx.actor, "daily_update:submit");
    const reviewScope =
      ctx.actor.role === "admin" || ctx.actor.role === "ops_manager" || ctx.actor.role === "hr"
        ? "all"
        : ctx.actor.role === "manager"
          ? "team"
          : "own";

    let query = ctx.db
      .from("daily_updates")
      .select("*")
      .order("work_date", { ascending: false })
      .order("id", { ascending: true })
      .limit(limit);

    if (reviewScope === "own") {
      query = query.eq("user_id", ctx.actor.userId);
    } else if (reviewScope === "team") {
      const memberIds = await getManagedEmployeeIds(ctx);
      query = query.in("user_id", memberIds);
    }

    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load daily updates");
  }

  static async reviewUpdate(ctx: ServiceContext, dailyUpdateId: string, reviewNotes: string) {
    const scope = requirePermission(ctx.actor, "daily_update:review");
    assertValidUuid(dailyUpdateId, "daily update");
    const parsed = reviewDailyUpdateSchema.safeParse({ reviewNotes });
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid review notes.", 400);
    }
    const existingRes = await ctx.db.from("daily_updates").select("id, user_id").eq("id", dailyUpdateId).single();
    const existing = unwrapSupabaseError(existingRes, "Daily update not found");
    if (scope === "team") {
      const memberIds = await getManagedEmployeeIds(ctx);
      if (!memberIds.includes(String(existing.user_id))) {
        requireRecordOwnershipOrScope(ctx.actor, "daily_update:review", {
          ownerId: existing.user_id,
          teamId: null
        });
      }
    }
    const res = await ctx.db
      .from("daily_updates")
      .update({
        status: "reviewed",
        reviewed_by: ctx.actor.userId,
        reviewed_at: new Date().toISOString(),
        review_notes: parsed.data.reviewNotes
      })
      .eq("id", dailyUpdateId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(res, "Daily update not found");

    await AuditService.record(ctx, {
      action: "daily_update.reviewed",
      entityType: "daily_update",
      entityId: dailyUpdateId,
      afterData: { status: "reviewed", reviewed_by: ctx.actor.userId }
    });

    return updated;
  }
}
