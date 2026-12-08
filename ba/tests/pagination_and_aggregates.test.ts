import { describe, expect, it } from "vitest";
import {
  ClientService,
  createLocalDevSupabaseShim,
  DealService,
  HRService,
  isPickerKind,
  LeadService,
  PickerService,
  OnboardingService,
  ProposalService,
  ReportService,
  type ActorContext
} from "@esperance/ba";

function devActor(userId: string, role: ActorContext["role"], teamId: string | null = null): ActorContext {
  return {
    userId,
    email: `${role}@esperancetech.local`,
    fullName: role,
    role,
    teamId,
    reportingManagerId: null,
    employmentStatus: "active",
    mustChangePassword: false
  };
}

const ADMIN = devActor("22222222-2222-4222-8222-222222222201", "admin");
const SDR = devActor("22222222-2222-4222-8222-222222222205", "sdr", "11111111-1111-4111-8111-111111111101");

describe("database-side paging and aggregates (local dev shim)", () => {
  it("pages leads with an exact total and server-side filters", async () => {
    const ctx = { actor: ADMIN, db: createLocalDevSupabaseShim() };
    const all = await LeadService.listLeads(ctx, { page: 1, pageSize: 1 });
    expect(all.items).toHaveLength(1);
    expect(all.total).toBeGreaterThanOrEqual(2);
    expect(all.totalPages).toBe(all.total);

    const hot = await LeadService.listLeads(ctx, { status: "hot", page: 1, pageSize: 50 });
    expect(hot.items.every((l) => l.status === "hot")).toBe(true);
  });

  it("filters clients by several statuses at once", async () => {
    const ctx = { actor: ADMIN, db: createLocalDevSupabaseShim() };
    const res = await ClientService.listClients(ctx, { status: ["inactive", "lost"], page: 1, pageSize: 50 });
    expect(res.items.every((c) => c.status === "inactive" || c.status === "lost")).toBe(true);
  });

  it("builds the deal board with database totals and pages the deal table", async () => {
    const ctx = { actor: ADMIN, db: createLocalDevSupabaseShim() };
    const board = await DealService.getDealBoard(ctx, 1);
    expect(board.map((c) => c.stage)).toEqual(["meeting_completed", "proposal_sent", "negotiation", "won", "lost"]);
    const deals = await DealService.listDeals(ctx);
    for (const col of board) {
      const inStage = deals.filter((d) => d.stage === col.stage);
      expect(col.total).toBe(inStage.length);
      expect(col.items.length).toBe(Math.min(1, inStage.length));
      expect(col.totalValuePaise).toBe(inStage.reduce((s, d) => s + Number(d.value_paise || 0), 0));
    }

    const page = await DealService.listDealsPage(ctx, { page: 1, pageSize: 50 });
    expect(page.total).toBe(deals.length);
    await expect(DealService.getDealBoard({ actor: SDR, db: ctx.db })).rejects.toThrow(/cannot access commercial/i);
  });

  it("lists a newly created proposal version on the first page", async () => {
    const ctx = { actor: ADMIN, db: createLocalDevSupabaseShim() };
    const [deal] = await DealService.listDeals(ctx);
    expect(deal).toBeDefined();
    const before = await ProposalService.listProposalsPage(ctx, { page: 1, pageSize: 50 });

    await ProposalService.createVersionedProposal(ctx, {
      dealId: String(deal!.id),
      clientId: String(deal!.client_id),
      title: "Paging Test Proposal",
      r2FileKey: "private/proposal/test.pdf",
      fileName: "test.pdf",
      fileSizeBytes: 1000,
      proposedValuePaise: null,
      status: "sent",
      notes: null
    });

    const after = await ProposalService.listProposalsPage(ctx, { page: 1, pageSize: 50 });
    expect(after.total).toBe(before.total + 1);
    expect(after.items.some((p) => p.title === "Paging Test Proposal")).toBe(true);

    const searched = await ProposalService.listProposalsPage(ctx, { search: "Paging Test", page: 1, pageSize: 50 });
    expect(searched.items.every((p) => String(p.title).includes("Paging Test"))).toBe(true);
    const drafts = await ProposalService.listProposalsPage(ctx, { status: "draft", page: 1, pageSize: 50 });
    expect(drafts.items.every((p) => p.status === "draft")).toBe(true);
  });

  it("pages HR candidates and interviews", async () => {
    const ctx = { actor: ADMIN, db: createLocalDevSupabaseShim() };
    const openings = await HRService.listJobOpenings(ctx);
    let openingId = openings[0]?.id as string | undefined;
    if (!openingId) {
      const created = await HRService.createJobOpening(ctx, { title: "Paging Test Opening" });
      openingId = String(created.id);
    }
    for (let i = 0; i < 3; i++) {
      await HRService.createCandidate(ctx, {
        jobOpeningId: openingId,
        fullName: `Paging Candidate ${i}`,
        email: `paging.candidate.${i}@example.com`
      });
    }

    const all = await HRService.listCandidates(ctx);
    const board = await HRService.getCandidateBoard(ctx, 2);
    expect(board.map((c) => c.stage)).toEqual(["applied", "screening", "interview", "offer", "joined", "rejected"]);
    for (const col of board) {
      const inStage = all.filter((c) => c.stage === col.stage).length;
      expect(col.total).toBe(inStage);
      expect(col.items.length).toBe(Math.min(2, inStage));
    }

    const page1 = await HRService.listCandidatesPage(ctx, { page: 1, pageSize: 2 });
    expect(page1.items).toHaveLength(2);
    expect(page1.total).toBe(all.length);
    const searched = await HRService.listCandidatesPage(ctx, { search: "Paging Candidate 1", page: 1, pageSize: 50 });
    expect(searched.items.map((c) => c.full_name)).toEqual(["Paging Candidate 1"]);

    const candidateId = String(searched.items[0]!.id);
    const now = new Date();
    const future = new Date(now.getTime() + 86_400_000).toISOString();
    const past = new Date(now.getTime() - 86_400_000).toISOString();
    await HRService.scheduleInterview(ctx, { candidateId, roundName: "Future Round", scheduledAt: future });
    await HRService.scheduleInterview(ctx, { candidateId, roundName: "Past Round", scheduledAt: past });

    const nowIso = now.toISOString();
    const upcoming = await HRService.listInterviewsPage(ctx, { when: "upcoming", nowIso, page: 1, pageSize: 50 });
    const pastPage = await HRService.listInterviewsPage(ctx, { when: "past", nowIso, page: 1, pageSize: 50 });
    expect(upcoming.items.every((i) => String(i.scheduled_at) >= nowIso)).toBe(true);
    expect(pastPage.items.every((i) => String(i.scheduled_at) < nowIso)).toBe(true);
    expect(upcoming.items.some((i) => i.round_name === "Future Round")).toBe(true);
    expect(pastPage.items.some((i) => i.round_name === "Past Round")).toBe(true);
  });

  it("lists onboarding work from the database by client onboarding status", async () => {
    const db = createLocalDevSupabaseShim();
    const ctx = { actor: ADMIN, db };
    const [deal] = await DealService.listDeals(ctx);
    expect(deal).toBeDefined();
    const clientId = String(deal!.client_id);

    // Win the deal with its client still not onboarded -> pending activation.
    await db.from("deals").update({ stage: "won", won_at: new Date().toISOString() }).eq("id", String(deal!.id));
    await db.from("clients").update({ onboarding_status: "not_started" }).eq("id", clientId);
    const pending = await OnboardingService.listPendingActivation(ctx);
    const row = pending.items.find((d) => d.id === deal!.id);
    expect(row).toBeDefined();
    expect((row!.client as { id?: string } | null)?.id).toBe(clientId);
    expect(pending.total).toBe(pending.items.length);

    // Once activated the deal leaves the picker and the client joins the handover queue.
    await db.from("clients").update({ onboarding_status: "awaiting_handover" }).eq("id", clientId);
    const after = await OnboardingService.listPendingActivation(ctx);
    expect(after.items.some((d) => d.id === deal!.id)).toBe(false);
    const queue = await OnboardingService.listHandoverQueuePage(ctx, { page: 1, pageSize: 20 });
    expect(queue.items.some((c) => c.id === clientId)).toBe(true);
    expect(queue.items.every((c) => c.onboarding_status === "awaiting_handover")).toBe(true);
    const completed = await OnboardingService.listHandoverQueuePage(ctx, { status: "completed", page: 1, pageSize: 20 });
    expect(completed.items.some((c) => c.id === clientId)).toBe(false);

    // Restore the shared dev store for later tests.
    await db.from("deals").update({ stage: deal!.stage, won_at: deal!.won_at ?? null }).eq("id", String(deal!.id));
    await db.from("clients").update({ onboarding_status: "not_started" }).eq("id", clientId);
  });

  it("searches picker options in the database with the owning screen's permissions", async () => {
    const db = createLocalDevSupabaseShim();
    const ctx = { actor: ADMIN, db };

    const clients = await PickerService.search(ctx, "client", "");
    expect(clients.length).toBeGreaterThan(0);
    expect(clients[0]!.meta).toHaveProperty("leadId");
    const kinetix = await PickerService.search(ctx, "client", "Kinetix");
    expect(kinetix.every((o) => o.label.includes("Kinetix"))).toBe(true);
    expect(await PickerService.search(ctx, "client", "zz-no-such-client")).toEqual([]);

    const deals = await PickerService.search(ctx, "deal", "ESP-D");
    expect(deals.length).toBeGreaterThan(0);
    expect(deals[0]!.meta?.clientId).toBeTruthy();

    const candidates = await PickerService.search(ctx, "candidate", "");
    expect(candidates.every((o) => o.value && o.label)).toBe(true);
    const openings = await PickerService.search(ctx, "job_opening", "");
    expect(Array.isArray(openings)).toBe(true);

    // Same rules as the Deals screen: SDRs cannot search commercial deals.
    await expect(PickerService.search({ actor: SDR, db }, "deal", "")).rejects.toThrow(/cannot access commercial/i);
    expect(isPickerKind("deal")).toBe(true);
    expect(isPickerKind("profiles")).toBe(false);
  });

  it("aggregates the pipeline and lead sources in the database", async () => {
    const ctx = { actor: ADMIN, db: createLocalDevSupabaseShim() };
    const deals = await DealService.listDeals(ctx);
    const summary = await ReportService.getPipelineSummary(ctx);
    expect(summary.stages.reduce((s, g) => s + g.count, 0)).toBe(deals.length);

    const sources = await ReportService.getLeadSourceReport(ctx);
    const leads = await LeadService.listLeads(ctx, { page: 1, pageSize: 100 });
    expect(sources.reduce((s, g) => s + g.total, 0)).toBe(leads.total);
  });
});
