import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  ALL_PERMISSION_ACTIONS,
  CORE_ADMIN_PROTECTED_ACTIONS,
  PERMISSION_CATALOG,
  PERMISSION_MATRIX,
  requirePermission,
  type AccessScope,
  type PermissionAction
} from "@ba/authorization";
import { ALL_ROLES } from "@ba/config";
import { isSupabaseConfigured } from "@ba/integrations";
import type {
  AppRole,
  EmployeePermissionOverrideRecord,
  PermissionOverrideMode,
  RolePermissionRecord
} from "@ba/types";
import { AppError } from "@ba/utils";
import { AuditService } from "./audit.service";
import { assertValidUuid, parseOrThrow, type ServiceContext, unwrapSupabaseError } from "./base";

const ACCESS_SCOPES = ["all", "team", "own", "limited", "none"] as const;
const OVERRIDE_MODES = ["inherit", "allow", "deny"] as const;

const updateRolePermissionSchema = z.object({
  role: z.enum(["admin", "ops_manager", "manager", "hr", "sdr", "bdm", "sales"]),
  action: z.string().refine((v) => (ALL_PERMISSION_ACTIONS as string[]).includes(v), {
    message: "Unsupported permission action."
  }),
  scope: z.enum(ACCESS_SCOPES),
  reason: z.string().trim().min(3, "Provide a brief audit reason (minimum 3 characters).").max(400)
});

const upsertEmployeeOverrideSchema = z.object({
  action: z.string().refine((v) => (ALL_PERMISSION_ACTIONS as string[]).includes(v), {
    message: "Unsupported permission action."
  }),
  mode: z.enum(OVERRIDE_MODES),
  scope: z.enum(ACCESS_SCOPES).nullable().optional(),
  isTemporary: z.boolean().default(false),
  effectiveFrom: z.string().datetime({ offset: true }).optional(),
  expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
  reason: z.string().trim().min(3, "Provide a brief audit reason (minimum 3 characters).").max(400)
});

export interface RoleMatrixRow {
  action: PermissionAction;
  module: string;
  label: string;
  coreAdminProtected: boolean;
  scopes: Record<AppRole, AccessScope>;
  updatedAt: string | null;
}

export class PermissionService {
  /**
   * Resolves effective permissions for an authenticated actor from Supabase
   * (`role_permissions` merged with non-expired `employee_permission_overrides`),
   * preserving baseline `PERMISSION_MATRIX` defaults when rows are absent.
   */
  static async resolveEffectivePermissions(
    db: SupabaseClient,
    userId: string,
    role: AppRole
  ): Promise<Record<string, AccessScope>> {
    const resolved: Record<string, AccessScope> = {};
    for (const action of ALL_PERMISSION_ACTIONS) {
      resolved[action] = PERMISSION_MATRIX[action][role];
    }

    const [roleRes, overrideRes] = await Promise.all([
      db.from("role_permissions").select("action, scope").eq("role", role),
      db
        .from("employee_permission_overrides")
        .select("action, mode, scope, effective_from, expires_at")
        .eq("user_id", userId)
    ]);

    if ((roleRes.error || overrideRes.error) && isSupabaseConfigured()) {
      throw new AppError(
        "PERMISSION_LOOKUP_FAILED",
        "Unable to verify role permissions and employee overrides.",
        503,
        roleRes.error?.message || overrideRes.error?.message
      );
    }

    if (!roleRes.error && Array.isArray(roleRes.data)) {
      for (const row of roleRes.data as Array<{ action: string; scope: AccessScope }>) {
        if ((ALL_PERMISSION_ACTIONS as string[]).includes(row.action) && row.scope) {
          if (
            role === "admin" &&
            CORE_ADMIN_PROTECTED_ACTIONS.has(row.action as PermissionAction) &&
            row.scope !== "all"
          ) {
            continue;
          }
          resolved[row.action] = row.scope;
        }
      }
    }

    if (!overrideRes.error && Array.isArray(overrideRes.data)) {
      const nowMs = Date.now();
      for (const ovr of overrideRes.data as Array<{
        action: string;
        mode: PermissionOverrideMode;
        scope: AccessScope | null;
        effective_from: string;
        expires_at: string | null;
      }>) {
        if (!(ALL_PERMISSION_ACTIONS as string[]).includes(ovr.action)) continue;
        const startMs = Date.parse(ovr.effective_from);
        if (Number.isFinite(startMs) && startMs > nowMs) continue;
        if (ovr.expires_at) {
          const expMs = Date.parse(ovr.expires_at);
          if (Number.isFinite(expMs) && expMs <= nowMs) continue;
        }
        if (
          role === "admin" &&
          CORE_ADMIN_PROTECTED_ACTIONS.has(ovr.action as PermissionAction) &&
          ovr.mode === "deny"
        ) {
          continue;
        }
        if (ovr.mode === "deny") {
          resolved[ovr.action] = "none";
        } else if (ovr.mode === "allow" && ovr.scope) {
          resolved[ovr.action] = ovr.scope;
        }
      }
    }

    return resolved;
  }

  static async listRoleMatrix(ctx: ServiceContext): Promise<RoleMatrixRow[]> {
    requirePermission(ctx.actor, "settings:manage");
    const res = await ctx.db
      .from("role_permissions")
      .select("role, action, scope, updated_at")
      .order("action", { ascending: true });

    const byActionRole = new Map<string, { scope: AccessScope; updatedAt: string | null }>();
    if (!res.error && Array.isArray(res.data)) {
      for (const r of res.data as Array<{ role: AppRole; action: string; scope: AccessScope; updated_at: string | null }>) {
        byActionRole.set(`${r.action}:${r.role}`, { scope: r.scope, updatedAt: r.updated_at });
      }
    } else if (res.error) {
      throw new AppError("DATABASE_ERROR", "Unable to load role permission matrix.", 500, res.error.message);
    }

    return PERMISSION_CATALOG.map((item) => {
      const scopes = {} as Record<AppRole, AccessScope>;
      let latestUpdatedAt: string | null = null;
      for (const role of ALL_ROLES) {
        const hit = byActionRole.get(`${item.action}:${role}`);
        scopes[role] = hit?.scope ?? PERMISSION_MATRIX[item.action][role];
        if (hit?.updatedAt && (!latestUpdatedAt || hit.updatedAt > latestUpdatedAt)) {
          latestUpdatedAt = hit.updatedAt;
        }
      }
      return {
        action: item.action,
        module: item.module,
        label: item.label,
        coreAdminProtected: item.coreAdminProtected,
        scopes,
        updatedAt: latestUpdatedAt
      };
    });
  }

  static async updateRolePermission(ctx: ServiceContext, rawInput: unknown): Promise<RolePermissionRecord> {
    requirePermission(ctx.actor, "settings:manage");
    if (ctx.actor.role !== "admin") {
      throw new AppError("FORBIDDEN", "Only Admin may modify the role permission matrix.", 403);
    }
    const input = parseOrThrow(updateRolePermissionSchema.safeParse(rawInput));
    const action = input.action as PermissionAction;

    if (input.role === "admin" && CORE_ADMIN_PROTECTED_ACTIONS.has(action) && input.scope !== "all") {
      throw new AppError(
        "FORBIDDEN",
        `Protected Admin security permission "${action}" cannot be downgraded below "all".`,
        403
      );
    }

    const res = await ctx.db
      .from("role_permissions")
      .upsert(
        {
          role: input.role,
          action,
          scope: input.scope,
          reason: input.reason,
          updated_by: ctx.actor.userId
        },
        { onConflict: "role,action" }
      )
      .select("*")
      .single<RolePermissionRecord>();

    const saved = unwrapSupabaseError(res, "Unable to update role permission");

    await AuditService.record(ctx, {
      action: "permission.role_updated",
      entityType: "role_permission",
      entityId: saved.id,
      reason: input.reason,
      afterData: { role: input.role, action, scope: input.scope }
    });

    return saved;
  }

  static async listEmployeeOverrides(ctx: ServiceContext, rawUserId: string) {
    requirePermission(ctx.actor, "user:manage_roles");
    const userId = assertValidUuid(rawUserId, "employee");

    const profileRes = await ctx.db
      .from("profiles")
      .select("id, full_name, role, permission_revision")
      .eq("id", userId)
      .single<{ id: string; full_name: string; role: AppRole; permission_revision?: number }>();
    const profile = unwrapSupabaseError(profileRes, "Employee not found");

    const [roleRes, ovrRes] = await Promise.all([
      ctx.db.from("role_permissions").select("action, scope").eq("role", profile.role),
      ctx.db
        .from("employee_permission_overrides")
        .select("*")
        .eq("user_id", userId)
        .order("action", { ascending: true })
    ]);

    const roleScopes: Record<string, AccessScope> = {};
    for (const action of ALL_PERMISSION_ACTIONS) {
      roleScopes[action] = PERMISSION_MATRIX[action][profile.role];
    }
    for (const r of (roleRes.data ?? []) as Array<{ action: string; scope: AccessScope }>) {
      roleScopes[r.action] = r.scope;
    }

    const overrides = unwrapSupabaseError(
      { data: ovrRes.data ?? [], error: ovrRes.error },
      "Unable to load employee permission overrides"
    ) as EmployeePermissionOverrideRecord[];

    return {
      profile: {
        id: profile.id,
        fullName: profile.full_name,
        role: profile.role,
        permissionRevision: Number(profile.permission_revision ?? 1)
      },
      roleScopes,
      overrides
    };
  }

  static async upsertEmployeeOverride(ctx: ServiceContext, rawUserId: string, rawInput: unknown) {
    requirePermission(ctx.actor, "user:manage_roles");
    if (ctx.actor.role !== "admin") {
      throw new AppError("FORBIDDEN", "Only Admin may manage individual employee permission overrides.", 403);
    }
    const userId = assertValidUuid(rawUserId, "employee");
    const input = parseOrThrow(upsertEmployeeOverrideSchema.safeParse(rawInput));
    const action = input.action as PermissionAction;

    const targetRes = await ctx.db
      .from("profiles")
      .select("id, role")
      .eq("id", userId)
      .single<{ id: string; role: AppRole }>();
    const target = unwrapSupabaseError(targetRes, "Target employee not found");

    if (target.role === "admin" && CORE_ADMIN_PROTECTED_ACTIONS.has(action) && input.mode === "deny") {
      throw new AppError(
        "FORBIDDEN",
        `Protected Admin security permission "${action}" cannot be denied on an Admin profile.`,
        403
      );
    }

    if (input.mode === "allow" && !input.scope) {
      throw new AppError("VALIDATION_ERROR", "Select a data scope when granting an Allow override.", 400);
    }

    if (input.isTemporary && !input.expiresAt) {
      throw new AppError("VALIDATION_ERROR", "Select an expiration date/time for temporary access.", 400);
    }

    const effectiveFrom = input.effectiveFrom ?? new Date().toISOString();
    const expiresAt = input.expiresAt ?? null;
    if (expiresAt && Date.parse(expiresAt) <= Date.parse(effectiveFrom)) {
      throw new AppError("VALIDATION_ERROR", "Expiration must be after the effective start time.", 400);
    }

    if (input.mode === "inherit") {
      const delRes = await ctx.db
        .from("employee_permission_overrides")
        .delete()
        .eq("user_id", userId)
        .eq("action", action);
      if (delRes.error) {
        throw new AppError("DATABASE_ERROR", "Unable to reset employee permission override.", 500, delRes.error.message);
      }
      await AuditService.record(ctx, {
        action: "permission.override_reset",
        entityType: "employee_permission_override",
        entityId: userId,
        reason: input.reason,
        afterData: { user_id: userId, action, mode: "inherit" }
      });
      return { reset: true, action, mode: "inherit" as const };
    }

    const res = await ctx.db
      .from("employee_permission_overrides")
      .upsert(
        {
          user_id: userId,
          action,
          mode: input.mode,
          scope: input.mode === "allow" ? input.scope! : null,
          is_temporary: input.isTemporary,
          effective_from: effectiveFrom,
          expires_at: expiresAt,
          reason: input.reason,
          granted_by: ctx.actor.userId
        },
        { onConflict: "user_id,action" }
      )
      .select("*")
      .single<EmployeePermissionOverrideRecord>();

    const saved = unwrapSupabaseError(res, "Unable to save employee permission override");

    await AuditService.record(ctx, {
      action: "permission.override_updated",
      entityType: "employee_permission_override",
      entityId: userId,
      reason: input.reason,
      afterData: {
        user_id: userId,
        action,
        mode: input.mode,
        scope: saved.scope,
        is_temporary: saved.is_temporary,
        expires_at: saved.expires_at
      }
    });

    return saved;
  }
}
