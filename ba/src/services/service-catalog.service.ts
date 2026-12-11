/**
 * Service catalogue (migration 0038): categories, services, deliverables and
 * effective-dated catalogue pricing. Extends the original `services` table.
 *
 * Catalogue prices are guidance only: they never become a client quotation.
 * Only people allowed commercial values (client:read_commercial) or Admin see them; the database
 * enforces the same rule on service_pricing_versions.
 */
import { z } from "zod";
import { assertFeatureAvailable, canPerform, requirePermission } from "@ba/authorization";
import { isSupabaseConfigured } from "@ba/integrations";
import { AppError } from "@ba/utils";
import { AuditService } from "./audit.service";
import { assertValidUuid, parseOrThrow, type ServiceContext } from "./base";

import {
  SERVICE_BILLING_MODELS,
  SERVICE_BILLING_LABELS,
  type ServiceBillingModel
} from "../config/service-constants";
export { SERVICE_BILLING_MODELS, SERVICE_BILLING_LABELS, type ServiceBillingModel };

type Row = Record<string, unknown>;

export interface ServiceDeliverable {
  id: string;
  name: string;
  description: string | null;
  defaultQuantity: number | null;
  unit: string | null;
  displayOrder: number;
}

export interface ServiceWorkflowTemplate {
  id: string;
  serviceId: string;
  taskTitle: string;
  description: string | null;
  workType: string;
  acceptanceCriteria: string | null;
  estimatedMinutes: number | null;
  defaultRoleHint: string | null;
  relativeDueDays: number;
  reviewRequired: boolean;
  displayOrder: number;
  isActive: boolean;
}

export interface ServiceBusinessReportRow {
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  categoryName: string | null;
  departmentName: string | null;
  leadsCount: number;
  prospectsCount: number;
  openDealsCount: number;
  wonDealsCount: number;
  proposalsCount: number;
  acceptedProposalsCount: number;
  allocatedDealValuePaise: number;
  wonRevenuePaise: number;
  activeProjectsCount: number;
  completedProjectsCount: number;
}

export interface ServiceBusinessReport {
  overallUniqueLeads: number;
  overallUniqueProspects: number;
  overallDealsCount: number;
  overallWonDealsCount: number;
  overallWonValuePaise: number;
  rows: ServiceBusinessReportRow[];
}

export interface ServicePrice {
  version: number;
  billingModel: ServiceBillingModel;
  basePricePaise: number | null;
  minimumValuePaise: number | null;
  currency: string;
  taxNote: string | null;
  effectiveFrom: string;
  reason: string;
  createdAt: string;
}

export interface CatalogService {
  id: string;
  code: string;
  name: string;
  categoryId: string | null;
  parentServiceId: string | null;
  description: string | null;
  details: string | null;
  serviceType: string | null;
  billingModel: ServiceBillingModel | null;
  estimatedDurationDays: number | null;
  departmentId: string | null;
  departmentName: string | null;
  teamId: string | null;
  defaultManagerId: string | null;
  displayOrder: number;
  isActive: boolean;
  archivedAt: string | null;
  deliverables: ServiceDeliverable[];
  workflowTemplates?: ServiceWorkflowTemplate[];
  /** Present only for callers allowed to see catalogue prices. */
  currentPrice?: ServicePrice | null;
  usage?: { leads: number; clientServices: number; deals: number; proposals: number; projects: number };
}

export interface CatalogCategory {
  id: string;
  name: string;
  description: string | null;
  displayOrder: number;
  isActive: boolean;
  archivedAt: string | null;
  services: CatalogService[];
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

const categorySchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2, "Category name is required.").max(80),
  description: optionalText(500),
  displayOrder: z.number().int().min(0).max(10_000).optional()
});

const serviceSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2, "Service name is required.").max(120),
  categoryId: z.string().uuid().nullable().optional(),
  parentServiceId: z.string().uuid().nullable().optional(),
  description: optionalText(500),
  details: optionalText(4000),
  serviceType: optionalText(80),
  billingModel: z.enum(SERVICE_BILLING_MODELS).nullable().optional(),
  estimatedDurationDays: z.number().int().min(1).max(3650).nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  teamId: z.string().uuid().nullable().optional(),
  defaultManagerId: z.string().uuid().nullable().optional(),
  displayOrder: z.number().int().min(0).max(10_000).optional()
});

const deliverablesSchema = z
  .array(
    z.object({
      name: z.string().trim().min(2, "Each deliverable needs a name.").max(160),
      description: optionalText(1000),
      defaultQuantity: z.number().positive().max(1_000_000).nullable().optional(),
      unit: optionalText(40)
    })
  )
  .max(50);

const workflowTemplateSchema = z
  .array(
    z.object({
      id: z.string().uuid().optional(),
      taskTitle: z.string().trim().min(2, "Task title must be at least 2 characters.").max(200),
      description: optionalText(2000),
      workType: z
        .string()
        .trim()
        .regex(/^[a-z][a-z0-9_]{1,39}$/, "Invalid work type")
        .default("general"),
      acceptanceCriteria: optionalText(2000),
      estimatedMinutes: z.number().int().positive().max(100_000).nullable().optional(),
      defaultRoleHint: optionalText(80),
      relativeDueDays: z.number().int().min(0).max(365).default(7),
      reviewRequired: z.boolean().default(true),
      isActive: z.boolean().default(true)
    })
  )
  .max(50);

const pricingSchema = z.object({
  billingModel: z.enum(SERVICE_BILLING_MODELS),
  basePricePaise: z.number().int().min(0).max(1_000_000_000_000).nullable().optional(),
  minimumValuePaise: z.number().int().min(0).max(1_000_000_000_000).nullable().optional(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code.").default("INR"),
  taxNote: optionalText(200),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date (YYYY-MM-DD).").optional(),
  reason: z.string().trim().min(3, "Give a reason of at least 3 characters.").max(500)
});

function mapService(r: Row, deliverables: ServiceDeliverable[], deptNames: Map<string, string>): CatalogService {
  const dept = r.department_id ? String(r.department_id) : null;
  return {
    id: String(r.id),
    code: String(r.code),
    name: String(r.name),
    categoryId: r.category_id ? String(r.category_id) : null,
    parentServiceId: r.parent_service_id ? String(r.parent_service_id) : null,
    description: (r.description as string | null) ?? null,
    details: (r.details as string | null) ?? null,
    serviceType: (r.service_type as string | null) ?? null,
    billingModel: (r.billing_model as ServiceBillingModel | null) ?? null,
    estimatedDurationDays: r.estimated_duration_days == null ? null : Number(r.estimated_duration_days),
    departmentId: dept,
    departmentName: dept ? deptNames.get(dept) ?? null : null,
    teamId: r.team_id ? String(r.team_id) : null,
    defaultManagerId: r.default_manager_id ? String(r.default_manager_id) : null,
    displayOrder: Number(r.display_order ?? 0),
    isActive: Boolean(r.is_active),
    archivedAt: (r.archived_at as string | null) ?? null,
    deliverables
  };
}

export class ServiceCatalogService {
  static canSeePrices(ctx: ServiceContext): boolean {
    return canPerform(ctx.actor, "service:configure_pricing") || canPerform(ctx.actor, "client:read_commercial");
  }

  /**
   * Catalogue grouped by category. `selectable` returns only active, non-archived
   * services in active categories (what a lead form may offer).
   */
  static async list(
    ctx: ServiceContext,
    opts: { selectable?: boolean; withUsage?: boolean } = {}
  ): Promise<{ categories: CatalogCategory[]; uncategorised: CatalogService[] }> {
    requirePermission(ctx.actor, "service:read");
    assertFeatureAvailable(ctx.actor, "services");
    const [catRes, svcRes, delRes, deptRes, wfRes] = await Promise.all([
      ctx.db.from("service_categories").select("*").order("display_order", { ascending: true }).order("name"),
      ctx.db.from("services").select("*").order("display_order", { ascending: true }).order("name"),
      ctx.db.from("service_deliverables").select("*").order("display_order", { ascending: true }),
      ctx.db.from("departments").select("id, name"),
      ctx.db.from("service_workflow_templates").select("*").order("display_order", { ascending: true })
    ]);
    if (catRes.error || svcRes.error) {
      throw new AppError("DATABASE_ERROR", "Unable to load the service catalogue.", 500, catRes.error?.message ?? svcRes.error?.message);
    }
    const deptNames = new Map(((deptRes.data ?? []) as Row[]).map((d) => [String(d.id), String(d.name)]));
    const wfByService = new Map<string, ServiceWorkflowTemplate[]>();
    for (const w of (wfRes.data ?? []) as Row[]) {
      const sid = String(w.service_id);
      const list = wfByService.get(sid) ?? [];
      list.push({
        id: String(w.id),
        serviceId: sid,
        taskTitle: String(w.task_title),
        description: (w.description as string | null) ?? null,
        workType: String(w.work_type ?? "general"),
        acceptanceCriteria: (w.acceptance_criteria as string | null) ?? null,
        estimatedMinutes: w.estimated_minutes == null ? null : Number(w.estimated_minutes),
        defaultRoleHint: (w.default_role_hint as string | null) ?? null,
        relativeDueDays: Number(w.relative_due_days ?? 7),
        reviewRequired: w.review_required !== false,
        displayOrder: Number(w.display_order ?? 0),
        isActive: w.is_active !== false
      });
      wfByService.set(sid, list);
    }
    const delByService = new Map<string, ServiceDeliverable[]>();
    for (const d of (delRes.data ?? []) as Row[]) {
      const list = delByService.get(String(d.service_id)) ?? [];
      list.push({
        id: String(d.id),
        name: String(d.name),
        description: (d.description as string | null) ?? null,
        defaultQuantity: d.default_quantity == null ? null : Number(d.default_quantity),
        unit: (d.unit as string | null) ?? null,
        displayOrder: Number(d.display_order ?? 0)
      });
      delByService.set(String(d.service_id), list);
    }

    let categories: CatalogCategory[] = ((catRes.data ?? []) as Row[]).map((c) => ({
      id: String(c.id),
      name: String(c.name),
      description: (c.description as string | null) ?? null,
      displayOrder: Number(c.display_order ?? 0),
      isActive: Boolean(c.is_active),
      archivedAt: (c.archived_at as string | null) ?? null,
      services: []
    }));
    let services = ((svcRes.data ?? []) as Row[]).map((r) => ({
      ...mapService(r, delByService.get(String(r.id)) ?? [], deptNames),
      workflowTemplates: wfByService.get(String(r.id)) ?? []
    }));

    if (opts.selectable) {
      const liveCats = new Set(categories.filter((c) => c.isActive && !c.archivedAt).map((c) => c.id));
      services = services.filter((s) => s.isActive && !s.archivedAt && (!s.categoryId || liveCats.has(s.categoryId)));
      categories = categories.filter((c) => liveCats.has(c.id));
    }

    if (this.canSeePrices(ctx) && services.length) {
      const pr = await ctx.db
        .from("service_pricing_versions")
        .select("*")
        .in("service_id", services.map((s) => s.id))
        .order("version", { ascending: false });
      const today = new Date().toISOString().slice(0, 10);
      const current = new Map<string, ServicePrice>();
      for (const p of (pr.data ?? []) as Row[]) {
        const sid = String(p.service_id);
        if (current.has(sid) || String(p.effective_from) > today) continue;
        current.set(sid, {
          version: Number(p.version),
          billingModel: p.billing_model as ServiceBillingModel,
          basePricePaise: p.base_price_paise == null ? null : Number(p.base_price_paise),
          minimumValuePaise: p.minimum_value_paise == null ? null : Number(p.minimum_value_paise),
          currency: String(p.currency ?? "INR"),
          taxNote: (p.tax_note as string | null) ?? null,
          effectiveFrom: String(p.effective_from),
          reason: String(p.reason ?? ""),
          createdAt: String(p.created_at)
        });
      }
      for (const s of services) s.currentPrice = current.get(s.id) ?? null;
    }

    if (opts.withUsage && services.length) {
      const [ls, cs, ds, ps, prj] = await Promise.all([
        ctx.db.from("lead_services").select("service_id").not("service_id", "is", null),
        ctx.db.from("client_services").select("service_id").not("service_id", "is", null),
        ctx.db.from("deal_service_items").select("service_id").not("service_id", "is", null),
        ctx.db.from("proposal_service_items").select("service_id").not("service_id", "is", null),
        ctx.db.from("project_services").select("service_id").not("service_id", "is", null)
      ]);
      const count = (rows: Row[]) => {
        const m = new Map<string, number>();
        for (const r of rows) if (r.service_id) m.set(String(r.service_id), (m.get(String(r.service_id)) ?? 0) + 1);
        return m;
      };
      const lm = count((ls.data ?? []) as Row[]);
      const cm = count((cs.data ?? []) as Row[]);
      const dm = count((ds.data ?? []) as Row[]);
      const pm = count((ps.data ?? []) as Row[]);
      const prjm = count((prj.data ?? []) as Row[]);
      for (const s of services) {
        s.usage = {
          leads: lm.get(s.id) ?? 0,
          clientServices: cm.get(s.id) ?? 0,
          deals: dm.get(s.id) ?? 0,
          proposals: pm.get(s.id) ?? 0,
          projects: prjm.get(s.id) ?? 0
        };
      }
    }

    const byCat = new Map(categories.map((c) => [c.id, c]));
    const uncategorised: CatalogService[] = [];
    for (const s of services) {
      const c = s.categoryId ? byCat.get(s.categoryId) : undefined;
      if (c) c.services.push(s);
      else uncategorised.push(s);
    }
    return { categories, uncategorised };
  }

  private static assertManager(ctx: ServiceContext) {
    requirePermission(ctx.actor, "service:manage");
    assertFeatureAvailable(ctx.actor, "services");
  }

  private static async loadService(ctx: ServiceContext, id: string): Promise<Row> {
    assertValidUuid(id, "service");
    const res = await ctx.db.from("services").select("*").eq("id", id).maybeSingle();
    if (!res.data) throw new AppError("NOT_FOUND", "Service not found.", 404);
    return res.data as Row;
  }

  // Categories ---------------------------------------------------------------------
  static async saveCategory(ctx: ServiceContext, raw: unknown) {
    this.assertManager(ctx);
    const input = parseOrThrow(categorySchema.safeParse(raw));
    const dup = await ctx.db.from("service_categories").select("id, name").ilike("name", input.name);
    if (((dup.data ?? []) as Row[]).some((r) => String(r.id) !== input.id)) {
      throw new AppError("DUPLICATE", "A category with this name already exists.", 409);
    }
    const now = new Date().toISOString();
    const values = {
      name: input.name,
      description: input.description,
      ...(input.displayOrder !== undefined ? { display_order: input.displayOrder } : {}),
      updated_by: ctx.actor.userId,
      updated_at: now
    };
    const res = input.id
      ? await ctx.db.from("service_categories").update(values).eq("id", input.id).select("*").single()
      : await ctx.db
          .from("service_categories")
          .insert({ ...values, id: crypto.randomUUID(), is_active: true, created_by: ctx.actor.userId, created_at: now })
          .select("*")
          .single();
    if (res.error || !res.data) throw new AppError("DATABASE_ERROR", "Unable to save the category.", 500, res.error?.message);
    await AuditService.record(ctx, {
      action: input.id ? "service_category.updated" : "service_category.created",
      entityType: "service_category",
      entityId: String((res.data as Row).id),
      afterData: values
    });
    return res.data as Row;
  }

  static async setCategoryState(ctx: ServiceContext, id: string, state: "enable" | "disable" | "archive" | "restore") {
    this.assertManager(ctx);
    assertValidUuid(id, "category");
    const patch: Row =
      state === "enable"
        ? { is_active: true }
        : state === "disable"
          ? { is_active: false }
          : state === "archive"
            ? { archived_at: new Date().toISOString(), is_active: false }
            : { archived_at: null };
    const res = await ctx.db
      .from("service_categories")
      .update({ ...patch, updated_by: ctx.actor.userId, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("id")
      .maybeSingle();
    if (!res.data) throw new AppError("NOT_FOUND", "Category not found.", 404);
    await AuditService.record(ctx, { action: `service_category.${state}d`, entityType: "service_category", entityId: id, afterData: patch });
  }

  // Services --------------------------------------------------------------------------
  static async saveService(ctx: ServiceContext, raw: unknown) {
    this.assertManager(ctx);
    const input = parseOrThrow(serviceSchema.safeParse(raw));
    if (input.categoryId) assertValidUuid(input.categoryId, "category");
    if (input.parentServiceId) {
      if (input.parentServiceId === input.id) throw new AppError("VALIDATION_ERROR", "A service cannot be its own parent.", 400);
      await this.loadService(ctx, input.parentServiceId);
    }
    const dup = await ctx.db.from("services").select("id, category_id").ilike("name", input.name);
    if (
      ((dup.data ?? []) as Row[]).some(
        (r) => String(r.id) !== input.id && String(r.category_id ?? "") === String(input.categoryId ?? "")
      )
    ) {
      throw new AppError("DUPLICATE", "This category already has a service with that name.", 409);
    }
    const before = input.id ? await this.loadService(ctx, input.id) : null;
    const now = new Date().toISOString();
    const values: Row = {
      name: input.name,
      category_id: input.categoryId ?? null,
      parent_service_id: input.parentServiceId ?? null,
      description: input.description,
      details: input.details,
      service_type: input.serviceType,
      billing_model: input.billingModel ?? null,
      estimated_duration_days: input.estimatedDurationDays ?? null,
      department_id: input.departmentId ?? null,
      team_id: input.teamId ?? null,
      default_manager_id: input.defaultManagerId ?? null,
      ...(input.displayOrder !== undefined ? { display_order: input.displayOrder } : {}),
      updated_by: ctx.actor.userId,
      updated_at: now
    };
    let res;
    if (before) {
      res = await ctx.db.from("services").update(values).eq("id", input.id!).select("*").single();
    } else {
      // The database assigns SRV-#### through its default; the local store needs one here.
      const insert: Row = { ...values, id: crypto.randomUUID(), is_active: false, is_standard: true, created_by: ctx.actor.userId, created_at: now };
      if (!isSupabaseConfigured()) insert.code = await this.nextLocalCode(ctx);
      res = await ctx.db.from("services").insert(insert).select("*").single();
    }
    if (res.error || !res.data) throw new AppError("DATABASE_ERROR", "Unable to save the service.", 500, res.error?.message);
    await AuditService.record(ctx, {
      action: before ? "service.updated" : "service.created",
      entityType: "service",
      entityId: String((res.data as Row).id),
      beforeData: before,
      afterData: values
    });
    return res.data as Row;
  }

  /** SRV-#### for stores without the database default (local development, tests). */
  private static async nextLocalCode(ctx: ServiceContext): Promise<string> {
    const res = await ctx.db.from("services").select("code");
    const max = ((res.data ?? []) as Row[]).reduce((m, r) => {
      const n = /^SRV-(\d+)$/.exec(String(r.code ?? ""));
      return n ? Math.max(m, Number(n[1])) : m;
    }, 0);
    return `SRV-${String(max + 1).padStart(4, "0")}`;
  }

  static async setServiceState(ctx: ServiceContext, id: string, state: "enable" | "disable" | "archive" | "restore") {
    this.assertManager(ctx);
    const before = await this.loadService(ctx, id);
    if (state === "enable" && before.archived_at) {
      throw new AppError("INVALID_STATE", "Restore the service before enabling it.", 409);
    }
    const patch: Row =
      state === "enable"
        ? { is_active: true }
        : state === "disable"
          ? { is_active: false }
          : state === "archive"
            ? { archived_at: new Date().toISOString(), is_active: false }
            : { archived_at: null };
    await ctx.db.from("services").update({ ...patch, updated_by: ctx.actor.userId, updated_at: new Date().toISOString() }).eq("id", id);
    await AuditService.record(ctx, {
      action: `service.${state === "enable" ? "enabled" : state === "disable" ? "disabled" : state === "archive" ? "archived" : "restored"}`,
      entityType: "service",
      entityId: id,
      beforeData: { is_active: before.is_active, archived_at: before.archived_at },
      afterData: patch
    });
  }

  static async duplicateService(ctx: ServiceContext, id: string) {
    this.assertManager(ctx);
    const src = await this.loadService(ctx, id);
    const copy = await this.saveService(ctx, {
      name: `${String(src.name)} (copy)`.slice(0, 120),
      categoryId: src.category_id ?? null,
      parentServiceId: src.parent_service_id ?? null,
      description: src.description ?? null,
      details: src.details ?? null,
      serviceType: src.service_type ?? null,
      billingModel: src.billing_model ?? null,
      estimatedDurationDays: src.estimated_duration_days ?? null,
      departmentId: src.department_id ?? null,
      teamId: src.team_id ?? null,
      defaultManagerId: src.default_manager_id ?? null
    });
    const dels = await ctx.db.from("service_deliverables").select("*").eq("service_id", id).order("display_order");
    const items = ((dels.data ?? []) as Row[]).map((d) => ({
      name: String(d.name),
      description: (d.description as string | null) ?? null,
      defaultQuantity: d.default_quantity == null ? null : Number(d.default_quantity),
      unit: (d.unit as string | null) ?? null
    }));
    if (items.length) await this.setDeliverables(ctx, String(copy.id), items);
    return copy;
  }

  /** Permanent delete only for a service nothing refers to; otherwise archive it. */
  static async deleteService(ctx: ServiceContext, id: string) {
    this.assertManager(ctx);
    const before = await this.loadService(ctx, id);
    const [ls, cs, ds, ps, prj, children] = await Promise.all([
      ctx.db.from("lead_services").select("id").eq("service_id", id).limit(1),
      ctx.db.from("client_services").select("id").eq("service_id", id).limit(1),
      ctx.db.from("deal_service_items").select("id").eq("service_id", id).limit(1),
      ctx.db.from("proposal_service_items").select("id").eq("service_id", id).limit(1),
      ctx.db.from("project_services").select("id").eq("service_id", id).limit(1),
      ctx.db.from("services").select("id").eq("parent_service_id", id).limit(1)
    ]);
    const used = [
      ((ls.data ?? []) as Row[]).length ? "leads" : null,
      ((cs.data ?? []) as Row[]).length ? "client services" : null,
      ((ds.data ?? []) as Row[]).length ? "deals" : null,
      ((ps.data ?? []) as Row[]).length ? "proposals" : null,
      ((prj.data ?? []) as Row[]).length ? "projects" : null,
      ((children.data ?? []) as Row[]).length ? "sub-services" : null
    ].filter(Boolean);
    if (used.length) {
      throw new AppError("IN_USE", `This service is used by ${used.join(", ")}. Archive it instead; history is kept.`, 409);
    }
    await ctx.db.from("service_deliverables").delete().eq("service_id", id);
    const del = await ctx.db.from("services").delete().eq("id", id);
    if (del.error) throw new AppError("IN_USE", "This service is referenced elsewhere. Archive it instead.", 409, del.error.message);
    await AuditService.record(ctx, { action: "service.deleted", entityType: "service", entityId: id, beforeData: before });
  }

  static async reorder(ctx: ServiceContext, kind: "service" | "category", orderedIds: string[]) {
    this.assertManager(ctx);
    const table = kind === "service" ? "services" : "service_categories";
    for (const [i, id] of orderedIds.entries()) {
      assertValidUuid(id, kind);
      await ctx.db.from(table).update({ display_order: (i + 1) * 10, updated_by: ctx.actor.userId }).eq("id", id);
    }
    await AuditService.record(ctx, { action: `${kind}.reordered`, entityType: kind === "service" ? "service" : "service_category", afterData: { order: orderedIds } });
  }

  static async setDeliverables(ctx: ServiceContext, serviceId: string, raw: unknown) {
    this.assertManager(ctx);
    await this.loadService(ctx, serviceId);
    const items = parseOrThrow(deliverablesSchema.safeParse(raw));
    const before = await ctx.db.from("service_deliverables").select("name, description, default_quantity, unit").eq("service_id", serviceId);
    await ctx.db.from("service_deliverables").delete().eq("service_id", serviceId);
    if (items.length) {
      const now = new Date().toISOString();
      const ins = await ctx.db.from("service_deliverables").insert(
        items.map((d, i) => ({
          id: crypto.randomUUID(),
          service_id: serviceId,
          name: d.name,
          description: d.description,
          default_quantity: d.defaultQuantity ?? null,
          unit: d.unit,
          display_order: (i + 1) * 10,
          created_by: ctx.actor.userId,
          created_at: now,
          updated_at: now
        }))
      );
      if (ins.error) throw new AppError("DATABASE_ERROR", "Unable to save deliverables.", 500, ins.error.message);
    }
    await AuditService.record(ctx, {
      action: "service.deliverables_updated",
      entityType: "service",
      entityId: serviceId,
      beforeData: { deliverables: before.data ?? [] },
      afterData: { deliverables: items }
    });
  }

  static async listWorkflowTemplates(ctx: ServiceContext, serviceId: string): Promise<ServiceWorkflowTemplate[]> {
    requirePermission(ctx.actor, "service:read");
    assertFeatureAvailable(ctx.actor, "services");
    assertValidUuid(serviceId, "service");
    const res = await ctx.db
      .from("service_workflow_templates")
      .select("*")
      .eq("service_id", serviceId)
      .order("display_order", { ascending: true });
    return ((res.data ?? []) as Row[]).map((w) => ({
      id: String(w.id),
      serviceId: String(w.service_id),
      taskTitle: String(w.task_title),
      description: (w.description as string | null) ?? null,
      workType: String(w.work_type ?? "general"),
      acceptanceCriteria: (w.acceptance_criteria as string | null) ?? null,
      estimatedMinutes: w.estimated_minutes == null ? null : Number(w.estimated_minutes),
      defaultRoleHint: (w.default_role_hint as string | null) ?? null,
      relativeDueDays: Number(w.relative_due_days ?? 7),
      reviewRequired: w.review_required !== false,
      displayOrder: Number(w.display_order ?? 0),
      isActive: w.is_active !== false
    }));
  }

  static async setWorkflowTemplates(ctx: ServiceContext, serviceId: string, raw: unknown) {
    this.assertManager(ctx);
    await this.loadService(ctx, serviceId);
    const items = parseOrThrow(workflowTemplateSchema.safeParse(raw));
    const before = await ctx.db
      .from("service_workflow_templates")
      .select("task_title, work_type, relative_due_days, default_role_hint, review_required")
      .eq("service_id", serviceId);
    await ctx.db.from("service_workflow_templates").delete().eq("service_id", serviceId);
    if (items.length) {
      const now = new Date().toISOString();
      const ins = await ctx.db.from("service_workflow_templates").insert(
        items.map((t, i) => ({
          id: crypto.randomUUID(),
          service_id: serviceId,
          task_title: t.taskTitle,
          description: t.description ?? null,
          work_type: t.workType,
          acceptance_criteria: t.acceptanceCriteria ?? null,
          estimated_minutes: t.estimatedMinutes ?? null,
          default_role_hint: t.defaultRoleHint ?? null,
          relative_due_days: t.relativeDueDays,
          review_required: t.reviewRequired,
          display_order: (i + 1) * 10,
          is_active: t.isActive,
          created_by: ctx.actor.userId,
          updated_by: ctx.actor.userId,
          created_at: now,
          updated_at: now
        }))
      );
      if (ins.error) {
        throw new AppError("DATABASE_ERROR", "Unable to save service workflow templates.", 500, ins.error.message);
      }
    }
    await AuditService.record(ctx, {
      action: "service.workflow_templates_updated",
      entityType: "service",
      entityId: serviceId,
      beforeData: { templates: before.data ?? [] },
      afterData: { templates: items }
    });
  }

  /**
   * Aggregated per-service business report across leads, prospects, deals, proposals, and projects
   * without double-counting multi-service deals or unique leads.
   */
  static async getServiceBusinessReport(ctx: ServiceContext): Promise<ServiceBusinessReport> {
    const scope = requirePermission(ctx.actor, "report:export");
    assertFeatureAvailable(ctx.actor, "services");
    if (scope !== "all" && scope !== "team" && ctx.actor.role !== "admin" && ctx.actor.role !== "ops_manager" && ctx.actor.role !== "manager") {
      throw new AppError("FORBIDDEN", "Only Admin or Managers can view organization service performance reports.", 403);
    }

    const [catRes, svcRes, deptRes, leadSrvRes, clientRes, dealRes, dsiRes, propRes, psiRes, prjRes, psRes] = await Promise.all([
      ctx.db.from("service_categories").select("id, name"),
      ctx.db.from("services").select("id, code, name, category_id, department_id, display_order").order("display_order", { ascending: true }).order("name"),
      ctx.db.from("departments").select("id, name"),
      ctx.db.from("lead_services").select("lead_id, service_id").not("service_id", "is", null),
      ctx.db.from("clients").select("id, lead_id, status").is("archived_at", null),
      ctx.db.from("deals").select("id, client_id, stage, value_paise").is("archived_at", null),
      ctx.db.from("deal_service_items").select("deal_id, service_id, total_price_paise").not("service_id", "is", null),
      ctx.db.from("proposals").select("id, status").is("archived_at", null),
      ctx.db.from("proposal_service_items").select("proposal_id, service_id").not("service_id", "is", null),
      ctx.db.from("projects").select("id, status").is("archived_at", null),
      ctx.db.from("project_services").select("project_id, service_id").not("service_id", "is", null)
    ]);

    for (const qRes of [catRes, svcRes, deptRes, leadSrvRes, clientRes, dealRes, dsiRes, propRes, psiRes, prjRes, psRes]) {
      if (qRes.error) {
        throw new AppError("DATABASE_ERROR", "Unable to build service business report.", 500, qRes.error.message);
      }
    }

    const catMap = new Map(((catRes.data ?? []) as Row[]).map((c) => [String(c.id), String(c.name)]));
    const deptMap = new Map(((deptRes.data ?? []) as Row[]).map((d) => [String(d.id), String(d.name)]));
    const leadToClient = new Map<string, Row>();
    for (const c of (clientRes.data ?? []) as Row[]) {
      if (c.lead_id) leadToClient.set(String(c.lead_id), c);
    }
    const dealMap = new Map(((dealRes.data ?? []) as Row[]).map((d) => [String(d.id), d]));
    const propMap = new Map(((propRes.data ?? []) as Row[]).map((p) => [String(p.id), p]));
    const prjMap = new Map(((prjRes.data ?? []) as Row[]).map((p) => [String(p.id), p]));

    const leadsByService = new Map<string, Set<string>>();
    const prospectsByService = new Map<string, Set<string>>();
    const overallLeadIds = new Set<string>();
    const overallProspectIds = new Set<string>();

    for (const ls of (leadSrvRes.data ?? []) as Row[]) {
      const sid = String(ls.service_id);
      const lid = String(ls.lead_id);
      overallLeadIds.add(lid);
      (leadsByService.get(sid) ?? leadsByService.set(sid, new Set()).get(sid)!).add(lid);
      const cl = leadToClient.get(lid);
      if (cl) {
        overallProspectIds.add(String(cl.id));
        (prospectsByService.get(sid) ?? prospectsByService.set(sid, new Set()).get(sid)!).add(String(cl.id));
      }
    }

    const openDealsByService = new Map<string, Set<string>>();
    const wonDealsByService = new Map<string, Set<string>>();
    const allocValByService = new Map<string, number>();
    const wonValByService = new Map<string, number>();
    for (const item of (dsiRes.data ?? []) as Row[]) {
      const sid = String(item.service_id);
      const did = String(item.deal_id);
      const deal = dealMap.get(did);
      if (!deal) continue;
      const lineVal = Number(item.total_price_paise ?? 0);
      allocValByService.set(sid, (allocValByService.get(sid) ?? 0) + lineVal);
      if (deal.stage === "won") {
        (wonDealsByService.get(sid) ?? wonDealsByService.set(sid, new Set()).get(sid)!).add(did);
        wonValByService.set(sid, (wonValByService.get(sid) ?? 0) + lineVal);
      } else if (deal.stage !== "lost") {
        (openDealsByService.get(sid) ?? openDealsByService.set(sid, new Set()).get(sid)!).add(did);
      }
    }

    const propsByService = new Map<string, Set<string>>();
    const acceptedPropsByService = new Map<string, Set<string>>();
    for (const item of (psiRes.data ?? []) as Row[]) {
      const sid = String(item.service_id);
      const pid = String(item.proposal_id);
      const prop = propMap.get(pid);
      if (!prop) continue;
      (propsByService.get(sid) ?? propsByService.set(sid, new Set()).get(sid)!).add(pid);
      if (prop.status === "accepted") {
        (acceptedPropsByService.get(sid) ?? acceptedPropsByService.set(sid, new Set()).get(sid)!).add(pid);
      }
    }

    const activePrjByService = new Map<string, Set<string>>();
    const completedPrjByService = new Map<string, Set<string>>();
    for (const item of (psRes.data ?? []) as Row[]) {
      const sid = String(item.service_id);
      const pid = String(item.project_id);
      const prj = prjMap.get(pid);
      if (!prj) continue;
      if (prj.status === "completed") {
        (completedPrjByService.get(sid) ?? completedPrjByService.set(sid, new Set()).get(sid)!).add(pid);
      } else if (prj.status !== "cancelled") {
        (activePrjByService.get(sid) ?? activePrjByService.set(sid, new Set()).get(sid)!).add(pid);
      }
    }

    const rows: ServiceBusinessReportRow[] = ((svcRes.data ?? []) as Row[]).map((s) => {
      const sid = String(s.id);
      return {
        serviceId: sid,
        serviceCode: String(s.code),
        serviceName: String(s.name),
        categoryName: s.category_id ? catMap.get(String(s.category_id)) ?? null : null,
        departmentName: s.department_id ? deptMap.get(String(s.department_id)) ?? null : null,
        leadsCount: leadsByService.get(sid)?.size ?? 0,
        prospectsCount: prospectsByService.get(sid)?.size ?? 0,
        openDealsCount: openDealsByService.get(sid)?.size ?? 0,
        wonDealsCount: wonDealsByService.get(sid)?.size ?? 0,
        proposalsCount: propsByService.get(sid)?.size ?? 0,
        acceptedProposalsCount: acceptedPropsByService.get(sid)?.size ?? 0,
        allocatedDealValuePaise: allocValByService.get(sid) ?? 0,
        wonRevenuePaise: wonValByService.get(sid) ?? 0,
        activeProjectsCount: activePrjByService.get(sid)?.size ?? 0,
        completedProjectsCount: completedPrjByService.get(sid)?.size ?? 0
      };
    });

    let overallWonDealsCount = 0;
    let overallWonValuePaise = 0;
    for (const d of dealMap.values()) {
      if (d.stage === "won") {
        overallWonDealsCount += 1;
        overallWonValuePaise += Number(d.value_paise ?? 0);
      }
    }

    return {
      overallUniqueLeads: overallLeadIds.size,
      overallUniqueProspects: overallProspectIds.size,
      overallDealsCount: dealMap.size,
      overallWonDealsCount,
      overallWonValuePaise,
      rows
    };
  }

  /** Adds a new price version; earlier versions stay for history and issued proposals. */
  static async addPricing(ctx: ServiceContext, serviceId: string, raw: unknown) {
    requirePermission(ctx.actor, "service:configure_pricing");
    assertFeatureAvailable(ctx.actor, "services");
    await this.loadService(ctx, serviceId);
    const input = parseOrThrow(pricingSchema.safeParse(raw));
    const prev = await ctx.db.from("service_pricing_versions").select("version").eq("service_id", serviceId).order("version", { ascending: false }).limit(1);
    const version = Number(((prev.data ?? []) as Row[])[0]?.version ?? 0) + 1;
    const row = {
      id: crypto.randomUUID(),
      service_id: serviceId,
      billing_model: input.billingModel,
      base_price_paise: input.basePricePaise ?? null,
      minimum_value_paise: input.minimumValuePaise ?? null,
      currency: input.currency,
      tax_note: input.taxNote,
      effective_from: input.effectiveFrom ?? new Date().toISOString().slice(0, 10),
      version,
      reason: input.reason,
      created_by: ctx.actor.userId,
      created_at: new Date().toISOString()
    };
    const ins = await ctx.db.from("service_pricing_versions").insert(row);
    if (ins.error) throw new AppError("DATABASE_ERROR", "Unable to save the price.", 500, ins.error.message);
    await AuditService.record(ctx, { action: "service.pricing_added", entityType: "service", entityId: serviceId, reason: input.reason, afterData: row });
    return { version };
  }

  static async pricingHistory(ctx: ServiceContext, serviceId: string) {
    requirePermission(ctx.actor, "service:configure_pricing");
    assertValidUuid(serviceId, "service");
    const res = await ctx.db.from("service_pricing_versions").select("*").eq("service_id", serviceId).order("version", { ascending: false });
    return (res.data ?? []) as Row[];
  }

  /** Configuration history from the audit log. */
  static async history(ctx: ServiceContext, limit = 100) {
    this.assertManager(ctx);
    const res = await ctx.db
      .from("audit_log")
      .select("id, action, entity_type, entity_id, reason, actor_id, created_at, after_data")
      .in("entity_type", ["service", "service_category"])
      .order("created_at", { ascending: false })
      .limit(Math.min(limit, 300));
    const rows = (res.data ?? []) as Row[];
    const ids = [...new Set(rows.map((r) => String(r.actor_id ?? "")).filter(Boolean))];
    const names = new Map<string, string>();
    if (ids.length) {
      const pr = await ctx.db.from("profiles").select("id, full_name").in("id", ids);
      for (const p of (pr.data ?? []) as Row[]) names.set(String(p.id), String(p.full_name));
    }
    return rows.map((r) => ({
      id: String(r.id),
      action: String(r.action),
      entityType: String(r.entity_type),
      entityId: r.entity_id ? String(r.entity_id) : null,
      reason: (r.reason as string | null) ?? null,
      actorName: r.actor_id ? names.get(String(r.actor_id)) ?? null : null,
      createdAt: String(r.created_at)
    }));
  }
}
