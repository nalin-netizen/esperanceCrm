/**
 * Typed wrappers for the database-side aggregate RPCs (migration 0010).
 *
 * The aggregates run SECURITY INVOKER, so the caller's RLS policies decide
 * which rows are counted; the optional scope arguments mirror the service-layer
 * own/team scoping. Each returns one small row per group, so results are never
 * truncated by PostgREST's response row cap (the bug these replace).
 */
import { AppError } from "@ba/utils";
import type { CandidateStage, DealStageAggregate, HrDashboardSummary } from "@ba/types";
import type { ServiceContext } from "./base";

const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

async function callRpc<T>(ctx: ServiceContext, fn: string, params: Record<string, unknown>, failMessage: string): Promise<T[]> {
  const res = await ctx.db.rpc(fn, params);
  if (res.error) throw new AppError("AGGREGATE_QUERY_FAILED", failMessage, 500);
  if (Array.isArray(res.data)) return res.data as T[];
  return res.data == null ? [] : [res.data as T];
}

export async function aggregateDealsByStage(
  ctx: ServiceContext,
  scope: { ownerId?: string | null; teamId?: string | null } = {}
): Promise<DealStageAggregate[]> {
  const rows = await callRpc<{ stage: string; deal_count: unknown; total_value_paise: unknown }>(
    ctx,
    "rpc_deal_stage_summary",
    { p_owner_id: scope.ownerId ?? null, p_team_id: scope.teamId ?? null },
    "Unable to summarise the deal pipeline."
  );
  return rows.map((r) => ({ stage: r.stage, count: num(r.deal_count), totalValuePaise: num(r.total_value_paise) }));
}

export async function aggregateLeadUploads(ctx: ServiceContext, uploaderId?: string | null) {
  const rows = await callRpc<Record<string, unknown>>(
    ctx,
    "rpc_lead_upload_totals",
    { p_uploader_id: uploaderId ?? null },
    "Unable to summarise lead uploads."
  );
  const r = rows[0] ?? {};
  return {
    totalRows: num(r.total_rows),
    validRows: num(r.valid_rows),
    duplicateRows: num(r.duplicate_rows),
    failedRows: num(r.failed_rows)
  };
}

export async function aggregateLeadsBySource(
  ctx: ServiceContext,
  scope: { handlerId?: string | null; teamId?: string | null } = {}
) {
  const rows = await callRpc<{ lead_source: string; total: unknown; hot: unknown; warm: unknown; cold: unknown }>(
    ctx,
    "rpc_lead_source_summary",
    { p_handler_id: scope.handlerId ?? null, p_team_id: scope.teamId ?? null },
    "Unable to summarise lead sources."
  );
  return rows
    .map((r) => ({ source: r.lead_source, total: num(r.total), hot: num(r.hot), warm: num(r.warm), cold: num(r.cold) }))
    .sort((a, b) => b.total - a.total);
}

export async function aggregateCallsByPerformer(ctx: ServiceContext, performerIds: string[]) {
  const out = new Map<string, { calls: number; connected: number }>();
  if (performerIds.length === 0) return out;
  const rows = await callRpc<{ performer_id: string; calls: unknown; connected: unknown }>(
    ctx,
    "rpc_call_stats_by_performer",
    { p_performer_ids: performerIds },
    "Unable to summarise call activity."
  );
  for (const r of rows) out.set(r.performer_id, { calls: num(r.calls), connected: num(r.connected) });
  return out;
}

export async function aggregateWonDealsByOwner(ctx: ServiceContext, ownerIds: string[]) {
  const out = new Map<string, { count: number; valuePaise: number }>();
  if (ownerIds.length === 0) return out;
  const rows = await callRpc<{ owner_id: string; deals_won: unknown; won_value_paise: unknown }>(
    ctx,
    "rpc_won_deals_by_owner",
    { p_owner_ids: ownerIds },
    "Unable to summarise won deals."
  );
  for (const r of rows) out.set(r.owner_id, { count: num(r.deals_won), valuePaise: num(r.won_value_paise) });
  return out;
}

/** Fingerprints (of those given) that already exist on ANY lead — see migration 0010. */
export async function findExistingLeadFingerprints(ctx: ServiceContext, fingerprints: string[]): Promise<Set<string>> {
  const existing = new Set<string>();
  const unique = Array.from(new Set(fingerprints.filter(Boolean)));
  const CHUNK = 500; // below both the RPC's 1,000 input cap and the response row cap
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += CHUNK) chunks.push(unique.slice(i, i + CHUNK));
  const results = await Promise.all(
    chunks.map((chunk) =>
      callRpc<{ duplicate_fingerprint: string }>(
        ctx,
        "rpc_existing_lead_fingerprints",
        { p_fingerprints: chunk },
        "Unable to check existing leads for duplicates."
      )
    )
  );
  for (const rows of results) for (const r of rows) existing.add(r.duplicate_fingerprint);
  return existing;
}

export async function aggregateSalesWorkStats(
  ctx: ServiceContext,
  scope: { employeeId?: string | null; teamId?: string | null; fromDateIso?: string | null; toDateIso?: string | null } = {}
) {
  const rows = await callRpc<{
    uploads?: Record<string, unknown>;
    deal_stages?: Array<{ stage: string; deal_count: unknown; total_value_paise: unknown }>;
    leads?: { total?: unknown; hot?: unknown };
    clients?: unknown;
    activities?: { calls?: unknown; connected?: unknown; unanswered?: unknown; follow_ups?: unknown };
    meetings?: { scheduled?: unknown; completed?: unknown };
    proposals_sent?: unknown;
  }>(
    ctx,
    "rpc_sales_work_stats",
    {
      p_employee_id: scope.employeeId ?? null,
      p_team_id: scope.teamId ?? null,
      p_from_date: scope.fromDateIso ?? null,
      p_to_date: scope.toDateIso ?? null
    },
    "Unable to calculate KPI statistics."
  );

  const row = rows[0] ?? {};
  const uploads = row.uploads ?? {};
  const dealStages: DealStageAggregate[] = (row.deal_stages ?? []).map((d) => ({
    stage: String(d.stage),
    count: num(d.deal_count),
    totalValuePaise: num(d.total_value_paise)
  }));

  return {
    uploads: {
      totalRows: num(uploads.total_rows),
      validRows: num(uploads.valid_rows),
      duplicateRows: num(uploads.duplicate_rows),
      failedRows: num(uploads.failed_rows)
    },
    dealStages,
    newLeadsCreated: num(row.leads?.total),
    hotLeads: num(row.leads?.hot),
    interestedClients: num(row.clients),
    callsCompleted: num(row.activities?.calls),
    connectedCalls: num(row.activities?.connected),
    unansweredCalls: num(row.activities?.unanswered),
    followUpsScheduled: num(row.activities?.follow_ups),
    meetingsScheduled: num(row.meetings?.scheduled),
    meetingsAttended: num(row.meetings?.completed),
    proposalsSent: num(row.proposals_sent)
  };
}

export async function aggregateHrDashboardSummary(ctx: ServiceContext): Promise<HrDashboardSummary> {
  const rows = await callRpc<{
    profiles?: { total?: unknown; active?: unknown; on_notice?: unknown; exited?: unknown };
    open_job_openings?: unknown;
    candidates?: Partial<Record<CandidateStage, unknown>>;
  }>(ctx, "rpc_hr_dashboard_summary", {}, "Unable to summarise HR workspace metrics.");

  const row = rows[0] ?? {};
  const c = row.candidates ?? {};
  return {
    totalEmployees: num(row.profiles?.total),
    activeEmployees: num(row.profiles?.active),
    onNoticeEmployees: num(row.profiles?.on_notice),
    exitedEmployees: num(row.profiles?.exited),
    openJobOpenings: num(row.open_job_openings),
    candidatesByStage: {
      applied: num(c.applied),
      screening: num(c.screening),
      interview: num(c.interview),
      offer: num(c.offer),
      joined: num(c.joined),
      rejected: num(c.rejected)
    }
  };
}
