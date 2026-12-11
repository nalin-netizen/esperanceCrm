import { assertActiveActor, requirePermission, requireRecordOwnershipOrScope } from "@ba/authorization";
import type { ClientContactRecord, ClientRecord, ClientStatus, OnboardingStatus, PaginatedResult } from "@ba/types";
import {
  AppError,
  buildLeadDuplicateFingerprint,
  normalizeEmail,
  normalizePhone,
  sanitizePostgrestSearch
} from "@ba/utils";
import {
  archiveReasonSchema,
  clientContactSchema,
  normalizeAndValidateWebsite,
  registerProspectSchema,
  updateClientSchema
} from "@ba/validation";
import { AuditService } from "./audit.service";
import { LeadService } from "./lead.service";
import { LeadServiceRequirementService } from "./lead-service-requirements.service";
import { assertValidUuid, type ServiceContext, unwrapSupabaseError } from "./base";
import { TagService } from "./tag.service";

const CLIENT_LIST_COLUMNS =
  "id, client_code, lead_id, company_name, status, priority, onboarding_status, original_generator_id, current_handler_id, notes, archived_at, archived_by, created_at";
const CLIENT_ATTR_LIST_COLUMNS =
  "id, client_id, client_code, lead_id, company_name, status, onboarding_status, original_generator_id, current_handler_id, created_at";
const CLIENT_SORT_COLUMNS = new Set(["created_at", "company_name", "status", "onboarding_status"]);

export class ClientService {
  static async listClients(
    ctx: ServiceContext,
    filters: {
      /** One status, or any of several (e.g. "inactive" view = inactive + lost). */
      status?: ClientStatus | ClientStatus[];
      onboardingStatus?: OnboardingStatus | OnboardingStatus[];
      tagId?: string;
      archivedOnly?: boolean;
      sortBy?: "created_at" | "company_name" | "status" | "onboarding_status";
      sortOrder?: "asc" | "desc";
      search?: string;
      page?: number;
      pageSize?: number;
    } = {}
  ): Promise<PaginatedResult<ClientRecord>> {
    type FilterableQuery = { eq(c: string, v: unknown): unknown; in(c: string, v: unknown[]): unknown };
    const applyMulti = <Q,>(q: Q, column: string, value: string | string[] | undefined): Q => {
      if (value === undefined) return q;
      const fq = q as unknown as FilterableQuery;
      if (Array.isArray(value)) return (value.length ? fq.in(column, value) : q) as Q;
      return fq.eq(column, value) as Q;
    };
    const scope = requirePermission(ctx.actor, "client:read");
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    // SDRs without current ownership only read limited attribution view
    if (scope === "limited") {
      let attrQuery = ctx.db
        .from("v_client_attribution")
        .select(CLIENT_ATTR_LIST_COLUMNS, { count: "exact" })
        .or(`original_generator_id.eq.${ctx.actor.userId},current_handler_id.eq.${ctx.actor.userId}`)
        .order("created_at", { ascending: false })
        .order("client_id", { ascending: true })
        .range(from, to);

      attrQuery = applyMulti(attrQuery, "status", filters.status);
      attrQuery = applyMulti(attrQuery, "onboarding_status", filters.onboardingStatus);
      if (filters.search?.trim()) {
        const q = sanitizePostgrestSearch(filters.search);
        if (q) attrQuery = attrQuery.or(`company_name.ilike.%${q}%,client_code.ilike.%${q}%`);
      }

      const res = await attrQuery;
      if (res.error) throw new AppError("CLIENT_QUERY_FAILED", "Unable to load clients", 500);
      const rows = (res.data ?? []) as unknown as ClientRecord[];
      const total = res.count ?? 0;
      return { items: rows, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
    }

    let tagFilteredClientIds: string[] | null = null;
    if (filters.tagId) {
      assertValidUuid(filters.tagId, "tag");
      const ctRes = await ctx.db.from("client_tags").select("client_id").eq("tag_id", filters.tagId);
      const taggedIds = ((ctRes.data as Array<{ client_id: string }>) ?? []).map((r) => r.client_id);
      if (taggedIds.length === 0) {
        return { items: [], total: 0, page, pageSize, totalPages: 1 };
      }
      tagFilteredClientIds = taggedIds;
    }

    const orderCol = filters.sortBy && CLIENT_SORT_COLUMNS.has(filters.sortBy) ? filters.sortBy : "created_at";
    const orderAsc = filters.sortOrder === "asc";

    let query = ctx.db
      .from("clients")
      .select(CLIENT_LIST_COLUMNS, { count: "exact" })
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

    if (tagFilteredClientIds) query = query.in("id", tagFilteredClientIds);
    query = applyMulti(query, "status", filters.status);
    query = applyMulti(query, "onboarding_status", filters.onboardingStatus);
    if (filters.search?.trim()) {
      const q = sanitizePostgrestSearch(filters.search);
      if (q) {
        query = query.or(
          `company_name.ilike.%${q}%,primary_contact_name.ilike.%${q}%,client_code.ilike.%${q}%`
        );
      }
    }

    const res = await query;
    const items = unwrapSupabaseError<ClientRecord[]>(
      { data: (res.data as ClientRecord[]) ?? [], error: res.error },
      "Unable to load clients"
    );
    const total = res.count ?? 0;

    if (items.length > 0) {
      const tagsByClient = await TagService.getTagsForClients(
        ctx,
        items.map((item) => item.id)
      );
      for (const item of items) {
        item.tags = tagsByClient.get(item.id) ?? [];
      }
    }

    return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  static async getClientDetail(ctx: ServiceContext, clientId: string) {
    const scope = requirePermission(ctx.actor, "client:read");
    assertValidUuid(clientId, "client");
    if (scope === "limited") {
      const attrRes = await ctx.db
        .from("v_client_attribution")
        .select("*")
        .eq("client_id", clientId)
        .single();
      const attribution = unwrapSupabaseError(attrRes, "Client attribution record not found");
      if (
        attribution.original_generator_id !== ctx.actor.userId &&
        attribution.current_handler_id !== ctx.actor.userId
      ) {
        throw new AppError("FORBIDDEN", "Client attribution record is outside your access scope.", 403);
      }
      return {
        restrictedToAttribution: true,
        client: attribution,
        tags: [],
        contacts: [],
        requirements: [],
        activities: [],
        meetings: [],
        transfers: [],
        deals: [],
        proposals: [],
        services: [],
        terms: []
      };
    }

    const clientRes = await ctx.db.from("clients").select("*").eq("id", clientId).single<ClientRecord>();
    const client = unwrapSupabaseError(clientRes, "Client not found or inaccessible");
    requireRecordOwnershipOrScope(ctx.actor, "client:read", {
      ownerId: client.current_handler_id,
      teamId: client.team_id
    });

    const canCommercial =
      ctx.actor.role !== "sdr" && ctx.actor.role !== "hr";

    const [reqRes, actRes, mtgRes, trfRes, dealRes, propRes, srvRes, termsRes, contactsRes, tagsByClient, leadSrvRes, prjRes, onbRes] = await Promise.all([
      ctx.db.from("client_requirements").select("*").eq("client_id", clientId).order("captured_at", { ascending: false }),
      ctx.db.from("activities").select("*").eq("lead_id", client.lead_id).order("work_at", { ascending: false }).limit(50),
      ctx.db.from("meetings").select("*").eq("lead_id", client.lead_id).order("scheduled_at", { ascending: false }),
      ctx.db.from("client_transfers").select("*").eq("lead_id", client.lead_id).order("requested_at", { ascending: false }),
      canCommercial ? ctx.db.from("deals").select("*").eq("client_id", clientId).is("archived_at", null).order("created_at", { ascending: false }) : Promise.resolve({ data: [] }),
      canCommercial ? ctx.db.from("proposals").select("*").eq("client_id", clientId).is("archived_at", null).order("version", { ascending: false }) : Promise.resolve({ data: [] }),
      canCommercial ? ctx.db.from("client_services").select("*").eq("client_id", clientId) : Promise.resolve({ data: [] }),
      canCommercial ? ctx.db.from("client_terms").select("*").eq("client_id", clientId) : Promise.resolve({ data: [] }),
      ctx.db.from("client_contacts").select("*").eq("client_id", clientId).order("is_primary", { ascending: false }).order("created_at", { ascending: true }),
      TagService.getTagsForClients(ctx, [clientId]),
      client.lead_id
        ? LeadServiceRequirementService.list(ctx, client.lead_id).catch(() => ({ items: [], requirementsStatus: "not_confirmed" as const }))
        : Promise.resolve({ items: [], requirementsStatus: "not_confirmed" as const }),
      ctx.db.from("projects").select("id, project_code, name, status, deadline, created_at").eq("client_id", clientId).is("archived_at", null).order("created_at", { ascending: false }),
      ctx.db.from("client_onboarding").select("*").eq("client_id", clientId).order("created_at", { ascending: false }).limit(1).maybeSingle()
    ]);

    client.tags = tagsByClient.get(clientId) ?? [];

    return {
      restrictedToAttribution: false,
      client,
      tags: client.tags,
      contacts: (contactsRes.data ?? []) as ClientContactRecord[],
      requirements: reqRes.data ?? [],
      leadServices: leadSrvRes.items,
      projects: prjRes.data ?? [],
      onboarding: onbRes.data ?? null,
      activities: actRes.data ?? [],
      meetings: mtgRes.data ?? [],
      transfers: trfRes.data ?? [],
      deals: dealRes.data ?? [],
      proposals: propRes.data ?? [],
      services: srvRes.data ?? [],
      terms: termsRes.data ?? []
    };
  }

  /**
   * 4-step SDR Initial Client Onboarding Wizard.
   * Registers a prospective client (`status = 'prospect'`), NEVER marks a deal won,
   * links an existing lead or creates one, preserves SDR attribution, and captures requirements.
   */
  static async registerProspect(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "client:register_prospect");
    const parsed = registerProspectSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid prospect registration data.", 400, parsed.error.flatten());
    }
    const input = parsed.data;
    const nPhone = normalizePhone(input.phone);
    const nEmail = normalizeEmail(input.email);
    const safeWebsite = normalizeAndValidateWebsite(input.website);

    let leadId = input.existingLeadId ?? null;
    let originalGeneratorId = ctx.actor.userId;
    let currentHandlerId = ctx.actor.userId;
    let teamId = ctx.actor.teamId;
    let resolvedServices = [...input.interestedServices];
    let resolvedServiceIds = [...(input.serviceIds ?? [])];
    let resolvedBudgetPaise = input.budgetPaise ?? null;
    let resolvedTimeline = input.expectedTimeline ?? null;
    let resolvedNotes = input.requirementNotes ?? null;

    if (leadId) {
      const leadRes = await ctx.db.from("leads").select("*").eq("id", leadId).single();
      const lead = unwrapSupabaseError(leadRes, "Linked lead not found");
      requireRecordOwnershipOrScope(ctx.actor, "client:register_prospect", {
        ownerId: lead.current_handler_id,
        teamId: lead.team_id
      });
      originalGeneratorId = lead.original_generator_id;
      currentHandlerId = lead.current_handler_id;
      teamId = lead.team_id;

      // Prevent duplicate client creation for same lead
      const existingClient = await ctx.db
        .from("clients")
        .select("id, client_code")
        .eq("lead_id", leadId)
        .maybeSingle();
      if (existingClient.data) {
        throw new AppError(
          "CLIENT_ALREADY_EXISTS",
          `Prospective client ${existingClient.data.client_code} is already registered for this lead.`,
          409,
          existingClient.data
        );
      }

      const { items: leadServices } = await LeadServiceRequirementService.list(ctx, leadId).catch(() => ({ items: [] }));
      if (resolvedServices.length === 0 && leadServices.length > 0) {
        resolvedServices = leadServices.map((s) => s.serviceName || "Custom service");
      }
      if (resolvedServiceIds.length === 0) {
        resolvedServiceIds = leadServices.map((s) => s.serviceId).filter((id): id is string => Boolean(id));
      }
      if (resolvedBudgetPaise == null) {
        const primaryWithBudget = leadServices.find((s) => s.isPrimary && s.budgetPaise != null) ?? leadServices.find((s) => s.budgetPaise != null);
        if (primaryWithBudget) resolvedBudgetPaise = primaryWithBudget.budgetPaise;
      }
      if (!resolvedTimeline) {
        const withTimeline = leadServices.find((s) => s.isPrimary && s.expectedTimeline) ?? leadServices.find((s) => s.expectedTimeline);
        if (withTimeline) resolvedTimeline = withTimeline.expectedTimeline;
      }
      if (!resolvedNotes) {
        const notesList = leadServices.map((s) => s.requirements || s.notes).filter(Boolean);
        if (notesList.length) resolvedNotes = notesList.join(" | ").slice(0, 2000);
      }

      if (resolvedServices.length === 0 && !lead.requirements_not_confirmed) {
        throw new AppError("VALIDATION_ERROR", "Select at least one service for this prospective client.", 400);
      }
      if (resolvedServices.length === 0) {
        resolvedServices = ["Requirements Pending Confirmation"];
      }

      await ctx.db
        .from("leads")
        .update({
          status: input.interested ? "hot" : input.leadStatus,
          workflow_status: "converted",
          interested: input.interested,
          next_follow_up_at: input.followUpAt ?? lead.next_follow_up_at
        })
        .eq("id", leadId);
    } else {
      if (resolvedServices.length === 0) {
        throw new AppError("VALIDATION_ERROR", "Select at least one service for this prospective client.", 400);
      }

      const dupCompany = await ctx.db
        .from("clients")
        .select("id, client_code")
        .ilike("company_name", input.companyName)
        .is("archived_at", null)
        .limit(1)
        .maybeSingle();
      if (dupCompany.data) {
        throw new AppError(
          "CLIENT_ALREADY_EXISTS",
          `Active client ${dupCompany.data.client_code} already exists for "${input.companyName}".`,
          409,
          dupCompany.data
        );
      }

      const fp = buildLeadDuplicateFingerprint({
        companyName: input.companyName,
        normalizedPhone: nPhone,
        normalizedEmail: nEmail
      });

      const existingLead = await ctx.db
        .from("leads")
        .select("id, lead_code")
        .eq("duplicate_fingerprint", fp)
        .maybeSingle();

      if (existingLead.data) {
        throw new AppError(
          "DUPLICATE_LEAD",
          `Matching lead ${existingLead.data.lead_code} already exists. Link it instead of creating a duplicate.`,
          409,
          existingLead.data
        );
      }

      const createdLead = await LeadService.createLead(ctx, {
        companyName: input.companyName,
        contactName: input.contactPerson,
        phone: input.phone,
        email: input.email,
        website: safeWebsite,
        industry: input.industry,
        city: input.city,
        country: input.country,
        leadSource: "sdr_initial_onboarding",
        status: input.interested ? "hot" : input.leadStatus,
        interested: input.interested,
        nextFollowUpAt: input.followUpAt ?? null,
        notes: input.nextActionNotes ?? null,
        serviceIds: resolvedServiceIds
      });

      await ctx.db.from("leads").update({ workflow_status: "converted" }).eq("id", createdLead.id);

      leadId = createdLead.id;
      originalGeneratorId = createdLead.original_generator_id;
      currentHandlerId = createdLead.current_handler_id;
      teamId = createdLead.team_id;
    }

    const clientRes = await ctx.db
      .from("clients")
      .insert({
        lead_id: leadId,
        original_generator_id: originalGeneratorId,
        current_handler_id: currentHandlerId,
        team_id: teamId,
        company_name: input.companyName,
        primary_contact_name: input.contactPerson,
        primary_contact_phone: nPhone ?? (input.phone || null),
        primary_contact_email: nEmail ?? (input.email || null),
        website: safeWebsite,
        industry: input.industry ?? null,
        city: input.city ?? null,
        country: input.country,
        status: "prospect",
        onboarding_status: "not_started",
        created_by: ctx.actor.userId
      })
      .select("*")
      .single<ClientRecord>();

    const client = unwrapSupabaseError(clientRes, "Unable to register prospective client");

    const reqRes = await ctx.db
      .from("client_requirements")
      .insert({
        client_id: client.id,
        interested_services: resolvedServices,
        service_ids: resolvedServiceIds,
        business_objectives: input.businessObjectives ?? null,
        scope_summary: input.scopeSummary,
        budget_paise: resolvedBudgetPaise,
        expected_timeline: resolvedTimeline,
        notes: resolvedNotes,
        captured_by: ctx.actor.userId,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();

    unwrapSupabaseError(reqRes, "Unable to save client requirements");

    await AuditService.record(ctx, {
      action: "client.prospect_registered",
      entityType: "client",
      entityId: client.id,
      afterData: {
        client_code: client.client_code,
        lead_id: leadId,
        status: "prospect",
        original_generator_id: originalGeneratorId
      }
    });

    return client;
  }

  static async updateClient(ctx: ServiceContext, clientId: string, rawInput: unknown): Promise<ClientRecord> {
    assertValidUuid(clientId, "client");
    const parsed = updateClientSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid client update data.", 400, parsed.error.flatten());
    }
    const input = parsed.data;

    const existingRes = await ctx.db.from("clients").select("*").eq("id", clientId).single<ClientRecord>();
    const existing = unwrapSupabaseError(existingRes, "Client not found");
    requireRecordOwnershipOrScope(ctx.actor, "client:read_commercial", {
      ownerId: existing.current_handler_id,
      teamId: existing.team_id
    });

    const nPhone = normalizePhone(input.primaryContactPhone);
    const nEmail = normalizeEmail(input.primaryContactEmail);
    const safeWebsite = normalizeAndValidateWebsite(input.website);

    const res = await ctx.db
      .from("clients")
      .update({
        company_name: input.companyName,
        primary_contact_name: input.primaryContactName,
        primary_contact_phone: nPhone ?? (input.primaryContactPhone || null),
        primary_contact_email: nEmail ?? (input.primaryContactEmail || null),
        website: safeWebsite,
        industry: input.industry ?? null,
        city: input.city ?? null,
        country: input.country,
        priority: input.priority ?? existing.priority ?? "medium",
        status: input.status ?? existing.status,
        gstin: input.gstin ?? existing.gstin ?? null,
        billing_address: input.billingAddress ?? existing.billing_address ?? null,
        notes: input.notes ?? null
      })
      .eq("id", clientId)
      .select("*")
      .single<ClientRecord>();

    const updated = unwrapSupabaseError(res, "Unable to update client");

    await AuditService.record(ctx, {
      action: "client.updated",
      entityType: "client",
      entityId: clientId,
      beforeData: {
        company_name: existing.company_name,
        status: existing.status,
        primary_contact_name: existing.primary_contact_name
      },
      afterData: {
        company_name: updated.company_name,
        status: updated.status,
        primary_contact_name: updated.primary_contact_name
      }
    });

    return updated;
  }

  static async archiveClient(ctx: ServiceContext, clientId: string, reason: string): Promise<ClientRecord> {
    assertActiveActor(ctx.actor);
    if (ctx.actor.role !== "admin" && ctx.actor.role !== "ops_manager") {
      throw new AppError("FORBIDDEN", "Only Admin or Operations Manager can archive client records.", 403);
    }
    assertValidUuid(clientId, "client");
    const parsedReason = archiveReasonSchema.safeParse({ reason });
    if (!parsedReason.success) {
      throw new AppError("VALIDATION_ERROR", parsedReason.error.issues[0]?.message || "Archive reason is required.", 400);
    }
    const existingRes = await ctx.db.from("clients").select("*").eq("id", clientId).single<ClientRecord>();
    const existing = unwrapSupabaseError(existingRes, "Client not found");
    if (existing.archived_at) return existing;

    const nowIso = new Date().toISOString();
    const res = await ctx.db
      .from("clients")
      .update({ archived_at: nowIso, archived_by: ctx.actor.userId })
      .eq("id", clientId)
      .select("*")
      .single<ClientRecord>();
    const archived = unwrapSupabaseError(res, "Unable to archive client");

    await AuditService.record(ctx, {
      action: "client.archived",
      entityType: "client",
      entityId: clientId,
      reason: parsedReason.data.reason,
      beforeData: { status: existing.status, onboarding_status: existing.onboarding_status },
      afterData: { archived_at: nowIso }
    });

    return archived;
  }

  static async restoreClient(ctx: ServiceContext, clientId: string): Promise<ClientRecord> {
    assertActiveActor(ctx.actor);
    if (ctx.actor.role !== "admin" && ctx.actor.role !== "ops_manager") {
      throw new AppError("FORBIDDEN", "Only Admin or Operations Manager can restore client records.", 403);
    }
    assertValidUuid(clientId, "client");
    const existingRes = await ctx.db.from("clients").select("*").eq("id", clientId).single<ClientRecord>();
    const existing = unwrapSupabaseError(existingRes, "Client not found");

    const res = await ctx.db
      .from("clients")
      .update({ archived_at: null, archived_by: null })
      .eq("id", clientId)
      .select("*")
      .single<ClientRecord>();
    const restored = unwrapSupabaseError(res, "Unable to restore client");

    await AuditService.record(ctx, {
      action: "client.restored",
      entityType: "client",
      entityId: clientId,
      beforeData: { archived_at: existing.archived_at },
      afterData: { archived_at: null }
    });

    return restored;
  }

  static async addClientContact(ctx: ServiceContext, clientId: string, rawInput: unknown): Promise<ClientContactRecord> {
    assertValidUuid(clientId, "client");
    const parsed = clientContactSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid contact person details.", 400);
    }
    const input = parsed.data;

    const existingRes = await ctx.db.from("clients").select("id, current_handler_id, team_id").eq("id", clientId).single();
    const client = unwrapSupabaseError(existingRes, "Client not found");
    requireRecordOwnershipOrScope(ctx.actor, "client:read_commercial", {
      ownerId: client.current_handler_id,
      teamId: client.team_id
    });

    if (input.isPrimary) {
      await ctx.db.from("client_contacts").update({ is_primary: false }).eq("client_id", clientId);
    }

    const nPhone = normalizePhone(input.phone);
    const nEmail = normalizeEmail(input.email);
    const res = await ctx.db
      .from("client_contacts")
      .insert({
        client_id: clientId,
        full_name: input.fullName,
        designation: input.designation ?? null,
        email: nEmail ?? (input.email || null),
        phone: nPhone ?? (input.phone || null),
        is_primary: input.isPrimary,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single<ClientContactRecord>();
    const contact = unwrapSupabaseError(res, "Unable to add client contact");

    await AuditService.record(ctx, {
      action: "client.contact_added",
      entityType: "client",
      entityId: clientId,
      afterData: { contact_id: contact.id, full_name: contact.full_name, is_primary: contact.is_primary }
    });

    return contact;
  }

  static async removeClientContact(ctx: ServiceContext, clientId: string, contactId: string) {
    assertValidUuid(clientId, "client");
    assertValidUuid(contactId, "contact");

    const existingRes = await ctx.db.from("clients").select("id, current_handler_id, team_id").eq("id", clientId).single();
    const client = unwrapSupabaseError(existingRes, "Client not found");
    requireRecordOwnershipOrScope(ctx.actor, "client:read_commercial", {
      ownerId: client.current_handler_id,
      teamId: client.team_id
    });

    const contactRes = await ctx.db.from("client_contacts").select("*").eq("id", contactId).eq("client_id", clientId).single<ClientContactRecord>();
    const contact = unwrapSupabaseError(contactRes, "Client contact not found");

    const delRes = await ctx.db.from("client_contacts").delete().eq("id", contactId).eq("client_id", clientId);
    if (delRes.error) {
      throw new AppError("DELETE_FAILED", delRes.error.message, 400);
    }

    await AuditService.record(ctx, {
      action: "client.contact_removed",
      entityType: "client",
      entityId: clientId,
      beforeData: { contact_id: contactId, full_name: contact.full_name }
    });

    return { removed: true, contactId };
  }
}
