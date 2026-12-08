import { requirePermission, requireRecordOwnershipOrScope } from "@ba/authorization";
import { AppError, buildActivityDuplicateFingerprint } from "@ba/utils";
import {
  callOutcomeSchema,
  createActivitySchema,
  scheduleMeetingSchema,
  updateMeetingStatusSchema
} from "@ba/validation";
import { AuditService } from "./audit.service";
import {
  assertValidIsoTimestamp,
  assertValidOptionalUuid,
  assertValidUuid,
  getTeamMemberIds,
  type ServiceContext,
  unwrapSupabaseError
} from "./base";

export class ActivityService {
  static async listActivities(
    ctx: ServiceContext,
    filters: {
      leadId?: string;
      clientId?: string;
      performerId?: string;
      /** Work-queue view, filtered in the database so counts and pages stay correct. */
      view?: "today" | "upcoming" | "overdue" | "all";
      nowIso?: string;
      page?: number;
      pageSize?: number;
    } = {}
  ) {
    const scope = requirePermission(ctx.actor, "activity:read");
    assertValidOptionalUuid(filters.leadId, "lead");
    assertValidOptionalUuid(filters.clientId, "client");
    assertValidOptionalUuid(filters.performerId, "performer");
    const now = assertValidIsoTimestamp(filters.nowIso, "reference timestamp") ?? new Date();

    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    let query = ctx.db
      .from("activities")
      .select("*", { count: "exact" })
      .order("work_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to);

    if (scope === "own" || (scope === "team" && !ctx.actor.teamId)) {
      query = query.eq("performer_id", ctx.actor.userId);
    } else if (scope === "team") {
      const memberIds = await getTeamMemberIds(ctx);
      query = query.in("performer_id", memberIds);
    }
    if (filters.leadId) query = query.eq("lead_id", filters.leadId);
    if (filters.clientId) query = query.eq("client_id", filters.clientId);
    if (filters.performerId) query = query.eq("performer_id", filters.performerId);

    if (filters.view === "today") {
      // Business day boundaries are IST (UTC+05:30).
      const istDate = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
      const start = new Date(`${istDate}T00:00:00+05:30`);
      const end = new Date(start.getTime() + 24 * 60 * 60_000);
      query = query.gte("work_at", start.toISOString()).lt("work_at", end.toISOString());
    } else if (filters.view === "upcoming") {
      query = query.gte("scheduled_follow_up_at", now.toISOString());
    } else if (filters.view === "overdue") {
      query = query.lt("scheduled_follow_up_at", now.toISOString());
    }

    const res = await query;
    const items = unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load activities");
    const total = res.count ?? 0;
    return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  static async logActivity(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "activity:create");
    const parsed = createActivitySchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError(
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message || "Invalid activity data.",
        400,
        parsed.error.flatten()
      );
    }
    const input = parsed.data;

    // Verify user has access to lead
    const leadRes = await ctx.db
      .from("leads")
      .select("id, current_handler_id, team_id, last_contacted_at")
      .eq("id", input.leadId)
      .single();
    const lead = unwrapSupabaseError(leadRes, "Lead not found or inaccessible");
    requireRecordOwnershipOrScope(ctx.actor, "activity:create", {
      ownerId: lead.current_handler_id,
      teamId: lead.team_id
    });

    if (input.clientId) {
      const clientRes = await ctx.db.from("clients").select("id, lead_id").eq("id", input.clientId).maybeSingle();
      if (!clientRes.data || clientRes.data.lead_id !== input.leadId) {
        throw new AppError("VALIDATION_ERROR", "Selected client does not belong to this lead.", 400);
      }
    }

    const fingerprint = buildActivityDuplicateFingerprint({
      leadId: input.leadId,
      performerId: ctx.actor.userId,
      activityType: input.activityType,
      workAtIso: input.workAt,
      externalActivityRef: input.externalActivityRef
    });

    const res = await ctx.db
      .from("activities")
      .insert({
        lead_id: input.leadId,
        client_id: input.clientId ?? null,
        meeting_id: input.meetingId ?? null,
        performer_id: ctx.actor.userId,
        activity_type: input.activityType,
        call_outcome: input.callOutcome ?? null,
        duration_seconds: input.durationSeconds ?? null,
        work_at: input.workAt,
        scheduled_follow_up_at: input.scheduledFollowUpAt ?? null,
        notes: input.notes ?? null,
        external_activity_ref: input.externalActivityRef ?? null,
        duplicate_fingerprint: fingerprint,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();

    const activity = unwrapSupabaseError(res, "Unable to log activity");

    await ctx.db
      .from("leads")
      .update({
        last_contacted_at: input.workAt,
        ...(input.scheduledFollowUpAt ? { next_follow_up_at: input.scheduledFollowUpAt } : {})
      })
      .eq("id", input.leadId);

    return activity;
  }

  static async correctActivity(
    ctx: ServiceContext,
    activityId: string,
    patch: { callOutcome?: string; durationSeconds?: number | null; reason: string }
  ) {
    const scope = requirePermission(ctx.actor, "activity:correct");
    assertValidUuid(activityId, "activity");
    if (typeof patch.reason !== "string" || patch.reason.trim().length < 3) {
      throw new AppError("VALIDATION_ERROR", "Correction reason must be at least 3 characters.", 400);
    }
    if (patch.callOutcome !== undefined) {
      const parsedOutcome = callOutcomeSchema.safeParse(patch.callOutcome);
      if (!parsedOutcome.success) {
        throw new AppError("VALIDATION_ERROR", "Invalid call outcome.", 400);
      }
    }
    if (patch.durationSeconds !== undefined && patch.durationSeconds !== null) {
      if (!Number.isInteger(patch.durationSeconds) || patch.durationSeconds < 0 || patch.durationSeconds > 86400) {
        throw new AppError("VALIDATION_ERROR", "Invalid activity duration.", 400);
      }
    }

    const beforeRes = await ctx.db.from("activities").select("*").eq("id", activityId).single();
    const before = unwrapSupabaseError(beforeRes, "Activity not found");

    if (scope === "team") {
      const [leadRes, perfRes] = await Promise.all([
        ctx.db.from("leads").select("team_id").eq("id", before.lead_id).maybeSingle<{ team_id: string | null }>(),
        ctx.db.from("profiles").select("team_id").eq("id", before.performer_id).maybeSingle<{ team_id: string | null }>()
      ]);
      requireRecordOwnershipOrScope(ctx.actor, "activity:correct", {
        ownerId: before.performer_id,
        teamId: leadRes.data?.team_id ?? perfRes.data?.team_id ?? null
      });
    }

    const res = await ctx.db
      .from("activities")
      .update({
        call_outcome: patch.callOutcome ?? before.call_outcome,
        duration_seconds: patch.durationSeconds !== undefined ? patch.durationSeconds : before.duration_seconds,
        is_corrected: true,
        correction_reason: patch.reason.trim(),
        corrected_by: ctx.actor.userId,
        corrected_at: new Date().toISOString()
      })
      .eq("id", activityId)
      .select("*")
      .single();

    const updated = unwrapSupabaseError(res, "Unable to correct activity");

    await AuditService.record(ctx, {
      action: "activity.corrected",
      entityType: "activity",
      entityId: activityId,
      reason: patch.reason.trim(),
      beforeData: { call_outcome: before.call_outcome, duration_seconds: before.duration_seconds },
      afterData: { call_outcome: updated.call_outcome, duration_seconds: updated.duration_seconds }
    });

    return updated;
  }
}

export class MeetingService {
  static async listMeetings(ctx: ServiceContext, filters: { leadId?: string; status?: string } = {}) {
    const scope = requirePermission(ctx.actor, "meeting:manage");
    assertValidOptionalUuid(filters.leadId, "lead");
    let query = ctx.db.from("meetings").select("*").order("scheduled_at", { ascending: false }).limit(100);
    if (scope === "own" || (scope === "team" && !ctx.actor.teamId)) {
      query = query.eq("organizer_id", ctx.actor.userId);
    } else if (scope === "team") {
      const memberIds = await getTeamMemberIds(ctx);
      query = query.in("organizer_id", memberIds);
    }
    if (filters.leadId) query = query.eq("lead_id", filters.leadId);
    if (filters.status) query = query.eq("status", filters.status);
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load meetings");
  }

  /** Database-paged meetings list for the Meetings workspace. */
  static async listMeetingsPage(
    ctx: ServiceContext,
    filters: { status?: string; page?: number; pageSize?: number } = {}
  ) {
    const scope = requirePermission(ctx.actor, "meeting:manage");
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25));
    const from = (page - 1) * pageSize;
    let query = ctx.db
      .from("meetings")
      .select("*", { count: "exact" })
      .order("scheduled_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (scope === "own" || (scope === "team" && !ctx.actor.teamId)) {
      query = query.eq("organizer_id", ctx.actor.userId);
    } else if (scope === "team") {
      const memberIds = await getTeamMemberIds(ctx);
      query = query.in("organizer_id", memberIds);
    }
    if (filters.status) query = query.eq("status", filters.status);
    const res = await query;
    const items = unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load meetings");
    const total = res.count ?? 0;
    return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }
  static async scheduleMeeting(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "meeting:manage");
    const parsed = scheduleMeetingSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid meeting details.", 400);
    }
    const input = parsed.data;

    const leadRes = await ctx.db
      .from("leads")
      .select("id, current_handler_id, team_id")
      .eq("id", input.leadId)
      .single();
    const lead = unwrapSupabaseError(leadRes, "Lead not found or inaccessible");
    requireRecordOwnershipOrScope(ctx.actor, "meeting:manage", {
      ownerId: lead.current_handler_id,
      teamId: lead.team_id
    });

    if (input.clientId) {
      const clientRes = await ctx.db.from("clients").select("id, lead_id").eq("id", input.clientId).maybeSingle();
      if (!clientRes.data || clientRes.data.lead_id !== input.leadId) {
        throw new AppError("VALIDATION_ERROR", "Selected client does not belong to this lead.", 400);
      }
    }

    const res = await ctx.db
      .from("meetings")
      .insert({
        lead_id: input.leadId,
        client_id: input.clientId ?? null,
        organizer_id: ctx.actor.userId,
        attendee_ids: input.attendeeIds ?? [ctx.actor.userId],
        title: input.title,
        scheduled_at: input.scheduledAt,
        duration_minutes: input.durationMinutes ?? 30,
        location_or_link: input.locationOrLink ?? null,
        status: "scheduled",
        external_meeting_ref: input.externalMeetingRef ?? null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to schedule meeting");
  }

  static async updateMeetingStatus(ctx: ServiceContext, meetingId: string, rawInput: unknown) {
    requirePermission(ctx.actor, "meeting:manage");
    assertValidUuid(meetingId, "meeting");
    const parsed = updateMeetingStatusSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid meeting update.", 400);
    }
    const input = parsed.data;

    const existingRes = await ctx.db.from("meetings").select("*").eq("id", meetingId).single();
    const existing = unwrapSupabaseError(existingRes, "Meeting not found");
    let teamId: string | null = null;
    if (ctx.actor.role === "manager") {
      const [leadRes, orgRes] = await Promise.all([
        ctx.db.from("leads").select("team_id").eq("id", existing.lead_id).maybeSingle<{ team_id: string | null }>(),
        ctx.db.from("profiles").select("team_id").eq("id", existing.organizer_id).maybeSingle<{ team_id: string | null }>()
      ]);
      teamId = leadRes.data?.team_id ?? orgRes.data?.team_id ?? null;
    }
    requireRecordOwnershipOrScope(ctx.actor, "meeting:manage", {
      ownerId: existing.organizer_id,
      teamId
    });

    if (existing.status === "completed" || existing.status === "cancelled") {
      throw new AppError("INVALID_STATE", `Meeting is already ${existing.status} and cannot transition.`, 400);
    }

    const patch: Record<string, unknown> = {
      status: input.status,
      outcome_notes: input.outcomeNotes ?? null,
      cancelled_reason: input.cancelledReason ?? null
    };
    if (input.scheduledAt) patch.scheduled_at = input.scheduledAt;
    if (input.status === "completed") patch.completed_at = new Date().toISOString();

    const res = await ctx.db.from("meetings").update(patch).eq("id", meetingId).select("*").single();
    return unwrapSupabaseError(res, "Unable to update meeting status");
  }
}
