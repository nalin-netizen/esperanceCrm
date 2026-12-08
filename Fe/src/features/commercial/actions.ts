"use server";

import { revalidatePath } from "next/cache";
import {
  DailyUpdateService,
  DealService,
  ProposalService,
  type DealStage,
  type ProposalStatus
} from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { revalidateDashboards, runAction } from "@/lib/server-action";

// Each action returns an ActionResult (see lib/action-result.ts); callers
// unwrap it with callAction() so validation messages survive production.

export async function createDealAction(payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const deal = await DealService.createDeal(ctx, payload);
    revalidatePath("/deals");
    revalidatePath("/clients");
    revalidatePath("/clients/[id]", "page");
    revalidateDashboards();
    return deal;
  });
}

export async function updateDealStageAction(
  dealId: string,
  payload: { stage: DealStage; lostReason?: string; valuePaise?: number }
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const deal = await DealService.updateStage(ctx, dealId, payload);
    revalidatePath("/deals");
    revalidatePath("/clients");
    revalidatePath("/clients/[id]", "page");
    revalidatePath("/onboarding");
    revalidateDashboards();
    return deal;
  });
}

export async function updateDealAction(dealId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const deal = await DealService.updateDeal(ctx, dealId, payload);
    revalidatePath("/deals");
    revalidatePath("/clients");
    revalidatePath("/clients/[id]", "page");
    revalidateDashboards();
    return deal;
  });
}

export async function archiveDealAction(dealId: string, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const deal = await DealService.archiveDeal(ctx, dealId, reason);
    revalidatePath("/deals");
    revalidatePath("/clients");
    revalidatePath("/proposals");
    revalidateDashboards();
    return deal;
  });
}

export async function restoreDealAction(dealId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const deal = await DealService.restoreDeal(ctx, dealId);
    revalidatePath("/deals");
    revalidatePath("/clients");
    revalidatePath("/proposals");
    revalidateDashboards();
    return deal;
  });
}

export async function createProposalAction(payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const proposal = await ProposalService.createVersionedProposal(ctx, payload);
    revalidatePath("/proposals");
    revalidatePath("/deals");
    revalidatePath("/clients/[id]", "page");
    revalidateDashboards();
    return proposal;
  });
}

export async function updateProposalStatusAction(proposalId: string, status: ProposalStatus) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const proposal = await ProposalService.updateProposalStatus(ctx, proposalId, status);
    revalidatePath("/proposals");
    revalidatePath("/deals");
    revalidatePath("/clients/[id]", "page");
    revalidateDashboards();
    return proposal;
  });
}

export async function updateDraftProposalAction(proposalId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const proposal = await ProposalService.updateDraftProposal(ctx, proposalId, payload);
    revalidatePath("/proposals");
    revalidatePath("/deals");
    revalidatePath("/clients/[id]", "page");
    return proposal;
  });
}

export async function archiveProposalAction(proposalId: string, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const proposal = await ProposalService.archiveProposal(ctx, proposalId, reason);
    revalidatePath("/proposals");
    revalidatePath("/deals");
    revalidatePath("/clients/[id]", "page");
    return proposal;
  });
}

export async function submitDailyUpdateAction(payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const updated = await DailyUpdateService.submitUpdate(ctx, payload);
    revalidatePath("/daily-updates");
    revalidatePath("/performance");
    revalidateDashboards();
    return updated;
  });
}

export async function reviewDailyUpdateAction(dailyUpdateId: string, reviewNotes: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const updated = await DailyUpdateService.reviewUpdate(ctx, dailyUpdateId, reviewNotes);
    revalidatePath("/daily-updates");
    revalidateDashboards();
    return updated;
  });
}
