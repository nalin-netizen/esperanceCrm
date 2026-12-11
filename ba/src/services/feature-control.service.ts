/**
 * Admin Feature Control.
 *
 * Reads and writes `feature_configurations` (migration 0035) and explains the
 * effect through the same resolver that guards every request
 * (`resolveFeatureAvailability` -> `PermissionService.resolveActorAccess`).
 * There is no second authorization system: this only switches features off or
 * back on; permissions still come from roles, custom roles and overrides.
 */
import { z } from "zod";
import {
  FEATURE_REGISTRY,
  FEATURE_SCOPE_TYPES,
  featureDependents,
  getFeature,
  requirePermission,
  resolveFeatureAvailability,
  summarizeUnavailable,
  type FeatureConfigRow,
  type FeatureScopeType,
  type FeatureStatus,
  type FeatureSubject
} from "@ba/authorization";
import { ALL_ROLES } from "@ba/config";
import { isSupabaseConfigured } from "@ba/integrations";
import { AppError } from "@ba/utils";
import { AuditService } from "./audit.service";
import { assertValidUuid, parseOrThrow, type ServiceContext } from "./base";
import { CustomRoleService } from "./custom-role.service";
import { PermissionService } from "./permission.service";

type Row = Record<string, unknown>;

const changeSchema = z
  .object({
    featureKey: z.string().trim().min(1).max(120),
    scopeType: z.enum(FEATURE_SCOPE_TYPES),
    scopeRef: z.string().trim().max(120).optional().nullable(),
    mode: z.enum(["enabled", "disabled", "inherit"]),
    reason: z.string().trim().min(3, "Give a reason of at least 3 characters.").max(500),
    effectiveFrom: z.string().datetime({ offset: true }).optional().nullable(),
    expiresAt: z.string().datetime({ offset: true }).optional().nullable()
  })
  .refine((v) => !v.expiresAt || !v.effectiveFrom || Date.parse(v.expiresAt) > Date.parse(v.effectiveFrom), {
    message: "Expiry must be after the start date.",
    path: ["expiresAt"]
  });

export type FeatureChangeInput = z.infer<typeof changeSchema>;

export interface FeatureConfigView {
  featureKey: string;
  scopeType: FeatureScopeType;
  scopeRef: string;
  scopeLabel: string;
  mode: "enabled" | "disabled";
  reason: string;
  effectiveFrom: string;
  expiresAt: string | null;
  version: number;
  updatedAt: string;
  updatedByName: string | null;
  state: "active" | "scheduled" | "expired";
}

export interface FeatureOverviewItem {
  key: string;
  kind: string;
  label: string;
  description: string;
  parent: string | null;
  protected: boolean;
  dependsOn: string[];
  dependents: string[];
  pages: string[];
  actionCount: number;
  childCount: number;
  orgStatus: FeatureStatus;
  configs: FeatureConfigView[];
}

export interface FeatureImpact {
  featureKey: string;
  scopeLabel: string;
  current: string;
  proposed: string;
  affectedEmployees: number;
  employeesLosingAccess: number;
  employeesGainingAccess: number;
  newlyBlockedFeatures: string[];
  newlyUnblockedFeatures: string[];
  blockedPermissionActions: string[];
  warnings: string[];
}

export interface FeatureHistoryEntry {
  id: number;
  featureKey: string;
  featureLabel: string;
  scopeType: string;
  scopeRef: string;
  scopeLabel: string;
  previousMode: string | null;
  newMode: string | null;
  reason: string;
  restoredFrom: number | null;
  changedByName: string | null;
  changedAt: string;
}

interface SubjectProfile extends FeatureSubject {
  userId: string;
  name: string;
}

function rowState(r: { effective_from?: unknown; expires_at?: unknown }, now: number): FeatureConfigView["state"] {
  if (r.expires_at && Date.parse(String(r.expires_at)) <= now) return "expired";
  if (r.effective_from && Date.parse(String(r.effective_from)) > now) return "scheduled";
  return "active";
}

function describe(mode: string | null | undefined): string {
  return mode === "enabled" ? "Enabled" : mode === "disabled" ? "Disabled" : "Inherit";
}

export class FeatureControlService {
  private static assertAdmin(ctx: ServiceContext) {
    requirePermission(ctx.actor, "settings:manage");
  }

  /** All rows (admin sees employee rows too through RLS). */
  private static async loadRows(ctx: ServiceContext): Promise<Row[]> {
    const res = await ctx.db
      .from("feature_configurations")
      .select("id, feature_key, scope_type, scope_ref, mode, reason, effective_from, expires_at, version, updated_at, updated_by")
      .order("updated_at", { ascending: false });
    if (res.error) {
      const code = (res.error as { code?: string }).code ?? "";
      if (code === "42P01" || code === "PGRST205") {
        throw new AppError("FEATURE_CONTROL_UNAVAILABLE", "Feature Control is not set up in the database yet (migration 0035).", 503);
      }
      throw new AppError("DATABASE_ERROR", "Unable to load feature configuration.", 500, res.error.message);
    }
    return (res.data ?? []) as Row[];
  }

  private static async scopeLabels(ctx: ServiceContext, rows: Array<{ scope_type: unknown; scope_ref: unknown }>) {
    const labels = new Map<string, string>();
    const ids = (t: string) => [...new Set(rows.filter((r) => r.scope_type === t).map((r) => String(r.scope_ref)))].filter(Boolean);
    const empIds = ids("employee");
    const teamIds = ids("team");
    const deptIds = ids("department");
    const [emp, teams, depts, registry] = await Promise.all([
      empIds.length ? ctx.db.from("profiles").select("id, full_name, employee_code").in("id", empIds) : Promise.resolve({ data: [] }),
      teamIds.length ? ctx.db.from("teams").select("id, name").in("id", teamIds) : Promise.resolve({ data: [] }),
      deptIds.length ? ctx.db.from("departments").select("id, name").in("id", deptIds) : Promise.resolve({ data: [] }),
      ids("custom_role").length ? CustomRoleService.loadRegistry(ctx.db) : Promise.resolve(null)
    ]);
    for (const p of (emp.data ?? []) as Row[]) labels.set(`employee:${String(p.id)}`, `${String(p.full_name)} (${String(p.employee_code ?? "")})`);
    for (const t of (teams.data ?? []) as Row[]) labels.set(`team:${String(t.id)}`, `Team: ${String(t.name)}`);
    for (const d of (depts.data ?? []) as Row[]) labels.set(`department:${String(d.id)}`, `Department: ${String(d.name)}`);
    for (const r of registry?.doc.roles ?? []) labels.set(`custom_role:${r.id}`, `Custom role: ${r.name}`);
    return (type: string, ref: string): string => {
      if (type === "org") return "Whole organisation";
      if (type === "role") return `Role: ${ref.replace(/_/g, " ")}`;
      return labels.get(`${type}:${ref}`) ?? `${type}: ${ref}`;
    };
  }

  private static async names(ctx: ServiceContext, ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const uniq = [...new Set(ids.filter(Boolean))];
    if (!uniq.length) return out;
    const res = await ctx.db.from("profiles").select("id, full_name").in("id", uniq);
    for (const p of (res.data ?? []) as Row[]) out.set(String(p.id), String(p.full_name));
    return out;
  }

  /** Registry tree with organisation-level status and every saved setting. */
  static async overview(ctx: ServiceContext): Promise<{ items: FeatureOverviewItem[]; totals: Record<string, number> }> {
    this.assertAdmin(ctx);
    const rows = await this.loadRows(ctx);
    const now = Date.now();
    const label = await this.scopeLabels(ctx, rows as Array<{ scope_type: unknown; scope_ref: unknown }>);
    const who = await this.names(ctx, rows.map((r) => String(r.updated_by ?? "")));
    const orgStatus = resolveFeatureAvailability(rows as unknown as FeatureConfigRow[], { role: "__org__" }, now);

    const items: FeatureOverviewItem[] = FEATURE_REGISTRY.map((f) => ({
      key: f.key,
      kind: f.kind,
      label: f.label,
      description: f.description,
      parent: f.parent ?? null,
      protected: Boolean(f.protected),
      dependsOn: f.dependsOn,
      dependents: featureDependents(f.key).filter((k) => getFeature(k)?.kind !== "action"),
      pages: f.pages,
      actionCount: f.actions.length,
      childCount: FEATURE_REGISTRY.filter((c) => c.parent === f.key).length,
      orgStatus: orgStatus.get(f.key)!,
      configs: rows
        .filter((r) => r.feature_key === f.key)
        .map((r) => ({
          featureKey: f.key,
          scopeType: r.scope_type as FeatureScopeType,
          scopeRef: String(r.scope_ref ?? ""),
          scopeLabel: label(String(r.scope_type), String(r.scope_ref ?? "")),
          mode: r.mode as "enabled" | "disabled",
          reason: String(r.reason ?? ""),
          effectiveFrom: String(r.effective_from),
          expiresAt: r.expires_at ? String(r.expires_at) : null,
          version: Number(r.version ?? 1),
          updatedAt: String(r.updated_at),
          updatedByName: r.updated_by ? who.get(String(r.updated_by)) ?? null : null,
          state: rowState(r, now)
        }))
    }));
    const live = rows.filter((r) => rowState(r, now) === "active");
    return {
      items,
      totals: {
        modules: FEATURE_REGISTRY.filter((f) => f.kind === "module").length,
        pageGroups: FEATURE_REGISTRY.filter((f) => f.kind === "page").length,
        actions: FEATURE_REGISTRY.filter((f) => f.kind === "action").length,
        systemFeatures: FEATURE_REGISTRY.filter((f) => f.kind === "system").length,
        settings: rows.length,
        activeSettings: live.length,
        orgDisabled: [...orgStatus.values()].filter((s) => !s.available).length
      }
    };
  }

  /** Options for the scope selector (employees come from the employee picker). */
  static async scopeOptions(ctx: ServiceContext) {
    this.assertAdmin(ctx);
    const [teams, depts, registry] = await Promise.all([
      ctx.db.from("teams").select("id, name").order("name"),
      ctx.db.from("departments").select("id, name").order("name"),
      CustomRoleService.loadRegistry(ctx.db)
    ]);
    return {
      roles: ALL_ROLES.map((r) => ({ value: r, label: r.replace(/_/g, " ") })),
      customRoles: registry.doc.roles.filter((r) => r.status !== "archived").map((r) => ({ value: r.id, label: r.name })),
      teams: ((teams.data ?? []) as Row[]).map((t) => ({ value: String(t.id), label: String(t.name) })),
      departments: ((depts.data ?? []) as Row[]).map((d) => ({ value: String(d.id), label: String(d.name) }))
    };
  }

  private static async validate(ctx: ServiceContext, raw: unknown): Promise<FeatureChangeInput & { scopeRef: string }> {
    const input = parseOrThrow(changeSchema.safeParse(raw));
    const feature = getFeature(input.featureKey);
    if (!feature) throw new AppError("VALIDATION_ERROR", "Unknown feature.", 400);
    if (feature.protected) {
      throw new AppError("PROTECTED_FEATURE", `${feature.label} is a protected capability and cannot be switched off.`, 400);
    }
    const ref = (input.scopeRef ?? "").trim();
    switch (input.scopeType) {
      case "org":
        if (ref) throw new AppError("VALIDATION_ERROR", "Organisation scope takes no reference.", 400);
        break;
      case "role":
        if (!(ALL_ROLES as readonly string[]).includes(ref)) throw new AppError("VALIDATION_ERROR", "Choose a role.", 400);
        if (ref === "admin" && input.mode === "disabled" && feature.kind !== "action" && feature.kind !== "system" && feature.key === "people") {
          throw new AppError("VALIDATION_ERROR", "Employee Management cannot be switched off for Admins: it holds account controls.", 400);
        }
        break;
      case "custom_role": {
        const reg = await CustomRoleService.loadRegistry(ctx.db);
        if (!reg.doc.roles.some((r) => r.id === ref)) throw new AppError("VALIDATION_ERROR", "Choose a custom role.", 400);
        break;
      }
      case "department":
      case "team":
      case "employee": {
        assertValidUuid(ref, input.scopeType);
        const table = input.scopeType === "employee" ? "profiles" : input.scopeType === "team" ? "teams" : "departments";
        const res = await ctx.db.from(table).select("id").eq("id", ref).maybeSingle();
        if (!res.data) throw new AppError("VALIDATION_ERROR", `That ${input.scopeType} does not exist.`, 400);
        break;
      }
    }
    return { ...input, scopeRef: ref };
  }

  /** Active, non-archived employees the change would apply to. */
  private static async subjects(ctx: ServiceContext, scopeType: FeatureScopeType, scopeRef: string): Promise<SubjectProfile[]> {
    let q = ctx.db
      .from("profiles")
      .select("id, full_name, role, team_id, department_id, employment_status")
      .in("employment_status", ["active", "on_notice"])
      .is("archived_at", null)
      .limit(2000);
    if (scopeType === "role") q = q.eq("role", scopeRef);
    if (scopeType === "team") q = q.eq("team_id", scopeRef);
    if (scopeType === "department") q = q.eq("department_id", scopeRef);
    if (scopeType === "employee") q = q.eq("id", scopeRef);
    const [res, registry] = await Promise.all([q, CustomRoleService.loadRegistry(ctx.db)]);
    let people = ((res.data ?? []) as Row[]).map((p) => ({
      userId: String(p.id),
      name: String(p.full_name),
      role: String(p.role),
      teamId: p.team_id ? String(p.team_id) : null,
      departmentId: p.department_id ? String(p.department_id) : null,
      customRoleId: CustomRoleService.resolveAssignedRole(registry.doc, String(p.id))?.id ?? null
    }));
    if (scopeType === "custom_role") people = people.filter((p) => p.customRoleId === scopeRef);
    return people;
  }

  private static simulate(rows: FeatureConfigRow[], input: FeatureChangeInput & { scopeRef: string }): FeatureConfigRow[] {
    const rest = rows.filter(
      (r) => !(r.feature_key === input.featureKey && r.scope_type === input.scopeType && r.scope_ref === input.scopeRef)
    );
    if (input.mode === "inherit") return rest;
    return [
      ...rest,
      {
        feature_key: input.featureKey,
        scope_type: input.scopeType,
        scope_ref: input.scopeRef,
        mode: input.mode,
        effective_from: input.effectiveFrom ?? null,
        expires_at: input.expiresAt ?? null
      }
    ];
  }

  /** What would change, without saving anything. */
  static async preview(ctx: ServiceContext, raw: unknown): Promise<FeatureImpact> {
    this.assertAdmin(ctx);
    const input = await this.validate(ctx, raw);
    const rows = (await this.loadRows(ctx)) as unknown as FeatureConfigRow[];
    const next = this.simulate(rows, input);
    const people = await this.subjects(ctx, input.scopeType, input.scopeRef);
    const label = await this.scopeLabels(ctx, [{ scope_type: input.scopeType, scope_ref: input.scopeRef }]);
    const existing = rows.find(
      (r) => r.feature_key === input.featureKey && r.scope_type === input.scopeType && r.scope_ref === input.scopeRef
    );

    let losing = 0;
    let gaining = 0;
    const newlyBlocked = new Set<string>();
    const newlyUnblocked = new Set<string>();
    const actions = new Set<string>();
    const sample: FeatureSubject[] = people.length ? people : [{ role: "__org__" }];
    for (const p of sample) {
      const before = summarizeUnavailable(resolveFeatureAvailability(rows, p));
      const after = summarizeUnavailable(resolveFeatureAvailability(next, p));
      const b = new Set(before.unavailableFeatures);
      const a = new Set(after.unavailableFeatures);
      let lost = false;
      let gained = false;
      for (const k of a) if (!b.has(k)) { newlyBlocked.add(k); lost = true; }
      for (const k of b) if (!a.has(k)) { newlyUnblocked.add(k); gained = true; }
      for (const act of after.blockedActions) if (!before.blockedActions.has(act)) actions.add(act);
      if (people.length && lost) losing += 1;
      if (people.length && gained) gaining += 1;
    }

    const warnings: string[] = [];
    const feature = getFeature(input.featureKey)!;
    if (input.mode === "disabled") {
      warnings.push("Existing records are kept. People lose access to the screens and actions listed, on their next request.");
      if (feature.key === "documents" || feature.key === "hr_onboarding") {
        warnings.push("Employee onboarding needs document upload; finish in-progress onboardings first.");
      }
      if (feature.key === "reminders") warnings.push("Due reminders are held, not deleted, and are sent if Reminders is switched back on.");
    }
    if (input.mode === "enabled" && input.scopeType !== "org") {
      const orgOff = rows.some((r) => r.feature_key === input.featureKey && r.scope_type === "org" && r.mode === "disabled");
      if (orgOff) warnings.push("This feature is disabled for the whole organisation, which cannot be overridden at a narrower scope.");
    }
    if (input.mode === "enabled") warnings.push("Enabling a feature never grants permissions; roles and overrides still decide who can use it.");

    return {
      featureKey: input.featureKey,
      scopeLabel: label(input.scopeType, input.scopeRef),
      current: describe(existing?.mode),
      proposed: describe(input.mode),
      affectedEmployees: people.length,
      employeesLosingAccess: losing,
      employeesGainingAccess: gaining,
      newlyBlockedFeatures: [...newlyBlocked].filter((k) => getFeature(k)?.kind !== "action").sort(),
      newlyUnblockedFeatures: [...newlyUnblocked].filter((k) => getFeature(k)?.kind !== "action").sort(),
      blockedPermissionActions: [...actions].sort(),
      warnings
    };
  }

  /** Saves one setting (or removes it with mode "inherit"); history is written in the same transaction. */
  static async apply(ctx: ServiceContext, raw: unknown, restoredFrom: number | null = null): Promise<{ historyId: number }> {
    this.assertAdmin(ctx);
    const input = await this.validate(ctx, raw);
    let historyId: number;
    if (isSupabaseConfigured()) {
      const res = await ctx.db.rpc("rpc_set_feature_configuration", {
        p_feature_key: input.featureKey,
        p_scope_type: input.scopeType,
        p_scope_ref: input.scopeRef,
        p_mode: input.mode,
        p_reason: input.reason,
        p_effective_from: input.effectiveFrom ?? null,
        p_expires_at: input.expiresAt ?? null,
        p_restored_from: restoredFrom
      });
      if (res.error) {
        const msg = res.error.message ?? "";
        if (/42501|Only an active Admin|Protected/.test(msg)) throw new AppError("FORBIDDEN", "Not allowed to change this feature.", 403);
        throw new AppError("DATABASE_ERROR", "Unable to save the feature setting.", 500, msg);
      }
      historyId = Number(res.data);
    } else {
      historyId = await this.applyLocal(ctx, input, restoredFrom);
    }
    await AuditService.record(ctx, {
      action: "feature_control.changed",
      entityType: "feature_configuration",
      entityId: null,
      reason: input.reason,
      afterData: {
        feature_key: input.featureKey,
        scope_type: input.scopeType,
        scope_ref: input.scopeRef,
        mode: input.mode,
        effective_from: input.effectiveFrom ?? null,
        expires_at: input.expiresAt ?? null,
        history_id: historyId,
        restored_from: restoredFrom
      }
    });
    return { historyId };
  }

  /** Local development / test store: same semantics as rpc_set_feature_configuration. */
  private static async applyLocal(ctx: ServiceContext, input: FeatureChangeInput & { scopeRef: string }, restoredFrom: number | null) {
    const prevRes = await ctx.db
      .from("feature_configurations")
      .select("*")
      .eq("feature_key", input.featureKey)
      .eq("scope_type", input.scopeType)
      .eq("scope_ref", input.scopeRef)
      .maybeSingle();
    const prev = prevRes.data as Row | null;
    const nowIso = new Date().toISOString();
    if (input.mode === "inherit") {
      if (prev) await ctx.db.from("feature_configurations").delete().eq("id", prev.id);
    } else if (prev) {
      await ctx.db
        .from("feature_configurations")
        .update({
          mode: input.mode,
          reason: input.reason,
          effective_from: input.effectiveFrom ?? nowIso,
          expires_at: input.expiresAt ?? null,
          version: Number(prev.version ?? 1) + 1,
          updated_by: ctx.actor.userId,
          updated_at: nowIso
        })
        .eq("id", prev.id);
    } else {
      await ctx.db.from("feature_configurations").insert({
        id: crypto.randomUUID(),
        feature_key: input.featureKey,
        scope_type: input.scopeType,
        scope_ref: input.scopeRef,
        mode: input.mode,
        reason: input.reason,
        effective_from: input.effectiveFrom ?? nowIso,
        expires_at: input.expiresAt ?? null,
        version: 1,
        created_by: ctx.actor.userId,
        updated_by: ctx.actor.userId,
        created_at: nowIso,
        updated_at: nowIso
      });
    }
    const all = await ctx.db.from("feature_configuration_history").select("id");
    const id = ((all.data ?? []) as Row[]).reduce((m, r) => Math.max(m, Number(r.id)), 0) + 1;
    await ctx.db.from("feature_configuration_history").insert({
      id,
      feature_key: input.featureKey,
      scope_type: input.scopeType,
      scope_ref: input.scopeRef,
      previous_mode: prev?.mode ?? null,
      new_mode: input.mode === "inherit" ? null : input.mode,
      previous_window: prev ? { effective_from: prev.effective_from, expires_at: prev.expires_at } : null,
      new_window: input.mode === "inherit" ? null : { effective_from: input.effectiveFrom ?? nowIso, expires_at: input.expiresAt ?? null },
      reason: input.reason,
      restored_from: restoredFrom,
      changed_by: ctx.actor.userId,
      changed_at: nowIso
    });
    return id;
  }

  static async history(ctx: ServiceContext, filters: { q?: string; limit?: number } = {}): Promise<FeatureHistoryEntry[]> {
    this.assertAdmin(ctx);
    const res = await ctx.db
      .from("feature_configuration_history")
      .select("*")
      .order("id", { ascending: false })
      .limit(Math.min(filters.limit ?? 200, 500));
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load change history.", 500, res.error.message);
    const rows = (res.data ?? []) as Row[];
    const label = await this.scopeLabels(ctx, rows as Array<{ scope_type: unknown; scope_ref: unknown }>);
    const who = await this.names(ctx, rows.map((r) => String(r.changed_by ?? "")));
    const q = (filters.q ?? "").trim().toLowerCase();
    return rows
      .map((r) => ({
        id: Number(r.id),
        featureKey: String(r.feature_key),
        featureLabel: getFeature(String(r.feature_key))?.label ?? String(r.feature_key),
        scopeType: String(r.scope_type),
        scopeRef: String(r.scope_ref ?? ""),
        scopeLabel: label(String(r.scope_type), String(r.scope_ref ?? "")),
        previousMode: r.previous_mode ? String(r.previous_mode) : null,
        newMode: r.new_mode ? String(r.new_mode) : null,
        reason: String(r.reason ?? ""),
        restoredFrom: r.restored_from == null ? null : Number(r.restored_from),
        changedByName: r.changed_by ? who.get(String(r.changed_by)) ?? null : null,
        changedAt: String(r.changed_at)
      }))
      .filter((e) => !q || `${e.featureKey} ${e.featureLabel} ${e.scopeLabel} ${e.reason} ${e.changedByName ?? ""}`.toLowerCase().includes(q));
  }

  /** Puts a setting back to what it was before history entry `historyId`, as a new change. */
  static async restore(ctx: ServiceContext, historyId: number, reason: string) {
    this.assertAdmin(ctx);
    const res = await ctx.db.from("feature_configuration_history").select("*").eq("id", historyId).maybeSingle();
    const h = res.data as Row | null;
    if (!h) throw new AppError("NOT_FOUND", "History entry not found.", 404);
    const win = (h.previous_window ?? null) as { effective_from?: string; expires_at?: string | null } | null;
    const expired = win?.expires_at ? Date.parse(win.expires_at) <= Date.now() : false;
    return this.apply(
      ctx,
      {
        featureKey: h.feature_key,
        scopeType: h.scope_type,
        scopeRef: h.scope_ref,
        mode: h.previous_mode && !expired ? h.previous_mode : "inherit",
        reason,
        expiresAt: h.previous_mode && !expired ? win?.expires_at ?? null : null
      },
      historyId
    );
  }

  /** Effective availability for one employee (feature states only; none of their records). */
  static async effectiveForEmployee(ctx: ServiceContext, userId: string) {
    this.assertAdmin(ctx);
    assertValidUuid(userId, "employee");
    const [rows, people] = await Promise.all([this.loadRows(ctx), this.subjects(ctx, "employee", userId)]);
    const person = people[0];
    if (!person) throw new AppError("NOT_FOUND", "Active employee not found.", 404);
    const status = resolveFeatureAvailability(rows as unknown as FeatureConfigRow[], person);
    return {
      name: person.name,
      role: person.role,
      customRoleId: person.customRoleId,
      features: FEATURE_REGISTRY.filter((f) => f.kind !== "action").map((f) => ({ key: f.key, label: f.label, kind: f.kind, ...status.get(f.key)! }))
    };
  }
}
