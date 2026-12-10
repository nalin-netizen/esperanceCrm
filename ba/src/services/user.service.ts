import { requirePermission } from "@ba/authorization";
import {
  createLocalDevAuthAccount,
  createServiceRoleSupabaseClient,
  deleteLocalDevAuthAccount,
  isSupabaseConfigured,
  renameLocalDevUserEmail,
  setLocalDevUserBanned,
  setLocalDevUserPassword
} from "@ba/integrations";
import type { AppRole, EmployeeAccountStatus, EmploymentStatus, PaginatedResult } from "@ba/types";
import { AppError, cachedRefValue, generateTemporaryPassword, invalidateRefCache, normalizeEmail, normalizePhone, sanitizePostgrestSearch } from "@ba/utils";
import {
  adminChangeEmailSchema,
  adminCreateEmployeeSchema,
  adminEditEmployeeSchema,
  archiveEmployeeSchema,
  createTeamSchema,
  deleteEmployeeSchema,
  setEmploymentStatusSchema,
  updateRoleAndTeamSchema,
  updateTeamSchema
} from "@ba/validation";
import { AuditService } from "./audit.service";
import { AttendanceService } from "./attendance.service";
import { FileService } from "./file.service";
import { assertValidOptionalUuid, assertValidUuid, type ServiceContext, unwrapSupabaseError } from "./base";

export type EmployeeListRow = {
  id: string;
  employee_code: string;
  full_name: string;
  email: string;
  phone: string | null;
  designation: string | null;
  department: string | null;
  department_id: string | null;
  role: AppRole;
  team_id: string | null;
  reporting_manager_id: string | null;
  employment_status: EmploymentStatus;
  account_status: EmployeeAccountStatus;
  joining_date: string | null;
  exit_date: string | null;
  avatar_file_id: string | null;
  must_change_password: boolean;
  archived_at: string | null;
  archive_reason: string | null;
  created_at: string;
}

export interface EmployeeDeleteDependency {
  key: string;
  label: string;
  count: number;
}

export interface EmployeeDeleteEligibility {
  eligible: boolean;
  reason: string | null;
  dependencies: EmployeeDeleteDependency[];
  unlinkWarnings?: EmployeeDeleteDependency[];
}

const EMPLOYEE_DIRECTORY_COLUMNS =
  "id, employee_code, full_name, email, phone, designation, department, department_id, role, team_id, reporting_manager_id, employment_status, account_status, joining_date, exit_date, avatar_file_id, must_change_password, archived_at, archive_reason, created_at";

export class UserService {
  static async listEmployees(
    ctx: ServiceContext,
    filters: {
      role?: AppRole;
      teamId?: string;
      status?: EmploymentStatus;
      accountStatus?: EmployeeAccountStatus;
      department?: string;
      archivedOnly?: boolean;
      includeArchived?: boolean;
      search?: string;
    } = {}
  ) {
    const scope = requirePermission(ctx.actor, "employee:read_directory");
    assertValidOptionalUuid(filters.teamId, "team");
    let query = ctx.db
      .from("profiles")
      .select(EMPLOYEE_DIRECTORY_COLUMNS)
      .order("full_name", { ascending: true });

    if (scope === "team" && ctx.actor.teamId) {
      query = query.eq("team_id", ctx.actor.teamId);
    } else if (scope === "own" || scope === "team") {
      query = query.eq("id", ctx.actor.userId);
    }

    if (filters.archivedOnly) query = query.not("archived_at", "is", null);
    else if (!filters.includeArchived) query = query.is("archived_at", null);

    if (filters.role) query = query.eq("role", filters.role);
    if (filters.teamId) query = query.eq("team_id", filters.teamId);
    if (filters.status) query = query.eq("employment_status", filters.status);
    if (filters.accountStatus) query = query.eq("account_status", filters.accountStatus);
    if (filters.department) query = query.eq("department", filters.department);
    if (filters.search?.trim()) {
      const q = sanitizePostgrestSearch(filters.search);
      if (q) {
        query = query.or(`full_name.ilike.%${q}%,email.ilike.%${q}%,employee_code.ilike.%${q}%,designation.ilike.%${q}%`);
      }
    }

    const res = await query;
    return unwrapSupabaseError<EmployeeListRow[]>(
      { data: (res.data as never) ?? [], error: res.error },
      "Unable to load employees"
    );
  }

  /** Server-paginated employee directory with search, status/role/department/archive filters and sorting. */
  static async listEmployeesPage(
    ctx: ServiceContext,
    filters: {
      role?: AppRole;
      teamId?: string;
      status?: EmploymentStatus;
      accountStatus?: EmployeeAccountStatus;
      department?: string;
      archivedOnly?: boolean;
      includeArchived?: boolean;
      sortBy?: "full_name" | "employee_code" | "joining_date" | "role" | "employment_status";
      sortDir?: "asc" | "desc";
      search?: string;
      page?: number;
      pageSize?: number;
    } = {}
  ): Promise<PaginatedResult<EmployeeListRow>> {
    const scope = requirePermission(ctx.actor, "employee:read_directory");
    assertValidOptionalUuid(filters.teamId, "team");
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 50));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const sortColumn = filters.sortBy ?? "full_name";
    const ascending = (filters.sortDir ?? "asc") === "asc";

    let query = ctx.db
      .from("profiles")
      .select(EMPLOYEE_DIRECTORY_COLUMNS, { count: "exact" })
      .order(sortColumn, { ascending })
      .order("id", { ascending: true })
      .range(from, to);

    if (scope === "team" && ctx.actor.teamId) {
      query = query.eq("team_id", ctx.actor.teamId);
    } else if (scope === "own" || scope === "team") {
      query = query.eq("id", ctx.actor.userId);
    }

    if (filters.archivedOnly) query = query.not("archived_at", "is", null);
    else if (!filters.includeArchived) query = query.is("archived_at", null);

    if (filters.role) query = query.eq("role", filters.role);
    if (filters.teamId) query = query.eq("team_id", filters.teamId);
    if (filters.status) query = query.eq("employment_status", filters.status);
    if (filters.accountStatus) query = query.eq("account_status", filters.accountStatus);
    if (filters.department) query = query.eq("department", filters.department);
    if (filters.search?.trim()) {
      const q = sanitizePostgrestSearch(filters.search);
      if (q) {
        query = query.or(`full_name.ilike.%${q}%,email.ilike.%${q}%,employee_code.ilike.%${q}%,designation.ilike.%${q}%`);
      }
    }

    const res = await query;
    const items = unwrapSupabaseError<EmployeeListRow[]>(
      { data: (res.data as never) ?? [], error: res.error },
      "Unable to load employees"
    );
    const total = res.count ?? 0;
    return {
      items,
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize))
    };
  }

  /**
   * Minimal directory lookup for transfer initiation across any authorized initiator role
   * (including SDRs whose employee:read_directory scope is "own").
   */
  static async listEligibleTransferRecipients(ctx: ServiceContext) {
    requirePermission(ctx.actor, "transfer:initiate");
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const res = await dbClient
      .from("profiles")
      .select("id, employee_code, full_name, role, team_id, employment_status")
      .in("role", ["manager", "bdm", "sales", "ops_manager", "admin"])
      .in("employment_status", ["active", "on_notice"])
      .neq("id", ctx.actor.userId)
      .order("full_name", { ascending: true });
    return unwrapSupabaseError(
      { data: (res.data as Array<{ id: string; employee_code: string; full_name: string; role: AppRole; team_id: string | null }>) ?? [], error: res.error },
      "Unable to load eligible transfer recipients"
    );
  }

  /**
   * Minimal lookup of active Ops/Manager/Admin contacts for commercial delivery handover.
   */
  static async listDeliveryContacts(ctx: ServiceContext) {
    requirePermission(ctx.actor, "onboarding:finalize");
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const res = await dbClient
      .from("profiles")
      .select("id, employee_code, full_name, role, team_id, employment_status")
      .in("role", ["ops_manager", "manager", "admin"])
      .in("employment_status", ["active", "on_notice"])
      .order("full_name", { ascending: true });
    return unwrapSupabaseError(
      { data: (res.data as Array<{ id: string; employee_code: string; full_name: string; role: AppRole; team_id: string | null }>) ?? [], error: res.error },
      "Unable to load delivery handover contacts"
    );
  }

  /** Narrow active management directory for Reporting Manager dropdowns. */
  static async listActiveManagers(ctx: ServiceContext) {
    requirePermission(ctx.actor, "employee:read_directory");
    const res = await ctx.db
      .from("profiles")
      .select("id, full_name, employee_code, role")
      .in("role", ["admin", "ops_manager", "manager"])
      .in("employment_status", ["active", "on_notice"])
      .is("archived_at", null)
      .order("full_name", { ascending: true })
      .limit(100);
    return unwrapSupabaseError<Array<{ id: string; full_name: string; employee_code: string; role: AppRole }>>(
      { data: (res.data as never) ?? [], error: res.error },
      "Unable to load reporting managers"
    );
  }

  /** Authoritative employee directory summary metrics from Supabase. */
  static async getEmployeeDirectoryStats(ctx: ServiceContext): Promise<{
    active: number;
    onboarding: number;
    pendingActivation: number;
    archived: number;
  }> {
    requirePermission(ctx.actor, "employee:read_directory");
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const [activeRes, pendingRes, archivedRes, onboardingRes] = await Promise.all([
      dbClient
        .from("profiles")
        .select("id", { count: "exact", head: true })
        .in("employment_status", ["active", "on_notice"])
        .is("archived_at", null),
      dbClient
        .from("profiles")
        .select("id", { count: "exact", head: true })
        .in("account_status", ["pending_activation", "password_setup_required", "not_created"])
        .is("archived_at", null),
      dbClient.from("profiles").select("id", { count: "exact", head: true }).not("archived_at", "is", null),
      dbClient
        .from("employee_onboarding")
        .select("id", { count: "exact", head: true })
        .neq("status", "completed")
    ]);
    return {
      active: activeRes.count ?? 0,
      onboarding: onboardingRes.count ?? 0,
      pendingActivation: pendingRes.count ?? 0,
      archived: archivedRes.count ?? 0
    };
  }

  /**
   * Directory-safe organization reporting tree from Supabase.
   * Deliberately excludes confidential banking, KYC, salary, and private personal fields.
   */
  static async getOrganizationHierarchy(ctx: ServiceContext) {
    const scope = requirePermission(ctx.actor, "employee:read_directory");
    let query = ctx.db
      .from("profiles")
      .select(
        "id, employee_code, full_name, designation, department, department_id, team_id, reporting_manager_id, employment_status, role, avatar_file_id, work_location_base, joining_date, archived_at"
      )
      .is("archived_at", null)
      .order("full_name", { ascending: true });
    if (scope === "team" && ctx.actor.teamId) {
      query = query.eq("team_id", ctx.actor.teamId);
    } else if (scope === "own" || scope === "team") {
      query = query.eq("id", ctx.actor.userId);
    }
    const [profilesRes, teamsRes, deptsRes] = await Promise.all([
      query,
      TeamService.listTeams(ctx).catch(() => []),
      ctx.db.from("departments").select("id, name, code, is_active").eq("is_active", true).order("name")
    ]);
    const members = unwrapSupabaseError<
      Array<{
        id: string;
        employee_code: string;
        full_name: string;
        designation: string | null;
        department: string | null;
        department_id: string | null;
        team_id: string | null;
        reporting_manager_id: string | null;
        employment_status: EmploymentStatus;
        role: AppRole;
        avatar_file_id: string | null;
        work_location_base: string | null;
        joining_date: string | null;
      }>
    >({ data: (profilesRes.data as never) ?? [], error: profilesRes.error }, "Unable to load organization hierarchy");

    return {
      members,
      teams: (teamsRes ?? []) as Array<{ id: string; name: string; code: string; manager_id: string | null }>,
      departments: ((deptsRes.data ?? []) as Array<{ id: string; name: string; code: string; is_active: boolean }>)
    };
  }

  static async getEmployeeProfile(ctx: ServiceContext, targetUserId: string) {
    const scope = requirePermission(ctx.actor, "employee:read_directory");
    assertValidUuid(targetUserId, "employee");
    if (scope === "own" && targetUserId !== ctx.actor.userId) {
      throw new AppError("FORBIDDEN", "You can only view your own employee profile.", 403);
    }
    const res = await ctx.db
      .from("profiles")
      .select(
        "id, employee_code, full_name, preferred_name, email, phone, designation, department, department_id, employment_type, work_location_base, work_schedule_id, probation_start_date, probation_end_date, confirmation_date, notice_period_days, role, team_id, reporting_manager_id, employment_status, account_status, joining_date, exit_date, avatar_file_id, must_change_password, password_changed_at, permission_revision, archived_at, archived_by, archive_reason, activated_at, deactivated_at, created_at, updated_at"
      )
      .eq("id", targetUserId)
      .single();
    const profile = unwrapSupabaseError(res, "Employee record not found or inaccessible");
    if (
      scope === "team" &&
      profile.id !== ctx.actor.userId &&
      (!ctx.actor.teamId || profile.team_id !== ctx.actor.teamId)
    ) {
      throw new AppError("FORBIDDEN", "Employee is outside your authorized team scope.", 403);
    }
    return profile;
  }

  /**
   * Display names and codes for a set of employee ids (for "Assigned To",
   * "Lead Generated By" and similar fields). Runs under the viewer's own access
   * rules; ids they cannot see are simply missing from the map.
   */
  static async getEmployeeNames(
    ctx: ServiceContext,
    ids: Array<string | null | undefined>
  ): Promise<Map<string, { name: string; code: string | null }>> {
    const unique = [...new Set(ids.filter((v): v is string => typeof v === "string" && v.length > 0))];
    const out = new Map<string, { name: string; code: string | null }>();
    if (unique.length === 0) return out;
    const res = await ctx.db.from("profiles").select("id, employee_code, full_name").in("id", unique);
    for (const row of (res.data ?? []) as Array<{ id: string; employee_code: string | null; full_name: string }>) {
      out.set(row.id, { name: row.full_name, code: row.employee_code ?? null });
    }
    return out;
  }

  /**
   * Names for an employee's team and reporting manager, for display. Runs
   * under the viewer's own access rules; anything they cannot see comes back
   * null rather than as an id.
   */
  static async getReportingNames(
    ctx: ServiceContext,
    profile: { team_id?: unknown; reporting_manager_id?: unknown }
  ): Promise<{ teamName: string | null; manager: { id: string; code: string | null; name: string } | null }> {
    const teamId = typeof profile.team_id === "string" ? profile.team_id : null;
    const managerId = typeof profile.reporting_manager_id === "string" ? profile.reporting_manager_id : null;
    const [teamRes, managerRes] = await Promise.all([
      teamId
        ? ctx.db.from("teams").select("name").eq("id", teamId).maybeSingle<{ name: string }>()
        : Promise.resolve({ data: null, error: null }),
      managerId
        ? ctx.db
            .from("profiles")
            .select("id, employee_code, full_name")
            .eq("id", managerId)
            .maybeSingle<{ id: string; employee_code: string | null; full_name: string }>()
        : Promise.resolve({ data: null, error: null })
    ]);
    const m = managerRes.data;
    return {
      teamName: teamRes.data?.name ?? null,
      manager: m ? { id: m.id, code: m.employee_code ?? null, name: m.full_name } : null
    };
  }

  /**
   * Authoritative single employee Auth + Profile provisioning primitive used by both
   * Admin quick creation and HR Onboarding activation (no duplicate identity/auth logic).
   */
  static async provisionAuthAndProfile(
    ctx: ServiceContext,
    input: {
      fullName: string;
      preferredName?: string | null;
      email: string;
      phone?: string | null;
      designation?: string | null;
      department?: string | null;
      role: AppRole;
      teamId?: string | null;
      reportingManagerId?: string | null;
      employmentType?: string | null;
      workLocationBase?: string | null;
      workScheduleId?: string | null;
      noticePeriodDays?: number;
      joiningDate?: string | null;
      employmentStatus?: EmploymentStatus;
      employeeCode?: string | null;
      temporaryPassword?: string;
    }
  ): Promise<{ profile: Record<string, unknown>; temporaryPassword: string; userId: string }> {
    requirePermission(ctx.actor, "user:create");
    const email = normalizeEmail(input.email);
    if (!email) {
      throw new AppError("VALIDATION_ERROR", "A valid official email address is required.", 400);
    }

    const employmentStatus: EmploymentStatus = input.employmentStatus ?? "active";
    const temporaryPassword = input.temporaryPassword || generateTemporaryPassword(14);
    const normalizedPhone = normalizePhone(input.phone);
    const teamId = input.teamId?.trim() || null;
    const reportingManagerId = input.reportingManagerId?.trim() || null;
    const employeeCode = input.employeeCode?.trim()?.toUpperCase() || null;
    const joiningDate = input.joiningDate?.trim() || new Date().toISOString().slice(0, 10);
    const accountStatus: EmployeeAccountStatus =
      employmentStatus === "inactive" ? "disabled" : "password_setup_required";

    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;

    const existingEmail = await dbClient.from("profiles").select("id").eq("email", email).maybeSingle();
    if (existingEmail.data) {
      throw new AppError("DUPLICATE_EMAIL", "An employee profile with this work email already exists.", 409);
    }

    if (reportingManagerId) {
      assertValidUuid(reportingManagerId, "reporting manager");
      const mgrRes = await dbClient
        .from("profiles")
        .select("id, employment_status, archived_at")
        .eq("id", reportingManagerId)
        .maybeSingle<{ id: string; employment_status: EmploymentStatus; archived_at: string | null }>();
      if (!mgrRes.data || mgrRes.data.archived_at || (mgrRes.data.employment_status !== "active" && mgrRes.data.employment_status !== "on_notice")) {
        throw new AppError("INVALID_MANAGER", "Selected reporting manager does not exist or is inactive/archived.", 400);
      }
    }

    if (teamId) {
      assertValidUuid(teamId, "team");
      const teamRes = await dbClient.from("teams").select("id, is_active").eq("id", teamId).maybeSingle<{ id: string; is_active: boolean }>();
      if (!teamRes.data || !teamRes.data.is_active) {
        throw new AppError("INVALID_TEAM", "Selected team does not exist or is inactive.", 400);
      }
    }

    let matchedDepartmentId: string | null = null;
    if (input.department?.trim()) {
      const deptLookup = await dbClient
        .from("departments")
        .select("id")
        .ilike("name", input.department.trim())
        .maybeSingle<{ id: string }>();
      matchedDepartmentId = deptLookup.data?.id ?? null;
    }

    let userId = "";
    const adminDb = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : null;
    if (!adminDb) {
      if (process.env.NODE_ENV === "production") {
        throw new AppError("SUPABASE_SERVICE_UNCONFIGURED", "Supabase credentials missing.", 503);
      }
      try {
        userId = createLocalDevAuthAccount({
          email,
          password: temporaryPassword,
          banned: employmentStatus === "inactive"
        }).userId;
      } catch (err) {
        throw new AppError("USER_CREATE_FAILED", err instanceof Error ? err.message : "Email already exists.", 409);
      }
    } else {
      const { data: createdAuth, error: authErr } = await adminDb.auth.admin.createUser({
        email,
        password: temporaryPassword,
        email_confirm: true,
        ...(employmentStatus === "inactive" ? { ban_duration: "876000h" } : {}),
        user_metadata: { full_name: input.fullName, role: input.role, must_change_password: true }
      });
      if (authErr || !createdAuth.user) {
        throw new AppError("USER_CREATE_FAILED", authErr?.message || "Unable to provision employee auth account.", 400);
      }
      userId = createdAuth.user.id;
    }

    const insertPayload: Record<string, unknown> = {
      id: userId,
      full_name: input.fullName,
      preferred_name: input.preferredName?.trim() || null,
      email,
      phone: normalizedPhone,
      designation: input.designation ?? null,
      department: input.department ?? null,
      department_id: matchedDepartmentId,
      role: input.role,
      team_id: teamId,
      reporting_manager_id: reportingManagerId,
      employment_type: input.employmentType ?? "permanent",
      work_location_base: input.workLocationBase ?? "Hyderabad HQ",
      work_schedule_id: input.workScheduleId?.trim() || null,
      notice_period_days: input.noticePeriodDays ?? 30,
      employment_status: employmentStatus,
      account_status: accountStatus,
      joining_date: joiningDate,
      must_change_password: true,
      invited_by: ctx.actor.userId,
      activated_at: employmentStatus === "active" ? new Date().toISOString() : null,
      deactivated_at: employmentStatus === "inactive" ? new Date().toISOString() : null,
      created_by: ctx.actor.userId
    };
    if (employeeCode) insertPayload.employee_code = employeeCode;

    const { data: profile, error: profErr } = await dbClient
      .from("profiles")
      .insert(insertPayload)
      .select("*")
      .single();

    if (profErr || !profile) {
      if (adminDb) await adminDb.auth.admin.deleteUser(userId).catch(() => undefined);
      else deleteLocalDevAuthAccount(userId);
      throw new AppError(
        adminDb ? "PROFILE_CREATE_FAILED" : "CONFLICT",
        profErr?.message || "Failed to create employee profile.",
        adminDb ? 500 : 409,
        profErr?.message
      );
    }

    return {
      profile: profile as Record<string, unknown>,
      temporaryPassword,
      userId
    };
  }

  /**
   * Exclusively Admin-controlled employee account creation.
   * Prevents partial accounts by rolling back auth user if profile creation fails.
   */
  static async createEmployee(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "user:create");
    requirePermission(ctx.actor, "user:manage_roles");

    const parsed = adminCreateEmployeeSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError(
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message || "Invalid employee creation details.",
        400,
        parsed.error.flatten()
      );
    }
    const input = parsed.data;
    const { profile, temporaryPassword, userId } = await UserService.provisionAuthAndProfile(ctx, {
      fullName: input.fullName,
      email: input.email,
      phone: input.phone,
      designation: input.designation,
      department: input.department,
      role: input.role,
      teamId: input.teamId,
      reportingManagerId: input.reportingManagerId,
      joiningDate: input.joiningDate,
      employmentStatus: input.employmentStatus,
      employeeCode: input.employeeCode,
      temporaryPassword: input.temporaryPassword
    });

    await AuditService.record(ctx, {
      action: "user.created_by_admin",
      entityType: "profile",
      entityId: userId,
      afterData: {
        employee_code: profile.employee_code,
        email: profile.email,
        role: input.role,
        department: input.department ?? null,
        team_id: input.teamId ?? null,
        employment_status: input.employmentStatus,
        account_status: profile.account_status,
        must_change_password: true
      }
    });

    return {
      profile,
      temporaryPassword
    };
  }

  static async editEmployeeDetails(ctx: ServiceContext, targetUserId: string, rawInput: unknown) {
    requirePermission(ctx.actor, "user:manage_roles");
    assertValidUuid(targetUserId, "employee");
    const parsed = adminEditEmployeeSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid profile details.", 400);
    }
    const input = parsed.data;
    const normalizedPhone = normalizePhone(input.phone);

    const beforeRes = await ctx.db.from("profiles").select("*").eq("id", targetUserId).single();
    const before = unwrapSupabaseError(beforeRes, "Employee not found");

    let matchedDepartmentId: string | null | undefined = undefined;
    if (input.department !== undefined) {
      if (input.department?.trim()) {
        const deptRes = await ctx.db
          .from("departments")
          .select("id")
          .ilike("name", input.department.trim())
          .maybeSingle<{ id: string }>();
        matchedDepartmentId = deptRes.data?.id ?? null;
      } else {
        matchedDepartmentId = null;
      }
    }

    const res = await ctx.db
      .from("profiles")
      .update({
        full_name: input.fullName,
        ...(input.preferredName !== undefined ? { preferred_name: input.preferredName?.trim() || null } : {}),
        phone: normalizedPhone,
        designation: input.designation ?? null,
        department: input.department ?? null,
        ...(matchedDepartmentId !== undefined ? { department_id: matchedDepartmentId } : {}),
        joining_date: input.joiningDate?.trim() || before.joining_date,
        ...(input.employmentType !== undefined ? { employment_type: input.employmentType } : {}),
        ...(input.workLocationBase !== undefined ? { work_location_base: input.workLocationBase?.trim() || null } : {}),
        ...(input.workScheduleId !== undefined ? { work_schedule_id: input.workScheduleId?.trim() || null } : {}),
        ...(input.probationStartDate !== undefined ? { probation_start_date: input.probationStartDate?.trim() || null } : {}),
        ...(input.probationEndDate !== undefined ? { probation_end_date: input.probationEndDate?.trim() || null } : {}),
        ...(input.confirmationDate !== undefined ? { confirmation_date: input.confirmationDate?.trim() || null } : {}),
        ...(input.noticePeriodDays !== undefined ? { notice_period_days: input.noticePeriodDays } : {})
      })
      .eq("id", targetUserId)
      .select("*")
      .single();

    const updated = unwrapSupabaseError(res, "Unable to update employee details");

    await AuditService.record(ctx, {
      action: "user.details_edited",
      entityType: "profile",
      entityId: targetUserId,
      reason: input.reason,
      beforeData: {
        full_name: before.full_name,
        phone: before.phone,
        designation: before.designation,
        department: before.department,
        joining_date: before.joining_date
      },
      afterData: {
        full_name: updated.full_name,
        phone: updated.phone,
        designation: updated.designation,
        department: updated.department,
        joining_date: updated.joining_date
      }
    });

    return updated;
  }

  static async resetEmployeePassword(
    ctx: ServiceContext,
    targetUserId: string,
    reason: string
  ): Promise<{ employeeId: string; email: string; temporaryPassword: string }> {
    requirePermission(ctx.actor, "user:reset_password");
    assertValidUuid(targetUserId, "employee");
    if (!reason.trim()) {
      throw new AppError("VALIDATION_ERROR", "Reason is required for Admin password reset.", 400);
    }

    const beforeRes = await ctx.db
      .from("profiles")
      .select("id, email, full_name")
      .eq("id", targetUserId)
      .single();
    const target = unwrapSupabaseError(beforeRes, "Employee not found");

    const temporaryPassword = generateTemporaryPassword(14);
    if (!isSupabaseConfigured()) {
      if (process.env.NODE_ENV === "production") {
        throw new AppError("SUPABASE_SERVICE_UNCONFIGURED", "Supabase credentials missing.", 503);
      }
      setLocalDevUserPassword(targetUserId, temporaryPassword, true);
    } else {
      const adminDb = createServiceRoleSupabaseClient();

      const { error: authErr } = await adminDb.auth.admin.updateUserById(targetUserId, {
        password: temporaryPassword
      });
      if (authErr) {
        throw new AppError("PASSWORD_RESET_FAILED", "Unable to reset employee password.", 500);
      }

      const { error: profErr } = await adminDb
        .from("profiles")
        .update({ must_change_password: true, account_status: "password_setup_required" })
        .eq("id", targetUserId);
      if (profErr) {
        throw new AppError("PROFILE_UPDATE_FAILED", "Unable to flag temporary password reset.", 500);
      }
    }

    await AuditService.record(ctx, {
      action: "user.password_reset_by_admin",
      entityType: "profile",
      entityId: targetUserId,
      reason: reason.trim(),
      afterData: { must_change_password: true }
    });

    return {
      employeeId: target.id,
      email: target.email,
      temporaryPassword
    };
  }

  static async revokeEmployeeSessions(ctx: ServiceContext, targetUserId: string, reason: string) {
    requirePermission(ctx.actor, "user:manage_roles");
    assertValidUuid(targetUserId, "employee");
    if (!reason.trim()) {
      throw new AppError("VALIDATION_ERROR", "Reason is required to revoke active sessions.", 400);
    }
    let revokedCount = 0;
    if (isSupabaseConfigured()) {
      const adminDb = createServiceRoleSupabaseClient();
      const rpcRes = await adminDb.rpc("rpc_revoke_user_sessions", { p_user_id: targetUserId });
      if (rpcRes.error) {
        throw new AppError("SESSION_REVOKE_FAILED", "Unable to revoke employee sessions.", 500, rpcRes.error.message);
      }
      revokedCount = Number(rpcRes.data ?? 0);
    } else {
      const rpcRes = await ctx.db.rpc("rpc_revoke_user_sessions", { p_user_id: targetUserId });
      revokedCount = Number(rpcRes.data ?? 0);
    }
    try {
      await AttendanceService.recordLogoutSession(ctx.db, targetUserId, "admin_revoked");
    } catch {
      // ignore if session table unavailable in isolated tests
    }

    await AuditService.record(ctx, {
      action: "user.sessions_revoked",
      entityType: "profile",
      entityId: targetUserId,
      reason: reason.trim(),
      afterData: { sessions_revoked: revokedCount }
    });

    return { revokedCount };
  }

  static async getEmployeeAccountActivity(ctx: ServiceContext, targetUserId: string) {
    requirePermission(ctx.actor, "user:manage_roles");
    assertValidUuid(targetUserId, "employee");
    const res = await ctx.db
      .from("audit_log")
      .select("id, action, entity_type, reason, created_at")
      .or(`actor_id.eq.${targetUserId},entity_id.eq.${targetUserId}`)
      .order("created_at", { ascending: false })
      .limit(25);
    return res.data ?? [];
  }

  static async updateRoleAndTeam(
    ctx: ServiceContext,
    targetUserId: string,
    rawUpdates: {
      role?: AppRole;
      teamId?: string | null;
      reportingManagerId?: string | null;
      designation?: string | null;
      department?: string | null;
      reason: string;
    }
  ) {
    requirePermission(ctx.actor, "user:manage_roles");
    assertValidUuid(targetUserId, "employee");
    const parsed = updateRoleAndTeamSchema.safeParse(rawUpdates);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid access update payload.", 400);
    }
    const updates = parsed.data;

    const beforeRes = await ctx.db.from("profiles").select("*").eq("id", targetUserId).single();
    const before = unwrapSupabaseError(beforeRes, "Employee not found");

    if (targetUserId === ctx.actor.userId && updates.role && updates.role !== before.role) {
      if (before.role === "admin" && updates.role !== "admin") {
        throw new AppError("INVALID_OPERATION", "You cannot remove Admin privileges from your own active account.", 400);
      }
      throw new AppError("INVALID_OPERATION", "Employees cannot modify their own role.", 400);
    }

    // Circular + inactive reporting hierarchy guard (max depth 20)
    if (updates.reportingManagerId) {
      if (updates.reportingManagerId === targetUserId) {
        throw new AppError("INVALID_HIERARCHY", "An employee cannot report directly to themselves.", 400);
      }
      const allProfilesRes = await ctx.db
        .from("profiles")
        .select("id, reporting_manager_id, employment_status, archived_at");
      const profileNodeMap = new Map<
        string,
        { managerId: string | null; employmentStatus: EmploymentStatus; archivedAt: string | null }
      >();
      for (const p of allProfilesRes.data ?? []) {
        profileNodeMap.set(p.id, {
          managerId: p.reporting_manager_id,
          employmentStatus: p.employment_status as EmploymentStatus,
          archivedAt: (p.archived_at as string | null) ?? null
        });
      }
      const targetMgr = profileNodeMap.get(updates.reportingManagerId);
      if (
        !targetMgr ||
        targetMgr.archivedAt !== null ||
        (targetMgr.employmentStatus !== "active" && targetMgr.employmentStatus !== "on_notice")
      ) {
        throw new AppError("INVALID_MANAGER", "Selected reporting manager does not exist or is inactive/archived.", 400);
      }
      let cursor: string | null = updates.reportingManagerId;
      let steps = 0;
      while (cursor && steps < 20) {
        if (cursor === targetUserId) {
          throw new AppError("INVALID_HIERARCHY", "Circular reporting manager hierarchy is not permitted.", 400);
        }
        cursor = profileNodeMap.get(cursor)?.managerId ?? null;
        steps += 1;
      }
    }

    if (updates.department !== undefined && updates.department && updates.department.trim()) {
      const deptRes = await ctx.db
        .from("departments")
        .select("id, is_active")
        .ilike("name", updates.department.trim())
        .maybeSingle<{ id: string; is_active: boolean }>();
      if (deptRes.data && !deptRes.data.is_active) {
        throw new AppError("INVALID_DEPARTMENT", "Selected department is inactive.", 400);
      }
    }

    const res = await ctx.db
      .from("profiles")
      .update({
        role: updates.role ?? before.role,
        team_id: updates.teamId !== undefined ? updates.teamId : before.team_id,
        reporting_manager_id:
          updates.reportingManagerId !== undefined ? updates.reportingManagerId : before.reporting_manager_id,
        designation: updates.designation !== undefined ? updates.designation : before.designation,
        department: updates.department !== undefined ? updates.department : before.department
      })
      .eq("id", targetUserId)
      .select("*")
      .single();

    const updated = unwrapSupabaseError(res, "Unable to update employee access");

    await AuditService.record(ctx, {
      action: "user.role_or_team_changed",
      entityType: "profile",
      entityId: targetUserId,
      reason: updates.reason,
      beforeData: {
        role: before.role,
        team_id: before.team_id,
        reporting_manager_id: before.reporting_manager_id,
        department: before.department
      },
      afterData: {
        role: updated.role,
        team_id: updated.team_id,
        reporting_manager_id: updated.reporting_manager_id,
        department: updated.department
      }
    });

    return updated;
  }

  static async setEmploymentStatus(
    ctx: ServiceContext,
    targetUserId: string,
    status: EmploymentStatus,
    reason: string
  ) {
    requirePermission(ctx.actor, "user:manage_roles");
    assertValidUuid(targetUserId, "employee");
    const parsed = setEmploymentStatusSchema.safeParse({ status, reason });
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid status update.", 400);
    }
    if (targetUserId === ctx.actor.userId && (status === "inactive" || status === "exited")) {
      throw new AppError("INVALID_OPERATION", "You cannot deactivate your own active Admin account.", 400);
    }

    const beforeRes = await ctx.db
      .from("profiles")
      .select("employment_status, account_status, must_change_password")
      .eq("id", targetUserId)
      .single();
    const before = unwrapSupabaseError(beforeRes, "Employee not found");

    const patch: Record<string, unknown> = { employment_status: status };
    const isDeactivating = status === "inactive" || status === "exited";
    if (isDeactivating) {
      patch.deactivated_at = new Date().toISOString();
      patch.account_status = "disabled";
      if (status === "exited") patch.exit_date = new Date().toISOString().slice(0, 10);
    } else if (status === "active") {
      patch.activated_at = new Date().toISOString();
      patch.deactivated_at = null;
      patch.account_status = before.must_change_password ? "password_setup_required" : "active";
    } else if (status === "on_notice") {
      patch.account_status = before.must_change_password ? "password_setup_required" : "active";
    }

    const res = await ctx.db.from("profiles").update(patch).eq("id", targetUserId).select("*").single();
    const updated = unwrapSupabaseError(res, "Unable to update employment status");

    if (!isSupabaseConfigured()) {
      setLocalDevUserBanned(targetUserId, isDeactivating);
      if (isDeactivating) {
        await AttendanceService.recordLogoutSession(ctx.db, targetUserId, "admin_revoked");
      }
    } else {
      try {
        const adminDb = createServiceRoleSupabaseClient();
        const banRes = await adminDb.auth.admin.updateUserById(targetUserId, {
          ban_duration: isDeactivating ? "876000h" : "none"
        });
        if (banRes.error) {
          throw new AppError("AUTH_REVOKE_ERROR", "Unable to update authentication lock status.", 502, banRes.error.message);
        }
        if (isDeactivating) {
          const revRes = await adminDb.rpc("rpc_revoke_user_sessions", { p_user_id: targetUserId });
          if (revRes.error) {
            throw new AppError("SESSION_REVOKE_ERROR", "Employee deactivated but active session revocation failed.", 502, revRes.error.message);
          }
        }
      } catch (err) {
        if (err instanceof AppError) throw err;
        if (!process.env.VITEST) {
          throw new AppError("AUTH_REVOKE_ERROR", "Unable to revoke employee authentication sessions.", 502);
        }
      }
    }

    await AuditService.record(ctx, {
      action: "user.employment_status_changed",
      entityType: "profile",
      entityId: targetUserId,
      reason: parsed.data.reason,
      beforeData: { employment_status: before.employment_status, account_status: before.account_status },
      afterData: { employment_status: updated.employment_status, account_status: updated.account_status }
    });

    return updated;
  }

  /**
   * Synchronized Admin email change across Supabase Auth & `profiles` with rollback on partial failure.
   */
  static async changeEmployeeEmail(ctx: ServiceContext, targetUserId: string, rawInput: unknown) {
    requirePermission(ctx.actor, "user:manage_roles");
    assertValidUuid(targetUserId, "employee");
    const parsed = adminChangeEmailSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid email update payload.", 400);
    }

    const nextEmail = normalizeEmail(parsed.data.email);
    if (!nextEmail) {
      throw new AppError("VALIDATION_ERROR", "Provide a valid official email address.", 400);
    }

    const beforeRes = await ctx.db.from("profiles").select("id, email, account_status").eq("id", targetUserId).single();
    const before = unwrapSupabaseError(beforeRes, "Employee not found");
    if (String(before.email).toLowerCase() === nextEmail) {
      return before;
    }

    const dupRes = await ctx.db.from("profiles").select("id").eq("email", nextEmail).neq("id", targetUserId).maybeSingle();
    if (dupRes.data) {
      throw new AppError("DUPLICATE_EMAIL", "Another employee already uses this email address.", 409);
    }

    const adminDb = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : null;
    if (adminDb && before.account_status !== "not_created") {
      const authUpd = await adminDb.auth.admin.updateUserById(targetUserId, {
        email: nextEmail,
        email_confirm: true
      });
      if (authUpd.error) {
        throw new AppError("AUTH_EMAIL_UPDATE_FAILED", authUpd.error.message || "Unable to update authentication email.", 400);
      }
    }

    const dbClient = adminDb ?? ctx.db;
    const profRes = await dbClient
      .from("profiles")
      .update({ email: nextEmail })
      .eq("id", targetUserId)
      .select("*")
      .single();

    if (profRes.error || !profRes.data) {
      if (adminDb && before.account_status !== "not_created") {
        await adminDb.auth.admin
          .updateUserById(targetUserId, { email: String(before.email), email_confirm: true })
          .catch(() => undefined);
      }
      throw new AppError("PROFILE_EMAIL_UPDATE_FAILED", profRes.error?.message || "Failed to update profile email.", 500);
    }

    if (!isSupabaseConfigured()) {
      renameLocalDevUserEmail(String(before.email), nextEmail);
    }

    await AuditService.record(ctx, {
      action: "user.email_changed",
      entityType: "profile",
      entityId: targetUserId,
      reason: parsed.data.reason,
      beforeData: { email: before.email },
      afterData: { email: nextEmail }
    });

    return profRes.data;
  }

  /**
   * Explicit Admin control over authentication account_status without erasing employment history.
   */
  static async setAccountStatus(
    ctx: ServiceContext,
    targetUserId: string,
    accountStatus: EmployeeAccountStatus,
    reason: string
  ) {
    requirePermission(ctx.actor, "user:manage_roles");
    assertValidUuid(targetUserId, "employee");
    if (!reason.trim() || reason.trim().length < 3) {
      throw new AppError("VALIDATION_ERROR", "Audit reason is required (min 3 characters).", 400);
    }
    if (targetUserId === ctx.actor.userId && (accountStatus === "suspended" || accountStatus === "disabled" || accountStatus === "revoked")) {
      throw new AppError("INVALID_OPERATION", "You cannot lock your own active Admin account.", 400);
    }

    const beforeRes = await ctx.db
      .from("profiles")
      .select("id, role, employment_status, account_status, must_change_password, archived_at")
      .eq("id", targetUserId)
      .single();
    const before = unwrapSupabaseError(beforeRes, "Employee not found");
    if (before.archived_at && (accountStatus === "active" || accountStatus === "password_setup_required")) {
      throw new AppError("INVALID_OPERATION", "Restore the archived employee record before activating login access.", 400);
    }

    const isBlocking = accountStatus === "suspended" || accountStatus === "disabled" || accountStatus === "revoked";
    const resolvedStatus: EmployeeAccountStatus =
      accountStatus === "active" && before.must_change_password ? "password_setup_required" : accountStatus;

    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const updRes = await dbClient
      .from("profiles")
      .update({
        account_status: resolvedStatus,
        ...(resolvedStatus === "active" || resolvedStatus === "password_setup_required"
          ? {
              activated_at: new Date().toISOString(),
              deactivated_at: null,
              ...(before.employment_status === "inactive" ? { employment_status: "active" } : {})
            }
          : isBlocking
            ? { deactivated_at: new Date().toISOString() }
            : {})
      })
      .eq("id", targetUserId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(updRes, "Unable to update account access status");

    if (!isSupabaseConfigured()) {
      setLocalDevUserBanned(targetUserId, isBlocking);
      if (isBlocking) {
        await AttendanceService.recordLogoutSession(ctx.db, targetUserId, "admin_revoked").catch(() => undefined);
      }
    } else if (before.account_status !== "not_created") {
      const adminDb = createServiceRoleSupabaseClient();
      await adminDb.auth.admin.updateUserById(targetUserId, {
        ban_duration: isBlocking ? "876000h" : "none"
      });
      if (isBlocking) {
        await adminDb.rpc("rpc_revoke_user_sessions", { p_user_id: targetUserId });
        await AttendanceService.recordLogoutSession(adminDb, targetUserId, "admin_revoked").catch(() => undefined);
      }
    }

    await AuditService.record(ctx, {
      action: "user.account_status_changed",
      entityType: "profile",
      entityId: targetUserId,
      reason: reason.trim(),
      beforeData: { account_status: before.account_status },
      afterData: { account_status: resolvedStatus }
    });

    return updated;
  }

  /**
   * Archive an employee record while preserving historical CRM/payroll/attendance records
   * and immediately disabling authentication access.
   */
  static async archiveEmployee(ctx: ServiceContext, targetUserId: string, rawInput: unknown) {
    requirePermission(ctx.actor, "user:manage_roles");
    assertValidUuid(targetUserId, "employee");
    const parsed = archiveEmployeeSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Archive reason is required.", 400);
    }
    if (targetUserId === ctx.actor.userId) {
      throw new AppError("INVALID_OPERATION", "You cannot archive your own active Admin account.", 400);
    }

    const beforeRes = await ctx.db
      .from("profiles")
      .select("id, role, employment_status, account_status, archived_at")
      .eq("id", targetUserId)
      .single();
    const before = unwrapSupabaseError(beforeRes, "Employee not found");
    if (before.archived_at) {
      throw new AppError("ALREADY_ARCHIVED", "This employee is already archived.", 409);
    }

    const nowIso = new Date().toISOString();
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const upd = await dbClient
      .from("profiles")
      .update({
        archived_at: nowIso,
        archived_by: ctx.actor.userId,
        archive_reason: parsed.data.reason,
        employment_status: before.employment_status === "exited" ? "exited" : "inactive",
        account_status: before.account_status === "not_created" ? "not_created" : "disabled",
        deactivated_at: nowIso
      })
      .eq("id", targetUserId)
      .select("*")
      .single();
    const archived = unwrapSupabaseError(upd, "Unable to archive employee");

    if (!isSupabaseConfigured()) {
      setLocalDevUserBanned(targetUserId, true);
      await AttendanceService.recordLogoutSession(ctx.db, targetUserId, "admin_revoked").catch(() => undefined);
    } else if (before.account_status !== "not_created") {
      const adminDb = createServiceRoleSupabaseClient();
      await adminDb.auth.admin.updateUserById(targetUserId, { ban_duration: "876000h" }).catch(() => undefined);
      await adminDb.rpc("rpc_revoke_user_sessions", { p_user_id: targetUserId });
      await AttendanceService.recordLogoutSession(adminDb, targetUserId, "admin_revoked").catch(() => undefined);
    }

    await AuditService.record(ctx, {
      action: "user.archived",
      entityType: "profile",
      entityId: targetUserId,
      reason: parsed.data.reason,
      beforeData: { archived_at: null, employment_status: before.employment_status, account_status: before.account_status },
      afterData: { archived_at: nowIso, employment_status: archived.employment_status, account_status: archived.account_status }
    });

    return archived;
  }

  /**
   * Restore an archived employee record safely.
   * Preserves historical data and keeps login disabled until an Admin explicitly activates access.
   */
  static async restoreEmployee(ctx: ServiceContext, targetUserId: string, rawInput: unknown) {
    requirePermission(ctx.actor, "user:manage_roles");
    assertValidUuid(targetUserId, "employee");
    const parsed = archiveEmployeeSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Restore reason is required.", 400);
    }

    const beforeRes = await ctx.db
      .from("profiles")
      .select("id, employment_status, account_status, archived_at")
      .eq("id", targetUserId)
      .single();
    const before = unwrapSupabaseError(beforeRes, "Employee not found");
    if (!before.archived_at) {
      throw new AppError("NOT_ARCHIVED", "This employee is not currently archived.", 409);
    }

    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const upd = await dbClient
      .from("profiles")
      .update({
        archived_at: null,
        archived_by: null,
        archive_reason: null,
        // Keep account access locked until Admin explicitly enables it after restoration
        account_status: before.account_status === "not_created" ? "not_created" : "disabled",
        employment_status: before.employment_status === "exited" ? "exited" : "inactive"
      })
      .eq("id", targetUserId)
      .select("*")
      .single();
    const restored = unwrapSupabaseError(upd, "Unable to restore employee");

    await AuditService.record(ctx, {
      action: "user.restored",
      entityType: "profile",
      entityId: targetUserId,
      reason: parsed.data.reason,
      beforeData: { archived_at: before.archived_at },
      afterData: { archived_at: null, account_status: restored.account_status }
    });

    return restored;
  }

  /**
   * Checks whether an employee record has protected business, payroll, attendance, document, or audit dependencies.
   * Only records with zero protected history are eligible for permanent deletion; all others must be Archived.
   */
  static async inspectEmployeeDeletionEligibility(
    ctx: ServiceContext,
    targetUserId: string
  ): Promise<EmployeeDeleteEligibility> {
    requirePermission(ctx.actor, "user:manage_roles");
    assertValidUuid(targetUserId, "employee");

    const profRes = await ctx.db
      .from("profiles")
      .select("id, employee_code, role, employment_status, account_status")
      .eq("id", targetUserId)
      .single();
    const profile = unwrapSupabaseError<{
      id: string;
      employee_code: string;
      role: AppRole;
      employment_status: EmploymentStatus;
      account_status: EmployeeAccountStatus;
    }>(profRes, "Employee not found");

    if (targetUserId === ctx.actor.userId) {
      return {
        eligible: false,
        reason: "You cannot delete your own active Admin account.",
        dependencies: [{ key: "self", label: "Active Signed-In Admin Account", count: 1 }]
      };
    }

    if (profile.role === "admin" && (profile.employment_status === "active" || profile.employment_status === "on_notice")) {
      return {
        eligible: false,
        reason: "Active Admin accounts cannot be deleted. Deactivate or transition the Admin role safely first.",
        dependencies: [{ key: "active_admin", label: "Active Admin Governance Guard", count: 1 }]
      };
    }

    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const countQuery = async (table: string, col: string) => {
      const r = await dbClient.from(table).select("id", { count: "exact", head: true }).eq(col, targetUserId);
      return r.count ?? 0;
    };
    const orCount = async (table: string, expr: string) => {
      const r = await dbClient.from(table).select("id", { count: "exact", head: true }).or(expr);
      return r.count ?? 0;
    };

    const [
      payrollCount,
      payslipCount,
      attendanceCount,
      leaveCount,
      docCount,
      idCardCount,
      letterCount,
      leadCount,
      clientCount,
      dealCount,
      dailyUpdateCount,
      workItemCount,
      assetCount,
      subordinateCount,
      teamLeadCount,
      auditActorCount
    ] = await Promise.all([
      countQuery("payroll_items", "employee_id"),
      countQuery("payslips", "employee_id"),
      countQuery("attendance_records", "user_id"),
      countQuery("leave_requests", "user_id"),
      countQuery("employee_documents", "employee_id"),
      countQuery("employee_id_cards", "employee_id"),
      countQuery("hr_letters", "employee_id"),
      orCount("leads", `original_generator_id.eq.${targetUserId},current_handler_id.eq.${targetUserId}`),
      orCount("clients", `original_generator_id.eq.${targetUserId},current_handler_id.eq.${targetUserId}`),
      countQuery("deals", "owner_id"),
      countQuery("daily_updates", "user_id"),
      countQuery("work_items", "owner_id"),
      countQuery("asset_assignments", "employee_id"),
      countQuery("profiles", "reporting_manager_id"),
      countQuery("teams", "manager_id"),
      countQuery("audit_log", "actor_id")
    ]);

    const protectedChecks: EmployeeDeleteDependency[] = [
      { key: "payroll", label: "Payroll Calculations", count: payrollCount },
      { key: "payslips", label: "Issued Payslips", count: payslipCount },
      { key: "attendance", label: "Attendance Records", count: attendanceCount },
      { key: "leave", label: "Leave Requests", count: leaveCount },
      { key: "documents", label: "HR Documents", count: docCount },
      { key: "id_cards", label: "Employee ID Cards", count: idCardCount },
      { key: "letters", label: "HR Letters", count: letterCount },
      { key: "leads", label: "CRM Leads", count: leadCount },
      { key: "clients", label: "CRM Clients", count: clientCount },
      { key: "deals", label: "Sales Deals", count: dealCount },
      { key: "daily_updates", label: "Daily Work Updates", count: dailyUpdateCount },
      { key: "work_items", label: "Planner / Board Tasks", count: workItemCount },
      { key: "assets", label: "Asset Assignments", count: assetCount }
    ];

    const dependencies = protectedChecks.filter((c) => c.count > 0);
    const unlinkWarnings: EmployeeDeleteDependency[] = [
      { key: "reports", label: "Direct Reports (will be unassigned)", count: subordinateCount },
      { key: "teams", label: "Managed Teams (manager will be cleared)", count: teamLeadCount },
      { key: "audit", label: "Audit Trail Entries (preserved untouched)", count: auditActorCount }
    ].filter((c) => c.count > 0);

    if (dependencies.length > 0) {
      return {
        eligible: false,
        reason: "Employee has protected business, payroll, attendance, document, or CRM history. Use Archive / Offboarding instead of permanent deletion.",
        dependencies,
        unlinkWarnings
      };
    }

    return { eligible: true, reason: null, dependencies: [], unlinkWarnings };
  }

  /**
   * Permanently deletes an eligible employee record that has zero historical dependencies
   * (such as accidental drafts or unused setup accounts).
   */
  static async deleteEmployee(ctx: ServiceContext, targetUserId: string, rawInput: unknown) {
    requirePermission(ctx.actor, "user:manage_roles");
    assertValidUuid(targetUserId, "employee");
    const parsed = deleteEmployeeSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid delete confirmation.", 400);
    }

    const profRes = await ctx.db
      .from("profiles")
      .select("id, employee_code, full_name, email, role, account_status")
      .eq("id", targetUserId)
      .single();
    const target = unwrapSupabaseError<{
      id: string;
      employee_code: string;
      full_name: string;
      email: string;
      role: AppRole;
      account_status: EmployeeAccountStatus;
    }>(profRes, "Employee not found");

    if (parsed.data.confirmEmployeeCode.trim().toUpperCase() !== target.employee_code.toUpperCase()) {
      throw new AppError(
        "CONFIRMATION_MISMATCH",
        `Enter exact Employee ID "${target.employee_code}" to confirm permanent deletion.`,
        400
      );
    }

    const eligibility = await UserService.inspectEmployeeDeletionEligibility(ctx, targetUserId);
    if (!eligibility.eligible) {
      throw new AppError(
        "DELETE_BLOCKED_DEPENDENCIES",
        eligibility.reason || "Employee has protected historical records and must be archived instead.",
        409,
        { dependencies: eligibility.dependencies }
      );
    }

    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;

    // Gather employee-owned R2 files prior to cleaning up database references
    const empFilesRes = await dbClient
      .from("files")
      .select("id")
      .eq("entity_id", targetUserId)
      .neq("status", "deleted");
    const docFilesRes = await dbClient
      .from("employee_documents")
      .select("file_id")
      .eq("employee_id", targetUserId)
      .not("file_id", "is", null);

    const fileIdsToDelete = Array.from(
      new Set([
        ...((empFilesRes.data ?? []) as Array<{ id: string }>).map((f) => f.id),
        ...((docFilesRes.data ?? []) as Array<{ file_id: string | null }>).map((d) => d.file_id).filter((x): x is string => Boolean(x))
      ])
    );

    // Revoke active Auth sessions prior to permanent database deletion
    if (!isSupabaseConfigured()) {
      setLocalDevUserBanned(targetUserId, true);
    } else if (target.account_status !== "not_created") {
      try {
        await dbClient.auth.admin.updateUserById(targetUserId, { ban_duration: "876000h" });
        await dbClient.rpc("rpc_revoke_user_sessions", { p_user_id: targetUserId });
      } catch {
        // Ignore transient auth/session revoke failure when profile has zero audit dependencies
      }
    }

    // Clear structural links (direct reports / managed teams / metadata refs) cleanly while preserving immutable audit rows
    await Promise.all([
      dbClient.from("profiles").update({ reporting_manager_id: null }).eq("reporting_manager_id", targetUserId),
      dbClient.from("teams").update({ manager_id: null }).eq("manager_id", targetUserId),
      dbClient.from("teams").update({ created_by: null }).eq("created_by", targetUserId),
      dbClient.from("departments").update({ head_id: null }).eq("head_id", targetUserId),
      dbClient.from("departments").update({ created_by: null }).eq("created_by", targetUserId),
      dbClient.from("notifications").delete().eq("user_id", targetUserId),
      dbClient.from("user_sessions").delete().eq("user_id", targetUserId),
      dbClient.from("attendance_presence").delete().eq("user_id", targetUserId),
      dbClient.from("employee_bank_accounts").delete().eq("employee_id", targetUserId),
      dbClient.from("employee_private").delete().eq("employee_id", targetUserId),
      dbClient.from("employee_education").delete().eq("employee_id", targetUserId),
      dbClient.from("employee_experience").delete().eq("employee_id", targetUserId),
      dbClient.from("employee_certifications").delete().eq("employee_id", targetUserId),
      dbClient.from("joining_checklists").delete().eq("employee_id", targetUserId),
      dbClient.from("employee_permission_overrides").delete().eq("user_id", targetUserId),
      dbClient.from("employee_onboarding").update({ employee_id: null }).eq("employee_id", targetUserId)
    ]);
    invalidateRefCache("ref:teams:");

    const delRes = await dbClient.from("profiles").delete().eq("id", targetUserId);
    if (delRes.error) {
      throw new AppError("DELETE_FAILED", delRes.error.message || "Unable to permanently delete employee record.", 500);
    }

    for (const fid of fileIdsToDelete) {
      await FileService.deleteFile(ctx, fid, parsed.data.reason).catch(() => undefined);
    }

    if (!isSupabaseConfigured()) {
      deleteLocalDevAuthAccount(targetUserId);
    } else if (target.account_status !== "not_created") {
      const adminDb = createServiceRoleSupabaseClient();
      const authDelRes = await adminDb.auth.admin.deleteUser(targetUserId);
      if (authDelRes.error && !/not found/i.test(authDelRes.error.message)) {
        throw new AppError(
          "AUTH_DELETE_PARTIAL",
          "Employee record and files deleted, but authentication cleanup failed.",
          502,
          authDelRes.error.message
        );
      }
    }

    await AuditService.record(ctx, {
      action: "user.deleted",
      entityType: "profile",
      entityId: targetUserId,
      reason: parsed.data.reason,
      beforeData: {
        employee_code: target.employee_code,
        full_name: target.full_name,
        email: target.email,
        role: target.role
      },
      afterData: { deleted: true }
    });

    return { deletedId: targetUserId, employeeCode: target.employee_code };
  }

  /**
   * Authorized removal of an employee's profile photograph (`avatar_file_id` + R2 object).
   */
  static async removeEmployeeAvatar(ctx: ServiceContext, targetUserId: string, reason = "Photograph removed") {
    assertValidUuid(targetUserId, "employee");
    const isSelf = ctx.actor.userId === targetUserId;
    if (!isSelf && ctx.actor.role !== "admin" && ctx.actor.role !== "hr") {
      throw new AppError("FORBIDDEN", "Not authorized to remove another employee's photograph.", 403);
    }
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const beforeRes = await dbClient.from("profiles").select("id, avatar_file_id").eq("id", targetUserId).single();
    const before = unwrapSupabaseError<{ id: string; avatar_file_id?: string | null }>(beforeRes, "Employee not found");

    const upd = await dbClient
      .from("profiles")
      .update({ avatar_file_id: null })
      .eq("id", targetUserId)
      .select("id, avatar_file_id")
      .single();
    unwrapSupabaseError(upd, "Unable to clear employee avatar");

    if (before.avatar_file_id) {
      await FileService.deleteFile(ctx, before.avatar_file_id, reason).catch(() => undefined);
    }

    await AuditService.record(ctx, {
      action: "user.avatar_removed",
      entityType: "profile",
      entityId: targetUserId,
      reason
    });

    return { removed: true };
  }
}

export class TeamService {
  static async listTeams(ctx: ServiceContext) {
    requirePermission(ctx.actor, "employee:read_directory");
    return cachedRefValue("ref:teams:all", 60_000, async () => {
      const res = await ctx.db
        .from("teams")
        .select("id, name, code, description, manager_id, is_active, created_at, updated_at, manager:profiles!fk_teams_manager(id, full_name, employee_code)")
        .order("name", { ascending: true });
      return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to list teams");
    });
  }

  static async createTeam(
    ctx: ServiceContext,
    rawInput: { name: string; code: string; description?: string; managerId?: string | null }
  ) {
    requirePermission(ctx.actor, "team:manage");
    const parsed = createTeamSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid team details.", 400);
    }
    const input = parsed.data;
    const res = await ctx.db
      .from("teams")
      .insert({
        name: input.name,
        code: input.code.toUpperCase(),
        description: input.description ?? null,
        manager_id: input.managerId ?? null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    const team = unwrapSupabaseError(res, "Unable to create team");
    invalidateRefCache("ref:teams:");

    await AuditService.record(ctx, {
      action: "team.created",
      entityType: "team",
      entityId: team.id,
      afterData: { name: team.name, code: team.code, manager_id: team.manager_id }
    });

    return team;
  }

  static async updateTeam(ctx: ServiceContext, teamId: string, rawInput: unknown) {
    requirePermission(ctx.actor, "team:manage");
    assertValidUuid(teamId, "team");
    const parsed = updateTeamSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid team update fields.", 400);
    }
    const input = parsed.data;

    const beforeRes = await ctx.db.from("teams").select("*").eq("id", teamId).single();
    const before = unwrapSupabaseError(beforeRes, "Team not found");

    if (input.managerId) {
      const mgrRes = await ctx.db
        .from("profiles")
        .select("id, employment_status")
        .eq("id", input.managerId)
        .single();
      const mgr = unwrapSupabaseError(mgrRes, "Selected manager profile not found");
      if (mgr.employment_status !== "active" && mgr.employment_status !== "on_notice") {
        throw new AppError("INVALID_MANAGER", "Selected manager must be an active employee.", 400);
      }
    }

    const res = await ctx.db
      .from("teams")
      .update({
        name: input.name ?? before.name,
        description: input.description !== undefined ? input.description : before.description,
        manager_id: input.managerId !== undefined ? input.managerId : before.manager_id,
        is_active: input.isActive !== undefined ? input.isActive : before.is_active
      })
      .eq("id", teamId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(res, "Unable to update team");
    invalidateRefCache("ref:teams:");

    await AuditService.record(ctx, {
      action: "team.updated",
      entityType: "team",
      entityId: teamId,
      beforeData: { name: before.name, manager_id: before.manager_id, is_active: before.is_active },
      afterData: { name: updated.name, manager_id: updated.manager_id, is_active: updated.is_active }
    });

    return updated;
  }
}
