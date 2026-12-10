import { assertActiveActor, canPerform, requirePermission } from "@ba/authorization";
import { createServiceRoleSupabaseClient, isSupabaseConfigured } from "@ba/integrations";
import type { CandidateStage, HrDocumentType, PaginatedResult } from "@ba/types";
import { AppError, decryptSensitiveValue, encryptSensitiveValue, maskPanNumber, normalizeEmail, normalizePhone, sanitizePostgrestSearch } from "@ba/utils";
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
import { assertValidOptionalUuid, assertValidIsoTimestamp, assertValidUuid, LIST_LIMIT, type ServiceContext, unwrapSupabaseError } from "./base";
import { FileService } from "./file.service";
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

/**
 * Resolves authoritative storage metadata for a document from the server-side `files` row
 * instead of trusting browser-supplied keys, names or sizes (blocks identifier substitution).
 */
async function resolveDocumentFile(
  ctx: ServiceContext,
  fileId: string | null | undefined,
  ownerIds: Array<string | null | undefined>
): Promise<{ r2_object_key: string; original_filename: string; size_bytes: number; mime_type: string } | null> {
  if (!fileId) return null;
  assertValidUuid(fileId, "file");
  const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
  const res = await dbClient
    .from("files")
    .select("id, entity_id, entity_type, status, r2_object_key, original_filename, size_bytes, mime_type")
    .eq("id", fileId)
    .maybeSingle();
  const f = res.data as Record<string, unknown> | null;
  const owners = ownerIds.filter((x): x is string => Boolean(x));
  if (!f || f.entity_type !== "employee_document" || !owners.includes(String(f.entity_id))) {
    throw new AppError("FORBIDDEN", "This file does not belong to the employee record being edited.", 403);
  }
  if (f.status !== "verified") {
    throw new AppError("INVALID_STATE", "File upload has not passed integrity verification.", 409);
  }
  return {
    r2_object_key: String(f.r2_object_key),
    original_filename: String(f.original_filename),
    size_bytes: Number(f.size_bytes),
    mime_type: String(f.mime_type)
  };
}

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
      designation?: string;
      employmentType?: string;
      requiredExperience?: string;
      requiredQualifications?: string;
      salaryMinRupees?: number | null;
      salaryMaxRupees?: number | null;
      priority?: string;
      closingDate?: string | null;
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
        designation: rawInput.designation?.trim() || null,
        employment_type: rawInput.employmentType || "permanent",
        required_experience: rawInput.requiredExperience?.trim() || null,
        required_qualifications: rawInput.requiredQualifications?.trim() || null,
        salary_min_paise: rawInput.salaryMinRupees ? Math.round(rawInput.salaryMinRupees * 100) : null,
        salary_max_paise: rawInput.salaryMaxRupees ? Math.round(rawInput.salaryMaxRupees * 100) : null,
        priority: rawInput.priority || "medium",
        closing_date: rawInput.closingDate || null,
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
      resumeFileId?: string | null;
      currentOrganization?: string;
      currentDesignation?: string;
      experienceYears?: number | null;
      expectedCtcRupees?: number | null;
      noticePeriodDays?: number | null;
      skills?: string[];
      educationSummary?: string;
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
        resume_file_id: rawInput.resumeFileId ?? null,
        current_organization: rawInput.currentOrganization?.trim() || null,
        current_designation: rawInput.currentDesignation?.trim() || null,
        experience_years: rawInput.experienceYears ?? null,
        expected_ctc_paise: rawInput.expectedCtcRupees ? Math.round(rawInput.expectedCtcRupees * 100) : null,
        notice_period_days: rawInput.noticePeriodDays ?? null,
        skills: Array.isArray(rawInput.skills) ? rawInput.skills : [],
        education_summary: rawInput.educationSummary?.trim() || null,
        assigned_recruiter_id: ctx.actor.userId,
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
    const beforeRes = await ctx.db.from("candidates").select("stage").eq("id", candidateId).single();
    const prevStage = beforeRes.data ? String((beforeRes.data as { stage?: string }).stage ?? "") : null;

    const res = await ctx.db
      .from("candidates")
      .update({ stage: parsedStage.data })
      .eq("id", candidateId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(res, "Unable to update candidate stage");

    if (prevStage && prevStage !== parsedStage.data) {
      await ctx.db.from("candidate_stage_history").insert({
        candidate_id: candidateId,
        from_stage: prevStage,
        to_stage: parsedStage.data,
        changed_by: ctx.actor.userId
      });
    }
    return updated;
  }

  static async scheduleInterview(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "hiring:manage");
    const parsed = scheduleInterviewSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid interview schedule.", 400);
    }
    const input = parsed.data;
    const interviewerId = input.interviewerId ?? ctx.actor.userId;

    const candRes = await ctx.db.from("candidates").select("full_name").eq("id", input.candidateId).maybeSingle();
    const candName = String((candRes.data as { full_name?: string } | null)?.full_name ?? "Candidate");

    // Synchronize interview into Planner (work_items) cleanly
    let plannerItemId: string | null = null;
    const workRes = await ctx.db
      .from("work_items")
      .insert({
        owner_id: interviewerId,
        title: `Interview: ${candName} (${input.roundName})`,
        item_type: "meeting",
        status: "scheduled",
        priority: "high",
        start_at: input.scheduledAt,
        entity_type: "candidate",
        entity_id: input.candidateId,
        created_by: ctx.actor.userId
      })
      .select("id")
      .maybeSingle();
    if (workRes.data && (workRes.data as { id?: string }).id) {
      plannerItemId = String((workRes.data as { id: string }).id);
    }

    const res = await ctx.db
      .from("interviews")
      .insert({
        candidate_id: input.candidateId,
        interviewer_id: interviewerId,
        round_name: input.roundName,
        scheduled_at: input.scheduledAt,
        status: "scheduled",
        planner_work_item_id: plannerItemId,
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

  static async listEmployeeDocuments(ctx: ServiceContext, employeeId?: string, onboardingId?: string) {
    const scope = requirePermission(ctx.actor, "hr_document:read");
    if (scope !== "own" && employeeId) {
      assertValidUuid(employeeId, "employee");
    }
    if (onboardingId) {
      assertValidUuid(onboardingId, "onboarding");
      if (scope === "own") {
        throw new AppError("FORBIDDEN", "Not authorized to inspect onboarding documents.", 403);
      }
    }
    const targetId = scope === "own" ? ctx.actor.userId : employeeId;
    let query = ctx.db
      .from("employee_documents")
      .select("*")
      .is("archived_at", null)
      .order("is_current_version", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(LIST_LIMIT);
    if (targetId) query = query.eq("employee_id", targetId);
    else if (onboardingId) query = query.eq("onboarding_id", onboardingId);
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load employee documents");
  }

  static async registerEmployeeDocument(
    ctx: ServiceContext,
    input: {
      employeeId?: string | null;
      onboardingId?: string | null;
      documentType: HrDocumentType;
      categoryCode?: string | null;
      title: string;
      r2FileKey: string;
      fileName: string;
      fileSizeBytes: number;
      mimeType?: string | null;
      fileId?: string | null;
      issueDate?: string | null;
      expiryDate?: string | null;
      notes?: string | null;
    }
  ) {
    const scope = requirePermission(ctx.actor, "hr_document:manage");
    assertValidOptionalUuid(input.employeeId, "employee");
    assertValidOptionalUuid(input.onboardingId, "onboarding");
    if (!input.employeeId && !input.onboardingId) {
      throw new AppError("VALIDATION_ERROR", "Employee or onboarding identifier is required.", 400);
    }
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
    if (!Number.isFinite(input.fileSizeBytes) || input.fileSizeBytes <= 0 || input.fileSizeBytes > 20 * 1024 * 1024) {
      throw new AppError("VALIDATION_ERROR", "File size must be between 1 byte and 20 MB.", 400);
    }
    // category_code is enforced by the hr_document_categories foreign key.
    const authoritative = await resolveDocumentFile(ctx, input.fileId, [input.onboardingId, input.employeeId]);
    if (authoritative) {
      input = {
        ...input,
        r2FileKey: authoritative.r2_object_key,
        fileName: authoritative.original_filename,
        fileSizeBytes: authoritative.size_bytes,
        mimeType: authoritative.mime_type
      };
    }
    if (input.expiryDate && !isValidIsoCalendarDate(input.expiryDate)) {
      throw new AppError("VALIDATION_ERROR", "Please enter a valid expiry date (YYYY-MM-DD).", 400);
    }

    const cat = (input.categoryCode ?? input.documentType).toLowerCase();
    const isConfidential = [
      "aadhaar",
      "identity_proof",
      "pan",
      "address_proof",
      "cancelled_cheque",
      "bank_proof",
      "tax_declaration",
      "employment_contract",
      "salary_annexure"
    ].includes(cat);

    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    // One current document per category per owner ("other" may hold several): a second file
    // must be a new version of the existing one, so history and verification stay coherent.
    if (input.categoryCode && input.categoryCode !== "other") {
      const ownerCol = input.employeeId ? "employee_id" : "onboarding_id";
      const ownerId = input.employeeId ?? input.onboardingId;
      if (ownerId) {
        const existing = await dbClient
          .from("employee_documents")
          .select("id")
          .eq(ownerCol, ownerId)
          .eq("category_code", input.categoryCode)
          .eq("is_current_version", true);
        if ((existing.data ?? []).length > 0) {
          throw new AppError(
            "DOCUMENT_EXISTS",
            "A document already exists in this category. Use Replace to upload a new version.",
            409
          );
        }
      }
    }
    const res = await dbClient
      .from("employee_documents")
      .insert({
        employee_id: input.employeeId ?? null,
        onboarding_id: input.onboardingId ?? null,
        document_type: input.documentType,
        category_code: input.categoryCode ?? null,
        title: input.title.trim(),
        r2_file_key: input.r2FileKey.trim(),
        file_name: input.fileName.trim(),
        file_size_bytes: Math.round(input.fileSizeBytes),
        mime_type: input.mimeType ?? null,
        file_id: input.fileId ?? null,
        issue_date: input.issueDate ?? null,
        verification_status: "pending",
        is_confidential: isConfidential,
        is_current_version: true,
        version_number: 1,
        expiry_date: input.expiryDate ?? null,
        notes: input.notes?.trim() || null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    const doc = unwrapSupabaseError(res, "Unable to register employee document");

    await AuditService.record(ctx, {
      action: "hr_document.uploaded",
      entityType: "employee_document",
      entityId: doc.id,
      afterData: {
        employee_id: input.employeeId ?? null,
        onboarding_id: input.onboardingId ?? null,
        document_type: input.documentType,
        category_code: input.categoryCode ?? null
      }
    });

    return doc;
  }

  /**
   * Authorized deletion of an HR document + its private R2 object.
   * Blocks deleting documents linked to verified primary banking or verified statutory history unless archived/replaced.
   */
  static async deleteEmployeeDocument(ctx: ServiceContext, documentId: string, reason: string) {
    const scope = requirePermission(ctx.actor, "hr_document:manage");
    assertValidUuid(documentId, "document");
    const parsedReason = archiveReasonSchema.safeParse({ reason });
    if (!parsedReason.success) {
      throw new AppError("VALIDATION_ERROR", parsedReason.error.issues[0]?.message || "Deletion reason is required.", 400);
    }

    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const beforeRes = await dbClient.from("employee_documents").select("*").eq("id", documentId).single();
    const before = unwrapSupabaseError<Record<string, unknown>>(beforeRes, "Employee document not found");

    if (scope === "own" && String(before.employee_id ?? "") !== ctx.actor.userId) {
      throw new AppError("FORBIDDEN", "You can only delete your own unverified documents.", 403);
    }
    if (before.verification_status === "verified" && ctx.actor.role !== "admin" && ctx.actor.role !== "hr") {
      throw new AppError("FORBIDDEN", "Verified compliance documents cannot be deleted directly by employees.", 403);
    }

    const bankRefRes = await dbClient
      .from("employee_bank_accounts")
      .select("id", { count: "exact", head: true })
      .eq("proof_document_id", documentId)
      .eq("is_active", true);
    if ((bankRefRes.count ?? 0) > 0) {
      throw new AppError(
        "DELETE_BLOCKED_DEPENDENCY",
        "This document is linked as active bank proof. Replace or deactivate the linked bank account before deleting.",
        409
      );
    }

    const delRes = await dbClient.from("employee_documents").delete().eq("id", documentId);
    if (delRes.error) {
      throw new AppError("DELETE_FAILED", delRes.error.message || "Unable to delete employee document.", 500);
    }

    if (typeof before.file_id === "string" && before.file_id) {
      await FileService.deleteFile(ctx, before.file_id, parsedReason.data.reason).catch(() => undefined);
    }
    // Deleting the current version restores the previous version as current (history kept).
    if (before.is_current_version && typeof before.parent_document_id === "string" && before.parent_document_id) {
      await dbClient.from("employee_documents").update({ is_current_version: true }).eq("id", before.parent_document_id);
    }

    await AuditService.record(ctx, {
      action: "hr_document.deleted",
      entityType: "employee_document",
      entityId: documentId,
      reason: parsedReason.data.reason,
      beforeData: {
        employee_id: before.employee_id,
        title: before.title,
        document_type: before.document_type,
        r2_file_key: before.r2_file_key
      },
      afterData: { deleted: true }
    });

    return { deletedId: documentId };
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

    if (!res.data) return null;
    const row = res.data as Record<string, unknown>;
    const panDecrypted =
      (typeof row.pan_encrypted === "string" && row.pan_encrypted ? decryptSensitiveValue(row.pan_encrypted) : null) ||
      (typeof row.pan_number === "string" ? row.pan_number : null);
    return {
      ...row,
      pan_number: panDecrypted,
      pan_masked: maskPanNumber(panDecrypted),
      pan_encrypted: undefined
    };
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
    const existingRes = await ctx.db.from("employee_private").select("*").eq("employee_id", employeeId).maybeSingle();
    const existing = (existingRes.data ?? {}) as Record<string, unknown>;

    const panClean = input.panNumber !== undefined ? (input.panNumber?.trim().toUpperCase() || null) : undefined;
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;

    const payload: Record<string, unknown> = {
      employee_id: employeeId,
      created_by: existing.created_by ?? ctx.actor.userId
    };
    if (input.salaryCtcPaise !== undefined) payload.salary_ctc_paise = input.salaryCtcPaise ?? null;
    if (input.dateOfBirth !== undefined) payload.date_of_birth = input.dateOfBirth?.trim() || null;
    if (input.personalEmail !== undefined) payload.personal_email = normalizeEmail(input.personalEmail);
    if (input.alternatePhone !== undefined) payload.alternate_phone = normalizePhone(input.alternatePhone);
    if (input.currentAddress !== undefined) payload.current_address = input.currentAddress?.trim() || null;
    if (input.permanentAddress !== undefined) payload.permanent_address = input.permanentAddress?.trim() || null;
    if (input.city !== undefined) payload.city = input.city?.trim() || null;
    if (input.state !== undefined) payload.state = input.state?.trim() || null;
    if (input.postalCode !== undefined) payload.postal_code = input.postalCode?.trim() || null;
    if (input.country !== undefined) payload.country = input.country?.trim() || "India";
    if (input.bankName !== undefined) payload.bank_name = input.bankName?.trim() || null;
    if (input.bankAccountLast4 !== undefined) payload.bank_account_last4 = input.bankAccountLast4 || null;
    if (input.ifscCode !== undefined) payload.ifsc_code = input.ifscCode ? input.ifscCode.toUpperCase() : null;
    if (panClean !== undefined) {
      payload.pan_number = maskPanNumber(panClean);
      payload.pan_encrypted = panClean ? encryptSensitiveValue(panClean) : null;
    }
    if (input.aadhaarLast4 !== undefined) payload.aadhaar_last4 = input.aadhaarLast4?.trim() || null;
    if (input.emergencyContactName !== undefined) payload.emergency_contact_name = input.emergencyContactName?.trim() || null;
    if (input.emergencyContactRelation !== undefined) payload.emergency_contact_relation = input.emergencyContactRelation?.trim() || null;
    if (input.emergencyContactPhone !== undefined) payload.emergency_contact_phone = normalizePhone(input.emergencyContactPhone);
    if (input.personalAddress !== undefined) payload.personal_address = input.personalAddress?.trim() || null;

    const res = await dbClient
      .from("employee_private")
      .upsert(payload, { onConflict: "employee_id" })
      .select("*")
      .single();
    const updated = unwrapSupabaseError(res, "Unable to update confidential HR record");

    // Synchronize profile personal name/phone where edited cleanly
    if (input.preferredName !== undefined || input.phone !== undefined) {
      const profPatch: Record<string, unknown> = {};
      if (input.preferredName !== undefined) profPatch.preferred_name = input.preferredName?.trim() || null;
      if (input.phone !== undefined) profPatch.phone = normalizePhone(input.phone);
      if (Object.keys(profPatch).length > 0) {
        await dbClient.from("profiles").update(profPatch).eq("id", employeeId);
      }
    }

    await AuditService.record(ctx, {
      action: "hr_private.updated",
      entityType: "employee_private",
      entityId: employeeId
    });

    return {
      ...updated,
      pan_encrypted: undefined,
      pan_masked: maskPanNumber(panClean ?? String((updated as Record<string, unknown>).pan_number ?? ""))
    };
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
        rejection_reason: input.status === "rejected" ? input.reason?.trim() ?? null : null,
        replacement_required: input.status === "rejected"
      })
      .eq("id", documentId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(res, "Unable to update document verification status");

    // Onboarding-draft documents have no employee account yet: nobody to notify.
    const empRes = before.employee_id
      ? await ctx.db
          .from("profiles")
          .select("employee_code")
          .eq("id", before.employee_id)
          .maybeSingle<{ employee_code: string | null }>()
      : { data: null };

    if (before.employee_id) await NotificationService.dispatch(ctx, {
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

  static async updateEmployeeDocumentMetadata(
    ctx: ServiceContext,
    documentId: string,
    input: { title?: string; expiryDate?: string | null; notes?: string | null; replacementRequired?: boolean }
  ) {
    const scope = requirePermission(ctx.actor, "hr_document:manage");
    assertValidUuid(documentId, "document");
    const beforeRes = await ctx.db.from("employee_documents").select("*").eq("id", documentId).single();
    const before = unwrapSupabaseError<Record<string, unknown>>(beforeRes, "Employee document not found");
    if (scope === "own" && String(before.employee_id) !== ctx.actor.userId) {
      throw new AppError("FORBIDDEN", "Not authorized to edit this document metadata.", 403);
    }
    const upd = await ctx.db
      .from("employee_documents")
      .update({
        title: input.title?.trim() || before.title,
        expiry_date: input.expiryDate !== undefined ? input.expiryDate : before.expiry_date,
        notes: input.notes !== undefined ? input.notes : before.notes,
        replacement_required: input.replacementRequired !== undefined ? input.replacementRequired : before.replacement_required
      })
      .eq("id", documentId)
      .select("*")
      .single();
    return unwrapSupabaseError(upd, "Unable to update document metadata");
  }

  static async restoreEmployeeDocument(ctx: ServiceContext, documentId: string) {
    const scope = requirePermission(ctx.actor, "hr_document:manage");
    if (scope !== "all") throw new AppError("FORBIDDEN", "Only HR/Admin can restore archived documents.", 403);
    assertValidUuid(documentId, "document");
    const upd = await ctx.db
      .from("employee_documents")
      .update({ archived_at: null, archived_by: null })
      .eq("id", documentId)
      .select("*")
      .single();
    return unwrapSupabaseError(upd, "Unable to restore document");
  }

  static async listDocumentCategories(ctx: ServiceContext) {
    requirePermission(ctx.actor, "hr_document:read");
    const res = await ctx.db.from("hr_document_categories").select("*").eq("is_active", true).order("category_group", { ascending: true });
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load document categories");
  }

  static async listOrgEmployeeDocuments(ctx: ServiceContext, filters: { status?: string; search?: string } = {}) {
    const scope = requirePermission(ctx.actor, "hr_document:read");
    if (scope !== "all") {
      throw new AppError("FORBIDDEN", "Only HR/Admin can inspect organization-wide document compliance.", 403);
    }
    let query = ctx.db
      .from("employee_documents")
      .select("*, employee:profiles!employee_documents_employee_id_fkey(id, employee_code, full_name, department, employment_status)")
      .is("archived_at", null)
      .eq("is_current_version", true)
      .order("created_at", { ascending: false })
      .limit(LIST_LIMIT);
    if (filters.status) query = query.eq("verification_status", filters.status);
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load organization employee documents");
  }

  static async replaceEmployeeDocumentVersion(
    ctx: ServiceContext,
    previousDocumentId: string,
    input: {
      r2FileKey: string;
      fileName: string;
      fileSizeBytes: number;
      mimeType?: string;
      fileId?: string | null;
      expiryDate?: string | null;
      notes?: string | null;
    }
  ) {
    const scope = requirePermission(ctx.actor, "hr_document:manage");
    assertValidUuid(previousDocumentId, "document");
    const prevRes = await ctx.db.from("employee_documents").select("*").eq("id", previousDocumentId).single();
    const prev = unwrapSupabaseError<Record<string, unknown>>(prevRes, "Original document not found");
    if (scope === "own" && String(prev.employee_id) !== ctx.actor.userId) {
      throw new AppError("FORBIDDEN", "You can only replace your own documents.", 403);
    }
    if (!prev.is_current_version) {
      throw new AppError("INVALID_STATE", "Only the current version of a document can be replaced.", 409);
    }
    const authoritative = await resolveDocumentFile(ctx, input.fileId, [prev.onboarding_id as string | null, prev.employee_id as string | null]);
    if (authoritative) {
      input = {
        ...input,
        r2FileKey: authoritative.r2_object_key,
        fileName: authoritative.original_filename,
        fileSizeBytes: authoritative.size_bytes,
        mimeType: authoritative.mime_type
      };
    }

    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    await dbClient
      .from("employee_documents")
      .update({ is_current_version: false })
      .eq("id", previousDocumentId);

    const ins = await dbClient
      .from("employee_documents")
      .insert({
        employee_id: prev.employee_id,
        onboarding_id: prev.onboarding_id ?? null,
        document_type: prev.document_type,
        category_code: prev.category_code,
        title: prev.title,
        r2_file_key: input.r2FileKey.trim(),
        file_name: input.fileName.trim(),
        file_size_bytes: Math.round(input.fileSizeBytes),
        mime_type: input.mimeType ?? null,
        file_id: input.fileId ?? null,
        is_confidential: Boolean(prev.is_confidential),
        verification_status: "pending",
        expiry_date: input.expiryDate ?? prev.expiry_date ?? null,
        version_number: Number(prev.version_number ?? 1) + 1,
        parent_document_id: previousDocumentId,
        is_current_version: true,
        replacement_required: false,
        notes: input.notes?.trim() || null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    const created = unwrapSupabaseError(ins, "Unable to save replacement document version");
    await AuditService.record(ctx, {
      action: "hr_document.version_replaced",
      entityType: "employee_document",
      entityId: String(created.id),
      afterData: { previous_document_id: previousDocumentId, version_number: Number(prev.version_number ?? 1) + 1 }
    });
    return created;
  }

  static async getComprehensiveHrOverview(ctx: ServiceContext) {
    assertActiveActor(ctx.actor);
    if (
      !canPerform(ctx.actor, "employee:manage_hr") &&
      !canPerform(ctx.actor, "hiring:read") &&
      !canPerform(ctx.actor, "hr_report:export")
    ) {
      throw new AppError("FORBIDDEN", "Not authorized to access HR overview metrics.", 403);
    }
    const todayIso = new Date().toISOString().slice(0, 10);
    const thirtyDaysAgo = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    const sixtyDaysAhead = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);

    const [
      profilesRes,
      attTodayRes,
      leavePendingRes,
      leaveTodayRes,
      corrPendingRes,
      docsPendingRes,
      docsExpiringRes,
      openingsRes,
      interviewsRes,
      onboardingRes,
      payrollRes,
      resignationsRes
    ] = await Promise.all([
      ctx.db.from("profiles").select("id, employment_status, employment_type, joining_date, probation_end_date"),
      ctx.db.from("attendance_records").select("id", { count: "exact", head: true }).eq("attendance_date", todayIso).in("status", ["present", "late_check_in", "early_check_out", "half_day"]),
      ctx.db.from("leave_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
      ctx.db.from("leave_requests").select("id", { count: "exact", head: true }).eq("status", "approved").lte("start_date", todayIso).gte("end_date", todayIso),
      ctx.db.from("attendance_corrections").select("id", { count: "exact", head: true }).eq("status", "pending"),
      ctx.db.from("employee_documents").select("id", { count: "exact", head: true }).eq("verification_status", "pending").is("archived_at", null).eq("is_current_version", true),
      ctx.db.from("employee_documents").select("id", { count: "exact", head: true }).is("archived_at", null).eq("is_current_version", true).not("expiry_date", "is", null).lte("expiry_date", sixtyDaysAhead),
      ctx.db.from("job_openings").select("id", { count: "exact", head: true }).eq("status", "open"),
      ctx.db.from("interviews").select("id", { count: "exact", head: true }).eq("status", "scheduled").gte("scheduled_at", new Date().toISOString()),
      ctx.db.from("employee_onboarding").select("id", { count: "exact", head: true }).neq("status", "completed").neq("status", "cancelled"),
      ctx.db.from("payroll_periods").select("period_code, status").order("year", { ascending: false }).order("month", { ascending: false }).limit(1),
      ctx.db.from("resignations").select("id", { count: "exact", head: true }).in("status", ["submitted", "manager_reviewed", "hr_approved", "exit_in_progress"])
    ]);

    const profiles = (profilesRes.data ?? []) as Array<{
      employment_status?: string;
      employment_type?: string;
      joining_date?: string | null;
      probation_end_date?: string | null;
    }>;

    return {
      totalEmployees: profiles.length,
      activeEmployees: profiles.filter((p) => p.employment_status === "active").length,
      newJoiners30d: profiles.filter((p) => p.joining_date && p.joining_date >= thirtyDaysAgo && p.employment_status === "active").length,
      onProbation: profiles.filter((p) => p.employment_type === "probation" && p.employment_status === "active").length,
      onNoticeEmployees: profiles.filter((p) => p.employment_status === "on_notice").length,
      upcomingProbationEnds: profiles.filter((p) => p.probation_end_date && p.probation_end_date >= todayIso && p.probation_end_date <= sixtyDaysAhead).length,
      presentToday: attTodayRes.count ?? 0,
      onLeaveToday: leaveTodayRes.count ?? 0,
      pendingLeaveRequests: leavePendingRes.count ?? 0,
      pendingAttendanceCorrections: corrPendingRes.count ?? 0,
      pendingDocumentVerifications: docsPendingRes.count ?? 0,
      expiringDocumentsSoon: docsExpiringRes.count ?? 0,
      openRecruitmentPositions: openingsRes.count ?? 0,
      scheduledInterviews: interviewsRes.count ?? 0,
      pendingOnboarding: onboardingRes.count ?? 0,
      activeResignations: resignationsRes.count ?? 0,
      latestPayrollPeriod: (payrollRes.data?.[0] as { period_code?: string; status?: string } | undefined) ?? null
    };
  }
}
