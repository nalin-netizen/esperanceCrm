import { TRANSFER_ELIGIBLE_RECIPIENT_ROLES } from "@ba/config";
import { assertActiveActor, canPerform, requirePermission, type AccessScope } from "@ba/authorization";
import { createServiceRoleSupabaseClient, isSupabaseConfigured } from "@ba/integrations";
import type { TransferRecord, TransferStatus } from "@ba/types";
import { AppError } from "@ba/utils";
import { createTransferSchema } from "@ba/validation";
import { AuditService } from "./audit.service";
import { NotificationService } from "./notification.service";
import { assertValidUuid, getTeamMemberIds, type ServiceContext, unwrapSupabaseError } from "./base";

export type TransferListView =
  | "all"
  | "incoming"
  | "outgoing"
  | "pending_approval"
  | "pending_acceptance"
  | "accepted"
  | "rejected"
  | "cancelled";

export class TransferService {
  static async listTransfers(ctx: ServiceContext, view: TransferListView = "all") {
    const scope = requirePermission(ctx.actor, "lead:read");
    const teamMemberIds = await TransferService.getScopeMemberIds(ctx, scope);
    const query = TransferService.buildListQuery(ctx, scope, teamMemberIds, view, false).limit(100);
    const res = await query;
    return unwrapSupabaseError<TransferRecord[]>(
      { data: (res.data as TransferRecord[]) ?? [], error: res.error },
      "Unable to load client transfers"
    );
  }

  /** Database-paged transfer list for the Transfers workspace (tab = view). */
  static async listTransfersPage(
    ctx: ServiceContext,
    filters: { view?: TransferListView; page?: number; pageSize?: number } = {}
  ) {
    const scope = requirePermission(ctx.actor, "lead:read");
    const teamMemberIds = await TransferService.getScopeMemberIds(ctx, scope);
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25));
    const from = (page - 1) * pageSize;
    const res = await TransferService.buildListQuery(ctx, scope, teamMemberIds, filters.view ?? "all", true).range(
      from,
      from + pageSize - 1
    );
    const items = unwrapSupabaseError<TransferRecord[]>(
      { data: (res.data as TransferRecord[]) ?? [], error: res.error },
      "Unable to load client transfers"
    );
    const total = res.count ?? 0;
    return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  private static async getScopeMemberIds(ctx: ServiceContext, scope: AccessScope): Promise<string[] | null> {
    if (scope !== "team" || !ctx.actor.teamId) return null;
    return getTeamMemberIds(ctx);
  }

  private static async assertManagerTeamScope(ctx: ServiceContext, transfer: TransferRecord): Promise<void> {
    if (!ctx.actor.teamId) {
      throw new AppError("FORBIDDEN", "Transfer is outside your authorized team scope.", 403);
    }
    if (transfer.to_team_id === ctx.actor.teamId) return;

    const handlerIds = Array.from(new Set([transfer.from_handler_id, transfer.to_handler_id].filter(Boolean)));
    const [leadRes, profilesRes] = await Promise.all([
      ctx.db.from("leads").select("team_id").eq("id", transfer.lead_id).maybeSingle<{ team_id: string | null }>(),
      handlerIds.length > 0
        ? ctx.db.from("profiles").select("id, team_id").in("id", handlerIds)
        : Promise.resolve({ data: [] as Array<{ id: string; team_id: string | null }> })
    ]);

    if (leadRes.data?.team_id === ctx.actor.teamId) return;
    if ((profilesRes.data ?? []).some((p) => p.team_id === ctx.actor.teamId)) return;

    throw new AppError("FORBIDDEN", "Transfer is outside your authorized team scope.", 403);
  }

  private static buildListQuery(
    ctx: ServiceContext,
    scope: AccessScope,
    teamMemberIds: string[] | null,
    view: TransferListView,
    withCount: boolean
  ) {
    let query = ctx.db
      .from("client_transfers")
      .select("*", withCount ? { count: "exact" } : undefined)
      .order("requested_at", { ascending: false })
      .order("id", { ascending: true });

    if (scope === "own" || (scope === "team" && !ctx.actor.teamId)) {
      query = query.or(
        `from_handler_id.eq.${ctx.actor.userId},to_handler_id.eq.${ctx.actor.userId},initiated_by.eq.${ctx.actor.userId}`
      );
    } else if (scope === "team" && ctx.actor.teamId && teamMemberIds) {
      const inList = `(${teamMemberIds.join(",")})`;
      query = query.or(
        `to_team_id.eq.${ctx.actor.teamId},from_handler_id.in.${inList},to_handler_id.in.${inList},initiated_by.in.${inList}`
      );
    }

    switch (view) {
      case "incoming":
        query = query.eq("to_handler_id", ctx.actor.userId);
        break;
      case "outgoing":
        query = query.or(`from_handler_id.eq.${ctx.actor.userId},initiated_by.eq.${ctx.actor.userId}`);
        break;
      case "pending_approval":
      case "pending_acceptance":
      case "accepted":
      case "rejected":
      case "cancelled":
        query = query.eq("status", view);
        break;
    }
    return query;
  }
  static async initiateTransfer(ctx: ServiceContext, rawInput: unknown): Promise<TransferRecord> {
    requirePermission(ctx.actor, "transfer:initiate");
    const parsed = createTransferSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid transfer request.", 400, parsed.error.flatten());
    }
    const input = parsed.data;

    if (input.isAdminOverride) {
      requirePermission(ctx.actor, "transfer:override");
      if (!input.overrideReason?.trim()) {
        throw new AppError("VALIDATION_ERROR", "Override reason is required for Admin/Ops transfer overrides.", 400);
      }
    }

    const leadRes = await ctx.db.from("leads").select("*").eq("id", input.leadId).single();
    const lead = unwrapSupabaseError(leadRes, "Lead not found or inaccessible");

    if (
      !input.isAdminOverride &&
      ctx.actor.role !== "admin" &&
      ctx.actor.role !== "ops_manager" &&
      lead.current_handler_id !== ctx.actor.userId &&
      !(ctx.actor.role === "manager" && Boolean(ctx.actor.teamId) && lead.team_id === ctx.actor.teamId)
    ) {
      throw new AppError("FORBIDDEN", "Only the current handler, team manager, Ops, or Admin can transfer this lead.", 403);
    }

    if (lead.current_handler_id === input.toHandlerId) {
      throw new AppError("INVALID_TRANSFER", "Recipient is already the current handler.", 400);
    }

    // Validate recipient eligibility (cross-team transfers require directory visibility after caller auth)
    const recipientDb = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const recipientRes = await recipientDb
      .from("profiles")
      .select("id, full_name, email, role, team_id, employment_status")
      .eq("id", input.toHandlerId)
      .single();
    const recipient = unwrapSupabaseError(recipientRes, "Requested recipient not found");

    if (recipient.employment_status !== "active" && recipient.employment_status !== "on_notice") {
      throw new AppError("INVALID_RECIPIENT", "Target recipient account is inactive.", 400);
    }

    if (!TRANSFER_ELIGIBLE_RECIPIENT_ROLES.includes(recipient.role)) {
      throw new AppError(
        "INVALID_RECIPIENT_ROLE",
        `Role "${recipient.role}" cannot receive client transfers.`,
        400
      );
    }

    // Check configurable approval policy
    const policyRes = await ctx.db
      .from("application_settings")
      .select("value")
      .eq("key", "transfer_policy")
      .maybeSingle();

    const policy = (policyRes.data?.value as { require_manager_approval?: boolean } | undefined) ?? {
      require_manager_approval: true
    };
    const requiresApproval =
      !input.isAdminOverride &&
      Boolean(policy.require_manager_approval ?? true) &&
      ctx.actor.role !== "admin" &&
      ctx.actor.role !== "ops_manager" &&
      ctx.actor.role !== "manager";

    const initialStatus: TransferStatus = requiresApproval ? "pending_approval" : "pending_acceptance";

    const pendingCheck = await ctx.db
      .from("client_transfers")
      .select("id, status")
      .eq("lead_id", input.leadId)
      .in("status", ["pending_approval", "pending_acceptance"])
      .maybeSingle();
    if (pendingCheck.data) {
      throw new AppError(
        "TRANSFER_ALREADY_PENDING",
        `A transfer for this client/lead is already active (${pendingCheck.data.status.replace(/_/g, " ")}).`,
        409
      );
    }

    // Resolve linked client if present
    let clientId = input.clientId ?? null;
    if (!clientId) {
      const cRes = await ctx.db.from("clients").select("id").eq("lead_id", input.leadId).maybeSingle();
      clientId = cRes.data?.id ?? null;
    }

    const res = await ctx.db
      .from("client_transfers")
      .insert({
        lead_id: input.leadId,
        client_id: clientId,
        from_handler_id: lead.current_handler_id,
        to_handler_id: input.toHandlerId,
        to_team_id: input.toTeamId ?? recipient.team_id,
        initiated_by: ctx.actor.userId,
        status: initialStatus,
        requires_approval: requiresApproval,
        is_admin_override: input.isAdminOverride,
        override_reason: input.overrideReason ?? null,
        reason: input.reason,
        requirement_summary: input.requirementSummary ?? null,
        pending_tasks: input.pendingTasks ?? null,
        follow_up_at: input.followUpAt ?? null,
        handover_notes: input.handoverNotes ?? null,
        supporting_file_ids: input.supportingFileIds,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single<TransferRecord>();

    const transfer = unwrapSupabaseError(res, "Unable to create transfer request");

    await AuditService.record(ctx, {
      action: input.isAdminOverride ? "transfer.override_requested" : "transfer.requested",
      entityType: "client_transfer",
      entityId: transfer.id,
      reason: input.overrideReason || input.reason,
      afterData: {
        lead_id: input.leadId,
        from_handler_id: lead.current_handler_id,
        to_handler_id: input.toHandlerId,
        status: transfer.status
      }
    });

    await NotificationService.dispatch(ctx, {
      recipientId: recipient.id,
      recipientEmail: recipient.email,
      category: "transfers",
      eventType: "transfer_requested",
      title: `Client transfer ${requiresApproval ? "pending approval" : "awaiting your acceptance"}`,
      message: `${ctx.actor.fullName} initiated a handover for ${lead.company_name} (${lead.lead_code}).`,
      entityType: "client_transfer",
      entityId: transfer.id,
      actionPath: "/transfers",
      sendEmail: !requiresApproval,
      idempotencyKey: `transfer_req:${transfer.id}`
    });

    return transfer;
  }

  static async approveTransfer(ctx: ServiceContext, transferId: string): Promise<TransferRecord> {
    const scope = requirePermission(ctx.actor, "transfer:approve");
    assertValidUuid(transferId, "transfer");
    const existingRes = await ctx.db.from("client_transfers").select("*").eq("id", transferId).single<TransferRecord>();
    const existing = unwrapSupabaseError(existingRes, "Transfer not found");
    if (scope === "team") {
      await TransferService.assertManagerTeamScope(ctx, existing);
    }

    if (existing.status !== "pending_approval") {
      throw new AppError("INVALID_STATE", `Transfer is ${existing.status}, not pending approval.`, 400);
    }

    const res = await ctx.db
      .from("client_transfers")
      .update({
        status: "pending_acceptance",
        approved_by: ctx.actor.userId,
        approved_at: new Date().toISOString()
      })
      .eq("id", transferId)
      .eq("status", "pending_approval")
      .select("*")
      .single<TransferRecord>();

    const updated = unwrapSupabaseError(res, "Unable to approve transfer");

    await AuditService.record(ctx, {
      action: "transfer.approved",
      entityType: "client_transfer",
      entityId: transferId,
      beforeData: { status: "pending_approval" },
      afterData: { status: "pending_acceptance", approved_by: ctx.actor.userId }
    });

    await NotificationService.dispatch(ctx, {
      recipientId: updated.to_handler_id,
      category: "transfers",
      eventType: "transfer_approved",
      title: "Client transfer ready for acceptance",
      message: `Transfer approved by ${ctx.actor.fullName}. Review handover details and accept or reject.`,
      entityType: "client_transfer",
      entityId: transferId,
      actionPath: "/transfers"
    });

    return updated;
  }

  static async acceptTransfer(ctx: ServiceContext, transferId: string) {
    requirePermission(ctx.actor, "transfer:accept");
    assertValidUuid(transferId, "transfer");
    const existingRes = await ctx.db.from("client_transfers").select("*").eq("id", transferId).single<TransferRecord>();
    const existing = unwrapSupabaseError(existingRes, "Transfer not found");

    if (
      existing.to_handler_id !== ctx.actor.userId &&
      ctx.actor.role !== "admin" &&
      ctx.actor.role !== "ops_manager"
    ) {
      throw new AppError("FORBIDDEN", "Only the designated recipient or Admin/Ops can accept this transfer.", 403);
    }

    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const rpcRes = await dbClient.rpc("rpc_accept_client_transfer", {
      p_transfer_id: transferId,
      p_actor_id: ctx.actor.userId
    });

    if (rpcRes.error) {
      throw new AppError("TRANSFER_ACCEPT_FAILED", rpcRes.error.message, 409);
    }

    await NotificationService.dispatch(ctx, {
      recipientId: existing.from_handler_id,
      category: "transfers",
      eventType: "transfer_accepted",
      title: "Client transfer accepted",
      message: `${ctx.actor.fullName} accepted client ownership. Original generator attribution remains preserved.`,
      entityType: "client_transfer",
      entityId: transferId,
      actionPath: "/transfers"
    });

    return rpcRes.data;
  }

  static async rejectTransfer(
    ctx: ServiceContext,
    transferId: string,
    rejectionReason: string
  ): Promise<TransferRecord> {
    assertActiveActor(ctx.actor);
    if (ctx.actor.role === "hr") {
      throw new AppError("FORBIDDEN", "HR role cannot reject client transfers.", 403);
    }
    assertValidUuid(transferId, "transfer");
    if (rejectionReason.trim().length < 3) {
      throw new AppError("VALIDATION_ERROR", "Rejection reason must be at least 3 characters.", 400);
    }
    const existingRes = await ctx.db.from("client_transfers").select("*").eq("id", transferId).single<TransferRecord>();
    const existing = unwrapSupabaseError(existingRes, "Transfer not found");

    if (existing.status !== "pending_approval" && existing.status !== "pending_acceptance") {
      throw new AppError("INVALID_STATE", "Only pending transfers can be rejected.", 400);
    }

    const isRecipient =
      existing.to_handler_id === ctx.actor.userId &&
      (canPerform(ctx.actor, "transfer:accept") || ctx.actor.role === "manager");
    if (ctx.actor.role === "admin" || ctx.actor.role === "ops_manager" || isRecipient) {
      // Authorized
    } else if (ctx.actor.role === "manager") {
      await TransferService.assertManagerTeamScope(ctx, existing);
    } else {
      throw new AppError("FORBIDDEN", "You are not authorized to reject this transfer.", 403);
    }

    const res = await ctx.db
      .from("client_transfers")
      .update({
        status: "rejected",
        rejected_by: ctx.actor.userId,
        rejected_at: new Date().toISOString(),
        rejection_reason: rejectionReason.trim()
      })
      .eq("id", transferId)
      .in("status", ["pending_approval", "pending_acceptance"])
      .select("*")
      .single<TransferRecord>();

    const updated = unwrapSupabaseError(res, "Unable to reject transfer");

    await AuditService.record(ctx, {
      action: "transfer.rejected",
      entityType: "client_transfer",
      entityId: transferId,
      reason: rejectionReason.trim(),
      beforeData: { status: existing.status },
      afterData: { status: "rejected", ownership_unchanged: true }
    });

    await NotificationService.dispatch(ctx, {
      recipientId: existing.initiated_by,
      category: "transfers",
      eventType: "transfer_rejected",
      title: "Client transfer rejected",
      message: `Transfer rejected by ${ctx.actor.fullName}: ${rejectionReason.trim()}. Ownership remains unchanged.`,
      entityType: "client_transfer",
      entityId: transferId,
      actionPath: "/transfers"
    });

    return updated;
  }

  static async cancelTransfer(ctx: ServiceContext, transferId: string, reason: string): Promise<TransferRecord> {
    assertActiveActor(ctx.actor);
    assertValidUuid(transferId, "transfer");
    if (reason.trim().length < 3) {
      throw new AppError("VALIDATION_ERROR", "Cancellation reason must be at least 3 characters.", 400);
    }
    const existingRes = await ctx.db.from("client_transfers").select("*").eq("id", transferId).single<TransferRecord>();
    const existing = unwrapSupabaseError(existingRes, "Transfer not found");

    if (existing.status !== "pending_approval" && existing.status !== "pending_acceptance") {
      throw new AppError("INVALID_STATE", "Only pending transfers can be cancelled.", 400);
    }

    if (
      existing.initiated_by !== ctx.actor.userId &&
      ctx.actor.role !== "admin" &&
      ctx.actor.role !== "ops_manager"
    ) {
      throw new AppError("FORBIDDEN", "Only the initiator, Ops Manager, or Admin can cancel a pending transfer.", 403);
    }

    const res = await ctx.db
      .from("client_transfers")
      .update({
        status: "cancelled",
        cancelled_by: ctx.actor.userId,
        cancelled_at: new Date().toISOString(),
        rejection_reason: reason.trim()
      })
      .eq("id", transferId)
      .in("status", ["pending_approval", "pending_acceptance"])
      .select("*")
      .single<TransferRecord>();

    const updated = unwrapSupabaseError(res, "Unable to cancel transfer");

    await AuditService.record(ctx, {
      action: "transfer.cancelled",
      entityType: "client_transfer",
      entityId: transferId,
      reason,
      beforeData: { status: existing.status },
      afterData: { status: "cancelled" }
    });

    return updated;
  }
}
