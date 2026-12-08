import { assertActiveActor, requirePermission, requireRecordOwnershipOrScope } from "@ba/authorization";
import type { DealStage, PaginatedResult, ProposalStatus } from "@ba/types";
import { AppError, sanitizePostgrestSearch } from "@ba/utils";
import {
  archiveReasonSchema,
  createDealSchema,
  createProposalSchema,
  proposalStatusSchema,
  updateDealSchema,
  updateDealStageSchema,
  updateDraftProposalSchema
} from "@ba/validation";
import { aggregateDealsByStage } from "./aggregates";
import { AuditService } from "./audit.service";
import { assertValidOptionalUuid, assertValidUuid, getTeamMemberIds, LIST_LIMIT, type ServiceContext, unwrapSupabaseError } from "./base";

const DEAL_STAGES: readonly DealStage[] = ["meeting_completed", "proposal_sent", "negotiation", "won", "lost"];
const DEAL_LIST_COLUMNS =
  "id, deal_code, title, stage, priority, value_paise, expected_close_date, client_id, lead_id, owner_id, team_id, notes, archived_at, archived_by, updated_at, client:clients(id, client_code, company_name, status, onboarding_status)";

export class DealService {
  static async listDeals(
    ctx: ServiceContext,
    filters: { stage?: DealStage; ownerId?: string; archivedOnly?: boolean } = {}
  ) {
    const scope = requirePermission(ctx.actor, "deal:read");
    if (scope === "limited") {
      // SDRs only receive limited status summary via v_client_attribution, never commercial figures
      throw new AppError("FORBIDDEN", "SDR role cannot access commercial deals or pipeline amounts.", 403);
    }
    assertValidOptionalUuid(filters.ownerId, "owner");

    let query = ctx.db
      .from("deals")
      .select("*, client:clients(id, client_code, company_name, status, onboarding_status)")
      .order("updated_at", { ascending: false })
      // Explicit bound (most recently active first) instead of an implicit,
      // silent PostgREST 1,000-row cut-off.
      .limit(LIST_LIMIT);

    if (filters.archivedOnly) query = query.not("archived_at", "is", null);
    else query = query.is("archived_at", null);

    if (scope === "team" && ctx.actor.teamId) query = query.eq("team_id", ctx.actor.teamId);
    else if (scope === "own" || scope === "team") query = query.eq("owner_id", ctx.actor.userId);

    if (filters.stage) query = query.eq("stage", filters.stage);
    if (filters.ownerId) query = query.eq("owner_id", filters.ownerId);

    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load deals");
  }

  /** Throws for SDR ("limited") scope; returns the row filter for own/team scope. */
  private static dealScope(ctx: ServiceContext) {
    const scope = requirePermission(ctx.actor, "deal:read");
    if (scope === "limited") {
      throw new AppError("FORBIDDEN", "SDR role cannot access commercial deals or pipeline amounts.", 403);
    }
    return {
      teamId: scope === "team" && ctx.actor.teamId ? ctx.actor.teamId : null,
      ownerId: scope === "own" || (scope === "team" && !ctx.actor.teamId) ? ctx.actor.userId : null
    };
  }

  /**
   * One database page of deals (table view): optional stage filter and
   * title / deal-code search, newest activity first, with an exact total.
   */
  static async listDealsPage(
    ctx: ServiceContext,
    filters: { stage?: DealStage; search?: string; archivedOnly?: boolean; page?: number; pageSize?: number } = {}
  ): Promise<PaginatedResult<Record<string, unknown>>> {
    const { teamId, ownerId } = DealService.dealScope(ctx);
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25));
    const from = (page - 1) * pageSize;

    let query = ctx.db
      .from("deals")
      .select(DEAL_LIST_COLUMNS, { count: "exact" })
      .order("updated_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (filters.archivedOnly) query = query.not("archived_at", "is", null);
    else query = query.is("archived_at", null);
    if (teamId) query = query.eq("team_id", teamId);
    if (ownerId) query = query.eq("owner_id", ownerId);
    if (filters.stage) query = query.eq("stage", filters.stage);
    const q = filters.search?.trim() ? sanitizePostgrestSearch(filters.search) : "";
    if (q) query = query.or(`title.ilike.%${q}%,deal_code.ilike.%${q}%`);

    const res = await query;
    const items = unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load deals");
    const total = res.count ?? 0;
    return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  /**
   * Kanban board: the newest `perStage` deals of each stage (one bounded query
   * per stage, in parallel) plus exact per-stage counts and INR totals from the
   * database aggregate, so column headers stay correct however many deals exist.
   */
  static async getDealBoard(ctx: ServiceContext, perStage = 25) {
    const { teamId, ownerId } = DealService.dealScope(ctx);
    const limit = Math.min(100, Math.max(1, perStage));
    const [summary, ...columns] = await Promise.all([
      aggregateDealsByStage(ctx, { teamId, ownerId }),
      ...DEAL_STAGES.map(async (stage) => {
        let q = ctx.db
          .from("deals")
          .select(DEAL_LIST_COLUMNS)
          .eq("stage", stage)
          .is("archived_at", null)
          .order("updated_at", { ascending: false })
          .limit(limit);
        if (teamId) q = q.eq("team_id", teamId);
        if (ownerId) q = q.eq("owner_id", ownerId);
        const res = await q;
        return { stage, items: unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load deals") };
      })
    ]);
    const byStage = new Map(summary.map((s) => [s.stage, s]));
    return DEAL_STAGES.map((stage, i) => ({
      stage,
      items: columns[i]!.items as Array<Record<string, unknown>>,
      total: byStage.get(stage)?.count ?? 0,
      totalValuePaise: byStage.get(stage)?.totalValuePaise ?? 0
    }));
  }

  static async createDeal(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "deal:write");
    const parsed = createDealSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid deal fields.", 400, parsed.error.flatten());
    }
    const input = parsed.data;
    if (input.stage === "lost" && !input.lostReason?.trim()) {
      throw new AppError("VALIDATION_ERROR", "Lost reason is required when marking a deal Lost.", 400);
    }

    const clientRes = await ctx.db.from("clients").select("id, lead_id, current_handler_id, team_id").eq("id", input.clientId).single();
    const client = unwrapSupabaseError(clientRes, "Client not found or inaccessible");
    if (client.lead_id !== input.leadId) {
      throw new AppError("VALIDATION_ERROR", "Deal lead_id must match the selected client record.", 400);
    }
    requireRecordOwnershipOrScope(ctx.actor, "deal:write", {
      ownerId: client.current_handler_id,
      teamId: client.team_id
    });

    const res = await ctx.db
      .from("deals")
      .insert({
        lead_id: input.leadId,
        client_id: input.clientId,
        owner_id: ctx.actor.userId,
        team_id: ctx.actor.teamId,
        title: input.title,
        stage: input.stage,
        priority: input.priority ?? "medium",
        value_paise: input.valuePaise,
        expected_close_date: input.expectedCloseDate ?? null,
        won_at: input.stage === "won" ? new Date().toISOString() : null,
        lost_at: input.stage === "lost" ? new Date().toISOString() : null,
        lost_reason: input.lostReason ?? null,
        notes: input.notes ?? null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();

    const deal = unwrapSupabaseError(res, "Unable to create deal");

    if (input.stage === "won") {
      await ctx.db
        .from("clients")
        .update({ onboarding_status: "in_progress" })
        .eq("id", input.clientId)
        .eq("onboarding_status", "not_started");
    }

    await AuditService.record(ctx, {
      action: "deal.created",
      entityType: "deal",
      entityId: deal.id,
      afterData: { deal_code: deal.deal_code, stage: deal.stage, value_paise: deal.value_paise }
    });

    return deal;
  }

  static async updateStage(
    ctx: ServiceContext,
    dealId: string,
    rawInput: { stage: DealStage; lostReason?: string; valuePaise?: number }
  ) {
    requirePermission(ctx.actor, "deal:write");
    const parsed = updateDealStageSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid deal stage update.", 400);
    }
    assertValidUuid(dealId, "deal");
    const input = parsed.data;

    const beforeRes = await ctx.db.from("deals").select("*").eq("id", dealId).single();
    const before = unwrapSupabaseError(beforeRes, "Deal not found");
    requireRecordOwnershipOrScope(ctx.actor, "deal:write", {
      ownerId: before.owner_id,
      teamId: before.team_id
    });

    if (
      (before.stage === "won" || before.stage === "lost") &&
      before.stage !== input.stage &&
      ctx.actor.role !== "admin" &&
      ctx.actor.role !== "ops_manager"
    ) {
      throw new AppError(
        "INVALID_TRANSITION",
        `Closed deal (${before.stage}) can only be reopened by an Admin or Operations Manager.`,
        400
      );
    }

    const nowIso = new Date().toISOString();
    const res = await ctx.db
      .from("deals")
      .update({
        stage: input.stage,
        value_paise: input.valuePaise !== undefined ? input.valuePaise : before.value_paise,
        won_at: input.stage === "won" ? nowIso : before.won_at,
        lost_at: input.stage === "lost" ? nowIso : before.lost_at,
        lost_reason: input.stage === "lost" ? input.lostReason?.trim() : before.lost_reason
      })
      .eq("id", dealId)
      .select("*")
      .single();

    const updated = unwrapSupabaseError(res, "Unable to update deal stage");

    if (input.stage === "won") {
      await ctx.db
        .from("clients")
        .update({ onboarding_status: "in_progress" })
        .eq("id", before.client_id)
        .eq("onboarding_status", "not_started");
    }

    await AuditService.record(ctx, {
      action: "deal.stage_changed",
      entityType: "deal",
      entityId: dealId,
      reason: input.lostReason ?? null,
      beforeData: { stage: before.stage, value_paise: before.value_paise },
      afterData: { stage: updated.stage, value_paise: updated.value_paise }
    });

    return updated;
  }

  static async updateDeal(ctx: ServiceContext, dealId: string, rawInput: unknown) {
    assertValidUuid(dealId, "deal");
    const parsed = updateDealSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid deal update fields.", 400);
    }
    const input = parsed.data;

    const beforeRes = await ctx.db.from("deals").select("*").eq("id", dealId).single();
    const before = unwrapSupabaseError(beforeRes, "Deal not found");
    requireRecordOwnershipOrScope(ctx.actor, "deal:write", {
      ownerId: before.owner_id,
      teamId: before.team_id
    });

    const res = await ctx.db
      .from("deals")
      .update({
        title: input.title ?? before.title,
        value_paise: input.valuePaise ?? before.value_paise,
        expected_close_date: input.expectedCloseDate !== undefined ? input.expectedCloseDate : before.expected_close_date,
        priority: input.priority ?? before.priority ?? "medium",
        notes: input.notes !== undefined ? input.notes : before.notes
      })
      .eq("id", dealId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(res, "Unable to update deal");

    await AuditService.record(ctx, {
      action: "deal.updated",
      entityType: "deal",
      entityId: dealId,
      beforeData: { title: before.title, value_paise: before.value_paise, expected_close_date: before.expected_close_date },
      afterData: { title: updated.title, value_paise: updated.value_paise, expected_close_date: updated.expected_close_date }
    });

    return updated;
  }

  static async archiveDeal(ctx: ServiceContext, dealId: string, reason: string) {
    assertValidUuid(dealId, "deal");
    const parsedReason = archiveReasonSchema.safeParse({ reason });
    if (!parsedReason.success) {
      throw new AppError("VALIDATION_ERROR", parsedReason.error.issues[0]?.message || "Archive reason is required.", 400);
    }

    const beforeRes = await ctx.db.from("deals").select("*").eq("id", dealId).single();
    const before = unwrapSupabaseError(beforeRes, "Deal not found");
    requireRecordOwnershipOrScope(ctx.actor, "deal:write", {
      ownerId: before.owner_id,
      teamId: before.team_id
    });

    if (before.stage === "won" && ctx.actor.role !== "admin" && ctx.actor.role !== "ops_manager") {
      throw new AppError("FORBIDDEN", "Only Admin or Operations Manager can archive a Won deal.", 403);
    }
    if (before.archived_at) return before;

    const nowIso = new Date().toISOString();
    const res = await ctx.db
      .from("deals")
      .update({ archived_at: nowIso, archived_by: ctx.actor.userId })
      .eq("id", dealId)
      .select("*")
      .single();
    const archived = unwrapSupabaseError(res, "Unable to archive deal");

    await AuditService.record(ctx, {
      action: "deal.archived",
      entityType: "deal",
      entityId: dealId,
      reason: parsedReason.data.reason,
      beforeData: { stage: before.stage, value_paise: before.value_paise },
      afterData: { archived_at: nowIso }
    });

    return archived;
  }

  static async restoreDeal(ctx: ServiceContext, dealId: string) {
    assertActiveActor(ctx.actor);
    if (ctx.actor.role !== "admin" && ctx.actor.role !== "ops_manager") {
      throw new AppError("FORBIDDEN", "Only Admin or Operations Manager can restore archived deals.", 403);
    }
    assertValidUuid(dealId, "deal");
    const beforeRes = await ctx.db.from("deals").select("*").eq("id", dealId).single();
    const before = unwrapSupabaseError(beforeRes, "Deal not found");

    const res = await ctx.db
      .from("deals")
      .update({ archived_at: null, archived_by: null })
      .eq("id", dealId)
      .select("*")
      .single();
    const restored = unwrapSupabaseError(res, "Unable to restore deal");

    await AuditService.record(ctx, {
      action: "deal.restored",
      entityType: "deal",
      entityId: dealId,
      beforeData: { archived_at: before.archived_at },
      afterData: { archived_at: null }
    });

    return restored;
  }
}

export class ProposalService {
  private static async getProposalTeamId(ctx: ServiceContext, dealId: unknown): Promise<string | null> {
    if (typeof dealId !== "string" || !dealId) return null;
    const dRes = await ctx.db.from("deals").select("team_id").eq("id", dealId).maybeSingle<{ team_id: string | null }>();
    return dRes.data?.team_id ?? null;
  }

  static async listProposals(ctx: ServiceContext, dealId?: string, filters: { archivedOnly?: boolean } = {}) {
    const scope = requirePermission(ctx.actor, "proposal:manage");
    let query = ctx.db
      .from("proposals")
      .select("*, deal:deals(id, deal_code, title, stage, owner_id)")
      .order("created_at", { ascending: false })
      .limit(LIST_LIMIT);
    if (filters.archivedOnly) query = query.not("archived_at", "is", null);
    else query = query.is("archived_at", null);
    if (scope === "own" || (scope === "team" && !ctx.actor.teamId)) {
      query = query.eq("uploaded_by", ctx.actor.userId);
    } else if (scope === "team") {
      const memberIds = await getTeamMemberIds(ctx);
      query = query.in("uploaded_by", memberIds);
    }
    if (dealId) {
      assertValidUuid(dealId, "deal");
      query = query.eq("deal_id", dealId);
    }
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load proposals");
  }

  /**
   * One database page of proposal versions, newest first, with an exact total.
   * Optional status filter and title / file-name search.
   */
  static async listProposalsPage(
    ctx: ServiceContext,
    filters: { status?: ProposalStatus; search?: string; archivedOnly?: boolean; page?: number; pageSize?: number } = {}
  ): Promise<PaginatedResult<Record<string, unknown>>> {
    const scope = requirePermission(ctx.actor, "proposal:manage");
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25));
    const from = (page - 1) * pageSize;

    let query = ctx.db
      .from("proposals")
      .select("*, deal:deals(id, deal_code, title, stage, owner_id)", { count: "exact" })
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (filters.archivedOnly) query = query.not("archived_at", "is", null);
    else query = query.is("archived_at", null);
    if (scope === "own" || (scope === "team" && !ctx.actor.teamId)) {
      query = query.eq("uploaded_by", ctx.actor.userId);
    } else if (scope === "team") {
      const memberIds = await getTeamMemberIds(ctx);
      query = query.in("uploaded_by", memberIds);
    }
    if (filters.status) query = query.eq("status", filters.status);
    const q = filters.search?.trim() ? sanitizePostgrestSearch(filters.search) : "";
    if (q) query = query.or(`title.ilike.%${q}%,file_name.ilike.%${q}%`);

    const res = await query;
    const items = unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load proposals");
    const total = res.count ?? 0;
    return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  /**
   * Appends a new versioned proposal PDF for a deal without overwriting prior versions.
   */
  static async createVersionedProposal(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "proposal:manage");
    const parsed = createProposalSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid proposal payload.", 400);
    }
    const input = parsed.data;

    const dealRes = await ctx.db.from("deals").select("id, client_id, owner_id, team_id").eq("id", input.dealId).single();
    const deal = unwrapSupabaseError(dealRes, "Deal not found");
    if (deal.client_id !== input.clientId) {
      throw new AppError("VALIDATION_ERROR", "Proposal client does not match deal client.", 400);
    }
    requireRecordOwnershipOrScope(ctx.actor, "proposal:manage", {
      ownerId: deal.owner_id,
      teamId: deal.team_id
    });

    const latestRes = await ctx.db
      .from("proposals")
      .select("version")
      .eq("deal_id", input.dealId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();

    const nextVersion = (latestRes.data?.version ?? 0) + 1;
    const status = input.status ?? "draft";

    const res = await ctx.db
      .from("proposals")
      .insert({
        deal_id: input.dealId,
        client_id: input.clientId,
        version: nextVersion,
        title: input.title,
        r2_file_key: input.r2FileKey,
        file_name: input.fileName,
        file_size_bytes: input.fileSizeBytes,
        status,
        proposed_value_paise: input.proposedValuePaise ?? null,
        sent_at: status === "sent" ? new Date().toISOString() : null,
        notes: input.notes ?? null,
        uploaded_by: ctx.actor.userId,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();

    const proposal = unwrapSupabaseError(res, "Unable to upload proposal version");

    await AuditService.record(ctx, {
      action: "proposal.uploaded",
      entityType: "proposal",
      entityId: proposal.id,
      afterData: { deal_id: input.dealId, version: nextVersion, status }
    });

    return proposal;
  }

  static async updateProposalStatus(ctx: ServiceContext, proposalId: string, status: ProposalStatus) {
    requirePermission(ctx.actor, "proposal:manage");
    assertValidUuid(proposalId, "proposal");
    const parsedStatus = proposalStatusSchema.safeParse(status);
    if (!parsedStatus.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid proposal status.", 400);
    }

    const existingRes = await ctx.db.from("proposals").select("*").eq("id", proposalId).single();
    const existing = unwrapSupabaseError(existingRes, "Proposal not found");
    const teamId = ctx.actor.role === "manager" ? await ProposalService.getProposalTeamId(ctx, existing.deal_id) : null;
    requireRecordOwnershipOrScope(ctx.actor, "proposal:manage", {
      ownerId: existing.uploaded_by,
      teamId
    });

    const nowIso = new Date().toISOString();
    const patch: Record<string, unknown> = { status: parsedStatus.data };
    if (parsedStatus.data === "sent" && !existing.sent_at) patch.sent_at = nowIso;
    if (parsedStatus.data === "accepted" || parsedStatus.data === "rejected") patch.responded_at = nowIso;

    const res = await ctx.db.from("proposals").update(patch).eq("id", proposalId).select("*").single();
    const updated = unwrapSupabaseError(res, "Unable to update proposal status");

    await AuditService.record(ctx, {
      action: "proposal.status_updated",
      entityType: "proposal",
      entityId: proposalId,
      beforeData: { status: existing.status },
      afterData: { status: updated.status }
    });

    return updated;
  }

  static async updateDraftProposal(ctx: ServiceContext, proposalId: string, rawInput: unknown) {
    assertValidUuid(proposalId, "proposal");
    const parsed = updateDraftProposalSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid proposal fields.", 400);
    }
    const input = parsed.data;

    const existingRes = await ctx.db.from("proposals").select("*").eq("id", proposalId).single();
    const existing = unwrapSupabaseError(existingRes, "Proposal not found");
    const teamId = ctx.actor.role === "manager" ? await ProposalService.getProposalTeamId(ctx, existing.deal_id) : null;
    requireRecordOwnershipOrScope(ctx.actor, "proposal:manage", {
      ownerId: existing.uploaded_by,
      teamId
    });

    if (existing.status !== "draft") {
      throw new AppError(
        "PROPOSAL_LOCKED",
        `Cannot edit proposal in '${existing.status}' status. Upload a new version instead.`,
        400
      );
    }

    const res = await ctx.db
      .from("proposals")
      .update({
        title: input.title ?? existing.title,
        proposed_value_paise: input.proposedValuePaise !== undefined ? input.proposedValuePaise : existing.proposed_value_paise,
        notes: input.notes !== undefined ? input.notes : existing.notes
      })
      .eq("id", proposalId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(res, "Unable to update draft proposal");

    await AuditService.record(ctx, {
      action: "proposal.draft_updated",
      entityType: "proposal",
      entityId: proposalId,
      beforeData: { title: existing.title, proposed_value_paise: existing.proposed_value_paise },
      afterData: { title: updated.title, proposed_value_paise: updated.proposed_value_paise }
    });

    return updated;
  }

  static async archiveProposal(ctx: ServiceContext, proposalId: string, reason: string) {
    assertValidUuid(proposalId, "proposal");
    const parsedReason = archiveReasonSchema.safeParse({ reason });
    if (!parsedReason.success) {
      throw new AppError("VALIDATION_ERROR", parsedReason.error.issues[0]?.message || "Archive reason is required.", 400);
    }

    const existingRes = await ctx.db.from("proposals").select("*").eq("id", proposalId).single();
    const existing = unwrapSupabaseError(existingRes, "Proposal not found");
    const teamId = ctx.actor.role === "manager" ? await ProposalService.getProposalTeamId(ctx, existing.deal_id) : null;
    requireRecordOwnershipOrScope(ctx.actor, "proposal:manage", {
      ownerId: existing.uploaded_by,
      teamId
    });

    if (existing.status === "accepted") {
      throw new AppError("PROPOSAL_LOCKED", "Accepted proposals are part of the commercial contract record and cannot be archived.", 400);
    }
    if (existing.archived_at) return existing;

    const nowIso = new Date().toISOString();
    const res = await ctx.db
      .from("proposals")
      .update({ archived_at: nowIso, archived_by: ctx.actor.userId })
      .eq("id", proposalId)
      .select("*")
      .single();
    const archived = unwrapSupabaseError(res, "Unable to archive proposal");

    await AuditService.record(ctx, {
      action: "proposal.archived",
      entityType: "proposal",
      entityId: proposalId,
      reason: parsedReason.data.reason,
      beforeData: { status: existing.status, version: existing.version },
      afterData: { archived_at: nowIso }
    });

    return archived;
  }
}
