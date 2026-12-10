import { requirePermission } from "@ba/authorization";
import {
  createLocalDevAuthAccount,
  createServiceRoleSupabaseClient,
  deleteLocalDevAuthAccount,
  isSupabaseConfigured
} from "@ba/integrations";
import type { AppRole } from "@ba/types";
import { AppError, generateTemporaryPassword, normalizeEmail, normalizePhone } from "@ba/utils";
import { AuditService } from "./audit.service";
import { assertValidUuid, LIST_LIMIT, type ServiceContext, unwrapSupabaseError } from "./base";
import { LeavePolicyService } from "./leave-policy.service";
import { NotificationService } from "./notification.service";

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
    step >= 8
  ];
  const score = checks.filter(Boolean).length;
  return Math.min(100, Math.round((score / checks.length) * 100));
}

export class HrOnboardingService {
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
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load onboarding records");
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
      joiningDate?: string | null;
      status?: OnboardingWorkflowStatus;
      currentStep?: number;
      draftPayload?: Record<string, unknown>;
      notes?: string | null;
    }
  ) {
    requirePermission(ctx.actor, "onboarding:manage");
    const fullName = input.fullName.trim();
    if (fullName.length < 2) {
      throw new AppError("VALIDATION_ERROR", "Legal full name is required.", 400);
    }
    const step = Math.min(9, Math.max(1, Number(input.currentStep ?? 1)));
    const payload = { ...(input.draftPayload ?? {}), fullName, workEmail: input.workEmail, personalEmail: input.personalEmail, phone: input.phone, designation: input.designation, department: input.department, joiningDate: input.joiningDate };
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
          joining_date: input.joiningDate || before.joining_date,
          status: nextStatus,
          current_step: step,
          completion_percent: completion,
          draft_payload: { ...(before.draft_payload as Record<string, unknown> | null ?? {}), ...payload },
          notes: input.notes !== undefined ? input.notes : before.notes
        })
        .eq("id", input.id)
        .select("*")
        .single();
      const updated = unwrapSupabaseError(res, "Unable to save onboarding draft");
      await AuditService.record(ctx, {
        action: "hr.onboarding_draft_saved",
        entityType: "employee_onboarding",
        entityId: input.id,
        afterData: { step, status: nextStatus, completion_percent: completion }
      });
      return updated;
    }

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
        joining_date: input.joiningDate || null,
        status: input.status && input.status !== "completed" ? input.status : "draft",
        current_step: step,
        completion_percent: completion,
        draft_payload: payload,
        assigned_hr_id: ctx.actor.userId,
        notes: input.notes ?? null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    const created = unwrapSupabaseError<Record<string, unknown>>(res, "Unable to create onboarding record");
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

    const dupRes = await ctx.db.from("profiles").select("id").eq("email", email).maybeSingle();
    if (dupRes.data) {
      throw new AppError("DUPLICATE_EMAIL", "An employee profile with this work email already exists.", 409);
    }

    const temporaryPassword = generateTemporaryPassword(14);
    const fullName = String(ob.full_name);
    const joiningDate = input.joiningDate || String(ob.joining_date || new Date().toISOString().slice(0, 10));
    const draft = (ob.draft_payload ?? {}) as Record<string, unknown>;

    let userId = "";
    const adminDb = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : null;

    if (!adminDb) {
      if (process.env.NODE_ENV === "production") {
        throw new AppError("AUTH_PROVISIONING_UNAVAILABLE", "Supabase Auth Admin client unavailable.", 503);
      }
      const createdLocal = await createLocalDevAuthAccount({ email, password: temporaryPassword });
      userId = createdLocal.userId;
    } else {
      const { data: authData, error: authError } = await adminDb.auth.admin.createUser({
        email,
        password: temporaryPassword,
        email_confirm: true,
        user_metadata: { full_name: fullName, role: input.role, must_change_password: true }
      });
      if (authError || !authData.user) {
        throw new AppError("AUTH_CREATE_FAILED", authError?.message || "Failed to provision Supabase Auth login.", 500);
      }
      userId = authData.user.id;
    }

    let matchedDepartmentId: string | null = null;
    if (typeof ob.department === "string" && ob.department.trim()) {
      const deptRes = await ctx.db
        .from("departments")
        .select("id")
        .ilike("name", ob.department.trim())
        .maybeSingle<{ id: string }>();
      matchedDepartmentId = deptRes.data?.id ?? null;
    }

    const dbClient = adminDb ?? ctx.db;
    const { data: profile, error: profErr } = await dbClient
      .from("profiles")
      .insert({
        id: userId,
        full_name: fullName,
        preferred_name: typeof draft.preferredName === "string" ? draft.preferredName.trim() || null : null,
        email,
        phone: (ob.phone as string | null) ?? null,
        designation: (ob.designation as string | null) ?? null,
        department: (ob.department as string | null) ?? null,
        department_id: matchedDepartmentId,
        role: input.role,
        team_id: input.teamId ?? null,
        reporting_manager_id: input.reportingManagerId ?? null,
        employment_type: String(ob.employment_type || "permanent"),
        employment_status: "active",
        account_status: "password_setup_required",
        joining_date: joiningDate,
        notice_period_days: Number(draft.noticePeriodDays ?? 30) || 30,
        must_change_password: true,
        invited_by: ctx.actor.userId,
        activated_at: new Date().toISOString(),
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();

    if (profErr || !profile) {
      if (adminDb) await adminDb.auth.admin.deleteUser(userId).catch(() => undefined);
      else deleteLocalDevAuthAccount(userId);
      throw new AppError("PROFILE_CREATE_FAILED", profErr?.message || "Failed to create employee profile.", 500);
    }

    // Store private KYC/banking metadata cleanly (masked/last4 only; no raw Aadhaar)
    const rawAcc = typeof draft.bankAccountNumber === "string" ? draft.bankAccountNumber.replace(/\D/g, "") : "";
    const rawAadhaar = typeof draft.aadhaarLast4 === "string" ? draft.aadhaarLast4.replace(/\D/g, "").slice(-4) : "";
    await dbClient.from("employee_private").upsert(
      {
        employee_id: userId,
        date_of_birth: typeof draft.dateOfBirth === "string" && /^\d{4}-\d{2}-\d{2}$/.test(draft.dateOfBirth) ? draft.dateOfBirth : null,
        personal_email: ob.personal_email ?? null,
        alternate_phone: typeof draft.alternatePhone === "string" ? draft.alternatePhone.trim() || null : null,
        current_address: typeof draft.currentAddress === "string" ? draft.currentAddress.trim() || null : null,
        permanent_address: typeof draft.permanentAddress === "string" ? draft.permanentAddress.trim() || null : null,
        city: typeof draft.city === "string" ? draft.city.trim() || null : null,
        state: typeof draft.state === "string" ? draft.state.trim() || null : null,
        postal_code: typeof draft.postalCode === "string" ? draft.postalCode.trim() || null : null,
        bank_name: typeof draft.bankName === "string" ? draft.bankName.trim() || null : null,
        bank_branch: typeof draft.bankBranch === "string" ? draft.bankBranch.trim() || null : null,
        account_holder_name: typeof draft.accountHolderName === "string" ? draft.accountHolderName.trim() || fullName : fullName,
        bank_account_last4: rawAcc ? rawAcc.slice(-4) : null,
        ifsc_code: typeof draft.ifscCode === "string" ? draft.ifscCode.trim().toUpperCase() || null : null,
        pan_number: typeof draft.panNumber === "string" ? draft.panNumber.trim().toUpperCase() || null : null,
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

    // Seed onboarding checklists + link existing education/experience/certifications/documents
    await Promise.all([
      dbClient.from("employee_education").update({ employee_id: userId }).eq("onboarding_id", onboardingId).is("employee_id", null),
      dbClient.from("employee_experience").update({ employee_id: userId }).eq("onboarding_id", onboardingId).is("employee_id", null),
      dbClient.from("employee_certifications").update({ employee_id: userId }).eq("onboarding_id", onboardingId).is("employee_id", null),
      dbClient.from("employee_documents").update({ employee_id: userId }).eq("onboarding_id", onboardingId).is("employee_id", null),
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
          current_step: 9,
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
    }
  ) {
    const isSelf = input.employeeId && input.employeeId === ctx.actor.userId;
    if (!isSelf) requirePermission(ctx.actor, "onboarding:manage");
    if (!input.employeeId && !input.onboardingId) {
      throw new AppError("VALIDATION_ERROR", "Employee or onboarding record is required.", 400);
    }
    const res = await ctx.db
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
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to save education record");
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
    }
  ) {
    const isSelf = input.employeeId && input.employeeId === ctx.actor.userId;
    if (!isSelf) requirePermission(ctx.actor, "onboarding:manage");
    const res = await ctx.db
      .from("employee_experience")
      .insert({
        employee_id: input.employeeId ?? null,
        onboarding_id: input.onboardingId ?? null,
        organization_name: input.organizationName.trim(),
        designation: input.designation.trim(),
        start_date: input.startDate,
        end_date: input.endDate || null,
        responsibilities: input.responsibilities?.trim() || null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to save previous employment");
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
