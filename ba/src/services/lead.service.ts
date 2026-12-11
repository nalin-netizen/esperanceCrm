import { requirePermission, requireRecordOwnershipOrScope } from "@ba/authorization";
import type {
  LeadPriority,
  LeadRecord,
  LeadStatus,
  LeadTemperature,
  LeadWorkflowStatus,
  PaginatedResult
} from "@ba/types";
import {
  AppError,
  buildLeadDuplicateFingerprint,
  normalizeEmail,
  normalizePhone,
  sanitizePostgrestSearch
} from "@ba/utils";
import {
  archiveReasonSchema,
  bulkAssignLeadsSchema,
  createLeadSchema,
  leadPrioritySchema,
  leadTemperatureSchema,
  leadWorkflowStatusSchema,
  normalizeAndValidateWebsite,
  qualifyLeadSchema,
  updateLeadSchema
} from "@ba/validation";
import { AuditService } from "./audit.service";
import { LeadServiceRequirementService, type LeadServiceInput } from "./lead-service-requirements.service";
import { assertValidOptionalUuid, assertValidUuid, type ServiceContext, unwrapSupabaseError } from "./base";
import { NotificationService } from "./notification.service";
import { TagService } from "./tag.service";
import { routes } from "../config/terminology";

const LEAD_LIST_COLUMNS =
  "id, lead_code, company_name, contact_name, designation, phone, alternate_phone, email, website, industry, city, lead_source, status, temperature, workflow_status, priority, interested, original_generator_id, current_handler_id, team_id, last_contacted_at, next_follow_up_at, notes, archived_at, archived_by, created_at, updated_at";

const LEAD_SORT_COLUMNS = new Set([
  "created_at",
  "updated_at",
  "next_follow_up_at",
  "company_name",
  "status",
  "temperature",
  "workflow_status",
  "priority"
]);

export const LEAD_BOARD_WORKFLOW_STAGES: readonly LeadWorkflowStatus[] = [
  "new",
  "contacted",
  "interested",
  "follow_up_required",
  "qualified",
  "nurturing",
  "not_interested",
  "converted"
];

export class LeadService {
  static async listLeads(
    ctx: ServiceContext,
    filters: {
      search?: string;
      status?: LeadStatus;
      temperature?: LeadTemperature;
      workflowStatus?: LeadWorkflowStatus;
      priority?: LeadPriority;
      tagId?: string;
      serviceId?: string;
      serviceCategoryId?: string;
      interestedOnly?: boolean;
      handlerId?: string;
      source?: string;
      archivedOnly?: boolean;
      sortBy?:
        | "created_at"
        | "updated_at"
        | "next_follow_up_at"
        | "company_name"
        | "status"
        | "temperature"
        | "workflow_status"
        | "priority";
      sortOrder?: "asc" | "desc";
      page?: number;
      pageSize?: number;
    } = {}
  ): Promise<PaginatedResult<LeadRecord>> {
    const scope = requirePermission(ctx.actor, "lead:read");
    assertValidOptionalUuid(filters.handlerId, "handler");
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    let tagFilteredLeadIds: string[] | null = null;
    if (filters.tagId) {
      assertValidUuid(filters.tagId, "tag");
      const ltRes = await ctx.db.from("lead_tags").select("lead_id").eq("tag_id", filters.tagId);
      const taggedIds = ((ltRes.data as Array<{ lead_id: string }>) ?? []).map((r) => r.lead_id);
      if (taggedIds.length === 0) {
        return { items: [], total: 0, page, pageSize, totalPages: 1 };
      }
      tagFilteredLeadIds = taggedIds;
    }

    if (filters.serviceId || filters.serviceCategoryId) {
      const ids = await LeadServiceRequirementService.leadIdsFor(ctx, {
        serviceId: filters.serviceId,
        categoryId: filters.serviceId ? undefined : filters.serviceCategoryId
      });
      if (!ids.length) return { items: [], total: 0, page, pageSize, totalPages: 1 };
      tagFilteredLeadIds = tagFilteredLeadIds ? tagFilteredLeadIds.filter((id) => ids.includes(id)) : ids;
      if (!tagFilteredLeadIds.length) return { items: [], total: 0, page, pageSize, totalPages: 1 };
    }

    const orderCol = filters.sortBy && LEAD_SORT_COLUMNS.has(filters.sortBy) ? filters.sortBy : "created_at";
    const orderAsc = filters.sortOrder === "asc";

    let query = ctx.db
      .from("leads")
      .select(LEAD_LIST_COLUMNS, { count: "exact" })
      .order(orderCol, { ascending: orderAsc })
      .order("id", { ascending: true })
      .range(from, to);

    if (filters.archivedOnly) {
      query = query.not("archived_at", "is", null);
    } else {
      query = query.is("archived_at", null);
    }

    if (scope === "team" && ctx.actor.teamId) {
      query = query.eq("team_id", ctx.actor.teamId);
    } else if (scope === "own" || scope === "team") {
      query = query.eq("current_handler_id", ctx.actor.userId);
    }

    if (tagFilteredLeadIds) query = query.in("id", tagFilteredLeadIds);
    if (filters.status) query = query.eq("status", filters.status);
    if (filters.temperature) query = query.eq("temperature", filters.temperature);
    if (filters.workflowStatus) query = query.eq("workflow_status", filters.workflowStatus);
    if (filters.priority) query = query.eq("priority", filters.priority);
    if (filters.interestedOnly) query = query.eq("interested", true);
    if (filters.handlerId) query = query.eq("current_handler_id", filters.handlerId);
    if (filters.source) query = query.eq("lead_source", filters.source);
    if (filters.search?.trim()) {
      const q = sanitizePostgrestSearch(filters.search);
      if (q) {
        query = query.or(
          `company_name.ilike.%${q}%,contact_name.ilike.%${q}%,lead_code.ilike.%${q}%,email.ilike.%${q}%,phone.ilike.%${q}%`
        );
      }
    }

    const res = await query;
    const items = unwrapSupabaseError<LeadRecord[]>(
      { data: (res.data as LeadRecord[]) ?? [], error: res.error },
      "Unable to load leads"
    );
    const total = res.count ?? 0;

    if (items.length > 0) {
      const tagsByLead = await TagService.getTagsForLeads(
        ctx,
        items.map((item) => item.id)
      );
      const servicesByLead = await LeadServiceRequirementService.tagsForLeads(
        ctx,
        items.map((item) => item.id)
      );
      for (const item of items) {
        item.tags = tagsByLead.get(item.id) ?? [];
        item.services = servicesByLead.get(item.id) ?? [];
      }
    }

    return {
      items,
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize))
    };
  }

  /**
   * Kanban board grouping active leads by `workflow_status` with hydrated tags and totals.
   */
  static async getLeadBoard(
    ctx: ServiceContext,
    filters: { search?: string; temperature?: LeadTemperature; priority?: LeadPriority; tagId?: string; perStage?: number } = {}
  ) {
    const scope = requirePermission(ctx.actor, "lead:read");
    const limit = Math.min(100, Math.max(1, filters.perStage ?? 25));

    let tagFilteredLeadIds: string[] | null = null;
    if (filters.tagId) {
      assertValidUuid(filters.tagId, "tag");
      const ltRes = await ctx.db.from("lead_tags").select("lead_id").eq("tag_id", filters.tagId);
      const taggedIds = ((ltRes.data as Array<{ lead_id: string }>) ?? []).map((r) => r.lead_id);
      if (taggedIds.length === 0) {
        return LEAD_BOARD_WORKFLOW_STAGES.map((stage) => ({ stage, items: [] as LeadRecord[], total: 0 }));
      }
      tagFilteredLeadIds = taggedIds;
    }

    const columns = await Promise.all(
      LEAD_BOARD_WORKFLOW_STAGES.map(async (stage) => {
        let q = ctx.db
          .from("leads")
          .select(LEAD_LIST_COLUMNS, { count: "exact" })
          .eq("workflow_status", stage)
          .is("archived_at", null)
          .order("updated_at", { ascending: false })
          .limit(limit);

        if (scope === "team" && ctx.actor.teamId) q = q.eq("team_id", ctx.actor.teamId);
        else if (scope === "own" || scope === "team") q = q.eq("current_handler_id", ctx.actor.userId);
        if (tagFilteredLeadIds) q = q.in("id", tagFilteredLeadIds);
        if (filters.temperature) q = q.eq("temperature", filters.temperature);
        if (filters.priority) q = q.eq("priority", filters.priority);
        if (filters.search?.trim()) {
          const sq = sanitizePostgrestSearch(filters.search);
          if (sq) {
            q = q.or(`company_name.ilike.%${sq}%,contact_name.ilike.%${sq}%,lead_code.ilike.%${sq}%`);
          }
        }
        const res = await q;
        const items = unwrapSupabaseError<LeadRecord[]>(
          { data: (res.data as LeadRecord[]) ?? [], error: res.error },
          "Unable to load lead board"
        );
        return { stage, items, total: res.count ?? items.length };
      })
    );

    const allIds = columns.flatMap((c) => c.items.map((l) => l.id));
    if (allIds.length > 0) {
      const tagsByLead = await TagService.getTagsForLeads(ctx, allIds);
      for (const col of columns) {
        for (const item of col.items) {
          item.tags = tagsByLead.get(item.id) ?? [];
        }
      }
    }

    return columns;
  }

  static async getLeadDetail(ctx: ServiceContext, leadId: string) {
    requirePermission(ctx.actor, "lead:read");
    assertValidUuid(leadId, "lead");
    const leadRes = await ctx.db.from("leads").select("*").eq("id", leadId).single<LeadRecord>();
    const lead = unwrapSupabaseError(leadRes, "Lead not found or inaccessible");
    requireRecordOwnershipOrScope(ctx.actor, "lead:read", {
      ownerId: lead.current_handler_id,
      teamId: lead.team_id
    });

    const [clientRes, activitiesRes, meetingsRes, transfersRes, assignmentsRes, tagsByLead, serviceRes] = await Promise.all([
      ctx.db.from("clients").select("id, client_code, status, onboarding_status").eq("lead_id", leadId).maybeSingle(),
      ctx.db.from("activities").select("*").eq("lead_id", leadId).order("work_at", { ascending: false }).limit(50),
      ctx.db.from("meetings").select("*").eq("lead_id", leadId).order("scheduled_at", { ascending: false }).limit(25),
      ctx.db.from("client_transfers").select("*").eq("lead_id", leadId).order("requested_at", { ascending: false }),
      ctx.db.from("lead_assignments").select("*").eq("lead_id", leadId).order("created_at", { ascending: false }).limit(30),
      TagService.getTagsForLeads(ctx, [leadId]),
      LeadServiceRequirementService.list(ctx, leadId).catch(() => ({ items: [], requirementsStatus: "not_confirmed" as const }))
    ]);

    lead.tags = tagsByLead.get(leadId) ?? [];

    return {
      lead,
      tags: lead.tags,
      services: serviceRes.items,
      requirementsStatus: serviceRes.requirementsStatus,
      client: clientRes.data ?? null,
      activities: activitiesRes.data ?? [],
      meetings: meetingsRes.data ?? [],
      transfers: transfersRes.data ?? [],
      assignments: assignmentsRes.data ?? []
    };
  }

  static async createLead(ctx: ServiceContext, rawInput: unknown): Promise<LeadRecord> {
    requirePermission(ctx.actor, "lead:create");
    const parsed = createLeadSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid lead fields.", 400, parsed.error.flatten());
    }

    const input = parsed.data;
    const nPhone = normalizePhone(input.phone);
    const nAltPhone = normalizePhone(input.alternatePhone);
    const nEmail = normalizeEmail(input.email);
    const safeWebsite = normalizeAndValidateWebsite(input.website);
    if (!nPhone && !nEmail) {
      throw new AppError("VALIDATION_ERROR", "Provide a valid phone number or email address.", 400);
    }

    const fingerprint = buildLeadDuplicateFingerprint({
      companyName: input.companyName,
      normalizedPhone: nPhone,
      normalizedEmail: nEmail
    });

    // Duplicate check before insertion (ignore archived leads)
    const dupCheck = await ctx.db
      .from("leads")
      .select("id, lead_code, company_name")
      .eq("duplicate_fingerprint", fingerprint)
      .is("archived_at", null)
      .maybeSingle();

    if (dupCheck.data) {
      throw new AppError(
        "DUPLICATE_LEAD",
        `A matching lead already exists (${dupCheck.data.lead_code}: ${dupCheck.data.company_name}).`,
        409,
        dupCheck.data
      );
    }

    // Rule: Marking interested transitions temperature (`status`) to hot if not explicitly unclassified,
    // without automatically forcing `workflow_status` to `qualified`.
    const status: LeadStatus = input.interested ? "hot" : input.status;
    const temperature = input.temperature ?? status;
    const workflowStatus = input.workflowStatus ?? (input.interested ? "interested" : "new");

    const res = await ctx.db
      .from("leads")
      .insert({
        company_name: input.companyName,
        contact_name: input.contactName,
        designation: input.designation ?? null,
        phone: nPhone ?? (input.phone || null),
        normalized_phone: nPhone,
        alternate_phone: nAltPhone ?? (input.alternatePhone || null),
        email: nEmail ?? (input.email || null),
        normalized_email: nEmail,
        website: safeWebsite,
        industry: input.industry ?? null,
        city: input.city ?? null,
        country: input.country,
        lead_source: input.leadSource,
        status,
        temperature,
        workflow_status: workflowStatus,
        priority: input.priority ?? "medium",
        interested: input.interested,
        original_generator_id: ctx.actor.userId,
        current_handler_id: ctx.actor.userId,
        team_id: ctx.actor.teamId,
        next_follow_up_at: input.nextFollowUpAt ?? null,
        notes: input.notes ?? null,
        duplicate_fingerprint: fingerprint,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single<LeadRecord>();

    const created = unwrapSupabaseError(res, "Unable to create lead");

    await ctx.db.from("lead_assignments").insert({
      lead_id: created.id,
      previous_handler_id: null,
      new_handler_id: ctx.actor.userId,
      new_team_id: ctx.actor.teamId,
      assigned_by: ctx.actor.userId,
      assignment_reason: "Initial lead creation",
      created_by: ctx.actor.userId
    });

    await AuditService.record(ctx, {
      action: "lead.created",
      entityType: "lead",
      entityId: created.id,
      afterData: { lead_code: created.lead_code, company_name: created.company_name, status: created.status }
    });

    if (input.services?.length || input.serviceRequirementsStatus) {
      try {
        await LeadServiceRequirementService.attachOnCreate(
          ctx,
          created.id,
          (input.services ?? []) as LeadServiceInput[],
          input.serviceRequirementsStatus
        );
      } catch (err) {
        // The lead is saved; report the service problem so the user can fix it on the lead page.
        throw new AppError(
          "LEAD_SAVED_SERVICES_FAILED",
          `Lead ${created.lead_code} was saved, but its services were not: ${err instanceof Error ? err.message : "unknown error"}. Add them on the lead page.`,
          409,
          { leadId: created.id, leadCode: created.lead_code }
        );
      }
    }

    return created;
  }

  static async qualifyLead(
    ctx: ServiceContext,
    leadId: string,
    rawInput: { status: LeadStatus; interested: boolean; nextFollowUpAt?: string | null; notes?: string | null }
  ): Promise<LeadRecord> {
    assertValidUuid(leadId, "lead");
    const parsed = qualifyLeadSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid lead qualification data.", 400);
    }
    const input = parsed.data;
    const existingRes = await ctx.db.from("leads").select("*").eq("id", leadId).single<LeadRecord>();
    const existing = unwrapSupabaseError(existingRes, "Lead not found");
    requireRecordOwnershipOrScope(ctx.actor, "lead:update", {
      ownerId: existing.current_handler_id,
      teamId: existing.team_id
    });

    const nextStatus: LeadStatus = input.interested ? "hot" : input.status;
    const res = await ctx.db
      .from("leads")
      .update({
        status: nextStatus,
        interested: input.interested,
        next_follow_up_at: input.nextFollowUpAt !== undefined ? input.nextFollowUpAt : existing.next_follow_up_at,
        notes: input.notes !== undefined ? input.notes : existing.notes
      })
      .eq("id", leadId)
      .select("*")
      .single<LeadRecord>();

    const updated = unwrapSupabaseError(res, "Unable to update lead qualification");

    await AuditService.record(ctx, {
      action: "lead.qualified",
      entityType: "lead",
      entityId: leadId,
      beforeData: { status: existing.status, interested: existing.interested },
      afterData: { status: updated.status, interested: updated.interested }
    });

    return updated;
  }

  static async updateLead(ctx: ServiceContext, leadId: string, rawInput: unknown): Promise<LeadRecord> {
    assertValidUuid(leadId, "lead");
    const parsed = updateLeadSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid lead update fields.", 400, parsed.error.flatten());
    }
    const input = parsed.data;

    const existingRes = await ctx.db.from("leads").select("*").eq("id", leadId).single<LeadRecord>();
    const existing = unwrapSupabaseError(existingRes, "Lead not found");
    requireRecordOwnershipOrScope(ctx.actor, "lead:update", {
      ownerId: existing.current_handler_id,
      teamId: existing.team_id
    });

    const nPhone = normalizePhone(input.phone);
    const nAltPhone = normalizePhone(input.alternatePhone);
    const nEmail = normalizeEmail(input.email);
    const safeWebsite = normalizeAndValidateWebsite(input.website);
    if (!nPhone && !nEmail) {
      throw new AppError("VALIDATION_ERROR", "Provide a valid phone number or email address.", 400);
    }

    const fingerprint = buildLeadDuplicateFingerprint({
      companyName: input.companyName,
      normalizedPhone: nPhone,
      normalizedEmail: nEmail
    });

    const dupCheck = await ctx.db
      .from("leads")
      .select("id, lead_code, company_name")
      .eq("duplicate_fingerprint", fingerprint)
      .neq("id", leadId)
      .is("archived_at", null)
      .maybeSingle();

    if (dupCheck.data) {
      throw new AppError(
        "DUPLICATE_LEAD",
        `Another active lead matches these details (${dupCheck.data.lead_code}: ${dupCheck.data.company_name}).`,
        409,
        dupCheck.data
      );
    }

    const nextStatus: LeadStatus = input.interested ? "hot" : input.status;
    const nextTemp = input.temperature ?? existing.temperature ?? nextStatus;
    const nextWorkflow = input.workflowStatus ?? existing.workflow_status ?? (input.interested ? "interested" : "new");
    const res = await ctx.db
      .from("leads")
      .update({
        company_name: input.companyName,
        contact_name: input.contactName,
        designation: input.designation ?? null,
        phone: nPhone ?? (input.phone || null),
        normalized_phone: nPhone,
        alternate_phone: nAltPhone ?? (input.alternatePhone || null),
        email: nEmail ?? (input.email || null),
        normalized_email: nEmail,
        website: safeWebsite,
        industry: input.industry ?? null,
        city: input.city ?? null,
        country: input.country,
        lead_source: input.leadSource,
        status: nextStatus,
        temperature: nextTemp,
        workflow_status: nextWorkflow,
        priority: input.priority ?? existing.priority ?? "medium",
        interested: input.interested,
        next_follow_up_at: input.nextFollowUpAt ?? null,
        notes: input.notes ?? null,
        duplicate_fingerprint: fingerprint
      })
      .eq("id", leadId)
      .select("*")
      .single<LeadRecord>();

    const updated = unwrapSupabaseError(res, "Unable to update lead");

    await AuditService.record(ctx, {
      action: "lead.updated",
      entityType: "lead",
      entityId: leadId,
      beforeData: {
        company_name: existing.company_name,
        status: existing.status,
        priority: existing.priority,
        phone: existing.phone,
        email: existing.email
      },
      afterData: {
        company_name: updated.company_name,
        status: updated.status,
        priority: updated.priority,
        phone: updated.phone,
        email: updated.email
      }
    });

    return updated;
  }

  /**
   * Reassigns one or more leads to an active employee while strictly preserving `original_generator_id`.
   */
  static async assignLeads(ctx: ServiceContext, rawInput: unknown) {
    const scope = requirePermission(ctx.actor, "lead:update");
    if (scope !== "all" && scope !== "team") {
      throw new AppError("FORBIDDEN", "Only Admin, Operations Manager, or Team Manager can assign leads.", 403);
    }

    const parsed = bulkAssignLeadsSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid lead assignment payload.", 400);
    }
    const { leadIds, toHandlerId, reason } = parsed.data;

    const targetRes = await ctx.db
      .from("profiles")
      .select("id, full_name, email, team_id, employment_status")
      .eq("id", toHandlerId)
      .single();
    const assignee = unwrapSupabaseError(targetRes, "Target employee not found");
    if (assignee.employment_status !== "active" && assignee.employment_status !== "on_notice") {
      throw new AppError("INVALID_ASSIGNEE", "Cannot assign leads to an inactive or exited employee.", 400);
    }
    if (scope === "team" && (!ctx.actor.teamId || assignee.team_id !== ctx.actor.teamId)) {
      throw new AppError("FORBIDDEN", "Team Managers can only assign leads to members of their own team.", 403);
    }

    const leadsRes = await ctx.db
      .from("leads")
      .select("id, lead_code, company_name, current_handler_id, team_id, archived_at")
      .in("id", leadIds);
    const leads = unwrapSupabaseError<Array<{ id: string; lead_code: string; company_name: string; current_handler_id: string; team_id: string | null; archived_at: string | null }>>(
      { data: leadsRes.data ?? [], error: leadsRes.error },
      "Unable to fetch selected leads"
    );

    if (leads.length === 0) {
      throw new AppError("NOT_FOUND", "No matching leads found for assignment.", 404);
    }

    const updatedLeads: LeadRecord[] = [];
    for (const lead of leads) {
      requireRecordOwnershipOrScope(ctx.actor, "lead:update", {
        ownerId: lead.current_handler_id,
        teamId: lead.team_id
      });
      if (lead.archived_at) {
        throw new AppError("ARCHIVED_RECORD", `Lead ${lead.lead_code} is archived and cannot be reassigned.`, 400);
      }

      const upRes = await ctx.db
        .from("leads")
        .update({
          current_handler_id: assignee.id,
          team_id: assignee.team_id ?? lead.team_id
        })
        .eq("id", lead.id)
        .select("*")
        .single<LeadRecord>();
      const updated = unwrapSupabaseError(upRes, `Unable to reassign ${lead.lead_code}`);
      updatedLeads.push(updated);

      await ctx.db.from("lead_assignments").insert({
        lead_id: lead.id,
        previous_handler_id: lead.current_handler_id,
        new_handler_id: assignee.id,
        new_team_id: assignee.team_id ?? lead.team_id,
        assigned_by: ctx.actor.userId,
        assignment_reason: reason.trim(),
        created_by: ctx.actor.userId
      });

      await AuditService.record(ctx, {
        action: "lead.assigned",
        entityType: "lead",
        entityId: lead.id,
        reason: reason.trim(),
        beforeData: { current_handler_id: lead.current_handler_id, team_id: lead.team_id },
        afterData: { current_handler_id: assignee.id, team_id: assignee.team_id }
      });
    }

    await NotificationService.dispatch(ctx, {
      recipientId: assignee.id,
      recipientEmail: assignee.email,
      category: "crm",
      eventType: "lead.assigned",
      title: `${updatedLeads.length} Lead${updatedLeads.length > 1 ? "s" : ""} Assigned to You`,
      message: `${ctx.actor.fullName} assigned ${updatedLeads.map((l) => l.lead_code).join(", ")} (${reason.trim()}).`,
      entityType: "lead",
      entityId: updatedLeads[0]?.id,
      actionPath: updatedLeads.length === 1 ? routes.lead({ id: updatedLeads[0]!.id, code: updatedLeads[0]!.lead_code }) : routes.leads,
      sendEmail: true
    });

    return updatedLeads;
  }

  static async archiveLead(ctx: ServiceContext, leadId: string, reason: string): Promise<LeadRecord> {
    assertValidUuid(leadId, "lead");
    const parsedReason = archiveReasonSchema.safeParse({ reason });
    if (!parsedReason.success) {
      throw new AppError("VALIDATION_ERROR", parsedReason.error.issues[0]?.message || "Archive reason is required.", 400);
    }

    const existingRes = await ctx.db.from("leads").select("*").eq("id", leadId).single<LeadRecord>();
    const existing = unwrapSupabaseError(existingRes, "Lead not found");
    requireRecordOwnershipOrScope(ctx.actor, "lead:update", {
      ownerId: existing.current_handler_id,
      teamId: existing.team_id
    });

    if (existing.archived_at) return existing;

    const nowIso = new Date().toISOString();
    const res = await ctx.db
      .from("leads")
      .update({ archived_at: nowIso, archived_by: ctx.actor.userId })
      .eq("id", leadId)
      .select("*")
      .single<LeadRecord>();
    const archived = unwrapSupabaseError(res, "Unable to archive lead");

    await AuditService.record(ctx, {
      action: "lead.archived",
      entityType: "lead",
      entityId: leadId,
      reason: parsedReason.data.reason,
      beforeData: { status: existing.status },
      afterData: { archived_at: nowIso }
    });

    return archived;
  }

  static async bulkArchiveLeads(ctx: ServiceContext, leadIds: string[], reason: string): Promise<LeadRecord[]> {
    if (!Array.isArray(leadIds) || leadIds.length === 0) {
      throw new AppError("VALIDATION_ERROR", "Select at least one lead to archive.", 400);
    }
    const results: LeadRecord[] = [];
    for (const id of leadIds) {
      results.push(await LeadService.archiveLead(ctx, id, reason));
    }
    return results;
  }

  static async restoreLead(ctx: ServiceContext, leadId: string): Promise<LeadRecord> {
    const scope = requirePermission(ctx.actor, "lead:update");
    if (scope !== "all" && scope !== "team") {
      throw new AppError("FORBIDDEN", "Only Admin, Operations Manager, or Team Manager can restore archived leads.", 403);
    }
    assertValidUuid(leadId, "lead");
    const existingRes = await ctx.db.from("leads").select("*").eq("id", leadId).single<LeadRecord>();
    const existing = unwrapSupabaseError(existingRes, "Lead not found");
    requireRecordOwnershipOrScope(ctx.actor, "lead:update", {
      ownerId: existing.current_handler_id,
      teamId: existing.team_id
    });

    if (existing.duplicate_fingerprint) {
      const dupRes = await ctx.db
        .from("leads")
        .select("id, lead_code")
        .eq("duplicate_fingerprint", existing.duplicate_fingerprint)
        .is("archived_at", null)
        .neq("id", leadId)
        .maybeSingle();
      if (dupRes.data) {
        throw new AppError(
          "DUPLICATE_LEAD",
          `Cannot restore: an active lead (${dupRes.data.lead_code}) already exists with the same company/contact.`,
          409,
          dupRes.data
        );
      }
    }

    const res = await ctx.db
      .from("leads")
      .update({ archived_at: null, archived_by: null })
      .eq("id", leadId)
      .select("*")
      .single<LeadRecord>();
    const restored = unwrapSupabaseError(res, "Unable to restore lead");

    await AuditService.record(ctx, {
      action: "lead.restored",
      entityType: "lead",
      entityId: leadId,
      beforeData: { archived_at: existing.archived_at },
      afterData: { archived_at: null }
    });

    return restored;
  }

  /**
   * Independent Lead Temperature change (`hot | warm | cold | unclassified`).
   * Never automatically forces qualification workflow_status or client conversion.
   */
  static async updateLeadTemperature(ctx: ServiceContext, leadId: string, rawTemp: LeadTemperature): Promise<LeadRecord> {
    assertValidUuid(leadId, "lead");
    const parsed = leadTemperatureSchema.safeParse(rawTemp);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid lead temperature.", 400);
    }
    const existingRes = await ctx.db.from("leads").select("*").eq("id", leadId).single<LeadRecord>();
    const existing = unwrapSupabaseError(existingRes, "Lead not found");
    requireRecordOwnershipOrScope(ctx.actor, "lead:update", {
      ownerId: existing.current_handler_id,
      teamId: existing.team_id
    });

    const compatStatus: LeadStatus = parsed.data === "unclassified" ? existing.status : parsed.data;
    const res = await ctx.db
      .from("leads")
      .update({ temperature: parsed.data, status: compatStatus })
      .eq("id", leadId)
      .select("*")
      .single<LeadRecord>();
    const updated = unwrapSupabaseError(res, "Unable to update lead temperature");

    await AuditService.record(ctx, {
      action: "lead.temperature_changed",
      entityType: "lead",
      entityId: leadId,
      beforeData: { temperature: existing.temperature ?? existing.status },
      afterData: { temperature: updated.temperature }
    });
    return updated;
  }

  /**
   * Transitions lead workflow status (`new | contacted | interested | follow_up_required | qualified | ...`)
   * independently from temperature, backing both Detail dropdowns and the Sales Kanban board.
   */
  static async updateLeadWorkflowStatus(
    ctx: ServiceContext,
    leadId: string,
    rawStatus: LeadWorkflowStatus
  ): Promise<LeadRecord> {
    assertValidUuid(leadId, "lead");
    const parsed = leadWorkflowStatusSchema.safeParse(rawStatus);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid lead workflow status.", 400);
    }
    const existingRes = await ctx.db.from("leads").select("*").eq("id", leadId).single<LeadRecord>();
    const existing = unwrapSupabaseError(existingRes, "Lead not found");
    requireRecordOwnershipOrScope(ctx.actor, "lead:update", {
      ownerId: existing.current_handler_id,
      teamId: existing.team_id
    });

    const patch: Record<string, unknown> = { workflow_status: parsed.data };
    if (parsed.data === "interested" || parsed.data === "qualified") patch.interested = true;
    if (parsed.data === "not_interested" || parsed.data === "disqualified") patch.interested = false;

    const res = await ctx.db.from("leads").update(patch).eq("id", leadId).select("*").single<LeadRecord>();
    const updated = unwrapSupabaseError(res, "Unable to update lead status");

    await AuditService.record(ctx, {
      action: "lead.workflow_status_changed",
      entityType: "lead",
      entityId: leadId,
      beforeData: { workflow_status: existing.workflow_status ?? "new" },
      afterData: { workflow_status: updated.workflow_status }
    });
    return updated;
  }

  static async updateLeadPriority(ctx: ServiceContext, leadId: string, rawPriority: LeadPriority): Promise<LeadRecord> {
    assertValidUuid(leadId, "lead");
    const parsed = leadPrioritySchema.safeParse(rawPriority);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid priority value.", 400);
    }
    const existingRes = await ctx.db.from("leads").select("*").eq("id", leadId).single<LeadRecord>();
    const existing = unwrapSupabaseError(existingRes, "Lead not found");
    requireRecordOwnershipOrScope(ctx.actor, "lead:update", {
      ownerId: existing.current_handler_id,
      teamId: existing.team_id
    });

    if (existing.duplicate_fingerprint) {
      const dupRes = await ctx.db
        .from("leads")
        .select("id, lead_code")
        .eq("duplicate_fingerprint", existing.duplicate_fingerprint)
        .is("archived_at", null)
        .neq("id", leadId)
        .maybeSingle();
      if (dupRes.data) {
        throw new AppError(
          "DUPLICATE_LEAD",
          `Cannot restore: an active lead (${dupRes.data.lead_code}) already exists with the same company/contact.`,
          409,
          dupRes.data
        );
      }
    }

    const res = await ctx.db
      .from("leads")
      .update({ priority: parsed.data })
      .eq("id", leadId)
      .select("*")
      .single<LeadRecord>();
    const updated = unwrapSupabaseError(res, "Unable to update lead priority");

    await AuditService.record(ctx, {
      action: "lead.priority_changed",
      entityType: "lead",
      entityId: leadId,
      beforeData: { priority: existing.priority ?? "medium" },
      afterData: { priority: updated.priority }
    });
    return updated;
  }

  static async rescheduleFollowUp(ctx: ServiceContext, leadId: string, nextFollowUpAt: string): Promise<LeadRecord> {
    assertValidUuid(leadId, "lead");
    if (!nextFollowUpAt || Number.isNaN(Date.parse(nextFollowUpAt))) {
      throw new AppError("VALIDATION_ERROR", "Invalid follow-up date/time.", 400);
    }
    const isoDate = new Date(nextFollowUpAt).toISOString();
    const existingRes = await ctx.db.from("leads").select("*").eq("id", leadId).single<LeadRecord>();
    const existing = unwrapSupabaseError(existingRes, "Lead not found");
    requireRecordOwnershipOrScope(ctx.actor, "lead:update", {
      ownerId: existing.current_handler_id,
      teamId: existing.team_id
    });
    const res = await ctx.db
      .from("leads")
      .update({ next_follow_up_at: isoDate })
      .eq("id", leadId)
      .select("*")
      .single<LeadRecord>();
    const updated = unwrapSupabaseError(res, "Unable to reschedule lead follow-up");
    await AuditService.record(ctx, {
      action: "lead.follow_up_rescheduled",
      entityType: "lead",
      entityId: leadId,
      beforeData: { next_follow_up_at: existing.next_follow_up_at },
      afterData: { next_follow_up_at: updated.next_follow_up_at }
    });
    return updated;
  }
}
