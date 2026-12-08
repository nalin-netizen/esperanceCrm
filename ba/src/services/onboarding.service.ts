import { requirePermission, requireRecordOwnershipOrScope } from "@ba/authorization";
import { createServiceRoleSupabaseClient, isSupabaseConfigured } from "@ba/integrations";
import { AppError } from "@ba/utils";
import { finalizeOnboardingSchema } from "@ba/validation";
import { AuditService } from "./audit.service";
import { NotificationService } from "./notification.service";
import type { OnboardingStatus, PaginatedResult } from "@ba/types";
import { assertValidUuid, type ServiceContext, unwrapSupabaseError } from "./base";
import { routes } from "../config/terminology";

/** Client onboarding statuses that still need the final onboarding wizard. */
const PENDING_ONBOARDING_STATUSES: OnboardingStatus[] = ["not_started", "in_progress"];

export class OnboardingService {
  private static onboardingScope(ctx: ServiceContext) {
    const scope = requirePermission(ctx.actor, "onboarding:finalize");
    return {
      teamId: scope === "team" && ctx.actor.teamId ? ctx.actor.teamId : null,
      userId: scope === "own" || (scope === "team" && !ctx.actor.teamId) ? ctx.actor.userId : null
    };
  }

  /**
   * Won deals whose client still needs final onboarding (the wizard's picker).
   * Filtered in the database through an inner join on the client's onboarding
   * status, newest wins first, bounded, with the exact number pending.
   */
  static async listPendingActivation(ctx: ServiceContext, limit = 200) {
    const { teamId, userId } = OnboardingService.onboardingScope(ctx);
    let query = ctx.db
      .from("deals")
      .select(
        "id, deal_code, title, value_paise, won_at, client_id, owner_id, team_id, client:clients!inner(id, client_code, company_name, status, onboarding_status)",
        { count: "exact" }
      )
      .eq("stage", "won")
      .in("client.onboarding_status", PENDING_ONBOARDING_STATUSES)
      .order("won_at", { ascending: false })
      .limit(Math.min(500, Math.max(1, limit)));
    if (teamId) query = query.eq("team_id", teamId);
    if (userId) query = query.eq("owner_id", userId);
    const res = await query;
    const items = unwrapSupabaseError(
      { data: res.data ?? [], error: res.error },
      "Unable to load won deals for onboarding"
    ) as Array<Record<string, unknown>>;
    return { items, total: res.count ?? items.length };
  }

  /**
   * Delivery handover queue: one database page of clients in a post-activation
   * onboarding status ("awaiting_handover" by default, or "completed").
   */
  static async listHandoverQueuePage(
    ctx: ServiceContext,
    filters: { status?: "awaiting_handover" | "completed"; page?: number; pageSize?: number } = {}
  ): Promise<PaginatedResult<Record<string, unknown>>> {
    const { teamId, userId } = OnboardingService.onboardingScope(ctx);
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25));
    const from = (page - 1) * pageSize;
    let query = ctx.db
      .from("clients")
      .select(
        "id, client_code, company_name, status, onboarding_status, current_handler_id, team_id, updated_at, delivery_acknowledged_at",
        { count: "exact" }
      )
      .eq("onboarding_status", filters.status ?? "awaiting_handover")
      .order("updated_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (teamId) query = query.eq("team_id", teamId);
    if (userId) query = query.eq("current_handler_id", userId);
    const res = await query;
    const items = unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load the handover queue");
    const total = res.count ?? 0;
    return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  /**
   * Executes final onboarding against an existing Won deal & provisional client.
   * Prevents creating duplicate client records and activates existing client atomically.
   */
  static async finalizeAndActivate(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "onboarding:finalize");
    const parsed = finalizeOnboardingSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid final onboarding payload.", 400, parsed.error.flatten());
    }
    const input = parsed.data;

    // 1. Verify deal is won, belongs to client, and is within caller's scope
    const dealRes = await ctx.db.from("deals").select("*").eq("id", input.dealId).single();
    const deal = unwrapSupabaseError(dealRes, "Deal not found");
    requireRecordOwnershipOrScope(ctx.actor, "onboarding:finalize", {
      ownerId: deal.owner_id,
      teamId: deal.team_id
    });
    if (deal.client_id !== input.clientId || deal.stage !== "won") {
      throw new AppError("INVALID_STATE", "Final onboarding requires an authorized Won deal.", 400);
    }

    // 2. Persist confirmed standard/custom services (idempotent upsert)
    const serviceRows = input.services.map((s) => ({
      client_id: input.clientId,
      deal_id: input.dealId,
      service_id: s.serviceId ?? null,
      service_name: s.serviceName,
      is_custom: s.isCustom,
      custom_scope: s.customScope ?? null,
      negotiated_price_paise: s.negotiatedPricePaise,
      created_by: ctx.actor.userId
    }));

    const srvRes = await ctx.db
      .from("client_services")
      .upsert(serviceRows, { onConflict: "client_id,deal_id,service_name" })
      .select("*");
    unwrapSupabaseError({ data: srvRes.data, error: srvRes.error }, "Unable to confirm client services");

    // 3. Persist versioned terms acceptance
    const termsRes = await ctx.db
      .from("client_terms")
      .upsert(
        {
          client_id: input.clientId,
          deal_id: input.dealId,
          terms_template_id: input.termsTemplateId ?? null,
          terms_version: input.termsVersion,
          acceptance_method: input.acceptanceMethod,
          accepted_by_name: input.acceptedByName,
          accepted_by_email: input.acceptedByEmail ?? null,
          accepted_at: new Date().toISOString(),
          signed_file_key: input.signedFileKey ?? null,
          recorded_by: ctx.actor.userId,
          created_by: ctx.actor.userId
        },
        { onConflict: "client_id,deal_id" }
      )
      .select("*")
      .single();
    unwrapSupabaseError(termsRes, "Unable to record terms acceptance");

    // 4. Atomically activate existing client record (no second client created)
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const actRes = await dbClient.rpc("rpc_activate_client_onboarding", {
      p_client_id: input.clientId,
      p_deal_id: input.dealId,
      p_actor_id: ctx.actor.userId,
      p_gstin: input.gstin ?? "",
      p_billing_address: input.billingAddress,
      p_delivery_contact_id: input.deliveryContactId
    });

    if (actRes.error) {
      throw new AppError("ACTIVATION_FAILED", actRes.error.message, 409);
    }

    const activatedClientCode =
      (actRes.data as { client_code?: string | null } | null)?.client_code ?? null;

    await NotificationService.dispatch(ctx, {
      recipientId: input.deliveryContactId,
      category: "onboarding",
      eventType: "delivery_handover_pending",
      title: "Client handover waiting for you",
      message: `Client onboarding completed by ${ctx.actor.fullName}. Please review scope and acknowledge delivery handover.`,
      entityType: "client",
      entityId: input.clientId,
      actionPath: routes.client({ id: input.clientId, code: activatedClientCode })
    });

    return actRes.data;
  }

  static async acknowledgeDeliveryHandover(ctx: ServiceContext, clientId: string, deliveryNotes?: string) {
    requirePermission(ctx.actor, "onboarding:handover_ack");
    assertValidUuid(clientId, "client");
    if (deliveryNotes !== undefined && typeof deliveryNotes !== "string") {
      throw new AppError("VALIDATION_ERROR", "Delivery notes must be a text string.", 400);
    }
    const cleanNotes = deliveryNotes?.trim() ? deliveryNotes.trim() : null;
    if (cleanNotes && cleanNotes.length > 2000) {
      throw new AppError("VALIDATION_ERROR", "Delivery notes must be 2,000 characters or fewer.", 400);
    }
    const res = await ctx.db
      .from("clients")
      .update({
        onboarding_status: "completed",
        delivery_acknowledged_by: ctx.actor.userId,
        delivery_acknowledged_at: new Date().toISOString(),
        delivery_notes: cleanNotes
      })
      .eq("id", clientId)
      .eq("onboarding_status", "awaiting_handover")
      .select("*")
      .single();

    const updated = unwrapSupabaseError(res, "Client is not awaiting delivery acknowledgement");

    await AuditService.record(ctx, {
      action: "client.delivery_acknowledged",
      entityType: "client",
      entityId: clientId,
      afterData: { onboarding_status: "completed", delivery_acknowledged_by: ctx.actor.userId }
    });

    return updated;
  }
}
