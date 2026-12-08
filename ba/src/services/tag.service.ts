import { requirePermission, requireRecordOwnershipOrScope } from "@ba/authorization";
import type { TagRecord } from "@ba/types";
import { AppError, cachedRefValue, invalidateRefCache, sanitizePostgrestSearch } from "@ba/utils";
import { bulkTagOperationSchema, createTagSchema, updateTagSchema, uuidSchema } from "@ba/validation";
import { z } from "zod";
import { AuditService } from "./audit.service";
import { assertValidUuid, type ServiceContext, unwrapSupabaseError } from "./base";

function toTagSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

const tagIdListSchema = z.array(uuidSchema).max(25);

export class TagService {
  static async listTags(
    ctx: ServiceContext,
    filters: {
      includeInactive?: boolean;
      includeArchived?: boolean;
      archivedOnly?: boolean;
      category?: TagRecord["category"];
      search?: string;
    } = {}
  ): Promise<TagRecord[]> {
    const isDefaultActiveQuery =
      !filters.archivedOnly &&
      !filters.includeArchived &&
      !filters.includeInactive &&
      !filters.category &&
      !filters.search?.trim();

    if (isDefaultActiveQuery) {
      return cachedRefValue("ref:tags:active", 60_000, async () => {
        const res = await ctx.db
          .from("tags")
          .select("id, name, slug, color, category, description, is_active, archived_at, archived_by, created_by, created_at, updated_at")
          .is("archived_at", null)
          .eq("is_active", true)
          .order("name", { ascending: true })
          .limit(200);
        return unwrapSupabaseError<TagRecord[]>(
          { data: (res.data as TagRecord[]) ?? [], error: res.error },
          "Unable to load tags"
        );
      });
    }

    let query = ctx.db
      .from("tags")
      .select("id, name, slug, color, category, description, is_active, archived_at, archived_by, created_by, created_at, updated_at")
      .order("name", { ascending: true })
      .limit(200);
    if (filters.archivedOnly) {
      query = query.not("archived_at", "is", null);
    } else if (!filters.includeArchived) {
      query = query.is("archived_at", null);
    }
    if (!filters.includeInactive && !filters.archivedOnly && !filters.includeArchived) {
      query = query.eq("is_active", true);
    }
    if (filters.category) {
      query = query.eq("category", filters.category);
    }
    if (filters.search?.trim()) {
      const q = sanitizePostgrestSearch(filters.search);
      if (q) query = query.ilike("name", `%${q}%`);
    }
    const res = await query;
    return unwrapSupabaseError<TagRecord[]>(
      { data: (res.data as TagRecord[]) ?? [], error: res.error },
      "Unable to load tags"
    );
  }

  static async createTag(ctx: ServiceContext, rawInput: unknown): Promise<TagRecord> {
    if (ctx.actor.role === "hr") {
      throw new AppError("FORBIDDEN", "HR accounts cannot manage CRM tags.", 403);
    }
    requirePermission(ctx.actor, "lead:read");
    const parsed = createTagSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid tag details.", 400);
    }
    const cleanName = parsed.data.name.trim().replace(/\s+/g, " ");
    const slug = toTagSlug(cleanName);
    if (!slug) {
      throw new AppError("VALIDATION_ERROR", "Tag name must contain alphanumeric characters.", 400);
    }

    // Duplicate detection on normalized slug or case-insensitive trimmed name
    const existingRes = await ctx.db.from("tags").select("id, name, slug, archived_at");
    const allExisting = (existingRes.data as Array<{ id: string; name: string; slug: string; archived_at?: string | null }>) ?? [];
    const dup = allExisting.find(
      (t) => t.slug === slug || t.name.trim().toLowerCase() === cleanName.toLowerCase()
    );
    if (dup) {
      throw new AppError(
        "DUPLICATE_TAG",
        dup.archived_at
          ? `Archived tag "${dup.name}" already uses this name. Restore it instead.`
          : `Tag "${dup.name}" already exists.`,
        409
      );
    }

    const res = await ctx.db
      .from("tags")
      .insert({
        name: cleanName,
        slug,
        color: parsed.data.color,
        category: parsed.data.category ?? "general",
        description: parsed.data.description ?? null,
        is_active: true,
        archived_at: null,
        archived_by: null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single<TagRecord>();

    const tag = unwrapSupabaseError(res, "Unable to create tag");
    invalidateRefCache("ref:tags:");
    await AuditService.record(ctx, {
      action: "tag.created",
      entityType: "tag",
      entityId: tag.id,
      afterData: { name: tag.name, color: tag.color, category: tag.category }
    });
    return tag;
  }

  static async updateTag(ctx: ServiceContext, tagId: string, rawInput: unknown): Promise<TagRecord> {
    if (ctx.actor.role !== "admin" && ctx.actor.role !== "ops_manager" && ctx.actor.role !== "manager") {
      throw new AppError("FORBIDDEN", "Only management roles can edit tags.", 403);
    }
    assertValidUuid(tagId, "tag");
    const parsed = updateTagSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid tag update.", 400);
    }

    const patch: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) {
      const cleanName = parsed.data.name.trim().replace(/\s+/g, " ");
      const slug = toTagSlug(cleanName);
      if (!slug) throw new AppError("VALIDATION_ERROR", "Invalid tag name.", 400);
      const conflictRes = await ctx.db.from("tags").select("id, name, slug").neq("id", tagId);
      const conflict = ((conflictRes.data as Array<{ id: string; name: string; slug: string }>) ?? []).find(
        (t) => t.slug === slug || t.name.trim().toLowerCase() === cleanName.toLowerCase()
      );
      if (conflict) throw new AppError("DUPLICATE_TAG", `Another tag ("${conflict.name}") already uses this name.`, 409);
      patch.name = cleanName;
      patch.slug = slug;
    }
    if (parsed.data.color !== undefined) patch.color = parsed.data.color;
    if (parsed.data.category !== undefined) patch.category = parsed.data.category;
    if (parsed.data.description !== undefined) patch.description = parsed.data.description;
    if (parsed.data.isActive !== undefined) patch.is_active = parsed.data.isActive;

    const res = await ctx.db.from("tags").update(patch).eq("id", tagId).select("*").single<TagRecord>();
    const updated = unwrapSupabaseError(res, "Unable to update tag");
    invalidateRefCache("ref:tags:");
    await AuditService.record(ctx, {
      action: "tag.updated",
      entityType: "tag",
      entityId: tagId,
      afterData: patch
    });
    return updated;
  }

  static async archiveTag(ctx: ServiceContext, tagId: string, reason = "Archived by management"): Promise<TagRecord> {
    if (ctx.actor.role !== "admin" && ctx.actor.role !== "ops_manager" && ctx.actor.role !== "manager") {
      throw new AppError("FORBIDDEN", "Only management roles can archive tags.", 403);
    }
    assertValidUuid(tagId, "tag");
    const nowIso = new Date().toISOString();
    const res = await ctx.db
      .from("tags")
      .update({ archived_at: nowIso, archived_by: ctx.actor.userId, is_active: false })
      .eq("id", tagId)
      .select("*")
      .single<TagRecord>();
    const archived = unwrapSupabaseError(res, "Tag not found");
    invalidateRefCache("ref:tags:");
    await AuditService.record(ctx, {
      action: "tag.archived",
      entityType: "tag",
      entityId: tagId,
      reason,
      afterData: { archived_at: nowIso }
    });
    return archived;
  }

  static async restoreTag(ctx: ServiceContext, tagId: string): Promise<TagRecord> {
    if (ctx.actor.role !== "admin" && ctx.actor.role !== "ops_manager" && ctx.actor.role !== "manager") {
      throw new AppError("FORBIDDEN", "Only management roles can restore tags.", 403);
    }
    assertValidUuid(tagId, "tag");
    const res = await ctx.db
      .from("tags")
      .update({ archived_at: null, archived_by: null, is_active: true })
      .eq("id", tagId)
      .select("*")
      .single<TagRecord>();
    const restored = unwrapSupabaseError(res, "Tag not found");
    invalidateRefCache("ref:tags:");
    await AuditService.record(ctx, {
      action: "tag.restored",
      entityType: "tag",
      entityId: tagId,
      afterData: { archived_at: null, is_active: true }
    });
    return restored;
  }

  static async getTagsForLeads(ctx: ServiceContext, leadIds: string[]): Promise<Map<string, TagRecord[]>> {
    const out = new Map<string, TagRecord[]>();
    if (leadIds.length === 0) return out;
    const res = await ctx.db
      .from("lead_tags")
      .select("lead_id, tag:tags(id, name, slug, color, category, description, is_active, archived_at, created_by, created_at, updated_at)")
      .in("lead_id", leadIds);
    for (const row of (res.data ?? []) as unknown as Array<{ lead_id: string; tag: TagRecord | TagRecord[] | null }>) {
      const tag = Array.isArray(row.tag) ? row.tag[0] : row.tag;
      if (!tag || tag.archived_at) continue;
      const list = out.get(row.lead_id) ?? [];
      list.push(tag);
      out.set(row.lead_id, list);
    }
    return out;
  }

  static async getTagsForClients(ctx: ServiceContext, clientIds: string[]): Promise<Map<string, TagRecord[]>> {
    const out = new Map<string, TagRecord[]>();
    if (clientIds.length === 0) return out;
    const res = await ctx.db
      .from("client_tags")
      .select("client_id, tag:tags(id, name, slug, color, category, description, is_active, archived_at, created_by, created_at, updated_at)")
      .in("client_id", clientIds);
    for (const row of (res.data ?? []) as unknown as Array<{ client_id: string; tag: TagRecord | TagRecord[] | null }>) {
      const tag = Array.isArray(row.tag) ? row.tag[0] : row.tag;
      if (!tag || tag.archived_at) continue;
      const list = out.get(row.client_id) ?? [];
      list.push(tag);
      out.set(row.client_id, list);
    }
    return out;
  }

  static async setLeadTags(ctx: ServiceContext, leadId: string, rawTagIds: string[]): Promise<TagRecord[]> {
    assertValidUuid(leadId, "lead");
    const parsed = tagIdListSchema.safeParse(rawTagIds);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid tag selection.", 400);
    }
    const leadRes = await ctx.db.from("leads").select("id, current_handler_id, team_id").eq("id", leadId).single();
    const lead = unwrapSupabaseError(leadRes, "Lead not found or inaccessible");
    requireRecordOwnershipOrScope(ctx.actor, "lead:update", {
      ownerId: lead.current_handler_id,
      teamId: lead.team_id
    });

    const uniqueIds = Array.from(new Set(parsed.data));
    await ctx.db.from("lead_tags").delete().eq("lead_id", leadId);
    if (uniqueIds.length > 0) {
      const ins = await ctx.db.from("lead_tags").insert(
        uniqueIds.map((tagId) => ({
          lead_id: leadId,
          tag_id: tagId,
          created_by: ctx.actor.userId
        }))
      );
      if (ins.error) throw new AppError("TAG_ASSIGN_FAILED", "Unable to assign tags to lead.", 500);
    }

    await AuditService.record(ctx, {
      action: "lead.tags_updated",
      entityType: "lead",
      entityId: leadId,
      afterData: { tag_ids: uniqueIds }
    });

    const map = await TagService.getTagsForLeads(ctx, [leadId]);
    return map.get(leadId) ?? [];
  }

  static async setClientTags(ctx: ServiceContext, clientId: string, rawTagIds: string[]): Promise<TagRecord[]> {
    assertValidUuid(clientId, "client");
    const parsed = tagIdListSchema.safeParse(rawTagIds);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid tag selection.", 400);
    }
    const clientRes = await ctx.db.from("clients").select("id, current_handler_id, team_id").eq("id", clientId).single();
    const client = unwrapSupabaseError(clientRes, "Client not found or inaccessible");
    requireRecordOwnershipOrScope(ctx.actor, "client:register_prospect", {
      ownerId: client.current_handler_id,
      teamId: client.team_id
    });

    const uniqueIds = Array.from(new Set(parsed.data));
    await ctx.db.from("client_tags").delete().eq("client_id", clientId);
    if (uniqueIds.length > 0) {
      const ins = await ctx.db.from("client_tags").insert(
        uniqueIds.map((tagId) => ({
          client_id: clientId,
          tag_id: tagId,
          created_by: ctx.actor.userId
        }))
      );
      if (ins.error) throw new AppError("TAG_ASSIGN_FAILED", "Unable to assign tags to client.", 500);
    }

    await AuditService.record(ctx, {
      action: "client.tags_updated",
      entityType: "client",
      entityId: clientId,
      afterData: { tag_ids: uniqueIds }
    });

    const map = await TagService.getTagsForClients(ctx, [clientId]);
    return map.get(clientId) ?? [];
  }

  static async bulkUpdateLeadTags(ctx: ServiceContext, rawInput: unknown): Promise<{ updatedCount: number }> {
    const parsed = bulkTagOperationSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid bulk tag operation.", 400);
    }
    const { entityIds, tagIds, mode } = parsed.data;
    const leadsRes = await ctx.db.from("leads").select("id, current_handler_id, team_id").in("id", entityIds);
    const leads = unwrapSupabaseError<Array<{ id: string; current_handler_id: string; team_id: string | null }>>(
      { data: leadsRes.data ?? [], error: leadsRes.error },
      "Unable to inspect selected leads"
    );
    for (const l of leads) {
      requireRecordOwnershipOrScope(ctx.actor, "lead:update", { ownerId: l.current_handler_id, teamId: l.team_id });
    }
    const validIds = leads.map((l) => l.id);
    if (validIds.length === 0) return { updatedCount: 0 };

    if (mode === "remove") {
      await ctx.db.from("lead_tags").delete().in("lead_id", validIds).in("tag_id", tagIds);
    } else {
      const existingRes = await ctx.db.from("lead_tags").select("lead_id, tag_id").in("lead_id", validIds);
      const existingSet = new Set(
        ((existingRes.data as Array<{ lead_id: string; tag_id: string }>) ?? []).map((r) => `${r.lead_id}:${r.tag_id}`)
      );
      const toInsert: Array<{ lead_id: string; tag_id: string; created_by: string }> = [];
      for (const leadId of validIds) {
        for (const tagId of tagIds) {
          if (!existingSet.has(`${leadId}:${tagId}`)) {
            toInsert.push({ lead_id: leadId, tag_id: tagId, created_by: ctx.actor.userId });
          }
        }
      }
      if (toInsert.length > 0) {
        await ctx.db.from("lead_tags").insert(toInsert);
      }
    }

    await AuditService.record(ctx, {
      action: mode === "remove" ? "lead.tags_bulk_removed" : "lead.tags_bulk_added",
      entityType: "lead",
      afterData: { lead_ids: validIds, tag_ids: tagIds }
    });
    return { updatedCount: validIds.length };
  }

  static async bulkUpdateClientTags(ctx: ServiceContext, rawInput: unknown): Promise<{ updatedCount: number }> {
    const parsed = bulkTagOperationSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid bulk tag operation.", 400);
    }
    const { entityIds, tagIds, mode } = parsed.data;
    const clientsRes = await ctx.db.from("clients").select("id, current_handler_id, team_id").in("id", entityIds);
    const clients = unwrapSupabaseError<Array<{ id: string; current_handler_id: string; team_id: string | null }>>(
      { data: clientsRes.data ?? [], error: clientsRes.error },
      "Unable to inspect selected clients"
    );
    for (const c of clients) {
      requireRecordOwnershipOrScope(ctx.actor, "client:register_prospect", { ownerId: c.current_handler_id, teamId: c.team_id });
    }
    const validIds = clients.map((c) => c.id);
    if (validIds.length === 0) return { updatedCount: 0 };

    if (mode === "remove") {
      await ctx.db.from("client_tags").delete().in("client_id", validIds).in("tag_id", tagIds);
    } else {
      const existingRes = await ctx.db.from("client_tags").select("client_id, tag_id").in("client_id", validIds);
      const existingSet = new Set(
        ((existingRes.data as Array<{ client_id: string; tag_id: string }>) ?? []).map((r) => `${r.client_id}:${r.tag_id}`)
      );
      const toInsert: Array<{ client_id: string; tag_id: string; created_by: string }> = [];
      for (const clientId of validIds) {
        for (const tagId of tagIds) {
          if (!existingSet.has(`${clientId}:${tagId}`)) {
            toInsert.push({ client_id: clientId, tag_id: tagId, created_by: ctx.actor.userId });
          }
        }
      }
      if (toInsert.length > 0) {
        await ctx.db.from("client_tags").insert(toInsert);
      }
    }

    await AuditService.record(ctx, {
      action: mode === "remove" ? "client.tags_bulk_removed" : "client.tags_bulk_added",
      entityType: "client",
      afterData: { client_ids: validIds, tag_ids: tagIds }
    });
    return { updatedCount: validIds.length };
  }
}
