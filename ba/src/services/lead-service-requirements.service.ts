/**
 * Services a lead is interested in (migration 0038, table lead_services).
 * Access follows the lead: reading needs access to the lead, changing needs
 * lead:update in scope. History is written by a database trigger.
 */
import { z } from "zod";
import { assertFeatureAvailable, requirePermission, requireRecordOwnershipOrScope } from "@ba/authorization";
import { AppError } from "@ba/utils";
import { AuditService } from "./audit.service";
import { assertValidUuid, parseOrThrow, type ServiceContext } from "./base";
import { assertCrmEntityAccess } from "./crm-access";

import {
  LEAD_REQUIREMENT_STATUSES,
  LEAD_SERVICE_STATUSES,
  LEAD_SERVICE_STATUS_LABELS,
  type LeadRequirementStatus,
  type LeadServiceStatus
} from "../config/service-constants";
export {
  LEAD_REQUIREMENT_STATUSES,
  LEAD_SERVICE_STATUSES,
  LEAD_SERVICE_STATUS_LABELS,
  type LeadRequirementStatus,
  type LeadServiceStatus
};

type Row = Record<string, unknown>;

/** Statuses tied to commercial records: the row can be updated but not removed. */
const COMMERCIAL_STATUSES = new Set<LeadServiceStatus>(["proposed", "accepted"]);

export interface LeadServiceItem {
  id: string;
  leadId: string;
  serviceId: string | null;
  serviceCode: string | null;
  serviceName: string;
  categoryName: string | null;
  isOther: boolean;
  isPrimary: boolean;
  status: LeadServiceStatus;
  requirements: string | null;
  objectives: string | null;
  budgetPaise: number | null;
  expectedTimeline: string | null;
  notes: string | null;
  serviceActive: boolean;
  updatedAt: string;
}

const itemSchema = z
  .object({
    serviceId: z.string().uuid().nullable().optional(),
    otherDescription: z.string().trim().min(3, "Describe the requirement (at least 3 characters).").max(300).nullable().optional(),
    isPrimary: z.boolean().optional(),
    status: z.enum(LEAD_SERVICE_STATUSES).optional(),
    requirements: z.string().trim().max(4000).nullable().optional(),
    objectives: z.string().trim().max(2000).nullable().optional(),
    budgetPaise: z.number().int().min(0).max(1_000_000_000_000).nullable().optional(),
    expectedTimeline: z.string().trim().max(120).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional()
  })
  .refine((v) => Boolean(v.serviceId) !== Boolean(v.otherDescription), {
    message: "Choose a catalogue service, or describe an Other requirement.",
    path: ["serviceId"]
  });

const updateSchema = z.object({
  isPrimary: z.boolean().optional(),
  status: z.enum(LEAD_SERVICE_STATUSES).optional(),
  requirements: z.string().trim().max(4000).nullable().optional(),
  objectives: z.string().trim().max(2000).nullable().optional(),
  budgetPaise: z.number().int().min(0).max(1_000_000_000_000).nullable().optional(),
  expectedTimeline: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional()
});

export type LeadServiceInput = z.input<typeof itemSchema>;

const blank = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

export class LeadServiceRequirementService {
  private static async assertCanEdit(ctx: ServiceContext, leadId: string): Promise<Row> {
    assertValidUuid(leadId, "lead");
    assertFeatureAvailable(ctx.actor, "services");
    requirePermission(ctx.actor, "lead:update");
    const res = await ctx.db.from("leads").select("id, current_handler_id, team_id, archived_at").eq("id", leadId).maybeSingle();
    const lead = res.data as Row | null;
    if (!lead) throw new AppError("NOT_FOUND", "Lead not found or inaccessible.", 404);
    if (lead.archived_at) throw new AppError("INVALID_STATE", "Restore the lead before changing its services.", 409);
    requireRecordOwnershipOrScope(ctx.actor, "lead:update", {
      ownerId: (lead.current_handler_id as string | null) ?? null,
      teamId: (lead.team_id as string | null) ?? null
    });
    return lead;
  }

  private static async hydrate(ctx: ServiceContext, rows: Row[]): Promise<LeadServiceItem[]> {
    const ids = [...new Set(rows.map((r) => String(r.service_id ?? "")).filter(Boolean))];
    const svc = new Map<string, Row>();
    const cats = new Map<string, string>();
    if (ids.length) {
      const s = await ctx.db.from("services").select("id, code, name, category_id, is_active, archived_at").in("id", ids);
      for (const r of (s.data ?? []) as Row[]) svc.set(String(r.id), r);
      const catIds = [...new Set([...svc.values()].map((r) => String(r.category_id ?? "")).filter(Boolean))];
      if (catIds.length) {
        const c = await ctx.db.from("service_categories").select("id, name").in("id", catIds);
        for (const r of (c.data ?? []) as Row[]) cats.set(String(r.id), String(r.name));
      }
    }
    return rows
      .map((r) => {
        const s = r.service_id ? svc.get(String(r.service_id)) : undefined;
        return {
          id: String(r.id),
          leadId: String(r.lead_id),
          serviceId: r.service_id ? String(r.service_id) : null,
          serviceCode: s ? String(s.code) : null,
          serviceName: s ? String(s.name) : `Other: ${String(r.other_description ?? "")}`,
          categoryName: s?.category_id ? cats.get(String(s.category_id)) ?? null : null,
          isOther: !r.service_id,
          isPrimary: Boolean(r.is_primary),
          status: r.status as LeadServiceStatus,
          requirements: (r.requirements as string | null) ?? null,
          objectives: (r.objectives as string | null) ?? null,
          budgetPaise: r.budget_paise == null ? null : Number(r.budget_paise),
          expectedTimeline: (r.expected_timeline as string | null) ?? null,
          notes: (r.notes as string | null) ?? null,
          serviceActive: s ? Boolean(s.is_active) && !s.archived_at : true,
          updatedAt: String(r.updated_at ?? r.created_at ?? "")
        };
      })
      .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.serviceName.localeCompare(b.serviceName));
  }

  static async list(ctx: ServiceContext, leadId: string): Promise<{ items: LeadServiceItem[]; requirementsStatus: LeadRequirementStatus }> {
    await assertCrmEntityAccess(ctx, "lead", leadId);
    const [rows, lead] = await Promise.all([
      ctx.db.from("lead_services").select("*").eq("lead_id", leadId),
      ctx.db.from("leads").select("service_requirements_status").eq("id", leadId).maybeSingle()
    ]);
    return {
      items: await this.hydrate(ctx, (rows.data ?? []) as Row[]),
      requirementsStatus: (((lead.data as Row | null)?.service_requirements_status as LeadRequirementStatus) ?? "not_confirmed")
    };
  }

  /** Compact tags for list pages: leadId -> services (primary first). Caller already holds the lead rows. */
  static async tagsForLeads(ctx: ServiceContext, leadIds: string[]): Promise<Map<string, Array<{ name: string; isPrimary: boolean; isOther: boolean }>>> {
    const out = new Map<string, Array<{ name: string; isPrimary: boolean; isOther: boolean }>>();
    if (!leadIds.length) return out;
    const res = await ctx.db.from("lead_services").select("*").in("lead_id", leadIds);
    if (res.error) return out;
    for (const item of await this.hydrate(ctx, (res.data ?? []) as Row[])) {
      const list = out.get(item.leadId) ?? [];
      list.push({ name: item.isOther ? "Other" : item.serviceName, isPrimary: item.isPrimary, isOther: item.isOther });
      out.set(item.leadId, list);
    }
    return out;
  }

  /** Lead ids that have the given service, or any service in the given category (list filters). */
  static async leadIdsFor(ctx: ServiceContext, filter: { serviceId?: string; categoryId?: string }): Promise<string[]> {
    let serviceIds: string[] = [];
    if (filter.serviceId) serviceIds = [assertValidUuid(filter.serviceId, "service")];
    else if (filter.categoryId) {
      const s = await ctx.db.from("services").select("id").eq("category_id", assertValidUuid(filter.categoryId, "category"));
      serviceIds = ((s.data ?? []) as Row[]).map((r) => String(r.id));
    }
    if (!serviceIds.length) return [];
    const res = await ctx.db.from("lead_services").select("lead_id").in("service_id", serviceIds);
    return [...new Set(((res.data ?? []) as Row[]).map((r) => String(r.lead_id)))];
  }

  private static async assertSelectable(ctx: ServiceContext, serviceId: string) {
    const res = await ctx.db.from("services").select("id, name, is_active, archived_at, category_id").eq("id", serviceId).maybeSingle();
    const s = res.data as Row | null;
    if (!s) throw new AppError("VALIDATION_ERROR", "That service is not in the catalogue.", 400);
    if (!s.is_active || s.archived_at) throw new AppError("VALIDATION_ERROR", `${String(s.name)} is not offered right now.`, 400);
    if (s.category_id) {
      const c = await ctx.db.from("service_categories").select("is_active, archived_at").eq("id", s.category_id).maybeSingle();
      const cat = c.data as Row | null;
      if (cat && (!cat.is_active || cat.archived_at)) throw new AppError("VALIDATION_ERROR", `${String(s.name)} is not offered right now.`, 400);
    }
  }

  private static async clearPrimary(ctx: ServiceContext, leadId: string, exceptId?: string) {
    let q = ctx.db.from("lead_services").update({ is_primary: false, updated_by: ctx.actor.userId }).eq("lead_id", leadId).eq("is_primary", true);
    if (exceptId) q = q.neq("id", exceptId);
    await q;
  }

  static async add(ctx: ServiceContext, leadId: string, raw: unknown): Promise<LeadServiceItem> {
    await this.assertCanEdit(ctx, leadId);
    return this.insertOne(ctx, leadId, raw);
  }

  private static async insertOne(ctx: ServiceContext, leadId: string, raw: unknown): Promise<LeadServiceItem> {
    const input = parseOrThrow(itemSchema.safeParse(raw));
    if (input.serviceId) {
      await this.assertSelectable(ctx, input.serviceId);
      const dup = await ctx.db.from("lead_services").select("id").eq("lead_id", leadId).eq("service_id", input.serviceId).maybeSingle();
      if (dup.data) throw new AppError("DUPLICATE", "This service is already on the lead.", 409);
    }
    const existing = await ctx.db.from("lead_services").select("id").eq("lead_id", leadId);
    const makePrimary = input.isPrimary ?? ((existing.data ?? []) as Row[]).length === 0;
    if (makePrimary) await this.clearPrimary(ctx, leadId);
    const now = new Date().toISOString();
    const res = await ctx.db
      .from("lead_services")
      .insert({
        id: crypto.randomUUID(),
        lead_id: leadId,
        service_id: input.serviceId ?? null,
        other_description: input.serviceId ? null : blank(input.otherDescription),
        is_primary: makePrimary,
        status: input.status ?? "interested",
        requirements: blank(input.requirements),
        objectives: blank(input.objectives),
        budget_paise: input.budgetPaise ?? null,
        expected_timeline: blank(input.expectedTimeline),
        notes: blank(input.notes),
        created_by: ctx.actor.userId,
        updated_by: ctx.actor.userId,
        created_at: now,
        updated_at: now
      })
      .select("*")
      .single();
    if (res.error || !res.data) throw new AppError("DATABASE_ERROR", "Unable to add the service.", 500, res.error?.message);
    await AuditService.record(ctx, { action: "lead.service_added", entityType: "lead", entityId: leadId, afterData: res.data as Row });
    return (await this.hydrate(ctx, [res.data as Row]))[0]!;
  }

  /** Syncs checked services + "Other" description when editing a lead from a form/drawer. */
  static async syncOnEdit(
    ctx: ServiceContext,
    leadId: string,
    items: LeadServiceInput[],
    requirementsStatus?: LeadRequirementStatus
  ) {
    await this.assertCanEdit(ctx, leadId);
    const current = await this.list(ctx, leadId);

    const desiredServiceIds = new Set(
      items.map((i) => i.serviceId).filter((id): id is string => Boolean(id))
    );
    const desiredOther = items.find((i) => !i.serviceId && i.otherDescription?.trim())?.otherDescription?.trim() ?? null;

    // 1. Remove unchecked services (preserving commercial guard inside remove())
    for (const ex of current.items) {
      if (ex.serviceId && !desiredServiceIds.has(ex.serviceId)) {
        await this.remove(ctx, ex.id);
      } else if (ex.isOther) {
        const curText = ex.serviceName.replace(/^Other:\s*/i, "").trim();
        if (!desiredOther || curText.toLowerCase() !== desiredOther.toLowerCase()) {
          await this.remove(ctx, ex.id);
        }
      }
    }

    // 2. Refresh remaining items and insert newly added ones
    const afterRemove = (await this.list(ctx, leadId)).items;
    const existingServiceIds = new Set(afterRemove.map((i) => i.serviceId).filter(Boolean));
    const hasDesiredOther =
      Boolean(desiredOther) &&
      afterRemove.some(
        (i) => i.isOther && i.serviceName.replace(/^Other:\s*/i, "").trim().toLowerCase() === desiredOther!.toLowerCase()
      );

    for (const item of items) {
      if (item.serviceId && !existingServiceIds.has(item.serviceId)) {
        await this.insertOne(ctx, leadId, { serviceId: item.serviceId, isPrimary: Boolean(item.isPrimary) });
        existingServiceIds.add(item.serviceId);
      } else if (!item.serviceId && desiredOther && !hasDesiredOther) {
        await this.insertOne(ctx, leadId, { otherDescription: desiredOther, isPrimary: Boolean(item.isPrimary) });
      }
    }

    // 3. Sync primary choice
    const primaryTarget = items.find((i) => i.isPrimary) ?? items[0];
    if (primaryTarget) {
      const latest = (await this.list(ctx, leadId)).items;
      const match = primaryTarget.serviceId
        ? latest.find((i) => i.serviceId === primaryTarget.serviceId)
        : latest.find((i) => i.isOther);
      if (match && !match.isPrimary) {
        await this.update(ctx, match.id, { isPrimary: true });
      }
    }

    // 4. Sync requirement confirmation status
    const finalItems = (await this.list(ctx, leadId)).items;
    const nextStatus: LeadRequirementStatus =
      finalItems.length === 0
        ? "not_confirmed"
        : current.requirementsStatus === "confirmed" && requirementsStatus !== "not_confirmed"
          ? "confirmed"
          : (requirementsStatus ?? "partially_confirmed");
    await ctx.db.from("leads").update({ service_requirements_status: nextStatus }).eq("id", leadId);
  }

  /** Used by lead creation: adds the chosen services and sets the requirement status. */
  static async attachOnCreate(ctx: ServiceContext, leadId: string, items: LeadServiceInput[], requirementsStatus?: LeadRequirementStatus) {
    if (!items.length && !requirementsStatus) return;
    assertFeatureAvailable(ctx.actor, "services");
    // Exactly one primary: the first item marked primary, else the first item.
    const primaryIndex = Math.max(0, items.findIndex((i) => i.isPrimary));
    for (const [i, item] of items.entries()) {
      await this.insertOne(ctx, leadId, { ...item, isPrimary: i === primaryIndex });
    }
    const status = requirementsStatus ?? (items.length ? "partially_confirmed" : "not_confirmed");
    await ctx.db.from("leads").update({ service_requirements_status: status }).eq("id", leadId);
  }

  static async update(ctx: ServiceContext, itemId: string, raw: unknown): Promise<LeadServiceItem> {
    assertValidUuid(itemId, "lead service");
    const cur = await ctx.db.from("lead_services").select("*").eq("id", itemId).maybeSingle();
    const row = cur.data as Row | null;
    if (!row) throw new AppError("NOT_FOUND", "Lead service not found.", 404);
    await this.assertCanEdit(ctx, String(row.lead_id));
    const input = parseOrThrow(updateSchema.safeParse(raw));
    if (input.isPrimary) await this.clearPrimary(ctx, String(row.lead_id), itemId);
    const patch: Row = { updated_by: ctx.actor.userId, updated_at: new Date().toISOString() };
    if (input.isPrimary !== undefined) patch.is_primary = input.isPrimary;
    if (input.status !== undefined) patch.status = input.status;
    if (input.requirements !== undefined) patch.requirements = blank(input.requirements);
    if (input.objectives !== undefined) patch.objectives = blank(input.objectives);
    if (input.budgetPaise !== undefined) patch.budget_paise = input.budgetPaise;
    if (input.expectedTimeline !== undefined) patch.expected_timeline = blank(input.expectedTimeline);
    if (input.notes !== undefined) patch.notes = blank(input.notes);
    const res = await ctx.db.from("lead_services").update(patch).eq("id", itemId).select("*").single();
    if (res.error || !res.data) throw new AppError("DATABASE_ERROR", "Unable to update the service.", 500, res.error?.message);
    await AuditService.record(ctx, { action: "lead.service_updated", entityType: "lead", entityId: String(row.lead_id), beforeData: row, afterData: patch });
    return (await this.hydrate(ctx, [res.data as Row]))[0]!;
  }

  static async remove(ctx: ServiceContext, itemId: string): Promise<void> {
    assertValidUuid(itemId, "lead service");
    const cur = await ctx.db.from("lead_services").select("*").eq("id", itemId).maybeSingle();
    const row = cur.data as Row | null;
    if (!row) throw new AppError("NOT_FOUND", "Lead service not found.", 404);
    await this.assertCanEdit(ctx, String(row.lead_id));
    if (COMMERCIAL_STATUSES.has(row.status as LeadServiceStatus)) {
      throw new AppError("INVALID_STATE", "This service has been proposed or accepted. Mark it Declined instead of removing it.", 409);
    }
    await ctx.db.from("lead_services").delete().eq("id", itemId);
    if (row.is_primary) {
      const next = await ctx.db.from("lead_services").select("id").eq("lead_id", row.lead_id).limit(1);
      const first = ((next.data ?? []) as Row[])[0];
      if (first) await ctx.db.from("lead_services").update({ is_primary: true, updated_by: ctx.actor.userId }).eq("id", first.id);
    }
    await AuditService.record(ctx, { action: "lead.service_removed", entityType: "lead", entityId: String(row.lead_id), beforeData: row });
  }

  static async setRequirementsStatus(ctx: ServiceContext, leadId: string, status: LeadRequirementStatus): Promise<void> {
    await this.assertCanEdit(ctx, leadId);
    if (!(LEAD_REQUIREMENT_STATUSES as readonly string[]).includes(status)) throw new AppError("VALIDATION_ERROR", "Unknown requirement status.", 400);
    if (status === "confirmed") {
      const rows = await ctx.db.from("lead_services").select("id").eq("lead_id", leadId).limit(1);
      if (!((rows.data ?? []) as Row[]).length) {
        throw new AppError("VALIDATION_ERROR", "Add at least one service before confirming requirements.", 400);
      }
    }
    await ctx.db.from("leads").update({ service_requirements_status: status }).eq("id", leadId);
    await AuditService.record(ctx, { action: "lead.service_requirements_status", entityType: "lead", entityId: leadId, afterData: { status } });
  }

  static async history(ctx: ServiceContext, leadId: string) {
    await assertCrmEntityAccess(ctx, "lead", leadId);
    const res = await ctx.db.from("lead_service_history").select("*").eq("lead_id", leadId).order("changed_at", { ascending: false }).limit(100);
    return (res.data ?? []) as Row[];
  }
}
