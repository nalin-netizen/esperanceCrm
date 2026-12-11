import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  ALL_PERMISSION_ACTIONS,
  canAccessPageDefinition,
  CUSTOM_ROLE_FORBIDDEN_ACTIONS,
  customRoleScopes,
  EMPTY_CUSTOM_ROLE_REGISTRY,
  PAGE_REGISTRY,
  parseCustomRoleRegistry,
  RECORD_SCOPES,
  requirePermission,
  resolveEffectiveAccess,
  resolveFeatureAvailability,
  summarizeUnavailable,
  slugifyRoleKey,
  type CustomRoleDefinition,
  type CustomRoleRegistryDocument,
  type PermissionAction,
  type PermissionDecision,
  type ResolverOverride
} from "@ba/authorization";
import { createServiceRoleSupabaseClient, isSupabaseConfigured } from "@ba/integrations";
import type { AccessScope, ActorContext, AppRole } from "@ba/types";
import { AppError } from "@ba/utils";
import { AuditService } from "./audit.service";
import { assertValidUuid, parseOrThrow, type ServiceContext } from "./base";
import { PermissionService } from "./permission.service";

/** `application_settings` key holding the custom role registry (admin-only, sensitive). */
export const CUSTOM_ROLE_SETTINGS_KEY = "rbac_custom_roles";

const TEMPLATE_ROLES = ["ops_manager", "manager", "hr", "sdr", "bdm", "sales"] as const;

const permissionSchema = z.object({
  action: z.string().refine((v) => (ALL_PERMISSION_ACTIONS as string[]).includes(v), { message: "Unsupported permission action." }),
  scope: z.enum(RECORD_SCOPES)
});

const roleInputSchema = z.object({
  name: z.string().trim().min(3, "Role name must be at least 3 characters.").max(60),
  description: z.string().trim().max(300).default(""),
  templateRole: z.enum(TEMPLATE_ROLES),
  permissions: z.array(permissionSchema).max(ALL_PERMISSION_ACTIONS.length),
  reason: z.string().trim().min(3, "Provide a brief audit reason (minimum 3 characters).").max(400)
});

const assignSchema = z.object({
  roleId: z.string().uuid().nullable(),
  reason: z.string().trim().min(3, "Provide a brief audit reason (minimum 3 characters).").max(400)
});

const archiveSchema = z.object({
  reason: z.string().trim().min(3, "Provide a brief audit reason (minimum 3 characters).").max(400)
});

interface RegistryRow {
  doc: CustomRoleRegistryDocument;
  updatedAt: string | null;
}

function privilegedClient(fallback: SupabaseClient): SupabaseClient {
  return isSupabaseConfigured() ? createServiceRoleSupabaseClient() : fallback;
}

function assertAdminActor(actor: ActorContext) {
  requirePermission(actor, "user:manage_roles");
  if (actor.role !== "admin") {
    throw new AppError("FORBIDDEN", "Only the protected Admin role may manage roles and access.", 403);
  }
}

export interface CustomRoleSummary extends CustomRoleDefinition {
  assigneeCount: number;
}

export interface AccessPreview {
  profile: {
    id: string;
    fullName: string;
    employeeCode: string | null;
    templateRole: AppRole;
    employmentStatus: string;
    accountStatus: string | null;
  };
  customRole: { id: string; name: string; status: string } | null;
  eligible: boolean;
  permissionRevision: number;
  /** Decisions as enforced right now. */
  decisions: Record<PermissionAction, PermissionDecision>;
  /** Decisions if the account were active (eligibility skipped), for planning. */
  decisionsIfActive: Record<PermissionAction, PermissionDecision>;
  pages: Array<{ path: string; label: string; module: string; allowedNow: boolean; allowedIfActive: boolean }>;
}

export interface AccessPerson {
  id: string;
  full_name: string;
  employee_code: string | null;
  role: AppRole;
  team_id: string | null;
  reporting_manager_id: string | null;
  employment_status: string;
  account_status: string | null;
  archived_at: string | null;
  designation: string | null;
}

export class CustomRoleService {
  /** Reads the registry with the service client: assignees must resolve their own role without seeing others. */
  static async loadRegistry(db: SupabaseClient): Promise<RegistryRow> {
    if (!isSupabaseConfigured()) {
      // Local dev store / unit-test shims: no registry unless the shim provides one.
      try {
        const local = await db.from("application_settings").select("value, updated_at").eq("key", CUSTOM_ROLE_SETTINGS_KEY).maybeSingle();
        return { doc: parseCustomRoleRegistry(local.data?.value), updatedAt: (local.data?.updated_at as string | undefined) ?? null };
      } catch {
        return { doc: { ...EMPTY_CUSTOM_ROLE_REGISTRY, roles: [], assignments: {} }, updatedAt: null };
      }
    }
    const res = await privilegedClient(db)
      .from("application_settings")
      .select("value, updated_at")
      .eq("key", CUSTOM_ROLE_SETTINGS_KEY)
      .maybeSingle<{ value: unknown; updated_at: string | null }>();
    if (res.error) {
      throw new AppError("PERMISSION_LOOKUP_FAILED", "Unable to load custom role registry.", 503, res.error.message);
    }
    return { doc: parseCustomRoleRegistry(res.data?.value), updatedAt: res.data?.updated_at ?? null };
  }

  /** The custom role assigned to a user (archived roles resolve to an empty grant set: fail closed). */
  static resolveAssignedRole(
    doc: CustomRoleRegistryDocument,
    userId: string
  ): { id: string; name: string; scopes: Partial<Record<string, AccessScope>> } | null {
    const assignment = doc.assignments[userId];
    if (!assignment) return null;
    const role = doc.roles.find((r) => r.id === assignment.roleId);
    if (!role) return { id: assignment.roleId, name: "Removed role", scopes: {} };
    if (role.status !== "active") return { id: role.id, name: `${role.name} (archived)`, scopes: {} };
    return { id: role.id, name: role.name, scopes: customRoleScopes(role) };
  }

  /** Optimistic write: fails if another admin saved in between. Uses the actor's RLS client (admin-only policy). */
  private static async saveRegistry(ctx: ServiceContext, prev: RegistryRow, next: CustomRoleRegistryDocument) {
    const now = new Date().toISOString();
    if (prev.updatedAt === null) {
      const ins = await ctx.db.from("application_settings").insert({
        key: CUSTOM_ROLE_SETTINGS_KEY,
        value: next,
        description: "Dynamic custom roles and employee role assignments (managed at /admin/roles).",
        is_sensitive: true,
        updated_by: ctx.actor.userId,
        updated_at: now
      });
      if (ins.error) {
        throw new AppError("CONFLICT", "Roles were changed by someone else. Reload and try again.", 409, ins.error.message);
      }
      return;
    }
    const upd = await ctx.db
      .from("application_settings")
      .update({ value: next, updated_by: ctx.actor.userId, updated_at: now })
      .eq("key", CUSTOM_ROLE_SETTINGS_KEY)
      .eq("updated_at", prev.updatedAt)
      .select("key");
    if (upd.error) {
      throw new AppError("DATABASE_ERROR", "Unable to save roles.", 500, upd.error.message);
    }
    if (!upd.data || upd.data.length === 0) {
      throw new AppError("CONFLICT", "Roles were changed by someone else. Reload and try again.", 409);
    }
  }

  /** Bumps `profiles.permission_revision` so open sessions and audits see the change. */
  private static async bumpRevisions(ctx: ServiceContext, userIds: string[]) {
    if (userIds.length === 0) return;
    const client = privilegedClient(ctx.db);
    const res = await client.from("profiles").select("id, permission_revision").in("id", userIds);
    for (const row of (res.data ?? []) as Array<{ id: string; permission_revision: number | null }>) {
      await client
        .from("profiles")
        .update({ permission_revision: Number(row.permission_revision ?? 1) + 1 })
        .eq("id", row.id);
    }
  }

  static async listRoles(ctx: ServiceContext): Promise<CustomRoleSummary[]> {
    assertAdminActor(ctx.actor);
    const { doc } = await this.loadRegistry(ctx.db);
    const counts = new Map<string, number>();
    for (const a of Object.values(doc.assignments)) counts.set(a.roleId, (counts.get(a.roleId) ?? 0) + 1);
    return doc.roles
      .map((r) => ({ ...r, assigneeCount: counts.get(r.id) ?? 0 }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  static async getRole(ctx: ServiceContext, roleId: string): Promise<CustomRoleSummary> {
    const roles = await this.listRoles(ctx);
    const role = roles.find((r) => r.id === assertValidUuid(roleId, "role"));
    if (!role) throw new AppError("NOT_FOUND", "Role not found.", 404);
    return role;
  }

  private static validatePermissions(input: z.infer<typeof roleInputSchema>) {
    const seen = new Set<string>();
    for (const p of input.permissions) {
      if (seen.has(p.action)) throw new AppError("VALIDATION_ERROR", `Duplicate permission "${p.action}".`, 400);
      seen.add(p.action);
      if (CUSTOM_ROLE_FORBIDDEN_ACTIONS.has(p.action as PermissionAction)) {
        throw new AppError("FORBIDDEN", `"${p.action}" is reserved to the protected Admin role.`, 403);
      }
    }
    return input.permissions.map((p) => ({ action: p.action as PermissionAction, scope: p.scope }));
  }

  static async createRole(ctx: ServiceContext, rawInput: unknown): Promise<CustomRoleDefinition> {
    assertAdminActor(ctx.actor);
    const input = parseOrThrow(roleInputSchema.safeParse(rawInput));
    const permissions = this.validatePermissions(input);
    const prev = await this.loadRegistry(ctx.db);
    const key = slugifyRoleKey(input.name);
    if (!key) throw new AppError("VALIDATION_ERROR", "Role name must contain letters or numbers.", 400);
    if (prev.doc.roles.some((r) => r.key === key) || (["admin", ...TEMPLATE_ROLES] as string[]).includes(key)) {
      throw new AppError("DUPLICATE", `A role named "${input.name}" already exists.`, 409);
    }
    const now = new Date().toISOString();
    const role: CustomRoleDefinition = {
      id: crypto.randomUUID(),
      key,
      name: input.name,
      description: input.description,
      templateRole: input.templateRole,
      status: "active",
      permissions,
      revision: 1,
      createdAt: now,
      createdBy: ctx.actor.userId,
      updatedAt: now,
      updatedBy: ctx.actor.userId
    };
    await this.saveRegistry(ctx, prev, { ...prev.doc, roles: [...prev.doc.roles, role] });
    await AuditService.record(ctx, {
      action: "role.created",
      entityType: "custom_role",
      entityId: role.id,
      reason: input.reason,
      afterData: { name: role.name, templateRole: role.templateRole, permissions }
    });
    return role;
  }

  static async updateRole(ctx: ServiceContext, roleId: string, rawInput: unknown): Promise<CustomRoleDefinition> {
    assertAdminActor(ctx.actor);
    const id = assertValidUuid(roleId, "role");
    const input = parseOrThrow(roleInputSchema.safeParse(rawInput));
    const permissions = this.validatePermissions(input);
    const prev = await this.loadRegistry(ctx.db);
    const existing = prev.doc.roles.find((r) => r.id === id);
    if (!existing) throw new AppError("NOT_FOUND", "Role not found.", 404);
    const key = slugifyRoleKey(input.name);
    if (prev.doc.roles.some((r) => r.id !== id && r.key === key)) {
      throw new AppError("DUPLICATE", `A role named "${input.name}" already exists.`, 409);
    }
    const updated: CustomRoleDefinition = {
      ...existing,
      key,
      name: input.name,
      description: input.description,
      templateRole: input.templateRole,
      permissions,
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: ctx.actor.userId
    };
    await this.saveRegistry(ctx, prev, { ...prev.doc, roles: prev.doc.roles.map((r) => (r.id === id ? updated : r)) });
    const assignees = Object.entries(prev.doc.assignments).filter(([, a]) => a.roleId === id).map(([u]) => u);
    await this.bumpRevisions(ctx, assignees);
    await AuditService.record(ctx, {
      action: "role.updated",
      entityType: "custom_role",
      entityId: id,
      reason: input.reason,
      beforeData: { name: existing.name, templateRole: existing.templateRole, permissions: existing.permissions, revision: existing.revision },
      afterData: { name: updated.name, templateRole: updated.templateRole, permissions, revision: updated.revision }
    });
    return updated;
  }

  static async setRoleStatus(ctx: ServiceContext, roleId: string, status: "active" | "archived", rawInput: unknown) {
    assertAdminActor(ctx.actor);
    const id = assertValidUuid(roleId, "role");
    const { reason } = parseOrThrow(archiveSchema.safeParse(rawInput));
    const prev = await this.loadRegistry(ctx.db);
    const existing = prev.doc.roles.find((r) => r.id === id);
    if (!existing) throw new AppError("NOT_FOUND", "Role not found.", 404);
    const updated = { ...existing, status, revision: existing.revision + 1, updatedAt: new Date().toISOString(), updatedBy: ctx.actor.userId };
    await this.saveRegistry(ctx, prev, { ...prev.doc, roles: prev.doc.roles.map((r) => (r.id === id ? updated : r)) });
    const assignees = Object.entries(prev.doc.assignments).filter(([, a]) => a.roleId === id).map(([u]) => u);
    await this.bumpRevisions(ctx, assignees);
    await AuditService.record(ctx, {
      action: status === "archived" ? "role.archived" : "role.restored",
      entityType: "custom_role",
      entityId: id,
      reason,
      afterData: { name: existing.name, status, affectedEmployees: assignees.length }
    });
    return updated;
  }

  static async assignRole(ctx: ServiceContext, rawUserId: string, rawInput: unknown) {
    assertAdminActor(ctx.actor);
    const userId = assertValidUuid(rawUserId, "employee");
    const input = parseOrThrow(assignSchema.safeParse(rawInput));
    if (userId === ctx.actor.userId) {
      throw new AppError("INVALID_OPERATION", "You cannot change your own role.", 400);
    }
    const profileRes = await ctx.db.from("profiles").select("id, role").eq("id", userId).maybeSingle<{ id: string; role: AppRole }>();
    if (profileRes.error || !profileRes.data) throw new AppError("NOT_FOUND", "Employee not found.", 404);
    if (profileRes.data.role === "admin") {
      throw new AppError("FORBIDDEN", "Admin profiles keep the protected Admin role and cannot take a custom role.", 403);
    }
    const prev = await this.loadRegistry(ctx.db);
    const before = prev.doc.assignments[userId] ?? null;
    const assignments = { ...prev.doc.assignments };
    if (input.roleId) {
      const role = prev.doc.roles.find((r) => r.id === input.roleId);
      if (!role) throw new AppError("NOT_FOUND", "Role not found.", 404);
      if (role.status !== "active") throw new AppError("INVALID_OPERATION", "Archived roles cannot be assigned.", 400);
      assignments[userId] = { roleId: role.id, assignedAt: new Date().toISOString(), assignedBy: ctx.actor.userId, reason: input.reason };
    } else {
      delete assignments[userId];
    }
    await this.saveRegistry(ctx, prev, { ...prev.doc, assignments });
    await this.bumpRevisions(ctx, [userId]);
    await AuditService.record(ctx, {
      action: input.roleId ? "role.assigned" : "role.unassigned",
      entityType: "profile",
      entityId: userId,
      reason: input.reason,
      beforeData: before ? { roleId: before.roleId } : null,
      afterData: input.roleId ? { roleId: input.roleId } : null
    });
    return { userId, roleId: input.roleId };
  }

  /** Effective access for one employee, explained per action, without any confidential field values. */
  static async getAccessPreview(ctx: ServiceContext, rawUserId: string): Promise<AccessPreview> {
    assertAdminActor(ctx.actor);
    const userId = assertValidUuid(rawUserId, "employee");
    const profileRes = await ctx.db
      .from("profiles")
      .select("id, full_name, employee_code, role, team_id, department_id, reporting_manager_id, employment_status, account_status, archived_at, permission_revision")
      .eq("id", userId)
      .maybeSingle<{
        id: string;
        full_name: string;
        employee_code: string | null;
        role: AppRole;
        team_id: string | null;
        department_id: string | null;
        reporting_manager_id: string | null;
        employment_status: string;
        account_status: string | null;
        archived_at: string | null;
        permission_revision: number | null;
      }>();
    if (profileRes.error || !profileRes.data) throw new AppError("NOT_FOUND", "Employee not found.", 404);
    const p = profileRes.data;

    const [roleRes, ovrRes, registry] = await Promise.all([
      ctx.db.from("role_permissions").select("action, scope").eq("role", p.role),
      ctx.db.from("employee_permission_overrides").select("action, mode, scope, effective_from, expires_at").eq("user_id", userId),
      this.loadRegistry(ctx.db)
    ]);
    const customRole = this.resolveAssignedRole(registry.doc, userId);
    const featureRows = await PermissionService.loadFeatureRows(ctx.db);
    const { unavailableFeatures, blockedActions } = summarizeUnavailable(
      resolveFeatureAvailability(featureRows, {
        userId,
        role: p.role,
        customRoleId: customRole?.id ?? null,
        teamId: p.team_id,
        departmentId: p.department_id
      })
    );
    const base = {
      blockedActions,
      role: p.role,
      employmentStatus: p.employment_status,
      accountStatus: p.account_status,
      archived: Boolean(p.archived_at),
      roleRows: (roleRes.data ?? []) as Array<{ action: string; scope: AccessScope }>,
      overrides: (ovrRes.data ?? []) as ResolverOverride[],
      customRole
    };
    const now = resolveEffectiveAccess(base);
    const ifActive = resolveEffectiveAccess({ ...base, ignoreEligibility: true });

    const mkActor = (scopes: Record<string, AccessScope>, active: boolean): ActorContext => ({
      userId: p.id,
      email: "",
      fullName: p.full_name,
      role: p.role,
      teamId: p.team_id,
      reportingManagerId: p.reporting_manager_id,
      employmentStatus: active ? "active" : (p.employment_status as ActorContext["employmentStatus"]),
      mustChangePassword: false,
      effectivePermissions: scopes,
      unavailableFeatures,
      customRole: customRole ? { id: customRole.id, name: customRole.name } : null
    });
    const actorNow = mkActor(now.scopes, now.eligible);
    const actorIfActive = mkActor(ifActive.scopes, true);
    const pages = PAGE_REGISTRY.filter((pg) => !pg.path.includes("[")).map((pg) => ({
      path: pg.path,
      label: pg.label,
      module: pg.module,
      allowedNow: now.eligible && canAccessPageDefinition(actorNow, pg),
      allowedIfActive: canAccessPageDefinition(actorIfActive, pg)
    }));
    const role = customRole ? registry.doc.roles.find((r) => r.id === customRole.id) : undefined;

    return {
      profile: {
        id: p.id,
        fullName: p.full_name,
        employeeCode: p.employee_code,
        templateRole: p.role,
        employmentStatus: p.employment_status,
        accountStatus: p.account_status
      },
      customRole: customRole ? { id: customRole.id, name: role?.name ?? customRole.name, status: role?.status ?? "removed" } : null,
      eligible: now.eligible,
      permissionRevision: Number(p.permission_revision ?? 1),
      decisions: now.decisions,
      decisionsIfActive: ifActive.decisions,
      pages
    };
  }

  /** Minimal people list for access administration (no private fields). */
  static async listPeople(ctx: ServiceContext): Promise<AccessPerson[]> {
    assertAdminActor(ctx.actor);
    const res = await ctx.db
      .from("profiles")
      .select("id, full_name, employee_code, role, team_id, reporting_manager_id, employment_status, account_status, archived_at, designation")
      .order("full_name", { ascending: true })
      .limit(1000);
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load employees.", 500, res.error.message);
    return (res.data ?? []) as AccessPerson[];
  }

  /** Map of userId -> custom role name, for directory listings. */
  static async listAssignments(ctx: ServiceContext): Promise<Record<string, { roleId: string; roleName: string }>> {
    assertAdminActor(ctx.actor);
    const { doc } = await this.loadRegistry(ctx.db);
    const out: Record<string, { roleId: string; roleName: string }> = {};
    for (const [userId, a] of Object.entries(doc.assignments)) {
      out[userId] = { roleId: a.roleId, roleName: doc.roles.find((r) => r.id === a.roleId)?.name ?? "Removed role" };
    }
    return out;
  }
}
