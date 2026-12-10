import { canPerform, requirePermission } from "@ba/authorization";
import { createServiceRoleSupabaseClient, isSupabaseConfigured } from "@ba/integrations";
import type { AppRole } from "@ba/types";
import { AppError, decryptSensitiveValue, encryptSensitiveValue, maskPanNumber, normalizeEmail, normalizePhone } from "@ba/utils";
import {
  calculateCompensation,
  composeDisplayName,
  isValidCalendarDate,
  PAN_PATTERN,
  rupeesToPaise,
  SERVER_CONTROLLED_DRAFT_KEYS,
  validateOnboardingPayload,
  type OnboardingCompensationDraft,
  type OnboardingFormPayload
} from "@ba/validation";
import { AuditService } from "./audit.service";
import { assertValidUuid, LIST_LIMIT, type ServiceContext, unwrapSupabaseError } from "./base";
import { EmployeeBankingService } from "./employee-banking.service";
import { FileService } from "./file.service";
import { LeavePolicyService } from "./leave-policy.service";
import { NotificationService } from "./notification.service";
import { UserService } from "./user.service";

export type OnboardingWorkflowStatus =
  | "draft"
  | "information_pending"
  | "documents_pending"
  | "under_verification"
  | "approval_pending"
  | "ready_for_activation"
  | "completed"
  | "cancelled";

const DEFAULT_CHECKLIST_ITEMS: Array<{ key: string; label: string }> = [
  { key: "personal_info", label: "Personal Information Completed" },
  { key: "employment_info", label: "Employment Details Approved" },
  { key: "identity_verified", label: "Identity Proof Verified" },
  { key: "pan_verified", label: "PAN Verification Completed (where applicable)" },
  { key: "education_verified", label: "Education Certificates Verified" },
  { key: "experience_verified", label: "Previous Employment Verified" },
  { key: "bank_verified", label: "Bank Account Details Verified" },
  { key: "offer_accepted", label: "Signed Offer Accepted" },
  { key: "agreement_signed", label: "Employment Agreement & NDA Signed" },
  { key: "policies_acknowledged", label: "Company Policies Acknowledged" },
  { key: "manager_assigned", label: "Reporting Manager & Team Assigned" },
  { key: "salary_approved", label: "Salary Structure Approved" },
  { key: "account_activated", label: "Employee EOS Account Activated" }
];

export type OnboardingSectionStatus =
  | "Completed"
  | "Incomplete"
  | "Pending Documents"
  | "Pending Verification"
  | "Pending Approval"
  | "Ready for Activation";

export interface OnboardingProgressSummary {
  percent: number;
  overallStatus: OnboardingSectionStatus;
  sections: Array<{
    key: string;
    label: string;
    status: OnboardingSectionStatus;
    details: string;
  }>;
}

function computeOnboardingProgressSummary(input: {
  record: Record<string, unknown>;
  educationCount: number;
  experienceCount: number;
  documents: Array<Record<string, unknown>>;
  bankAccounts: Array<Record<string, unknown>>;
}): OnboardingProgressSummary {
  const r = input.record;
  const d = ((r.draft_payload ?? {}) as Record<string, unknown>);
  const hasPersonal = Boolean(r.full_name && (r.phone || d.phone) && (r.personal_email || d.personalEmail) && d.emergencyContactName);
  const hasEmployment = Boolean((r.work_email || d.workEmail) && r.designation && r.department && r.joining_date);
  const hasIdentityDoc = input.documents.some((doc) => ["aadhaar", "identity_proof", "pan"].includes(String(doc.category_code ?? doc.document_type ?? "")));
  const hasPendingDocVerify = input.documents.some((doc) => doc.verification_status === "pending");
  const hasRejectedDoc = input.documents.some((doc) => doc.verification_status === "rejected");
  const hasBank = input.bankAccounts.length > 0 || Boolean(d.bankName && d.ifscCode && d.bankAccountNumber);
  const hasBankProof = input.documents.some((doc) => ["cancelled_cheque", "bank_proof"].includes(String(doc.category_code ?? doc.document_type ?? "")));

  const sections: OnboardingProgressSummary["sections"] = [
    {
      key: "personal",
      label: "Personal Information",
      status: hasPersonal ? "Completed" : "Incomplete",
      details: hasPersonal ? "Name, email, mobile & emergency contact recorded." : "Add personal email, phone & emergency contact."
    },
    {
      key: "employment",
      label: "Employment Details",
      status: hasEmployment ? "Completed" : "Incomplete",
      details: hasEmployment ? "Work email, department, designation & joining date set." : "Specify work email, department, designation & joining date."
    },
    {
      key: "education_experience",
      label: "Education & Experience",
      status: input.educationCount > 0 || input.experienceCount > 0 ? "Completed" : "Incomplete",
      details: `${input.educationCount} education, ${input.experienceCount} experience record(s)`
    },
    {
      key: "documents",
      label: "Identity & HR Documents",
      status: !hasIdentityDoc
        ? "Pending Documents"
        : hasRejectedDoc
          ? "Incomplete"
          : hasPendingDocVerify
            ? "Pending Verification"
            : "Completed",
      details: `${input.documents.length} uploaded document(s)`
    },
    {
      key: "banking",
      label: "Bank Account Details",
      status: !hasBank
        ? "Incomplete"
        : !hasBankProof && input.bankAccounts.every((b) => !b.proof_file_id)
          ? "Pending Documents"
          : input.bankAccounts.some((b) => b.verification_status === "verified")
            ? "Completed"
            : "Pending Verification",
      details: input.bankAccounts.length > 0 ? `${input.bankAccounts.length} encrypted bank account(s)` : "No bank account saved yet."
    },
    {
      key: "activation",
      label: "Role & Auth Activation",
      status: r.status === "completed"
        ? "Completed"
        : r.status === "ready_for_activation"
          ? "Ready for Activation"
          : hasPersonal && hasEmployment && hasBank
            ? "Pending Approval"
            : "Incomplete",
      details: r.status === "completed" ? "Supabase Auth provisioned and linked." : `Workflow: ${String(r.status || "draft")}`
    }
  ];

  const completedCount = sections.filter((s) => s.status === "Completed" || s.status === "Ready for Activation").length;
  const percent = Math.round((completedCount / sections.length) * 100);
  const overallStatus: OnboardingSectionStatus =
    r.status === "completed"
      ? "Completed"
      : r.status === "ready_for_activation"
        ? "Ready for Activation"
        : sections.some((s) => s.status === "Pending Documents")
          ? "Pending Documents"
          : sections.some((s) => s.status === "Pending Verification")
            ? "Pending Verification"
            : hasPersonal && hasEmployment
              ? "Pending Approval"
              : "Incomplete";

  return { percent, overallStatus, sections };
}

function computeOnboardingCompletion(payload: Record<string, unknown>, step: number): number {
  const checks = [
    Boolean(payload.fullName),
    Boolean(payload.personalEmail || payload.workEmail),
    Boolean(payload.phone),
    Boolean(payload.designation),
    Boolean(payload.department),
    Boolean(payload.joiningDate),
    Boolean(payload.bankName || payload.ifscCode),
    Boolean(payload.emergencyContactName),
    step >= 6
  ];
  const score = checks.filter(Boolean).length;
  return Math.min(100, Math.round((score / checks.length) * 100));
}

/** Removes server-only secrets from onboarding rows before they leave the service. */
export function redactOnboardingRecord<T>(row: T): T {
  if (!row || typeof row !== "object") return row;
  const r = { ...(row as Record<string, unknown>) };
  if (r.draft_payload && typeof r.draft_payload === "object") {
    const d = { ...(r.draft_payload as Record<string, unknown>) };
    delete d.panEncrypted;
    delete d.panNumber;
    delete d.bankAccountNumber;
    r.draft_payload = d;
  }
  return r as T;
}

function addMonthsIso(iso: string, months: number): string | undefined {
  if (!isValidCalendarDate(iso) || !Number.isInteger(months) || months < 0) return undefined;
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}

function validateEducationInput(input: {
  qualification?: string;
  degree?: string;
  institution?: string;
  startYear?: number | null;
  completionYear?: number | null;
  grade?: string | null;
}, partial: boolean) {
  const req = (v: string | undefined, label: string) => {
    if (!partial || v !== undefined) {
      if (!v || !v.trim()) throw new AppError("VALIDATION_ERROR", `${label} is required.`, 400);
      if (v.trim().length > 150) throw new AppError("VALIDATION_ERROR", `${label} is too long (max 150).`, 400);
    }
  };
  req(input.qualification, "Qualification");
  req(input.degree, "Degree or course");
  req(input.institution, "Institution");
  const thisYear = new Date().getUTCFullYear();
  for (const [label, y] of [["Start year", input.startYear], ["Completion year", input.completionYear]] as const) {
    if (y !== undefined && y !== null && (!Number.isInteger(y) || y < 1950 || y > thisYear + 6)) {
      throw new AppError("VALIDATION_ERROR", `${label} must be between 1950 and ${thisYear + 6}.`, 400);
    }
  }
  if (input.startYear && input.completionYear && input.completionYear < input.startYear) {
    throw new AppError("VALIDATION_ERROR", "Completion year cannot be before the start year.", 400);
  }
  if (input.grade && input.grade.trim().length > 20) {
    throw new AppError("VALIDATION_ERROR", "Grade or percentage is too long (max 20).", 400);
  }
}

function validateExperienceInput(input: {
  organizationName?: string;
  designation?: string;
  startDate?: string;
  endDate?: string | null;
  responsibilities?: string | null;
}, partial: boolean) {
  const today = new Date().toISOString().slice(0, 10);
  const req = (v: string | undefined, label: string) => {
    if (!partial || v !== undefined) {
      if (!v || !v.trim()) throw new AppError("VALIDATION_ERROR", `${label} is required.`, 400);
      if (v.trim().length > 150) throw new AppError("VALIDATION_ERROR", `${label} is too long (max 150).`, 400);
    }
  };
  req(input.organizationName, "Company name");
  req(input.designation, "Designation");
  if (!partial || input.startDate !== undefined) {
    if (!input.startDate || !isValidCalendarDate(input.startDate)) throw new AppError("VALIDATION_ERROR", "A valid start date is required.", 400);
    if (input.startDate > today) throw new AppError("VALIDATION_ERROR", "Start date cannot be in the future.", 400);
  }
  if (input.endDate) {
    if (!isValidCalendarDate(input.endDate)) throw new AppError("VALIDATION_ERROR", "End date is not a valid date.", 400);
    if (input.endDate > today) throw new AppError("VALIDATION_ERROR", "End date cannot be in the future.", 400);
    if (input.startDate && input.endDate < input.startDate) throw new AppError("VALIDATION_ERROR", "End date must be after the start date.", 400);
  }
  if (input.responsibilities && input.responsibilities.length > 2000) {
    throw new AppError("VALIDATION_ERROR", "Responsibilities are too long (max 2000).", 400);
  }
}

/**
 * Confirms a file may be attached to this onboarding draft / employee: it must belong to the
 * same owner (prevents identifier substitution) and pass storage integrity verification.
 */
async function assertAttachableFile(ctx: ServiceContext, fileId: string | null | undefined, ownerIds: Array<string | null | undefined>) {
  if (!fileId) return;
  assertValidUuid(fileId, "file");
  const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
  const fRes = await dbClient.from("files").select("id, entity_id, entity_type, status").eq("id", fileId).maybeSingle();
  const file = fRes.data as { id: string; entity_id: string | null; entity_type: string; status: string } | null;
  const owners = ownerIds.filter((x): x is string => Boolean(x));
  if (!file || !file.entity_id || !owners.includes(file.entity_id) || file.entity_type !== "employee_document") {
    throw new AppError("FORBIDDEN", "This file does not belong to the employee record being edited.", 403);
  }
  if (file.status === "deleted" || file.status === "quarantined") {
    throw new AppError("INVALID_STATE", "This file was removed or quarantined. Upload it again.", 409);
  }
  if (file.status !== "verified") {
    await FileService.verifyUpload(ctx, fileId);
  }
}

export class HrOnboardingService {
  static async listWorkLocations(ctx: ServiceContext) {
    requirePermission(ctx.actor, "employee:read_directory");
    const res = await ctx.db
      .from("work_locations")
      .select("id, name, code, city, is_active")
      .eq("is_active", true)
      .order("name", { ascending: true })
      .limit(100);
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load work locations");
  }

  static async listWorkSchedules(ctx: ServiceContext) {
    requirePermission(ctx.actor, "employee:read_directory");
    const res = await ctx.db
      .from("work_schedules")
      .select("id, name, code, shift_start_time, shift_end_time, is_default")
      .order("is_default", { ascending: false })
      .order("name", { ascending: true })
      .limit(100);
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load work schedules");
  }

  static async listDepartments(ctx: ServiceContext) {
    requirePermission(ctx.actor, "employee:read_directory");
    const res = await ctx.db
      .from("departments")
      .select("id, name, code, head_id, description, is_active, created_at")
      .order("name", { ascending: true })
      .limit(200);
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load departments");
  }

  static async createDepartment(
    ctx: ServiceContext,
    input: { name: string; code: string; description?: string | null; headId?: string | null }
  ) {
    requirePermission(ctx.actor, "onboarding:manage");
    const name = input.name.trim();
    const code = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
    if (name.length < 2 || code.length < 2) {
      throw new AppError("VALIDATION_ERROR", "Department name and code (min 2 chars) are required.", 400);
    }
    const res = await ctx.db
      .from("departments")
      .insert({
        name,
        code,
        description: input.description?.trim() || null,
        head_id: input.headId || null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    const created = unwrapSupabaseError(res, "Unable to create department");
    await AuditService.record(ctx, {
      action: "hr.department_created",
      entityType: "department",
      entityId: String(created.id),
      afterData: { name, code }
    });
    return created;
  }

  static async listDesignations(ctx: ServiceContext) {
    requirePermission(ctx.actor, "employee:read_directory");
    const res = await ctx.db
      .from("designations")
      .select("id, name, code, department_id, description, is_active, created_at")
      .eq("is_active", true)
      .order("name", { ascending: true })
      .limit(200);
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load designations");
  }

  static async createDesignation(
    ctx: ServiceContext,
    input: { name: string; code: string; departmentId?: string | null; description?: string | null }
  ) {
    requirePermission(ctx.actor, "onboarding:manage");
    const name = input.name.trim();
    const code = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
    if (name.length < 2 || code.length < 2) {
      throw new AppError("VALIDATION_ERROR", "Designation name and code (min 2 chars) are required.", 400);
    }
    const res = await ctx.db
      .from("designations")
      .insert({
        name,
        code,
        department_id: input.departmentId || null,
        description: input.description?.trim() || null,
        is_active: true,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    const created = unwrapSupabaseError(res, "Unable to create designation");
    await AuditService.record(ctx, {
      action: "hr.designation_created",
      entityType: "designation",
      entityId: String(created.id),
      afterData: { name, code }
    });
    return created;
  }

  static async convertCandidateToOnboarding(
    ctx: ServiceContext,
    candidateId: string,
    input: { targetRole?: AppRole; department?: string; designation?: string; joiningDate?: string } = {}
  ) {
    requirePermission(ctx.actor, "hiring:manage");
    requirePermission(ctx.actor, "onboarding:manage");
    assertValidUuid(candidateId, "candidate");

    const candRes = await ctx.db
      .from("candidates")
      .select("*, opening:job_openings(id, title, department, designation, employment_type, target_role)")
      .eq("id", candidateId)
      .single();
    const candidate = unwrapSupabaseError<Record<string, unknown>>(candRes, "Candidate not found");

    const existingRes = await ctx.db
      .from("employee_onboarding")
      .select("*")
      .eq("candidate_id", candidateId)
      .maybeSingle();
    if (existingRes.data) {
      return existingRes.data;
    }

    const opening = (candidate.opening ?? {}) as Record<string, unknown>;
    const draftPayload = {
      fullName: candidate.full_name,
      personalEmail: candidate.email,
      workEmail: "",
      phone: candidate.phone ?? "",
      designation: input.designation || opening.designation || opening.title || "",
      department: input.department || opening.department || "",
      employmentType: String(opening.employment_type || "permanent"),
      joiningDate: input.joiningDate || candidate.expected_joining_date || "",
      targetRole: input.targetRole || opening.target_role || "sdr",
      educationSummary: candidate.education_summary ?? "",
      currentOrganization: candidate.current_organization ?? "",
      skills: Array.isArray(candidate.skills) ? candidate.skills : []
    };

    const insRes = await ctx.db
      .from("employee_onboarding")
      .insert({
        candidate_id: candidateId,
        full_name: String(candidate.full_name),
        personal_email: String(candidate.email).toLowerCase(),
        phone: candidate.phone ?? null,
        target_role: String(draftPayload.targetRole),
        department: String(draftPayload.department || "") || null,
        designation: String(draftPayload.designation || "") || null,
        employment_type: draftPayload.employmentType,
        joining_date: draftPayload.joiningDate || null,
        status: "information_pending",
        current_step: 1,
        completion_percent: computeOnboardingCompletion(draftPayload, 1),
        draft_payload: draftPayload,
        assigned_hr_id: ctx.actor.userId,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    const created = unwrapSupabaseError<Record<string, unknown>>(insRes, "Unable to initialize onboarding record");

    await ctx.db
      .from("candidates")
      .update({ converted_onboarding_id: created.id, stage: "offer" })
      .eq("id", candidateId);

    await AuditService.record(ctx, {
      action: "hr.candidate_converted_to_onboarding",
      entityType: "employee_onboarding",
      entityId: String(created.id),
      afterData: { candidate_id: candidateId, full_name: candidate.full_name }
    });

    return created;
  }

  /**
   * Saves the single-page onboarding form. Validates every present value (draft mode),
   * checks relationships against live Supabase configuration, enforces official email
   * uniqueness, encrypts PAN server-side and never trusts browser-sent approval state.
   */
  static async saveOnboardingForm(
    ctx: ServiceContext,
    input: { id?: string | null; payload: OnboardingFormPayload; status?: OnboardingWorkflowStatus }
  ) {
    requirePermission(ctx.actor, "onboarding:manage");
    const raw = { ...(input.payload ?? {}) } as OnboardingFormPayload & Record<string, unknown>;
    for (const key of SERVER_CONTROLLED_DRAFT_KEYS) delete raw[key];
    const fullName = (raw.fullName && raw.fullName.trim()) || composeDisplayName(raw);
    raw.fullName = fullName;

    const errors = validateOnboardingPayload(raw, "draft");
    const errorKeys = Object.keys(errors);
    if (errorKeys.length > 0) {
      throw new AppError("VALIDATION_ERROR", `${errors[errorKeys[0]!]} (${errorKeys[0]})`, 400, errors);
    }
    if (input.status && !["draft", "information_pending", "documents_pending", "under_verification", "approval_pending", "ready_for_activation"].includes(input.status)) {
      throw new AppError("INVALID_STATE", "This status cannot be set from the onboarding form.", 400);
    }

    if (input.id) assertValidUuid(input.id, "onboarding");
    const before = input.id
      ? unwrapSupabaseError<Record<string, unknown>>(
          await ctx.db.from("employee_onboarding").select("*").eq("id", input.id).single(),
          "Onboarding record not found"
        )
      : null;
    const beforeDraft = ((before?.draft_payload ?? {}) as Record<string, unknown>);
    if (before?.status === "completed") {
      throw new AppError("INVALID_STATE", "Onboarding is complete. Edit the employee from their profile.", 409);
    }

    // ---- Relationship checks against live configuration (never hardcoded lists)
    const checks: Array<Promise<void>> = [];
    const mustExist = (label: string, field: string, q: PromiseLike<{ data: unknown; error: unknown }>) =>
      checks.push(
        Promise.resolve(q).then((r) => {
          if (r.error || !r.data) throw new AppError("VALIDATION_ERROR", `${label} is not a valid active option.`, 400, { [field]: `${label} is not a valid active option.` });
        })
      );
    if (raw.department) mustExist("Department", "department", ctx.db.from("departments").select("id").eq("name", raw.department).eq("is_active", true).maybeSingle());
    if (raw.designation) mustExist("Designation", "designation", ctx.db.from("designations").select("id").eq("name", raw.designation).eq("is_active", true).maybeSingle());
    if (raw.workLocationBase) mustExist("Work location", "workLocationBase", ctx.db.from("work_locations").select("id").eq("name", raw.workLocationBase).eq("is_active", true).maybeSingle());
    if (raw.workScheduleId) { assertValidUuid(raw.workScheduleId, "work schedule"); mustExist("Work schedule", "workScheduleId", ctx.db.from("work_schedules").select("id").eq("id", raw.workScheduleId).maybeSingle()); }
    if (raw.teamId) { assertValidUuid(raw.teamId, "team"); mustExist("Team", "teamId", ctx.db.from("teams").select("id").eq("id", raw.teamId).maybeSingle()); }
    if (raw.reportingManagerId) {
      assertValidUuid(raw.reportingManagerId, "reporting manager");
      if (before?.employee_id && raw.reportingManagerId === before.employee_id) {
        throw new AppError("VALIDATION_ERROR", "An employee cannot report to themselves.", 400, { reportingManagerId: "An employee cannot report to themselves." });
      }
      mustExist("Reporting manager", "reportingManagerId", ctx.db.from("profiles").select("id").eq("id", raw.reportingManagerId).eq("employment_status", "active").maybeSingle());
    }
    if (raw.targetRole) {
      if (!["admin", "ops_manager", "manager", "hr", "sdr", "bdm", "sales"].includes(raw.targetRole)) {
        throw new AppError("VALIDATION_ERROR", "Select a valid role.", 400, { targetRole: "Select a valid role." });
      }
      if (raw.targetRole === "admin" && ctx.actor.role !== "admin") {
        throw new AppError("FORBIDDEN", "Only an Admin can prepare another Admin account.", 403, { targetRole: "Only an Admin can assign the Admin role." });
      }
    }
    const workEmail = normalizeEmail(raw.workEmail);
    if (workEmail) {
      checks.push(
        (async () => {
          const [p, o] = await Promise.all([
            ctx.db.from("profiles").select("id").ilike("email", workEmail).limit(1),
            ctx.db.from("employee_onboarding").select("id").ilike("work_email", workEmail).neq("status", "cancelled").limit(2)
          ]);
          const clash = (p.data ?? []).length > 0 || (o.data ?? []).some((r: { id: string }) => r.id !== input.id);
          if (clash) throw new AppError("DUPLICATE", "This official email is already used by another employee or onboarding record.", 409, { workEmail: "Official email is already in use." });
        })()
      );
    }
    await Promise.all(checks);

    // ---- Sensitive identifiers: encrypt PAN, keep only the masked value in the draft
    const sanitized: Record<string, unknown> = { ...raw };
    delete sanitized.panNumber;
    if (raw.panNumber && raw.panNumber.trim()) {
      const pan = raw.panNumber.trim().toUpperCase();
      if (!PAN_PATTERN.test(pan)) throw new AppError("VALIDATION_ERROR", "PAN must look like ABCDE1234F.", 400, { panNumber: "Invalid PAN format." });
      sanitized.panEncrypted = encryptSensitiveValue(pan);
      sanitized.panMasked = maskPanNumber(pan);
    } else {
      if (beforeDraft.panEncrypted) sanitized.panEncrypted = beforeDraft.panEncrypted;
      if (beforeDraft.panMasked) sanitized.panMasked = beforeDraft.panMasked;
    }
    if (beforeDraft.photoFileId) sanitized.photoFileId = beforeDraft.photoFileId;
    if (raw.permanentSameAsCurrent) sanitized.permanentAddress = { ...(raw.currentAddress ?? {}) };

    // ---- Compensation approval is server-controlled; any change resets it to draft
    const prevComp = (beforeDraft.compensation ?? null) as OnboardingCompensationDraft | null;
    if (raw.compensation) {
      const nextComp: OnboardingCompensationDraft = {
        effectiveFrom: raw.compensation.effectiveFrom,
        currency: "INR",
        payFrequency: "monthly",
        components: (raw.compensation.components ?? []).map((c) => ({
          code: (c.code || c.name).trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").slice(0, 40),
          name: c.name.trim(),
          type: c.type,
          frequency: c.frequency,
          amount: c.amount.trim()
        }))
      };
      const unchanged =
        prevComp?.status === "approved" &&
        JSON.stringify({ e: prevComp.effectiveFrom, c: prevComp.components }) === JSON.stringify({ e: nextComp.effectiveFrom, c: nextComp.components });
      sanitized.compensation = unchanged
        ? { ...nextComp, status: "approved", approvedBy: prevComp?.approvedBy ?? null, approvedAt: prevComp?.approvedAt ?? null }
        : { ...nextComp, status: "draft", approvedBy: null, approvedAt: null };
    } else if (prevComp) {
      sanitized.compensation = prevComp;
    }

    const probationEnd =
      raw.probationEndDate ||
      (raw.joiningDate && raw.probationMonths ? addMonthsIso(raw.joiningDate, Number(raw.probationMonths)) : undefined);
    if (probationEnd) sanitized.probationEndDate = probationEnd;

    const saved = await HrOnboardingService.saveOnboardingDraft(ctx, {
      id: input.id ?? null,
      fullName,
      workEmail: workEmail,
      personalEmail: raw.personalEmail || null,
      phone: raw.phone || null,
      targetRole: (raw.targetRole as AppRole | undefined) ?? undefined,
      department: raw.department || null,
      designation: raw.designation || null,
      employmentType: raw.employmentType || undefined,
      workLocationBase: raw.workLocationBase || null,
      workScheduleId: raw.workScheduleId || null,
      joiningDate: raw.joiningDate || null,
      status: input.status,
      currentStep: 1,
      draftPayload: sanitized,
      replaceDraftPayload: true
    });
    return saved;
  }

  /** Admin approval of the onboarding salary structure (payroll:approve). */
  static async approveOnboardingCompensation(ctx: ServiceContext, onboardingId: string) {
    requirePermission(ctx.actor, "payroll:approve");
    assertValidUuid(onboardingId, "onboarding");
    const ob = unwrapSupabaseError<Record<string, unknown>>(
      await ctx.db.from("employee_onboarding").select("*").eq("id", onboardingId).single(),
      "Onboarding record not found"
    );
    if (ob.status === "completed") throw new AppError("INVALID_STATE", "Revise salary for completed onboarding from Payroll.", 409);
    const draft = (ob.draft_payload ?? {}) as Record<string, unknown>;
    const comp = draft.compensation as OnboardingCompensationDraft | undefined;
    const errs = validateOnboardingPayload({ firstName: "x", compensation: comp }, "draft");
    const totals = calculateCompensation(comp?.components ?? []);
    if (!comp?.effectiveFrom || Object.keys(errs).some((k) => k.startsWith("compensation")) || totals.monthlyGrossPaise <= 0 || totals.monthlyNetPaise < 0) {
      throw new AppError("VALIDATION_ERROR", "Save a valid salary structure (effective date and at least one earning) before approval.", 400);
    }
    const approved = { ...comp, status: "approved", approvedBy: ctx.actor.userId, approvedAt: new Date().toISOString() };
    const upd = await ctx.db
      .from("employee_onboarding")
      .update({ draft_payload: { ...draft, compensation: approved } })
      .eq("id", onboardingId)
      .select("*")
      .single();
    const updated = redactOnboardingRecord(unwrapSupabaseError(upd, "Unable to approve salary structure"));
    await AuditService.record(ctx, {
      action: "hr.onboarding_compensation_approved",
      entityType: "employee_onboarding",
      entityId: onboardingId,
      afterData: { annual_ctc_paise: totals.annualCtcPaise, monthly_gross_paise: totals.monthlyGrossPaise, effective_from: comp.effectiveFrom }
    });
    return updated;
  }

  /**
   * Server-side final readiness check. Returns every unmet requirement, grouped by section,
   * using live company document policy (hr_document_categories) for required documents.
   */
  static async evaluateCompletion(ctx: ServiceContext, onboardingId: string) {
    requirePermission(ctx.actor, "onboarding:read");
    const details = await HrOnboardingService.getOnboardingDetails(ctx, onboardingId);
    const record = details.record;
    const draft = (record.draft_payload ?? {}) as OnboardingFormPayload & Record<string, unknown>;
    const issues: Array<{ section: string; field?: string; message: string }> = [];

    const fieldErrors = validateOnboardingPayload(draft, "final");
    const sectionOf = (key: string) =>
      key.startsWith("currentAddress") || key.startsWith("permanentAddress")
        ? "address"
        : key.startsWith("emergency")
          ? "emergency"
          : key.startsWith("compensation")
            ? "salary"
            : ["department", "designation", "employmentType", "workLocationBase", "joiningDate", "probationEndDate", "noticePeriodDays", "workArrangement", "targetRole"].includes(key)
              ? "employment"
              : ["panNumber", "aadhaarLast4", "uanNumber", "esicNumber"].includes(key)
                ? "identity"
                : key === "experienceType"
                  ? "experience"
                  : "personal";
    for (const [field, message] of Object.entries(fieldErrors)) issues.push({ section: sectionOf(field), field, message });

    if (!draft.reportingManagerId && draft.targetRole !== "admin") {
      issues.push({ section: "employment", field: "reportingManagerId", message: "Assign a reporting manager." });
    }
    if (details.education.length === 0) issues.push({ section: "education", message: "Add at least one educational qualification." });
    if (draft.experienceType === "experienced" && details.experience.length === 0) {
      issues.push({ section: "experience", message: "Add previous employment, or mark the employee as a fresher." });
    }

    const employmentType = String(record.employment_type || "permanent");
    const catRes = await ctx.db.from("hr_document_categories").select("code, name, is_mandatory, applicable_employment_types");
    const required = ((catRes.data ?? []) as Array<{ code: string; name: string; is_mandatory: boolean; applicable_employment_types: string[] | null }>)
      .filter((c) => c.is_mandatory && (!c.applicable_employment_types || c.applicable_employment_types.includes(employmentType)));
    const docs = details.documents as Array<Record<string, unknown>>;
    const docFor = (codes: string[]) => docs.filter((d) => codes.includes(String(d.category_code ?? d.document_type)));
    const bankProofCodes = ["cancelled_cheque", "bank_proof"];
    let bankProofHandled = false;
    for (const cat of required) {
      const codes = bankProofCodes.includes(cat.code) ? bankProofCodes : [cat.code];
      if (bankProofCodes.includes(cat.code)) {
        if (bankProofHandled) continue;
        bankProofHandled = true;
      }
      const label = bankProofCodes.includes(cat.code) ? "Bank proof or cancelled cheque" : cat.name;
      const matches = docFor(codes);
      if (matches.length === 0) issues.push({ section: "documents", field: cat.code, message: `${label} is required.` });
      else if (!matches.some((d) => d.verification_status === "verified")) {
        issues.push({ section: "documents", field: cat.code, message: `${label} must be verified.` });
      }
    }
    if (docs.some((d) => d.verification_status === "rejected")) {
      issues.push({ section: "documents", message: "Replace the rejected document(s)." });
    }
    if (employmentType !== "internship" && !draft.panMasked) {
      issues.push({ section: "identity", field: "panNumber", message: "PAN number is required." });
    }

    const banks = (details.bankAccounts as unknown as Array<Record<string, unknown>>).filter((b) => b.is_active !== false);
    if (banks.length === 0) issues.push({ section: "banking", message: "Add the salary bank account." });
    else if (!banks.some((b) => b.verification_status === "verified")) issues.push({ section: "banking", message: "Verify the salary bank account." });

    const comp = draft.compensation as OnboardingCompensationDraft | undefined;
    if (!comp || comp.status !== "approved") issues.push({ section: "salary", message: "Salary structure must be approved by an Admin." });

    return { ready: issues.length === 0, issues, details };
  }

  /**
   * Complete Onboarding: enforces every final requirement on the server. Admins (employee:activate)
   * then provision the account; HR moves the record to "ready for activation" for an Admin.
   */
  static async completeOnboarding(
    ctx: ServiceContext,
    onboardingId: string,
    input: { provisionAccount: boolean }
  ) {
    requirePermission(ctx.actor, "onboarding:manage");
    assertValidUuid(onboardingId, "onboarding");
    const evaluation = await HrOnboardingService.evaluateCompletion(ctx, onboardingId);
    if (!evaluation.ready) {
      return { completed: false as const, issues: evaluation.issues };
    }
    const record = evaluation.details.record;
    const draft = (record.draft_payload ?? {}) as OnboardingFormPayload;
    if (input.provisionAccount && canPerform(ctx.actor, "employee:activate")) {
      const activated = await HrOnboardingService.activateEmployeeFromOnboarding(ctx, onboardingId, {
        workEmail: String(record.work_email ?? draft.workEmail ?? ""),
        role: (draft.targetRole || record.target_role || "sdr") as AppRole,
        teamId: draft.teamId || null,
        reportingManagerId: draft.reportingManagerId || null,
        joiningDate: draft.joiningDate || undefined
      });
      return { completed: true as const, activated: true, employeeId: String((activated.profile as { id: string }).id), temporaryPassword: activated.temporaryPassword };
    }
    const upd = await ctx.db
      .from("employee_onboarding")
      .update({ status: "ready_for_activation", completion_percent: 100, approved_by: ctx.actor.userId, approved_at: new Date().toISOString() })
      .eq("id", onboardingId);
    if (upd.error) throw new AppError("UPDATE_FAILED", "Unable to mark onboarding ready for activation.", 500);
    await AuditService.record(ctx, {
      action: "hr.onboarding_ready_for_activation",
      entityType: "employee_onboarding",
      entityId: onboardingId
    });
    return { completed: true as const, activated: false };
  }

  static async listOnboarding(ctx: ServiceContext, filters: { status?: string } = {}) {
    requirePermission(ctx.actor, "onboarding:read");
    let query = ctx.db
      .from("employee_onboarding")
      .select("*, employee:profiles!employee_onboarding_employee_id_fkey(id, employee_code, full_name, employment_status)")
      .order("updated_at", { ascending: false })
      .limit(LIST_LIMIT);
    if (filters.status) {
      query = query.eq("status", filters.status);
    }
    const res = await query;
    const rows = unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load onboarding records");
    return (rows as Array<Record<string, unknown>>).map((r) => redactOnboardingRecord(r));
  }

  static async saveOnboardingDraft(
    ctx: ServiceContext,
    input: {
      id?: string | null;
      fullName: string;
      workEmail?: string | null;
      personalEmail?: string | null;
      phone?: string | null;
      targetRole?: AppRole;
      department?: string | null;
      designation?: string | null;
      employmentType?: string;
      workLocationBase?: string | null;
      workScheduleId?: string | null;
      joiningDate?: string | null;
      status?: OnboardingWorkflowStatus;
      currentStep?: number;
      draftPayload?: Record<string, unknown>;
      notes?: string | null;
      /** When true the stored draft payload is replaced instead of merged (single-page form). */
      replaceDraftPayload?: boolean;
    }
  ) {
    requirePermission(ctx.actor, "onboarding:manage");
    const fullName = input.fullName.trim();
    if (fullName.length < 2) {
      throw new AppError("VALIDATION_ERROR", "Legal full name is required.", 400);
    }
    const step = Math.min(7, Math.max(1, Number(input.currentStep ?? 1)));
    const payload = {
      ...(input.draftPayload ?? {}),
      fullName,
      workEmail: input.workEmail,
      personalEmail: input.personalEmail,
      phone: input.phone,
      designation: input.designation,
      department: input.department,
      joiningDate: input.joiningDate,
      workLocationBase: input.workLocationBase ?? (input.draftPayload?.workLocationBase as string | undefined),
      workScheduleId: input.workScheduleId ?? (input.draftPayload?.workScheduleId as string | undefined)
    };
    const completion = computeOnboardingCompletion(payload, step);

    if (input.id) {
      assertValidUuid(input.id, "onboarding");
      const beforeRes = await ctx.db.from("employee_onboarding").select("*").eq("id", input.id).single();
      const before = unwrapSupabaseError<Record<string, unknown>>(beforeRes, "Onboarding record not found");
      if (before.status === "completed") {
        throw new AppError("INVALID_STATE", "Completed onboarding records cannot be reverted to draft.", 409);
      }
      const nextStatus = input.status ?? (before.status as OnboardingWorkflowStatus);
      if (nextStatus === "completed") {
        throw new AppError("INVALID_STATE", "Use Admin Account Activation to mark onboarding Completed.", 400);
      }

      const [eduRes, expRes, docsRes, bankRes] = await Promise.all([
        ctx.db.from("employee_education").select("id", { count: "exact", head: true }).eq("onboarding_id", input.id),
        ctx.db.from("employee_experience").select("id", { count: "exact", head: true }).eq("onboarding_id", input.id),
        ctx.db.from("employee_documents").select("category_code, document_type, verification_status").eq("onboarding_id", input.id).is("archived_at", null),
        ctx.db.from("employee_bank_accounts").select("verification_status, proof_file_id").eq("onboarding_id", input.id).eq("is_active", true)
      ]);

      const mergedDraft: Record<string, unknown> = input.replaceDraftPayload
        ? { ...payload }
        : { ...(before.draft_payload as Record<string, unknown> | null ?? {}), ...payload };
      // Never keep raw sensitive identifiers in the JSON draft (legacy drafts stored them).
      delete mergedDraft.bankAccountNumber;
      if (typeof mergedDraft.panNumber === "string" && mergedDraft.panNumber.trim()) {
        const pan = mergedDraft.panNumber.trim().toUpperCase();
        if (PAN_PATTERN.test(pan)) {
          mergedDraft.panEncrypted = encryptSensitiveValue(pan);
          mergedDraft.panMasked = maskPanNumber(pan);
        }
      }
      delete mergedDraft.panNumber;
      const dynamicSummary = computeOnboardingProgressSummary({
        record: {
          ...before,
          full_name: fullName,
          work_email: normalizeEmail(input.workEmail),
          personal_email: normalizeEmail(input.personalEmail),
          phone: normalizePhone(input.phone),
          department: input.department ?? before.department,
          designation: input.designation ?? before.designation,
          joining_date: input.joiningDate || before.joining_date,
          status: nextStatus,
          draft_payload: mergedDraft
        },
        educationCount: eduRes.count ?? 0,
        experienceCount: expRes.count ?? 0,
        documents: (docsRes.data ?? []) as Array<Record<string, unknown>>,
        bankAccounts: (bankRes.data ?? []) as Array<Record<string, unknown>>
      });

      const res = await ctx.db
        .from("employee_onboarding")
        .update({
          full_name: fullName,
          work_email: normalizeEmail(input.workEmail),
          personal_email: normalizeEmail(input.personalEmail),
          phone: normalizePhone(input.phone),
          target_role: input.targetRole ?? before.target_role,
          department: input.department ?? before.department,
          designation: input.designation ?? before.designation,
          employment_type: input.employmentType ?? before.employment_type,
          work_location_base: input.workLocationBase !== undefined ? input.workLocationBase : before.work_location_base,
          work_schedule_id: input.workScheduleId !== undefined ? (input.workScheduleId || null) : before.work_schedule_id,
          joining_date: input.joiningDate || before.joining_date,
          status: nextStatus,
          current_step: step,
          completion_percent: dynamicSummary.percent,
          draft_payload: mergedDraft,
          notes: input.notes !== undefined ? input.notes : before.notes
        })
        .eq("id", input.id)
        .select("*")
        .single();
      const updated = redactOnboardingRecord(unwrapSupabaseError(res, "Unable to save onboarding draft"));
      await AuditService.record(ctx, {
        action: "hr.onboarding_draft_saved",
        entityType: "employee_onboarding",
        entityId: input.id,
        afterData: { step, status: nextStatus, completion_percent: dynamicSummary.percent }
      });
      return updated;
    }

    const insertDraft: Record<string, unknown> = { ...payload };
    delete insertDraft.bankAccountNumber;
    if (typeof insertDraft.panNumber === "string" && PAN_PATTERN.test(insertDraft.panNumber.trim().toUpperCase())) {
      const pan = insertDraft.panNumber.trim().toUpperCase();
      insertDraft.panEncrypted = encryptSensitiveValue(pan);
      insertDraft.panMasked = maskPanNumber(pan);
    }
    delete insertDraft.panNumber;
    const res = await ctx.db
      .from("employee_onboarding")
      .insert({
        full_name: fullName,
        work_email: normalizeEmail(input.workEmail),
        personal_email: normalizeEmail(input.personalEmail),
        phone: normalizePhone(input.phone),
        target_role: input.targetRole ?? "sdr",
        department: input.department ?? null,
        designation: input.designation ?? null,
        employment_type: input.employmentType ?? "permanent",
        work_location_base: input.workLocationBase ?? "Hyderabad HQ",
        work_schedule_id: input.workScheduleId || null,
        joining_date: input.joiningDate || null,
        status: input.status && input.status !== "completed" ? input.status : "draft",
        current_step: step,
        completion_percent: completion,
        draft_payload: insertDraft,
        assigned_hr_id: ctx.actor.userId,
        notes: input.notes ?? null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    const created = redactOnboardingRecord(unwrapSupabaseError<Record<string, unknown>>(res, "Unable to create onboarding record"));
    await AuditService.record(ctx, {
      action: "hr.onboarding_created",
      entityType: "employee_onboarding",
      entityId: String(created.id),
      afterData: { full_name: fullName, step }
    });
    return created;
  }

  /**
   * Admin-only onboarding completion: creates Supabase Auth login, links `profiles`,
   * populates `employee_private` safely (masked PAN/Aadhaar last4), creates checklist,
   * and initializes default year leave balances. Never leaves orphaned auth users.
   */
  static async activateEmployeeFromOnboarding(
    ctx: ServiceContext,
    onboardingId: string,
    input: {
      workEmail: string;
      role: AppRole;
      teamId?: string | null;
      reportingManagerId?: string | null;
      joiningDate?: string;
    }
  ) {
    requirePermission(ctx.actor, "employee:activate");
    requirePermission(ctx.actor, "user:create");
    assertValidUuid(onboardingId, "onboarding");

    const obRes = await ctx.db.from("employee_onboarding").select("*").eq("id", onboardingId).single();
    const ob = unwrapSupabaseError<Record<string, unknown>>(obRes, "Onboarding record not found");
    if (ob.status === "completed" || ob.employee_id) {
      throw new AppError("ALREADY_ACTIVATED", "This employee onboarding record has already been activated.", 409);
    }
    const email = normalizeEmail(input.workEmail);
    if (!email) {
      throw new AppError("VALIDATION_ERROR", "A valid work email address is required for account activation.", 400);
    }

    const fullName = String(ob.full_name);
    const joiningDate = input.joiningDate || String(ob.joining_date || new Date().toISOString().slice(0, 10));
    const draft = (ob.draft_payload ?? {}) as Record<string, unknown>;

    const { profile, temporaryPassword, userId } = await UserService.provisionAuthAndProfile(ctx, {
      fullName,
      preferredName: typeof draft.preferredName === "string" ? draft.preferredName.trim() || null : null,
      email,
      phone: (ob.phone as string | null) ?? null,
      designation: (ob.designation as string | null) ?? null,
      department: (ob.department as string | null) ?? null,
      role: input.role,
      teamId: input.teamId ?? null,
      reportingManagerId: input.reportingManagerId ?? null,
      employmentType: String(ob.employment_type || "permanent"),
      workLocationBase: (ob.work_location_base as string | null) ?? "Hyderabad HQ",
      workScheduleId: (ob.work_schedule_id as string | null) ?? null,
      noticePeriodDays: Number(draft.noticePeriodDays ?? 30) || 30,
      joiningDate,
      employmentStatus: "active"
    });
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;

    // Store private KYC/banking metadata cleanly (masked/last4 only; no raw Aadhaar)
    const rawAcc = typeof draft.bankAccountNumber === "string" ? draft.bankAccountNumber.replace(/\D/g, "") : "";
    const rawAadhaar = typeof draft.aadhaarLast4 === "string" ? draft.aadhaarLast4.replace(/\D/g, "").slice(-4) : "";
    const panUpper =
      (typeof draft.panEncrypted === "string" ? decryptSensitiveValue(draft.panEncrypted) : null) ||
      (typeof draft.panNumber === "string" ? draft.panNumber.trim().toUpperCase() || null : null);
    const addr = (a: unknown) => {
      if (typeof a === "string") return a.trim() || null;
      if (!a || typeof a !== "object") return null;
      const o = a as Record<string, unknown>;
      const parts = [o.line1, o.line2, o.city, o.district, o.state, o.postalCode, o.country]
        .map((x) => (typeof x === "string" ? x.trim() : ""))
        .filter(Boolean);
      return parts.length ? parts.join(", ") : null;
    };
    const cur = (draft.currentAddress && typeof draft.currentAddress === "object" ? draft.currentAddress : {}) as Record<string, unknown>;
    const pick = (v: unknown) => (typeof v === "string" ? v.trim() || null : null);
    await dbClient.from("employee_private").upsert(
      {
        employee_id: userId,
        date_of_birth: typeof draft.dateOfBirth === "string" && /^\d{4}-\d{2}-\d{2}$/.test(draft.dateOfBirth) ? draft.dateOfBirth : null,
        personal_email: ob.personal_email ?? null,
        alternate_phone: typeof draft.alternatePhone === "string" ? draft.alternatePhone.trim() || null : null,
        current_address: addr(draft.currentAddress),
        permanent_address: addr(draft.permanentSameAsCurrent ? draft.currentAddress : draft.permanentAddress),
        city: pick(cur.city) ?? pick(draft.city),
        state: pick(cur.state) ?? pick(draft.state),
        postal_code: pick(cur.postalCode) ?? pick(draft.postalCode),
        country: pick(cur.country) ?? "India",
        blood_group: pick(draft.bloodGroup),
        bank_name: typeof draft.bankName === "string" ? draft.bankName.trim() || null : null,
        bank_branch: typeof draft.bankBranch === "string" ? draft.bankBranch.trim() || null : null,
        account_holder_name: typeof draft.accountHolderName === "string" ? draft.accountHolderName.trim() || fullName : fullName,
        bank_account_last4: rawAcc ? rawAcc.slice(-4) : null,
        ifsc_code: typeof draft.ifscCode === "string" ? draft.ifscCode.trim().toUpperCase() || null : null,
        pan_number: panUpper ? maskPanNumber(panUpper) : null,
        pan_encrypted: panUpper ? encryptSensitiveValue(panUpper) : null,
        uan_number: typeof draft.uanNumber === "string" ? draft.uanNumber.trim() || null : null,
        epf_number: typeof draft.epfNumber === "string" ? draft.epfNumber.trim() || null : null,
        esic_number: typeof draft.esicNumber === "string" ? draft.esicNumber.trim() || null : null,
        aadhaar_last4: rawAadhaar || null,
        emergency_contact_name: typeof draft.emergencyContactName === "string" ? draft.emergencyContactName.trim() || null : null,
        emergency_contact_relation: typeof draft.emergencyContactRelation === "string" ? draft.emergencyContactRelation.trim() || null : null,
        emergency_contact_phone: typeof draft.emergencyContactPhone === "string" ? draft.emergencyContactPhone.trim() || null : null,
        created_by: ctx.actor.userId
      },
      { onConflict: "employee_id" }
    );

    // Seed encrypted bank account row if entered in draft payload and not already saved via banking section
    const existingBankRes = await dbClient.from("employee_bank_accounts").select("id").eq("onboarding_id", onboardingId).limit(1);
    if ((!existingBankRes.data || existingBankRes.data.length === 0) && rawAcc.length >= 6 && typeof draft.bankName === "string" && typeof draft.ifscCode === "string" && /^[A-Z]{4}0[A-Z0-9]{6}$/i.test(draft.ifscCode.trim())) {
      await EmployeeBankingService.upsertBankAccount(ctx, {
        employeeId: userId,
        onboardingId,
        accountHolderName: typeof draft.accountHolderName === "string" && draft.accountHolderName.trim() ? draft.accountHolderName.trim() : fullName,
        bankName: draft.bankName.trim(),
        branchName: typeof draft.bankBranch === "string" ? draft.bankBranch.trim() || null : null,
        accountType: "salary",
        accountNumber: rawAcc,
        confirmAccountNumber: rawAcc,
        ifscCode: draft.ifscCode.trim().toUpperCase(),
        isPrimary: true
      }).catch(() => undefined);
    }

    // Seed onboarding checklists + link existing education/experience/certifications/documents/banking/files
    await Promise.all([
      dbClient.from("employee_education").update({ employee_id: userId }).eq("onboarding_id", onboardingId).is("employee_id", null),
      dbClient.from("employee_experience").update({ employee_id: userId }).eq("onboarding_id", onboardingId).is("employee_id", null),
      dbClient.from("employee_certifications").update({ employee_id: userId }).eq("onboarding_id", onboardingId).is("employee_id", null),
      dbClient.from("employee_documents").update({ employee_id: userId }).eq("onboarding_id", onboardingId).is("employee_id", null),
      dbClient.from("employee_bank_accounts").update({ employee_id: userId }).eq("onboarding_id", onboardingId).is("employee_id", null),
      dbClient.from("files").update({ entity_id: userId }).eq("entity_id", onboardingId),
      dbClient.from("joining_checklists").upsert(
        DEFAULT_CHECKLIST_ITEMS.map((item) => ({
          employee_id: userId,
          item_key: item.key,
          label: item.label,
          is_completed: item.key === "account_activated" || item.key === "manager_assigned",
          completed_by: item.key === "account_activated" ? ctx.actor.userId : null,
          completed_at: item.key === "account_activated" ? new Date().toISOString() : null
        })),
        { onConflict: "employee_id,item_key" }
      ),
      dbClient
        .from("employee_onboarding")
        .update({
          employee_id: userId,
          work_email: email,
          status: "completed",
          current_step: 7,
          completion_percent: 100,
          activated_by: ctx.actor.userId,
          activated_at: new Date().toISOString()
        })
        .eq("id", onboardingId)
    ]);

    if (ob.candidate_id) {
      await dbClient
        .from("candidates")
        .update({ stage: "joined", hired_profile_id: userId })
        .eq("id", ob.candidate_id);
    }

    await AuditService.record(ctx, {
      action: "hr.employee_activated_from_onboarding",
      entityType: "profile",
      entityId: userId,
      afterData: { onboarding_id: onboardingId, email, role: input.role, employee_code: (profile as { employee_code?: string }).employee_code }
    });

    // Profile extras captured on the onboarding form: photograph, probation end date.
    const photoDoc = await dbClient
      .from("employee_documents")
      .select("file_id")
      .eq("onboarding_id", onboardingId)
      .eq("category_code", "photograph")
      .is("archived_at", null)
      .not("file_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const profilePatch: Record<string, unknown> = {};
    if (photoDoc.data?.file_id) profilePatch.avatar_file_id = photoDoc.data.file_id;
    if (typeof draft.probationEndDate === "string" && isValidCalendarDate(draft.probationEndDate)) profilePatch.probation_end_date = draft.probationEndDate;
    if (Object.keys(profilePatch).length > 0) {
      await dbClient.from("profiles").update(profilePatch).eq("id", userId);
    }

    // Approved onboarding salary becomes the active payroll compensation (no re-entry in Payroll).
    const comp = draft.compensation as OnboardingCompensationDraft | undefined;
    if (comp?.status === "approved" && comp.effectiveFrom && (comp.components ?? []).length > 0) {
      const totals = calculateCompensation(comp.components ?? []);
      // Payroll sums every breakdown row as a monthly earning, so only monthly earnings go here.
      // Deductions are applied by payroll from enabled statutory rules and per-period adjustments;
      // the full structure (incl. annual items and employer contributions) stays on the onboarding record.
      const breakdown = (comp.components ?? [])
        .filter((c) => c.type === "earning" && c.frequency === "monthly")
        .map((c) => ({ code: c.code, name: c.name, type: "earning", monthlyPaise: rupeesToPaise(c.amount) }));
      await dbClient.from("employee_compensation").update({ is_active: false, effective_to: comp.effectiveFrom }).eq("employee_id", userId).eq("is_active", true);
      const compIns = await dbClient.from("employee_compensation").insert({
        employee_id: userId,
        structure_id: null,
        annual_ctc_paise: totals.annualCtcPaise,
        monthly_gross_paise: totals.monthlyGrossPaise,
        components_breakdown: breakdown,
        effective_from: comp.effectiveFrom,
        is_active: true,
        revision_reason: "Initial compensation approved during onboarding",
        approved_by: comp.approvedBy ?? null,
        approved_at: comp.approvedAt ?? null,
        created_by: ctx.actor.userId
      });
      if (!compIns.error) {
        await dbClient.from("employee_private").update({ salary_ctc_paise: totals.annualCtcPaise }).eq("employee_id", userId);
        await dbClient.from("joining_checklists").update({ is_completed: true, completed_by: ctx.actor.userId, completed_at: new Date().toISOString() }).eq("employee_id", userId).eq("item_key", "salary_approved");
      }
    }

    await LeavePolicyService.ensureAndGetBalances(ctx, userId, new Date().getUTCFullYear()).catch(() => undefined);

    return { profile, temporaryPassword, onboardingId };
  }

  static async listEmployeeLifecycleDetails(ctx: ServiceContext, employeeId: string) {
    assertValidUuid(employeeId, "employee");
    const isSelf = ctx.actor.userId === employeeId;
    if (!isSelf && ctx.actor.role !== "admin" && ctx.actor.role !== "hr") {
      throw new AppError("FORBIDDEN", "Not authorized to view lifecycle records.", 403);
    }

    const [eduRes, expRes, certRes, checklistRes, obRes] = await Promise.all([
      ctx.db.from("employee_education").select("*").eq("employee_id", employeeId).order("completion_year", { ascending: false }),
      ctx.db.from("employee_experience").select("*").eq("employee_id", employeeId).order("start_date", { ascending: false }),
      ctx.db.from("employee_certifications").select("*").eq("employee_id", employeeId).order("created_at", { ascending: false }),
      ctx.db.from("joining_checklists").select("*").eq("employee_id", employeeId).order("created_at", { ascending: true }),
      ctx.db.from("employee_onboarding").select("*").eq("employee_id", employeeId).maybeSingle()
    ]);

    return {
      education: eduRes.data ?? [],
      experience: expRes.data ?? [],
      certifications: certRes.data ?? [],
      checklist: checklistRes.data ?? [],
      onboarding: obRes.data ?? null
    };
  }

  static async getOnboardingDetails(ctx: ServiceContext, onboardingId: string) {
    requirePermission(ctx.actor, "onboarding:read");
    assertValidUuid(onboardingId, "onboarding");
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const obRes = await dbClient
      .from("employee_onboarding")
      .select("*, employee:profiles!employee_onboarding_employee_id_fkey(id, employee_code, full_name, employment_status)")
      .eq("id", onboardingId)
      .single();
    const record = unwrapSupabaseError<Record<string, unknown>>(obRes, "Onboarding record not found");

    const [eduRes, expRes, certRes, docRes, bankAccounts] = await Promise.all([
      dbClient.from("employee_education").select("*").eq("onboarding_id", onboardingId).order("completion_year", { ascending: false }),
      dbClient.from("employee_experience").select("*").eq("onboarding_id", onboardingId).order("start_date", { ascending: false }),
      dbClient.from("employee_certifications").select("*").eq("onboarding_id", onboardingId).order("created_at", { ascending: false }),
      dbClient.from("employee_documents").select("*").eq("onboarding_id", onboardingId).is("archived_at", null).eq("is_current_version", true).order("created_at", { ascending: false }),
      EmployeeBankingService.listBankAccounts(ctx, { onboardingId, includeInactive: true }).catch(() => [])
    ]);

    const education = eduRes.data ?? [];
    const experience = expRes.data ?? [];
    const certifications = certRes.data ?? [];
    const documents = (docRes.data ?? []) as Array<Record<string, unknown>>;
    // Resolve uploader / verifier names for display (ids only are stored on the rows).
    const personIds = Array.from(
      new Set(documents.flatMap((d) => [d.created_by, d.verified_by]).filter((x): x is string => typeof x === "string"))
    );
    if (personIds.length > 0) {
      const people = await dbClient.from("profiles").select("id, full_name").in("id", personIds);
      const nameById = new Map(((people.data ?? []) as Array<{ id: string; full_name: string }>).map((p) => [p.id, p.full_name]));
      for (const d of documents) {
        d.uploaded_by_name = nameById.get(String(d.created_by)) ?? null;
        d.verified_by_name = d.verified_by ? nameById.get(String(d.verified_by)) ?? null : null;
      }
    }
    const progress = computeOnboardingProgressSummary({
      record,
      educationCount: education.length,
      experienceCount: experience.length,
      documents,
      bankAccounts: bankAccounts as unknown as Array<Record<string, unknown>>
    });

    return { record: redactOnboardingRecord(record), education, experience, certifications, documents, bankAccounts, progress };
  }

  static async deleteOnboardingDraft(ctx: ServiceContext, onboardingId: string, reason: string) {
    requirePermission(ctx.actor, "onboarding:manage");
    assertValidUuid(onboardingId, "onboarding");
    if (!reason.trim() || reason.trim().length < 3) {
      throw new AppError("VALIDATION_ERROR", "Deletion reason is required (min 3 characters).", 400);
    }

    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const obRes = await dbClient.from("employee_onboarding").select("*").eq("id", onboardingId).single();
    const ob = unwrapSupabaseError<Record<string, unknown>>(obRes, "Onboarding record not found");
    if (ob.status === "completed" || ob.employee_id) {
      throw new AppError(
        "DELETE_BLOCKED_ACTIVATED",
        "Activated onboarding records linked to an employee profile cannot be deleted here. Use Employee Archive/Delete.",
        409
      );
    }

    const [docFilesRes, draftFilesRes] = await Promise.all([
      dbClient.from("employee_documents").select("file_id").eq("onboarding_id", onboardingId).not("file_id", "is", null),
      dbClient.from("files").select("id").eq("entity_id", onboardingId).neq("status", "deleted")
    ]);

    const fileIds = Array.from(
      new Set([
        ...((docFilesRes.data ?? []) as Array<{ file_id: string | null }>).map((d) => d.file_id).filter((x): x is string => Boolean(x)),
        ...((draftFilesRes.data ?? []) as Array<{ id: string }>).map((f) => f.id)
      ])
    );

    await Promise.all([
      dbClient.from("employee_bank_accounts").delete().eq("onboarding_id", onboardingId),
      dbClient.from("employee_documents").delete().eq("onboarding_id", onboardingId),
      dbClient.from("employee_education").delete().eq("onboarding_id", onboardingId),
      dbClient.from("employee_experience").delete().eq("onboarding_id", onboardingId),
      dbClient.from("employee_certifications").delete().eq("onboarding_id", onboardingId)
    ]);

    const del = await dbClient.from("employee_onboarding").delete().eq("id", onboardingId);
    if (del.error) {
      throw new AppError("DELETE_FAILED", del.error.message || "Unable to delete onboarding draft.", 500);
    }

    for (const fid of fileIds) {
      await FileService.deleteFile(ctx, fid, reason.trim()).catch(() => undefined);
    }

    await AuditService.record(ctx, {
      action: "hr.onboarding_draft_deleted",
      entityType: "employee_onboarding",
      entityId: onboardingId,
      reason: reason.trim(),
      beforeData: { full_name: ob.full_name, status: ob.status }
    });

    return { deletedId: onboardingId };
  }

  static async addEducation(
    ctx: ServiceContext,
    input: {
      employeeId?: string | null;
      onboardingId?: string | null;
      qualification: string;
      degree: string;
      specialization?: string | null;
      institution: string;
      boardUniversity?: string | null;
      startYear?: number | null;
      completionYear?: number | null;
      grade?: string | null;
      certificateFileId?: string | null;
    }
  ) {
    const isSelf = input.employeeId && input.employeeId === ctx.actor.userId;
    if (!isSelf) requirePermission(ctx.actor, "onboarding:manage");
    if (!input.employeeId && !input.onboardingId) {
      throw new AppError("VALIDATION_ERROR", "Employee or onboarding record is required.", 400);
    }
    validateEducationInput(input, false);
    await assertAttachableFile(ctx, input.certificateFileId, [input.onboardingId, input.employeeId]);
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const res = await dbClient
      .from("employee_education")
      .insert({
        employee_id: input.employeeId ?? null,
        onboarding_id: input.onboardingId ?? null,
        qualification: input.qualification.trim(),
        degree: input.degree.trim(),
        specialization: input.specialization?.trim() || null,
        institution: input.institution.trim(),
        board_university: input.boardUniversity?.trim() || null,
        start_year: input.startYear ?? null,
        completion_year: input.completionYear ?? null,
        grade: input.grade?.trim() || null,
        certificate_file_id: input.certificateFileId ?? null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to save education record");
  }

  static async updateEducation(
    ctx: ServiceContext,
    educationId: string,
    input: {
      qualification?: string;
      degree?: string;
      specialization?: string | null;
      institution?: string;
      boardUniversity?: string | null;
      startYear?: number | null;
      completionYear?: number | null;
      grade?: string | null;
      certificateFileId?: string | null;
      verificationStatus?: "pending" | "verified" | "rejected";
    }
  ) {
    assertValidUuid(educationId, "education");
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const beforeRes = await dbClient.from("employee_education").select("*").eq("id", educationId).single();
    const before = unwrapSupabaseError<Record<string, unknown>>(beforeRes, "Education record not found");
    const isSelf = before.employee_id === ctx.actor.userId;
    if (!isSelf) requirePermission(ctx.actor, "onboarding:manage");
    validateEducationInput(input, true);
    const replacingCert = input.certificateFileId !== undefined && input.certificateFileId !== before.certificate_file_id;
    if (replacingCert) {
      await assertAttachableFile(ctx, input.certificateFileId, [before.onboarding_id as string | null, before.employee_id as string | null]);
    }

    const upd = await dbClient
      .from("employee_education")
      .update({
        qualification: input.qualification?.trim() || before.qualification,
        degree: input.degree?.trim() || before.degree,
        specialization: input.specialization !== undefined ? input.specialization?.trim() || null : before.specialization,
        institution: input.institution?.trim() || before.institution,
        board_university: input.boardUniversity !== undefined ? input.boardUniversity?.trim() || null : before.board_university,
        start_year: input.startYear !== undefined ? input.startYear : before.start_year,
        completion_year: input.completionYear !== undefined ? input.completionYear : before.completion_year,
        grade: input.grade !== undefined ? input.grade?.trim() || null : before.grade,
        certificate_file_id: input.certificateFileId !== undefined ? input.certificateFileId : before.certificate_file_id,
        ...(input.verificationStatus && (ctx.actor.role === "admin" || ctx.actor.role === "hr")
          ? { verification_status: input.verificationStatus }
          : replacingCert
            ? { verification_status: "pending" }
            : {})
      })
      .eq("id", educationId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(upd, "Unable to update education record");
    if (replacingCert && typeof before.certificate_file_id === "string" && before.certificate_file_id) {
      await FileService.deleteFile(ctx, before.certificate_file_id, "Education certificate replaced").catch(() => undefined);
    }
    return updated;
  }

  static async deleteEducation(ctx: ServiceContext, educationId: string) {
    assertValidUuid(educationId, "education");
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const beforeRes = await dbClient.from("employee_education").select("*").eq("id", educationId).single();
    const before = unwrapSupabaseError<Record<string, unknown>>(beforeRes, "Education record not found");
    const isSelf = before.employee_id === ctx.actor.userId;
    if (!isSelf) requirePermission(ctx.actor, "onboarding:manage");

    const del = await dbClient.from("employee_education").delete().eq("id", educationId);
    if (del.error) throw new AppError("DELETE_FAILED", del.error.message, 500);
    if (typeof before.certificate_file_id === "string" && before.certificate_file_id) {
      await FileService.deleteFile(ctx, before.certificate_file_id, "Education record removed").catch(() => undefined);
    }
    return { deletedId: educationId };
  }

  static async addExperience(
    ctx: ServiceContext,
    input: {
      employeeId?: string | null;
      onboardingId?: string | null;
      organizationName: string;
      designation: string;
      startDate: string;
      endDate?: string | null;
      responsibilities?: string | null;
      experienceLetterFileId?: string | null;
      relievingLetterFileId?: string | null;
    }
  ) {
    const isSelf = input.employeeId && input.employeeId === ctx.actor.userId;
    if (!isSelf) requirePermission(ctx.actor, "onboarding:manage");
    if (!input.employeeId && !input.onboardingId) {
      throw new AppError("VALIDATION_ERROR", "Employee or onboarding record is required.", 400);
    }
    validateExperienceInput(input, false);
    await assertAttachableFile(ctx, input.experienceLetterFileId, [input.onboardingId, input.employeeId]);
    await assertAttachableFile(ctx, input.relievingLetterFileId, [input.onboardingId, input.employeeId]);
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const res = await dbClient
      .from("employee_experience")
      .insert({
        employee_id: input.employeeId ?? null,
        onboarding_id: input.onboardingId ?? null,
        organization_name: input.organizationName.trim(),
        designation: input.designation.trim(),
        start_date: input.startDate,
        end_date: input.endDate || null,
        responsibilities: input.responsibilities?.trim() || null,
        experience_letter_file_id: input.experienceLetterFileId ?? null,
        relieving_letter_file_id: input.relievingLetterFileId ?? null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to save previous employment");
  }

  static async updateExperience(
    ctx: ServiceContext,
    experienceId: string,
    input: {
      organizationName?: string;
      designation?: string;
      startDate?: string;
      endDate?: string | null;
      responsibilities?: string | null;
      experienceLetterFileId?: string | null;
      relievingLetterFileId?: string | null;
      verificationStatus?: "pending" | "verified" | "rejected";
    }
  ) {
    assertValidUuid(experienceId, "experience");
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const beforeRes = await dbClient.from("employee_experience").select("*").eq("id", experienceId).single();
    const before = unwrapSupabaseError<Record<string, unknown>>(beforeRes, "Experience record not found");
    const isSelf = before.employee_id === ctx.actor.userId;
    if (!isSelf) requirePermission(ctx.actor, "onboarding:manage");
    validateExperienceInput(
      {
        ...input,
        startDate: input.startDate ?? String(before.start_date),
        endDate: input.endDate !== undefined ? input.endDate : (before.end_date as string | null)
      },
      true
    );
    const owners = [before.onboarding_id as string | null, before.employee_id as string | null];
    const replacedFiles: string[] = [];
    const fileChanges: Record<string, unknown> = {};
    for (const [key, column] of [
      ["experienceLetterFileId", "experience_letter_file_id"],
      ["relievingLetterFileId", "relieving_letter_file_id"]
    ] as const) {
      const next = input[key];
      if (next !== undefined && next !== before[column]) {
        await assertAttachableFile(ctx, next, owners);
        fileChanges[column] = next;
        if (typeof before[column] === "string" && before[column]) replacedFiles.push(String(before[column]));
      }
    }

    const upd = await dbClient
      .from("employee_experience")
      .update({
        organization_name: input.organizationName?.trim() || before.organization_name,
        designation: input.designation?.trim() || before.designation,
        start_date: input.startDate || before.start_date,
        end_date: input.endDate !== undefined ? input.endDate || null : before.end_date,
        responsibilities: input.responsibilities !== undefined ? input.responsibilities?.trim() || null : before.responsibilities,
        ...fileChanges,
        ...(input.verificationStatus && (ctx.actor.role === "admin" || ctx.actor.role === "hr")
          ? { verification_status: input.verificationStatus }
          : Object.keys(fileChanges).length > 0
            ? { verification_status: "pending" }
            : {})
      })
      .eq("id", experienceId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(upd, "Unable to update experience record");
    for (const fid of replacedFiles) {
      await FileService.deleteFile(ctx, fid, "Experience document replaced").catch(() => undefined);
    }
    return updated;
  }

  static async deleteExperience(ctx: ServiceContext, experienceId: string) {
    assertValidUuid(experienceId, "experience");
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const beforeRes = await dbClient.from("employee_experience").select("*").eq("id", experienceId).single();
    const before = unwrapSupabaseError<Record<string, unknown>>(beforeRes, "Experience record not found");
    const isSelf = before.employee_id === ctx.actor.userId;
    if (!isSelf) requirePermission(ctx.actor, "onboarding:manage");

    const del = await dbClient.from("employee_experience").delete().eq("id", experienceId);
    if (del.error) throw new AppError("DELETE_FAILED", del.error.message, 500);
    for (const fid of [before.experience_letter_file_id, before.relieving_letter_file_id]) {
      if (typeof fid === "string" && fid) {
        await FileService.deleteFile(ctx, fid, "Experience record removed").catch(() => undefined);
      }
    }
    return { deletedId: experienceId };
  }

  static async addCertification(
    ctx: ServiceContext,
    input: {
      employeeId?: string | null;
      onboardingId?: string | null;
      kind: "skill" | "certification" | "language" | "training";
      name: string;
      issuer?: string | null;
      credentialId?: string | null;
      proficiency?: string | null;
      expiryDate?: string | null;
    }
  ) {
    const isSelf = input.employeeId && input.employeeId === ctx.actor.userId;
    if (!isSelf) requirePermission(ctx.actor, "onboarding:manage");
    const res = await ctx.db
      .from("employee_certifications")
      .insert({
        employee_id: input.employeeId ?? null,
        onboarding_id: input.onboardingId ?? null,
        kind: input.kind,
        name: input.name.trim(),
        issuer: input.issuer?.trim() || null,
        credential_id: input.credentialId?.trim() || null,
        proficiency: input.proficiency?.trim() || null,
        expiry_date: input.expiryDate || null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to save skill or certification");
  }

  static async toggleChecklistItem(ctx: ServiceContext, itemId: string, isCompleted: boolean) {
    requirePermission(ctx.actor, "onboarding:manage");
    assertValidUuid(itemId, "checklist item");
    const res = await ctx.db
      .from("joining_checklists")
      .update({
        is_completed: isCompleted,
        completed_by: isCompleted ? ctx.actor.userId : null,
        completed_at: isCompleted ? new Date().toISOString() : null
      })
      .eq("id", itemId)
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to update checklist item");
  }

  static async submitProfileRequest(
    ctx: ServiceContext,
    input: {
      requestType: "personal_details" | "contact" | "emergency_contact" | "bank_update" | "other";
      requestedChanges: Record<string, unknown>;
      reason: string;
    }
  ) {
    const res = await ctx.db
      .from("employee_profile_requests")
      .insert({
        employee_id: ctx.actor.userId,
        request_type: input.requestType,
        requested_changes: input.requestedChanges,
        reason: input.reason.trim(),
        status: "pending"
      })
      .select("*")
      .single();
    const created = unwrapSupabaseError<Record<string, unknown>>(res, "Unable to submit profile update request");

    await NotificationService.dispatch(ctx, {
      recipientId: ctx.actor.userId,
      category: "hr",
      eventType: "profile_update_requested",
      title: "Profile Update Request Submitted",
      message: "Your personal information update request has been queued for HR review.",
      entityType: "employee_profile_request",
      entityId: String(created.id),
      actionPath: "/my-hr"
    });
    return created;
  }

  static async listProfileRequests(ctx: ServiceContext, onlySelf = false) {
    let query = ctx.db
      .from("employee_profile_requests")
      .select("*, employee:profiles!employee_profile_requests_employee_id_fkey(id, employee_code, full_name)")
      .order("created_at", { ascending: false })
      .limit(200);
    if (onlySelf || (ctx.actor.role !== "admin" && ctx.actor.role !== "hr")) {
      query = query.eq("employee_id", ctx.actor.userId);
    }
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load profile update requests");
  }

  static async reviewProfileRequest(
    ctx: ServiceContext,
    requestId: string,
    decision: "approved" | "rejected",
    reviewNotes?: string | null
  ) {
    requirePermission(ctx.actor, "employee:manage_hr");
    assertValidUuid(requestId, "profile request");
    const reqRes = await ctx.db.from("employee_profile_requests").select("*").eq("id", requestId).single();
    const req = unwrapSupabaseError<Record<string, unknown>>(reqRes, "Profile request not found");
    if (req.status !== "pending") {
      throw new AppError("INVALID_STATE", "Only pending requests can be reviewed.", 409);
    }

    const upd = await ctx.db
      .from("employee_profile_requests")
      .update({
        status: decision,
        reviewed_by: ctx.actor.userId,
        reviewed_at: new Date().toISOString(),
        review_notes: reviewNotes?.trim() || null
      })
      .eq("id", requestId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(upd, "Unable to review profile request");

    if (decision === "approved") {
      const changes = (req.requested_changes ?? {}) as Record<string, unknown>;
      const empId = String(req.employee_id);
      if (typeof changes.phone === "string" && changes.phone.trim()) {
        await ctx.db.from("profiles").update({ phone: normalizePhone(changes.phone) }).eq("id", empId);
      }
      const privPatch: Record<string, unknown> = { employee_id: empId };
      if (typeof changes.personalEmail === "string") privPatch.personal_email = normalizeEmail(changes.personalEmail);
      if (typeof changes.currentAddress === "string") privPatch.current_address = changes.currentAddress.trim();
      if (typeof changes.emergencyContactName === "string") privPatch.emergency_contact_name = changes.emergencyContactName.trim();
      if (typeof changes.emergencyContactRelation === "string") privPatch.emergency_contact_relation = changes.emergencyContactRelation.trim();
      if (typeof changes.emergencyContactPhone === "string") privPatch.emergency_contact_phone = normalizePhone(changes.emergencyContactPhone);
      if (Object.keys(privPatch).length > 1) {
        await ctx.db.from("employee_private").upsert(privPatch, { onConflict: "employee_id" });
      }
    }

    await NotificationService.dispatch(ctx, {
      recipientId: String(req.employee_id),
      category: "hr",
      eventType: `profile_request_${decision}`,
      title: `Profile Update ${decision === "approved" ? "Approved" : "Rejected"}`,
      message: `HR ${decision} your profile update request.`,
      entityType: "employee_profile_request",
      entityId: requestId,
      actionPath: "/my-hr"
    });
    return updated;
  }
}
