import { assertActiveActor, canPerform, getPermissionScope, requirePermission } from "@ba/authorization";
import { AppError, cachedRefValue, invalidateRefCache, sanitizePostgrestSearch } from "@ba/utils";
import { upsertServiceSchema, upsertTermsTemplateSchema } from "@ba/validation";
import { AuditService } from "./audit.service";
import { assertValidUuid, type ServiceContext, unwrapSupabaseError } from "./base";

export class SettingsService {
  static async listSettings(ctx: ServiceContext) {
    assertActiveActor(ctx.actor);
    const cacheKey = ctx.actor.role === "admin" ? "ref:settings:admin" : "ref:settings:std";
    return cachedRefValue(cacheKey, 30_000, async () => {
      const res = await ctx.db
        .from("application_settings")
        .select("*")
        .neq("key", "rbac_custom_roles")
        .order("key", { ascending: true });
      return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load application settings");
    });
  }

  static async updateSetting(ctx: ServiceContext, key: string, value: Record<string, unknown>, reason: string) {
    requirePermission(ctx.actor, "settings:manage");
    if (key === "rbac_custom_roles") {
      throw new AppError("FORBIDDEN", "Roles are managed at /admin/roles, not through generic settings.", 403);
    }
    const beforeRes = await ctx.db.from("application_settings").select("*").eq("key", key).maybeSingle();
    const res = await ctx.db
      .from("application_settings")
      .upsert({
        key,
        value,
        updated_by: ctx.actor.userId,
        updated_at: new Date().toISOString()
      })
      .select("*")
      .single();

    const updated = unwrapSupabaseError(res, "Unable to save setting");
    invalidateRefCache("ref:settings");

    await AuditService.record(ctx, {
      action: "settings.updated",
      entityType: "application_settings",
      reason,
      beforeData: beforeRes.data?.value ?? null,
      afterData: value
    });

    return updated;
  }

  static async listServiceCatalogue(ctx: ServiceContext) {
    return cachedRefValue("ref:settings:services", 60_000, async () => {
      const res = await ctx.db.from("services").select("*").order("is_standard", { ascending: false });
      return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load service catalogue");
    });
  }

  static async listTermsTemplates(ctx: ServiceContext) {
    return cachedRefValue("ref:settings:terms", 60_000, async () => {
      const res = await ctx.db.from("terms_templates").select("*").order("published_at", { ascending: false });
      return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load terms templates");
    });
  }

  static async upsertService(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "settings:manage");
    const parsed = upsertServiceSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid service catalogue fields.", 400);
    }
    const input = parsed.data;

    let saved;
    if (input.id) {
      assertValidUuid(input.id, "service");
      const res = await ctx.db
        .from("services")
        .update({
          name: input.name,
          description: input.description ?? null,
          base_price_paise: input.basePricePaise,
          is_standard: input.isStandard,
          is_active: input.isActive
        })
        .eq("id", input.id)
        .select("*")
        .single();
      saved = unwrapSupabaseError(res, "Unable to update service catalogue entry");
    } else {
      const res = await ctx.db
        .from("services")
        .insert({
          code: input.code.toUpperCase(),
          name: input.name,
          description: input.description ?? null,
          base_price_paise: input.basePricePaise,
          is_standard: input.isStandard,
          is_active: input.isActive,
          created_by: ctx.actor.userId
        })
        .select("*")
        .single();
      saved = unwrapSupabaseError(res, "Unable to create service catalogue entry");
    }

    invalidateRefCache("ref:settings");

    await AuditService.record(ctx, {
      action: input.id ? "settings.service_updated" : "settings.service_created",
      entityType: "service",
      entityId: saved.id,
      afterData: { code: saved.code, name: saved.name, is_active: saved.is_active }
    });

    return saved;
  }

  static async upsertTermsTemplate(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "settings:manage");
    const parsed = upsertTermsTemplateSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid terms template fields.", 400);
    }
    const input = parsed.data;

    let saved;
    if (input.id) {
      assertValidUuid(input.id, "terms template");
      const res = await ctx.db
        .from("terms_templates")
        .update({
          name: input.name,
          version: input.version,
          body_markdown: input.bodyMarkdown,
          is_active: input.isActive
        })
        .eq("id", input.id)
        .select("*")
        .single();
      saved = unwrapSupabaseError(res, "Unable to update terms template");
    } else {
      const res = await ctx.db
        .from("terms_templates")
        .insert({
          name: input.name,
          version: input.version,
          body_markdown: input.bodyMarkdown,
          is_active: input.isActive,
          published_at: new Date().toISOString(),
          created_by: ctx.actor.userId
        })
        .select("*")
        .single();
      saved = unwrapSupabaseError(res, "Unable to create terms template");
    }

    invalidateRefCache("ref:settings");

    await AuditService.record(ctx, {
      action: input.id ? "settings.terms_updated" : "settings.terms_created",
      entityType: "terms_template",
      entityId: saved.id,
      afterData: { version: saved.version, name: saved.name, is_active: saved.is_active }
    });

    return saved;
  }
}

export class SearchService {
  /**
   * Permission-scoped global search across leads, clients, deals, employees.
   * RLS + explicit role guards ensure unauthorized records never leak via search.
   */
  static async globalSearch(ctx: ServiceContext, queryText: string) {
    assertActiveActor(ctx.actor);
    const q = sanitizePostgrestSearch(queryText);
    if (q.length < 2) return { leads: [], clients: [], deals: [], employees: [] };

    const leadScope = getPermissionScope(ctx.actor, "lead:read");
    const clientScope = getPermissionScope(ctx.actor, "client:read");
    const dealScope = getPermissionScope(ctx.actor, "deal:read");
    const empScope = getPermissionScope(ctx.actor, "employee:read_directory");

    const leadsQuery = canPerform(ctx.actor, "lead:read")
      ? (() => {
          let lq = ctx.db
            .from("leads")
            .select("id, lead_code, company_name, contact_name, status")
            .is("archived_at", null)
            .or(`company_name.ilike.%${q}%,contact_name.ilike.%${q}%,lead_code.ilike.%${q}%`)
            .limit(6);
          if (leadScope === "team" && ctx.actor.teamId) lq = lq.eq("team_id", ctx.actor.teamId);
          else if (leadScope === "own" || leadScope === "team") lq = lq.eq("current_handler_id", ctx.actor.userId);
          return lq;
        })()
      : Promise.resolve({ data: [] });

    const clientsQuery = canPerform(ctx.actor, "client:read")
      ? (() => {
          let cq = ctx.db
            .from("v_client_attribution")
            .select("client_id, client_code, company_name, status")
            .or(`company_name.ilike.%${q}%,client_code.ilike.%${q}%`)
            .limit(6);
          if (clientScope === "team" && ctx.actor.teamId) cq = cq.eq("team_id", ctx.actor.teamId);
          else if (clientScope === "own" || clientScope === "team") cq = cq.eq("current_handler_id", ctx.actor.userId);
          else if (clientScope === "limited") {
            cq = cq.or(`original_generator_id.eq.${ctx.actor.userId},current_handler_id.eq.${ctx.actor.userId}`);
          }
          return cq;
        })()
      : Promise.resolve({ data: [] });

    const dealsQuery =
      canPerform(ctx.actor, "deal:read") && ctx.actor.role !== "sdr"
        ? (() => {
            let dq = ctx.db
              .from("deals")
              .select("id, deal_code, title, stage")
              .is("archived_at", null)
              .or(`title.ilike.%${q}%,deal_code.ilike.%${q}%`)
              .limit(6);
            if (dealScope === "team" && ctx.actor.teamId) dq = dq.eq("team_id", ctx.actor.teamId);
            else if (dealScope === "own" || dealScope === "team") dq = dq.eq("owner_id", ctx.actor.userId);
            return dq;
          })()
        : Promise.resolve({ data: [] });

    const empQuery =
      canPerform(ctx.actor, "employee:read_directory") && empScope !== "own"
        ? (() => {
          let eq = ctx.db
            .from("profiles")
            .select("id, employee_code, full_name, role")
            .or(`full_name.ilike.%${q}%,employee_code.ilike.%${q}%`)
            .limit(6);
          if (empScope === "team" && ctx.actor.teamId) eq = eq.eq("team_id", ctx.actor.teamId);
          else if (empScope === "team") eq = eq.eq("id", ctx.actor.userId);
          return eq;
        })()
      : Promise.resolve({ data: [] });

    const [leadsRes, clientsRes, dealsRes, empRes] = await Promise.all([
      leadsQuery,
      clientsQuery,
      dealsQuery,
      empQuery
    ]);

    return {
      leads: leadsRes.data ?? [],
      clients: (clientsRes.data ?? []).map((c: Record<string, unknown>) => ({
        ...c,
        client_id: c.client_id ?? c.id
      })),
      deals: dealsRes.data ?? [],
      employees: empRes.data ?? []
    };
  }
}
