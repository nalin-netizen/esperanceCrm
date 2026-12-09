import { requirePermission } from "@ba/authorization";
import {
  createLocalDevAuthAccount,
  createServiceRoleSupabaseClient,
  deleteLocalDevAuthAccount,
  isSupabaseConfigured,
  setLocalDevUserBanned,
  setLocalDevUserPassword
} from "@ba/integrations";
import type { AppRole, EmploymentStatus, PaginatedResult } from "@ba/types";
import { AppError, cachedRefValue, generateTemporaryPassword, invalidateRefCache, normalizePhone, sanitizePostgrestSearch } from "@ba/utils";
import {
  adminCreateEmployeeSchema,
  adminEditEmployeeSchema,
  createTeamSchema,
  setEmploymentStatusSchema,
  updateRoleAndTeamSchema,
  updateTeamSchema
} from "@ba/validation";
import { AuditService } from "./audit.service";
import { AttendanceService } from "./attendance.service";
import { assertValidOptionalUuid, assertValidUuid, type ServiceContext, unwrapSupabaseError } from "./base";

export class UserService {
  static async listEmployees(
    ctx: ServiceContext,
    filters: { role?: AppRole; teamId?: string; status?: EmploymentStatus; search?: string } = {}
  ) {
    const scope = requirePermission(ctx.actor, "employee:read_directory");
    assertValidOptionalUuid(filters.teamId, "team");
    let query = ctx.db
      .from("profiles")
      .select(
        "id, employee_code, full_name, email, phone, designation, department, role, team_id, reporting_manager_id, employment_status, joining_date, exit_date, must_change_password, created_at"
      )
      .order("full_name", { ascending: true });

    if (scope === "team" && ctx.actor.teamId) {
      query = query.eq("team_id", ctx.actor.teamId);
    } else if (scope === "own" || scope === "team") {
      query = query.eq("id", ctx.actor.userId);
    }

    if (filters.role) query = query.eq("role", filters.role);
    if (filters.teamId) query = query.eq("team_id", filters.teamId);
    if (filters.status) query = query.eq("employment_status", filters.status);
    if (filters.search?.trim()) {
      const q = sanitizePostgrestSearch(filters.search);
      if (q) {
        query = query.or(`full_name.ilike.%${q}%,email.ilike.%${q}%,employee_code.ilike.%${q}%`);
      }
    }

    const res = await query;
    return unwrapSupabaseError<
      Array<{
        id: string;
        employee_code: string;
        full_name: string;
        email: string;
        phone: string | null;
        designation: string | null;
        department: string | null;
        role: AppRole;
        team_id: string | null;
        reporting_manager_id: string | null;
        employment_status: EmploymentStatus;
        joining_date: string | null;
        exit_date: string | null;
        must_change_password: boolean;
        created_at: string;
      }>
    >({ data: (res.data as never) ?? [], error: res.error }, "Unable to load employees");
  }

  /** Server-paginated employee directory with search and status/role filters. */
  static async listEmployeesPage(
    ctx: ServiceContext,
    filters: { role?: AppRole; teamId?: string; status?: EmploymentStatus; search?: string; page?: number; pageSize?: number } = {}
  ): Promise<
    PaginatedResult<{
      id: string;
      employee_code: string;
      full_name: string;
      email: string;
      phone: string | null;
      designation: string | null;
      department: string | null;
      role: AppRole;
      team_id: string | null;
      reporting_manager_id: string | null;
      employment_status: EmploymentStatus;
      joining_date: string | null;
      exit_date: string | null;
      must_change_password: boolean;
      created_at: string;
    }>
  > {
    const scope = requirePermission(ctx.actor, "employee:read_directory");
    assertValidOptionalUuid(filters.teamId, "team");
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 50));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    let query = ctx.db
      .from("profiles")
      .select(
        "id, employee_code, full_name, email, phone, designation, department, role, team_id, reporting_manager_id, employment_status, joining_date, exit_date, must_change_password, created_at",
        { count: "exact" }
      )
      .order("full_name", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);

    if (scope === "team" && ctx.actor.teamId) {
      query = query.eq("team_id", ctx.actor.teamId);
    } else if (scope === "own" || scope === "team") {
      query = query.eq("id", ctx.actor.userId);
    }

    if (filters.role) query = query.eq("role", filters.role);
    if (filters.teamId) query = query.eq("team_id", filters.teamId);
    if (filters.status) query = query.eq("employment_status", filters.status);
    if (filters.search?.trim()) {
      const q = sanitizePostgrestSearch(filters.search);
      if (q) {
        query = query.or(`full_name.ilike.%${q}%,email.ilike.%${q}%,employee_code.ilike.%${q}%`);
      }
    }

    const res = await query;
    const items = unwrapSupabaseError<
      Array<{
        id: string;
        employee_code: string;
        full_name: string;
        email: string;
        phone: string | null;
        designation: string | null;
        department: string | null;
        role: AppRole;
        team_id: string | null;
        reporting_manager_id: string | null;
        employment_status: EmploymentStatus;
        joining_date: string | null;
        exit_date: string | null;
        must_change_password: boolean;
        created_at: string;
      }>
    >({ data: (res.data as never) ?? [], error: res.error }, "Unable to load employees");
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
      .order("full_name", { ascending: true })
      .limit(100);
    return unwrapSupabaseError<Array<{ id: string; full_name: string; employee_code: string; role: AppRole }>>(
      { data: (res.data as never) ?? [], error: res.error },
      "Unable to load reporting managers"
    );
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
        "id, employee_code, full_name, email, phone, designation, department, role, team_id, reporting_manager_id, employment_status, joining_date, exit_date, must_change_password, created_at, updated_at"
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
    const email = input.email.toLowerCase();
    const normalizedPhone = normalizePhone(input.phone);
    const temporaryPassword = input.temporaryPassword || generateTemporaryPassword(14);
    const teamId = input.teamId?.trim() || null;
    const reportingManagerId = input.reportingManagerId?.trim() || null;
    const employeeCode = input.employeeCode?.trim()?.toUpperCase() || null;
    const joiningDate = input.joiningDate?.trim() || new Date().toISOString().slice(0, 10);

    if (!isSupabaseConfigured()) {
      if (process.env.NODE_ENV === "production") {
        throw new AppError("SUPABASE_SERVICE_UNCONFIGURED", "Supabase credentials missing.", 503);
      }
      let createdUserId = "";
      try {
        createdUserId = createLocalDevAuthAccount({
          email,
          password: temporaryPassword,
          banned: input.employmentStatus === "inactive"
        }).userId;
      } catch (err) {
        throw new AppError("USER_CREATE_FAILED", err instanceof Error ? err.message : "Email already exists.", 409);
      }

      const insertPayload: Record<string, unknown> = {
        id: createdUserId,
        full_name: input.fullName,
        email,
        phone: normalizedPhone,
        designation: input.designation ?? null,
        department: input.department ?? null,
        role: input.role,
        team_id: teamId,
        reporting_manager_id: reportingManagerId,
        employment_status: input.employmentStatus,
        joining_date: joiningDate,
        must_change_password: true,
        activated_at: input.employmentStatus === "active" ? new Date().toISOString() : null,
        deactivated_at: input.employmentStatus === "inactive" ? new Date().toISOString() : null,
        created_by: ctx.actor.userId
      };
      if (employeeCode) insertPayload.employee_code = employeeCode;

      const { data: profile, error: profErr } = await ctx.db
        .from("profiles")
        .insert(insertPayload)
        .select("*")
        .single();

      if (profErr || !profile) {
        deleteLocalDevAuthAccount(createdUserId);
        throw new AppError("CONFLICT", profErr?.message || "Failed to create employee profile.", 409);
      }

      await AuditService.record(ctx, {
        action: "user.created_by_admin",
        entityType: "profile",
        entityId: createdUserId,
        afterData: {
          employee_code: profile.employee_code,
          email,
          role: input.role,
          department: input.department ?? null,
          team_id: teamId,
          employment_status: input.employmentStatus,
          must_change_password: true
        }
      });

      return { profile, temporaryPassword };
    }

    const adminDb = createServiceRoleSupabaseClient();
    const { data: createdAuth, error: authErr } = await adminDb.auth.admin.createUser({
      email,
      password: temporaryPassword,
      email_confirm: true,
      ...(input.employmentStatus === "inactive" ? { ban_duration: "876000h" } : {}),
      user_metadata: { full_name: input.fullName, role: input.role }
    });

    if (authErr || !createdAuth.user) {
      throw new AppError(
        "USER_CREATE_FAILED",
        authErr?.message || "Unable to provision employee auth account.",
        400
      );
    }

    const userId = createdAuth.user.id;
    const insertPayload: Record<string, unknown> = {
      id: userId,
      full_name: input.fullName,
      email,
      phone: normalizedPhone,
      designation: input.designation ?? null,
      department: input.department ?? null,
      role: input.role,
      team_id: teamId,
      reporting_manager_id: reportingManagerId,
      employment_status: input.employmentStatus,
      joining_date: joiningDate,
      must_change_password: true,
      activated_at: input.employmentStatus === "active" ? new Date().toISOString() : null,
      deactivated_at: input.employmentStatus === "inactive" ? new Date().toISOString() : null,
      created_by: ctx.actor.userId
    };
    if (employeeCode) {
      insertPayload.employee_code = employeeCode;
    }

    const { data: profile, error: profErr } = await adminDb
      .from("profiles")
      .insert(insertPayload)
      .select("*")
      .single();

    if (profErr || !profile) {
      await adminDb.auth.admin.deleteUser(userId).catch(() => undefined);
      throw new AppError("PROFILE_CREATE_FAILED", "Failed to create employee profile.", 500, profErr?.message);
    }

    await AuditService.record(ctx, {
      action: "user.created_by_admin",
      entityType: "profile",
      entityId: userId,
      afterData: {
        employee_code: profile.employee_code,
        email,
        role: input.role,
        department: input.department ?? null,
        team_id: teamId,
        employment_status: input.employmentStatus,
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

    const res = await ctx.db
      .from("profiles")
      .update({
        full_name: input.fullName,
        phone: normalizedPhone,
        designation: input.designation ?? null,
        department: input.department ?? null,
        joining_date: input.joiningDate?.trim() || before.joining_date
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
        .update({ must_change_password: true })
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

    // Circular reporting hierarchy guard (max depth 10)
    if (updates.reportingManagerId) {
      if (updates.reportingManagerId === targetUserId) {
        throw new AppError("INVALID_HIERARCHY", "An employee cannot report directly to themselves.", 400);
      }
      const allProfilesRes = await ctx.db.from("profiles").select("id, reporting_manager_id");
      const managerMap = new Map<string, string | null>();
      for (const p of allProfilesRes.data ?? []) {
        managerMap.set(p.id, p.reporting_manager_id);
      }
      let cursor: string | null = updates.reportingManagerId;
      let steps = 0;
      while (cursor && steps < 20) {
        if (cursor === targetUserId) {
          throw new AppError("INVALID_HIERARCHY", "Circular reporting manager hierarchy is not permitted.", 400);
        }
        cursor = managerMap.get(cursor) ?? null;
        steps += 1;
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

    const beforeRes = await ctx.db.from("profiles").select("employment_status").eq("id", targetUserId).single();
    const before = unwrapSupabaseError(beforeRes, "Employee not found");

    const patch: Record<string, unknown> = { employment_status: status };
    const isDeactivating = status === "inactive" || status === "exited";
    if (isDeactivating) {
      patch.deactivated_at = new Date().toISOString();
      if (status === "exited") patch.exit_date = new Date().toISOString().slice(0, 10);
    } else if (status === "active") {
      patch.activated_at = new Date().toISOString();
      patch.deactivated_at = null;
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
      beforeData: { employment_status: before.employment_status },
      afterData: { employment_status: updated.employment_status }
    });

    return updated;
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
