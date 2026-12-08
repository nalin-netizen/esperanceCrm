import { requirePermission } from "@ba/authorization";
import type { CandidateStage, HrDocumentType, PaginatedResult } from "@ba/types";
import { AppError, normalizePhone, sanitizePostgrestSearch } from "@ba/utils";
import {
  archiveReasonSchema,
  candidateStageSchema,
  createCandidateSchema,
  createJobOpeningSchema,
  isValidIsoCalendarDate,
  scheduleInterviewSchema,
  updateCandidateSchema,
  updateInterviewSchema,
  updateJobOpeningSchema,
  upsertEmployeePrivateSchema,
  verifyDocumentSchema
} from "@ba/validation";
import { AuditService } from "./audit.service";
import { aggregateHrDashboardSummary } from "./aggregates";
import { assertValidIsoTimestamp, assertValidUuid, LIST_LIMIT, type ServiceContext, unwrapSupabaseError } from "./base";
import { NotificationService } from "./notification.service";
import { routes } from "../config/terminology";

const CANDIDATE_STAGES: readonly CandidateStage[] = ["applied", "screening", "interview", "offer", "joined", "rejected"];
const CANDIDATE_LIST_COLUMNS = "id, full_name, email, phone, source, stage, job_opening_id, updated_at, opening:job_openings(id, title)";
const VALID_HR_DOCUMENT_TYPES = new Set<HrDocumentType>([
  "aadhaar",
  "pan",
  "offer_letter",
  "employment_contract",
  "relieving_letter",
  "other"
]);

export class HRService {
  static async getDashboardSummary(ctx: ServiceContext) {
    requirePermission(ctx.actor, "hiring:read");
    return aggregateHrDashboardSummary(ctx);
  }

  private static async getVisibleOpeningIdsForTeam(ctx: ServiceContext): Promise<string[]> {
    let query = ctx.db.from("job_openings").select("id").limit(LIST_LIMIT);
    if (ctx.actor.teamId) {
      query = query.or(`hiring_manager_id.eq.${ctx.actor.userId},team_id.eq.${ctx.actor.teamId}`);
    } else {
      query = query.eq("hiring_manager_id", ctx.actor.userId);
    }
    const res = await query;
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load authorized job openings.", 500, res.error.message);
    return (res.data ?? []).map((o) => String((o as { id: unknown }).id));
  }

  static async listJobOpenings(ctx: ServiceContext) {
    const scope = requirePermission(ctx.actor, "hiring:read");
    let query = ctx.db
      .from("job_openings")
      .select("*, team:teams(id, name)")
      .order("created_at", { ascending: false })
      .limit(LIST_LIMIT);
    if (scope === "team") {
      if (ctx.actor.teamId) {
        query = query.or(`hiring_manager_id.eq.${ctx.actor.userId},team_id.eq.${ctx.actor.teamId}`);
      } else {
        query = query.eq("hiring_manager_id", ctx.actor.userId);
      }
    }
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load job openings");
  }

  static async createJobOpening(
    ctx: ServiceContext,
    rawInput: {
      title: string;
      department?: string;
      teamId?: string | null;
      hiringManagerId?: string | null;
      openingsCount?: number;
      location?: string;
      description?: string;
    }
  ) {
    requirePermission(ctx.actor, "hiring:manage");
    const parsed = createJobOpeningSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid job opening fields.", 400);
    }
    const input = parsed.data;
    const res = await ctx.db
      .from("job_openings")
      .insert({
        title: input.title,
        department: input.department ?? null,
        team_id: input.teamId ?? null,
        hiring_manager_id: input.hiringManagerId ?? null,
        openings_count: input.openingsCount,
        location: input.location ?? null,
        description: input.description ?? null,
        status: "open",
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to create job opening");
  }

  static async listCandidates(ctx: ServiceContext, jobOpeningId?: string) {
    const scope = requirePermission(ctx.actor, "hiring:read");
    let visibleOpeningIds: string[] | null = null;
    if (scope === "team") {
      visibleOpeningIds = await HRService.getVisibleOpeningIdsForTeam(ctx);
      if (visibleOpeningIds.length === 0) return [];
    }
    let query = ctx.db
      .from("candidates")
      .select("*, opening:job_openings(id, title)")
      .is("archived_at", null)
      .order("updated_at", { ascending: false })
      .limit(LIST_LIMIT);
    if (visibleOpeningIds) {
      query = query.in("job_opening_id", visibleOpeningIds);
    }
    if (jobOpeningId) {
      assertValidUuid(jobOpeningId, "job opening");
      if (visibleOpeningIds && !visibleOpeningIds.includes(jobOpeningId)) {
        return [];
      }
      query = query.eq("job_opening_id", jobOpeningId);
    }
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load candidates");
  }

  /**
   * Candidate kanban: newest `perStage` candidates of each stage plus the exact
   * number in that stage (count comes back with the same bounded query).
   */
  static async getCandidateBoard(ctx: ServiceContext, perStage = 25) {
    const scope = requirePermission(ctx.actor, "hiring:read");
    const limit = Math.min(100, Math.max(1, perStage));
    let visibleOpeningIds: string[] | null = null;
    if (scope === "team") {
      visibleOpeningIds = await HRService.getVisibleOpeningIdsForTeam(ctx);
      if (visibleOpeningIds.length === 0) {
        return CANDIDATE_STAGES.map((stage) => ({ stage, items: [] as Array<Record<string, unknown>>, total: 0 }));
      }
    }
    return Promise.all(
      CANDIDATE_STAGES.map(async (stage) => {
        let q = ctx.db
          .from("candidates")
          .select(CANDIDATE_LIST_COLUMNS, { count: "exact" })
          .eq("stage", stage)
          .is("archived_at", null)
          .order("updated_at", { ascending: false })
          .limit(limit);
        if (visibleOpeningIds) q = q.in("job_opening_id", visibleOpeningIds);
        const res = await q;
        const items = unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load candidates");
        return { stage, items: items as Array<Record<string, unknown>>, total: res.count ?? items.length };
      })
    );
  }

  /** One database page of candidates (table view) with stage filter and name/email search. */
  static async listCandidatesPage(
    ctx: ServiceContext,
    filters: { stage?: CandidateStage; search?: string; archivedOnly?: boolean; page?: number; pageSize?: number } = {}
  ): Promise<PaginatedResult<Record<string, unknown>>> {
    const scope = requirePermission(ctx.actor, "hiring:read");
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25));
    let visibleOpeningIds: string[] | null = null;
    if (scope === "team") {
      visibleOpeningIds = await HRService.getVisibleOpeningIdsForTeam(ctx);
      if (visibleOpeningIds.length === 0) {
        return { items: [], total: 0, page, pageSize, totalPages: 1 };
      }
    }
    const from = (page - 1) * pageSize;
    let query = ctx.db
      .from("candidates")
      .select(CANDIDATE_LIST_COLUMNS, { count: "exact" })
      .order("updated_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (visibleOpeningIds) query = query.in("job_opening_id", visibleOpeningIds);
    if (filters.archivedOnly) query = query.not("archived_at", "is", null);
    else query = query.is("archived_at", null);
    if (filters.stage) query = query.eq("stage", filters.stage);
    const q = filters.search?.trim() ? sanitizePostgrestSearch(filters.search) : "";
    if (q) query = query.or(`full_name.ilike.%${q}%,email.ilike.%${q}%`);
    const res = await query;
    const items = unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load candidates");
    const total = res.count ?? 0;
    return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  /**
   * One page of interviews. "upcoming" = from now on, soonest first;
   * "past" = before now, most recent first.
   */
  static async listInterviewsPage(
    ctx: ServiceContext,
    filters: { when?: "upcoming" | "past"; page?: number; pageSize?: number; nowIso?: string } = {}
  ): Promise<PaginatedResult<Record<string, unknown>>> {
    const scope = requirePermission(ctx.actor, "hiring:read");
    const nowDate = assertValidIsoTimestamp(filters.nowIso, "reference timestamp");
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25));
    const from = (page - 1) * pageSize;
    const now = nowDate ? nowDate.toISOString() : new Date().toISOString();
    const upcoming = filters.when !== "past";
    let query = ctx.db
      .from("interviews")
      .select("*, candidate:candidates(id, full_name, stage)", { count: "exact" })
      .order("scheduled_at", { ascending: upcoming })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (scope === "team") query = query.eq("interviewer_id", ctx.actor.userId);
    query = upcoming ? query.gte("scheduled_at", now) : query.lt("scheduled_at", now);
    const res = await query;
    const items = unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load interviews");
    const total = res.count ?? 0;
    return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  static async createCandidate(
    ctx: ServiceContext,
    rawInput: {
      jobOpeningId: string;
      fullName: string;
      email: string;
      phone?: string;
      source?: string;
      resumeFileKey?: string;
      notes?: string;
    }
  ) {
    requirePermission(ctx.actor, "hiring:manage");
    const parsed = createCandidateSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid candidate details.", 400);
    }
    const input = parsed.data;
    const normalizedPhone = normalizePhone(input.phone);
    const res = await ctx.db
      .from("candidates")
      .insert({
        job_opening_id: input.jobOpeningId,
        full_name: input.fullName,
        email: input.email.toLowerCase(),
        phone: normalizedPhone,
        source: input.source ?? null,
        resume_file_key: input.resumeFileKey ?? null,
        stage: "applied",
        notes: input.notes ?? null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to add candidate");
  }

  static async updateCandidateStage(ctx: ServiceContext, candidateId: string, stage: CandidateStage) {
    requirePermission(ctx.actor, "hiring:manage");
    assertValidUuid(candidateId, "candidate");
    const parsedStage = candidateStageSchema.safeParse(stage);
    if (!parsedStage.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid candidate stage.", 400);
    }
    const res = await ctx.db
      .from("candidates")
      .update({ stage: parsedStage.data })
      .eq("id", candidateId)
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to update candidate stage");
  }

  static async scheduleInterview(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "hiring:manage");
    const parsed = scheduleInterviewSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid interview schedule.", 400);
    }
    const input = parsed.data;
    const res = await ctx.db
      .from("interviews")
      .insert({
        candidate_id: input.candidateId,
        interviewer_id: input.interviewerId ?? ctx.actor.userId,
        round_name: input.roundName,
        scheduled_at: input.scheduledAt,
        status: "scheduled",
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to schedule interview");
  }

  static async listInterviews(ctx: ServiceContext, candidateId?: string) {
    const scope = requirePermission(ctx.actor, "hiring:read");
    let query = ctx.db
      .from("interviews")
      .select("*, candidate:candidates(id, full_name, stage)")
      // Newest first so a bound keeps upcoming interviews (ascending order let
      // the row cap drop the most recent ones); re-sorted ascending below.
      .order("scheduled_at", { ascending: false })
      .limit(LIST_LIMIT);
    if (scope === "team") query = query.eq("interviewer_id", ctx.actor.userId);
    if (candidateId) {
      assertValidUuid(candidateId, "candidate");
      query = query.eq("candidate_id", candidateId);
    }
    const res = await query;
    const rows = unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load interviews");
    return [...rows].reverse();
  }

  static async listEmployeeDocuments(ctx: ServiceContext, employeeId?: string) {
    const scope = requirePermission(ctx.actor, "hr_document:read");
    if (scope !== "own" && employeeId) {
      assertValidUuid(employeeId, "employee");
    }
    const targetId = scope === "own" ? ctx.actor.userId : employeeId;
    let query = ctx.db
      .from("employee_documents")
      .select("*")
      .is("archived_at", null)
      .order("created_at", { ascending: false })
      .limit(LIST_LIMIT);
    if (targetId) query = query.eq("employee_id", targetId);
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load employee documents");
  }

  static async registerEmployeeDocument(
    ctx: ServiceContext,
    input: {
      employeeId: string;
      documentType: HrDocumentType;
      title: string;
      r2FileKey: string;
      fileName: string;
      fileSizeBytes: number;
      expiryDate?: string | null;
    }
  ) {
    const scope = requirePermission(ctx.actor, "hr_document:manage");
    assertValidUuid(input.employeeId, "employee");
    if (scope === "own" && input.employeeId !== ctx.actor.userId) {
      throw new AppError("FORBIDDEN", "You can only upload documents to your own HR profile.", 403);
    }
    if (!VALID_HR_DOCUMENT_TYPES.has(input.documentType)) {
      throw new AppError("VALIDATION_ERROR", "Invalid HR document type.", 400);
    }
    if (typeof input.title !== "string" || input.title.trim().length < 2 || input.title.trim().length > 200) {
      throw new AppError("VALIDATION_ERROR", "Document title must be between 2 and 200 characters.", 400);
    }
    if (typeof input.r2FileKey !== "string" || !input.r2FileKey.trim() || input.r2FileKey.trim().length > 500) {
      throw new AppError("VALIDATION_ERROR", "Valid file storage key is required.", 400);
    }
    if (typeof input.fileName !== "string" || !input.fileName.trim() || input.fileName.trim().length > 255) {
      throw new AppError("VALIDATION_ERROR", "Valid file name is required.", 400);
    }
    if (!Number.isFinite(input.fileSizeBytes) || input.fileSizeBytes <= 0 || input.fileSizeBytes > 15 * 1024 * 1024) {
      throw new AppError("VALIDATION_ERROR", "File size must be between 1 byte and 15 MB.", 400);
    }
    if (input.expiryDate && !isValidIsoCalendarDate(input.expiryDate)) {
      throw new AppError("VALIDATION_ERROR", "Please enter a valid expiry date (YYYY-MM-DD).", 400);
    }

    const res = await ctx.db
      .from("employee_documents")
      .insert({
        employee_id: input.employeeId,
        document_type: input.documentType,
        title: input.title.trim(),
        r2_file_key: input.r2FileKey.trim(),
        file_name: input.fileName.trim(),
        file_size_bytes: Math.round(input.fileSizeBytes),
        verification_status: "pending",
        expiry_date: input.expiryDate ?? null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    const doc = unwrapSupabaseError(res, "Unable to register employee document");

    await AuditService.record(ctx, {
      action: "hr_document.uploaded",
      entityType: "employee_document",
      entityId: doc.id,
      afterData: { employee_id: input.employeeId, document_type: input.documentType }
    });

    return doc;
  }

  /**
   * Strictly restricted to HR and Admin roles.
   */
  static async getEmployeePrivate(ctx: ServiceContext, employeeId: string) {
    requirePermission(ctx.actor, "employee:read_private");
    assertValidUuid(employeeId, "employee");
    const res = await ctx.db
      .from("employee_private")
      .select("*")
      .eq("employee_id", employeeId)
      .maybeSingle();

    if (res.error) {
      throw new AppError("DATABASE_ERROR", "Unable to load confidential HR record.", 500, res.error.message);
    }

    await AuditService.record(ctx, {
      action: "hr_private.accessed",
      entityType: "employee_private",
      entityId: employeeId
    });

    return res.data ?? null;
  }

  static async upsertEmployeePrivate(
    ctx: ServiceContext,
    employeeId: string,
    rawInput: unknown
  ) {
    requirePermission(ctx.actor, "employee:read_private");
    assertValidUuid(employeeId, "employee");
    const parsed = upsertEmployeePrivateSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid private HR fields.", 400);
    }
    const input = parsed.data;
    const res = await ctx.db
      .from("employee_private")
      .upsert({
        employee_id: employeeId,
        salary_ctc_paise: input.salaryCtcPaise ?? null,
        bank_name: input.bankName ?? null,
        bank_account_last4: input.bankAccountLast4 || null,
        ifsc_code: input.ifscCode ? input.ifscCode.toUpperCase() : null,
        pan_number: input.panNumber ? input.panNumber.toUpperCase() : null,
        emergency_contact_name: input.emergencyContactName ?? null,
        emergency_contact_relation: input.emergencyContactRelation ?? null,
        emergency_contact_phone: normalizePhone(input.emergencyContactPhone),
        personal_address: input.personalAddress ?? null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();

    const updated = unwrapSupabaseError(res, "Unable to update confidential HR record");

    await AuditService.record(ctx, {
      action: "hr_private.updated",
      entityType: "employee_private",
      entityId: employeeId
    });

    return updated;
  }

  static async updateJobOpening(ctx: ServiceContext, jobOpeningId: string, rawInput: unknown) {
    requirePermission(ctx.actor, "hiring:manage");
    assertValidUuid(jobOpeningId, "job opening");
    const parsed = updateJobOpeningSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid job opening fields.", 400);
    }
    const input = parsed.data;
    const beforeRes = await ctx.db.from("job_openings").select("*").eq("id", jobOpeningId).single();
    const before = unwrapSupabaseError(beforeRes, "Job opening not found");

    const res = await ctx.db
      .from("job_openings")
      .update({
        title: input.title ?? before.title,
        department: input.department !== undefined ? input.department : before.department,
        openings_count: input.openingsCount ?? before.openings_count,
        location: input.location !== undefined ? input.location : before.location,
        description: input.description !== undefined ? input.description : before.description,
        status: input.status ?? before.status
      })
      .eq("id", jobOpeningId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(res, "Unable to update job opening");

    await AuditService.record(ctx, {
      action: "hr.job_opening_updated",
      entityType: "job_opening",
      entityId: jobOpeningId,
      beforeData: { title: before.title, status: before.status, openings_count: before.openings_count },
      afterData: { title: updated.title, status: updated.status, openings_count: updated.openings_count }
    });

    return updated;
  }

  static async updateCandidate(ctx: ServiceContext, candidateId: string, rawInput: unknown) {
    requirePermission(ctx.actor, "hiring:manage");
    assertValidUuid(candidateId, "candidate");
    const parsed = updateCandidateSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid candidate details.", 400);
    }
    const input = parsed.data;
    const beforeRes = await ctx.db.from("candidates").select("*").eq("id", candidateId).single();
    const before = unwrapSupabaseError(beforeRes, "Candidate not found");

    const res = await ctx.db
      .from("candidates")
      .update({
        full_name: input.fullName,
        email: input.email.toLowerCase(),
        phone: normalizePhone(input.phone),
        source: input.source ?? null,
        notes: input.notes ?? null
      })
      .eq("id", candidateId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(res, "Unable to update candidate");

    await AuditService.record(ctx, {
      action: "hr.candidate_updated",
      entityType: "candidate",
      entityId: candidateId,
      beforeData: { full_name: before.full_name, email: before.email, source: before.source },
      afterData: { full_name: updated.full_name, email: updated.email, source: updated.source }
    });

    return updated;
  }

  static async archiveCandidate(ctx: ServiceContext, candidateId: string, reason: string) {
    requirePermission(ctx.actor, "hiring:manage");
    assertValidUuid(candidateId, "candidate");
    const parsedReason = archiveReasonSchema.safeParse({ reason });
    if (!parsedReason.success) {
      throw new AppError("VALIDATION_ERROR", parsedReason.error.issues[0]?.message || "Archive reason is required.", 400);
    }
    const beforeRes = await ctx.db.from("candidates").select("*").eq("id", candidateId).single();
    const before = unwrapSupabaseError(beforeRes, "Candidate not found");
    if (before.archived_at) return before;

    const nowIso = new Date().toISOString();
    const res = await ctx.db
      .from("candidates")
      .update({ archived_at: nowIso, archived_by: ctx.actor.userId })
      .eq("id", candidateId)
      .select("*")
      .single();
    const archived = unwrapSupabaseError(res, "Unable to archive candidate");

    await AuditService.record(ctx, {
      action: "hr.candidate_archived",
      entityType: "candidate",
      entityId: candidateId,
      reason: parsedReason.data.reason,
      beforeData: { stage: before.stage },
      afterData: { archived_at: nowIso }
    });

    return archived;
  }

  static async restoreCandidate(ctx: ServiceContext, candidateId: string) {
    requirePermission(ctx.actor, "hiring:manage");
    assertValidUuid(candidateId, "candidate");
    const beforeRes = await ctx.db.from("candidates").select("*").eq("id", candidateId).single();
    const before = unwrapSupabaseError(beforeRes, "Candidate not found");

    const res = await ctx.db
      .from("candidates")
      .update({ archived_at: null, archived_by: null })
      .eq("id", candidateId)
      .select("*")
      .single();
    const restored = unwrapSupabaseError(res, "Unable to restore candidate");

    await AuditService.record(ctx, {
      action: "hr.candidate_restored",
      entityType: "candidate",
      entityId: candidateId,
      beforeData: { archived_at: before.archived_at },
      afterData: { archived_at: null }
    });

    return restored;
  }

  static async updateInterview(ctx: ServiceContext, interviewId: string, rawInput: unknown) {
    requirePermission(ctx.actor, "hiring:manage");
    assertValidUuid(interviewId, "interview");
    const parsed = updateInterviewSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid interview update.", 400);
    }
    const input = parsed.data;
    const beforeRes = await ctx.db.from("interviews").select("*").eq("id", interviewId).single();
    const before = unwrapSupabaseError(beforeRes, "Interview not found");

    const res = await ctx.db
      .from("interviews")
      .update({
        round_name: input.roundName ?? before.round_name,
        status: input.status ?? before.status,
        feedback_notes: input.feedbackNotes !== undefined ? input.feedbackNotes : before.feedback_notes,
        rating: input.rating !== undefined ? input.rating : before.rating,
        scheduled_at: input.scheduledAt ?? before.scheduled_at
      })
      .eq("id", interviewId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(res, "Unable to update interview");

    await AuditService.record(ctx, {
      action: "hr.interview_updated",
      entityType: "interview",
      entityId: interviewId,
      beforeData: { status: before.status, rating: before.rating, scheduled_at: before.scheduled_at },
      afterData: { status: updated.status, rating: updated.rating, scheduled_at: updated.scheduled_at }
    });

    return updated;
  }

  static async verifyEmployeeDocument(ctx: ServiceContext, documentId: string, rawInput: unknown) {
    const scope = requirePermission(ctx.actor, "hr_document:manage");
    if (scope !== "all") {
      throw new AppError("FORBIDDEN", "Only HR Manager or Admin can verify or reject employee documents.", 403);
    }
    assertValidUuid(documentId, "document");
    const parsed = verifyDocumentSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid verification payload.", 400);
    }
    const input = parsed.data;

    const beforeRes = await ctx.db.from("employee_documents").select("*").eq("id", documentId).single();
    const before = unwrapSupabaseError(beforeRes, "Employee document not found");

    const nowIso = new Date().toISOString();
    const res = await ctx.db
      .from("employee_documents")
      .update({
        verification_status: input.status,
        verified_by: ctx.actor.userId,
        verified_at: nowIso,
        rejection_reason: input.status === "rejected" ? input.reason?.trim() ?? null : null
      })
      .eq("id", documentId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(res, "Unable to update document verification status");

    const empRes = await ctx.db
      .from("profiles")
      .select("employee_code")
      .eq("id", before.employee_id)
      .maybeSingle<{ employee_code: string | null }>();

    await NotificationService.dispatch(ctx, {
      recipientId: before.employee_id,
      category: "hr",
      eventType: `hr_document.${input.status}`,
      title: `HR Document ${input.status === "verified" ? "Verified" : "Rejected"}`,
      message:
        input.status === "verified"
          ? `${before.title} was verified by ${ctx.actor.fullName}.`
          : `${before.title} was rejected (${input.reason?.trim() ?? "See HR for details"}).`,
      entityType: "employee_document",
      entityId: documentId,
      actionPath: routes.employee({ id: String(before.employee_id), code: empRes.data?.employee_code ?? null })
    });

    await AuditService.record(ctx, {
      action: `hr_document.${input.status}`,
      entityType: "employee_document",
      entityId: documentId,
      reason: input.reason ?? null,
      beforeData: { verification_status: before.verification_status },
      afterData: { verification_status: updated.verification_status, verified_by: ctx.actor.userId }
    });

    return updated;
  }

  static async archiveEmployeeDocument(ctx: ServiceContext, documentId: string, reason: string) {
    const scope = requirePermission(ctx.actor, "hr_document:manage");
    assertValidUuid(documentId, "document");
    const parsedReason = archiveReasonSchema.safeParse({ reason });
    if (!parsedReason.success) {
      throw new AppError("VALIDATION_ERROR", parsedReason.error.issues[0]?.message || "Archive reason is required.", 400);
    }
    const beforeRes = await ctx.db.from("employee_documents").select("*").eq("id", documentId).single();
    const before = unwrapSupabaseError(beforeRes, "Employee document not found");
    if (scope === "own" && before.employee_id !== ctx.actor.userId) {
      throw new AppError("FORBIDDEN", "You can only archive your own documents.", 403);
    }
    if (before.archived_at) return before;

    const nowIso = new Date().toISOString();
    const res = await ctx.db
      .from("employee_documents")
      .update({ archived_at: nowIso, archived_by: ctx.actor.userId })
      .eq("id", documentId)
      .select("*")
      .single();
    const archived = unwrapSupabaseError(res, "Unable to archive document");

    await AuditService.record(ctx, {
      action: "hr_document.archived",
      entityType: "employee_document",
      entityId: documentId,
      reason: parsedReason.data.reason,
      beforeData: { title: before.title },
      afterData: { archived_at: nowIso }
    });

    return archived;
  }
}
