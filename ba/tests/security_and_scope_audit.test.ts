import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ActivityService,
  ClientService,
  createLocalDevSupabaseShim,
  DealService,
  FileService,
  HRService,
  ImportService,
  KPIService,
  LeadService,
  MeetingService,
  NotificationService,
  OnboardingService,
  PickerService,
  ProposalService,
  ReportService,
  SearchService,
  TransferService,
  UserService,
  type ActorContext
} from "@esperance/ba";

const TEAM_A = "11111111-1111-4111-8111-111111111101";
const TEAM_B = "11111111-1111-4111-8111-111111111102";

function makeActor(
  userId: string,
  role: ActorContext["role"],
  fullName: string,
  teamId: string | null = null,
  employmentStatus: ActorContext["employmentStatus"] = "active"
): ActorContext {
  return {
    userId,
    email: `${role}.${userId.slice(-4)}@esperancetech.local`,
    fullName,
    role,
    teamId,
    reportingManagerId: null,
    employmentStatus,
    mustChangePassword: false
  };
}

const ADMIN = makeActor("22222222-2222-4222-8222-222222222201", "admin", "Aarav Mehta");
const MANAGER_A = makeActor("22222222-2222-4222-8222-222222222203", "manager", "Rohan Kulkarni", TEAM_A);
const MANAGER_NO_TEAM = makeActor("22222222-2222-4222-8222-222222222299", "manager", "Orphan Manager", null);
const HR_USER = makeActor("22222222-2222-4222-8222-222222222204", "hr", "Ananya Sharma");
const SDR_A = makeActor("22222222-2222-4222-8222-222222222205", "sdr", "Kabir Verma", TEAM_A);
const BDM_B = makeActor("22222222-2222-4222-8222-222222222206", "bdm", "Meera Iyer", TEAM_B);
const SALES_B = makeActor("22222222-2222-4222-8222-222222222207", "sales", "Vikram Joshi", TEAM_B);

describe("Security & Scope Audit Regression Suite", () => {
  it("isolates TransferService list/approve/reject to manager's own team and preserves original_generator_id", async () => {
    const db = createLocalDevSupabaseShim();

    // Create a lead owned by SALES_B in Team B and initiate transfer to BDM_B (both in Team B)
    const leadB = await LeadService.createLead(
      { actor: SALES_B, db },
      {
        companyName: "Beta Dynamics TeamB",
        contactName: "Neha Rao",
        phone: "9811100011",
        email: "neha@betadynamics.example",
        status: "warm"
      }
    );

    const transferB = await TransferService.initiateTransfer(
      { actor: SALES_B, db },
      {
        leadId: leadB.id,
        toHandlerId: BDM_B.userId,
        toTeamId: TEAM_B,
        reason: "Team B internal commercial handover"
      }
    );
    expect(transferB.status).toBe("pending_approval");

    // Team A manager must NOT see Team B transfer in listTransfers or listTransfersPage
    const listA = await TransferService.listTransfers({ actor: MANAGER_A, db }, "all");
    expect(listA.some((t) => t.id === transferB.id)).toBe(false);
    const pageA = await TransferService.listTransfersPage({ actor: MANAGER_A, db }, { view: "pending_approval" });
    expect(pageA.items.some((t) => t.id === transferB.id)).toBe(false);

    // Team A manager and team-less manager must NOT approve or reject Team B transfer
    await expect(TransferService.approveTransfer({ actor: MANAGER_A, db }, transferB.id)).rejects.toThrow(/team scope/i);
    await expect(
      TransferService.rejectTransfer({ actor: MANAGER_A, db }, transferB.id, "Cross-team reject")
    ).rejects.toThrow(/team scope/i);
    await expect(TransferService.approveTransfer({ actor: MANAGER_NO_TEAM, db }, transferB.id)).rejects.toThrow(
      /team scope/i
    );

    // Exited actor cannot reject or cancel
    const exitedSales = makeActor(SALES_B.userId, "sales", "Vikram Joshi", TEAM_B, "exited");
    await expect(
      TransferService.cancelTransfer({ actor: exitedSales, db }, transferB.id, "Exited attempt")
    ).rejects.toThrow(/inactive or exited/i);
    await expect(
      TransferService.rejectTransfer({ actor: exitedSales, db }, transferB.id, "Exited attempt")
    ).rejects.toThrow(/inactive or exited/i);

    // Create a transfer originating from Team A (SDR_A -> BDM_B): Team A manager CAN see and approve it
    const leadA = await LeadService.createLead(
      { actor: SDR_A, db },
      {
        companyName: "Alpha Core TeamA",
        contactName: "Rohan Das",
        phone: "9811100022",
        email: "rohan@alphacore.example",
        status: "hot",
        interested: true
      }
    );
    const transferAtoB = await TransferService.initiateTransfer(
      { actor: SDR_A, db },
      {
        leadId: leadA.id,
        toHandlerId: BDM_B.userId,
        reason: "Qualified Team A lead ready for Team B closing"
      }
    );
    const listAWithTransfer = await TransferService.listTransfers({ actor: MANAGER_A, db }, "all");
    expect(listAWithTransfer.some((t) => t.id === transferAtoB.id)).toBe(true);

    const approved = await TransferService.approveTransfer({ actor: MANAGER_A, db }, transferAtoB.id);
    expect(approved.status).toBe("pending_acceptance");

    await TransferService.acceptTransfer({ actor: BDM_B, db }, transferAtoB.id);
    const refreshed = await LeadService.getLeadDetail({ actor: ADMIN, db }, leadA.id);
    expect(refreshed.lead.original_generator_id).toBe(SDR_A.userId);
    expect(refreshed.lead.current_handler_id).toBe(BDM_B.userId);
  });

  it("isolates ActivityService, MeetingService, ProposalService, HRService, and PickerService to manager's team", async () => {
    const db = createLocalDevSupabaseShim();

    // Lead and activity/meeting/deal/proposal in Team B
    const leadB = await LeadService.createLead(
      { actor: SALES_B, db },
      {
        companyName: "Gamma Works TeamB",
        contactName: "Ira Sen",
        phone: "9822200011",
        email: "ira@gammaworks.example",
        status: "hot",
        interested: true
      }
    );
    const actB = await ActivityService.logActivity(
      { actor: SALES_B, db },
      {
        leadId: leadB.id,
        activityType: "call",
        callOutcome: "connected",
        workAt: new Date().toISOString(),
        notes: "Team B discovery call"
      }
    );
    const mtgB = await MeetingService.scheduleMeeting(
      { actor: SALES_B, db },
      {
        leadId: leadB.id,
        title: "Team B Executive Demo",
        scheduledAt: new Date(Date.now() + 86400_000).toISOString()
      }
    );
    const clientB = await ClientService.registerProspect(
      { actor: SALES_B, db },
      {
        existingLeadId: leadB.id,
        companyName: "Gamma Works TeamB",
        contactPerson: "Ira Sen",
        phone: "9822200011",
        email: "ira@gammaworks.example",
        interestedServices: ["SEO"],
        scopeSummary: "Full SEO retainer scope"
      }
    );
    const dealB = await DealService.createDeal(
      { actor: SALES_B, db },
      {
        leadId: leadB.id,
        clientId: clientB.id,
        title: "Gamma Annual Deal",
        valuePaise: 25000000
      }
    );
    const propB = await ProposalService.createVersionedProposal(
      { actor: SALES_B, db },
      {
        dealId: dealB.id,
        clientId: clientB.id,
        title: "Gamma Proposal v1",
        r2FileKey: "private/proposal/gamma-v1.pdf",
        fileName: "gamma-v1.pdf",
        fileSizeBytes: 50000,
        status: "sent"
      }
    );

    // Team A manager must NOT see Team B activities, meetings, or proposals
    const actsForMgrA = await ActivityService.listActivities({ actor: MANAGER_A, db }, { view: "all" });
    expect(actsForMgrA.items.some((a) => (a as { id: string }).id === actB.id)).toBe(false);
    await expect(
      ActivityService.correctActivity({ actor: MANAGER_A, db }, actB.id, {
        callOutcome: "no_answer",
        reason: "Unauthorized cross-team edit"
      })
    ).rejects.toThrow(/team scope/i);

    const mtgsForMgrA = await MeetingService.listMeetings({ actor: MANAGER_A, db });
    expect(mtgsForMgrA.some((m) => (m as { id: string }).id === mtgB.id)).toBe(false);
    const mtgPageForMgrA = await MeetingService.listMeetingsPage({ actor: MANAGER_A, db });
    expect(mtgPageForMgrA.items.some((m) => (m as { id: string }).id === mtgB.id)).toBe(false);

    const propsForMgrA = await ProposalService.listProposals({ actor: MANAGER_A, db });
    expect(propsForMgrA.some((p) => (p as { id: string }).id === propB.id)).toBe(false);
    const propPageForMgrA = await ProposalService.listProposalsPage({ actor: MANAGER_A, db });
    expect(propPageForMgrA.items.some((p) => (p as { id: string }).id === propB.id)).toBe(false);
    await expect(ProposalService.updateProposalStatus({ actor: MANAGER_A, db }, propB.id, "accepted")).rejects.toThrow(
      /team scope/i
    );

    // HR job opening & candidate scoped to Team B must not leak to Team A manager
    const openingB = await HRService.createJobOpening(
      { actor: HR_USER, db },
      { title: "Team B Account Executive", teamId: TEAM_B, hiringManagerId: BDM_B.userId }
    );
    const candB = await HRService.createCandidate(
      { actor: HR_USER, db },
      { jobOpeningId: openingB.id, fullName: "Priya Candidate", email: "priya.cand@example.com" }
    );
    const openingsMgrA = await HRService.listJobOpenings({ actor: MANAGER_A, db });
    expect(openingsMgrA.some((o) => (o as { id: string }).id === openingB.id)).toBe(false);
    const candsMgrA = await HRService.listCandidatesPage({ actor: MANAGER_A, db });
    expect(candsMgrA.items.some((c) => (c as { id: string }).id === candB.id)).toBe(false);
    const pickerOpeningsMgrA = await PickerService.search({ actor: MANAGER_A, db }, "job_opening", "");
    expect(pickerOpeningsMgrA.some((o) => o.value === openingB.id)).toBe(false);
  });

  it("blocks team-less manager fallback leaks, cross-team KPI queries, and SDR commercial leaks", async () => {
    const db = createLocalDevSupabaseShim();

    const leadB = await LeadService.createLead(
      { actor: BDM_B, db },
      {
        companyName: "Delta Corp TeamB",
        contactName: "Karan Patel",
        phone: "9833300011",
        email: "karan@deltacorp.example",
        status: "hot",
        interested: true
      }
    ).catch(async () => {
      // BDM cannot create leads directly; create as SALES_B and transfer/register
      return LeadService.createLead(
        { actor: SALES_B, db },
        {
          companyName: "Delta Corp TeamB",
          contactName: "Karan Patel",
          phone: "9833300011",
          email: "karan@deltacorp.example",
          status: "hot",
          interested: true
        }
      );
    });

    const clientB = await ClientService.registerProspect(
      { actor: SALES_B, db },
      {
        existingLeadId: leadB.id,
        companyName: "Delta Corp TeamB",
        contactPerson: "Karan Patel",
        phone: "9833300011",
        email: "karan@deltacorp.example",
        interestedServices: ["PPC"],
        scopeSummary: "Paid ads management"
      }
    );

    const dealB = await DealService.createDeal(
      { actor: SALES_B, db },
      {
        leadId: leadB.id,
        clientId: clientB.id,
        title: "Delta PPC Won",
        stage: "won",
        valuePaise: 9000000
      }
    );
    expect(dealB.stage).toBe("won");

    // Team-less manager must not see Team B records in lists, onboarding, search, or KPIs
    const leadsOrphan = await LeadService.listLeads({ actor: MANAGER_NO_TEAM, db });
    expect(leadsOrphan.items.some((l) => l.id === leadB.id)).toBe(false);

    const clientsOrphan = await ClientService.listClients({ actor: MANAGER_NO_TEAM, db });
    expect(clientsOrphan.items.some((c) => c.id === clientB.id)).toBe(false);

    const dealsOrphan = await DealService.listDealsPage({ actor: MANAGER_NO_TEAM, db });
    expect(dealsOrphan.items.some((d) => (d as { id: string }).id === dealB.id)).toBe(false);

    const pendingOrphan = await OnboardingService.listPendingActivation({ actor: MANAGER_NO_TEAM, db });
    expect(pendingOrphan.items.some((d) => (d as { id: string }).id === dealB.id)).toBe(false);

    const searchOrphan = await SearchService.globalSearch({ actor: MANAGER_NO_TEAM, db }, "Delta");
    expect(searchOrphan.leads).toHaveLength(0);
    expect(searchOrphan.deals).toHaveLength(0);

    // Manager A cannot query Team B employee KPI stats
    await expect(
      KPIService.getSalesWorkStats({ actor: MANAGER_A, db }, { employeeId: SALES_B.userId })
    ).rejects.toThrow(/team scope/i);

    // Manager A team KPI stats must not include Team B won deals
    const mgrAKpi = await KPIService.getSalesWorkStats({ actor: MANAGER_A, db });
    expect(mgrAKpi.wonDealValuePaise).toBe(0);

    // SDR_A cannot see SALES_B's client in listClients, and cannot see deals in Search/Report/KPI
    const sdrClients = await ClientService.listClients({ actor: SDR_A, db });
    expect(sdrClients.items.some((c) => c.id === clientB.id)).toBe(false);
    const sdrSearch = await SearchService.globalSearch({ actor: SDR_A, db }, "Delta");
    expect(sdrSearch.deals).toHaveLength(0);
    expect(sdrSearch.clients).toHaveLength(0);
    await expect(ReportService.getPipelineSummary({ actor: SDR_A, db })).rejects.toThrow(/SDR role/i);
  });

  it("validates UUIDs and ownership on FileService, NotificationService, HRService, and ActivityService (400/403 instead of 500)", async () => {
    const db = createLocalDevSupabaseShim();

    await expect(ActivityService.listActivities({ actor: ADMIN, db }, { leadId: "not-a-uuid" })).rejects.toThrow(
      /Invalid lead identifier/i
    );
    await expect(ActivityService.listActivities({ actor: ADMIN, db }, { nowIso: "not-a-date" })).rejects.toThrow(
      /Invalid reference timestamp/i
    );
    await expect(MeetingService.listMeetings({ actor: ADMIN, db }, { leadId: "bad-id" })).rejects.toThrow(
      /Invalid lead identifier/i
    );
    await expect(HRService.getEmployeePrivate({ actor: HR_USER, db }, "bad-id")).rejects.toThrow(
      /Invalid employee identifier/i
    );
    await expect(HRService.listInterviews({ actor: HR_USER, db }, "bad-id")).rejects.toThrow(
      /Invalid candidate identifier/i
    );
    await expect(NotificationService.markRead({ actor: SDR_A, db }, "bad-id")).rejects.toThrow(
      /Invalid notification identifier/i
    );
    await expect(
      FileService.requestUploadUrl(
        { actor: HR_USER, db },
        {
          scope: "private",
          entityType: "proposal",
          filename: "prop.pdf",
          mimeType: "application/pdf",
          sizeBytes: 1024
        }
      )
    ).rejects.toThrow(/HR role/i);
    await expect(
      FileService.requestUploadUrl(
        { actor: SDR_A, db },
        {
          scope: "private",
          entityType: "lead",
          entityId: "bad-uuid",
          filename: "note.pdf",
          mimeType: "application/pdf",
          sizeBytes: 1024
        }
      )
    ).rejects.toThrow(/Invalid entity identifier/i);

    const fileIns = await db
      .from("files")
      .insert({
        bucket_scope: "private",
        r2_object_key: "private/lead/test/note.pdf",
        original_filename: "note.pdf",
        mime_type: "application/pdf",
        size_bytes: 1024,
        owner_id: SDR_A.userId,
        entity_type: "lead",
        entity_id: null,
        status: "pending_upload",
        created_by: SDR_A.userId
      })
      .select("*")
      .single();
    await expect(FileService.verifyUpload({ actor: SALES_B, db }, String(fileIns.data.id))).rejects.toThrow(
      /not authorized/i
    );
    await expect(FileService.verifyUpload({ actor: SDR_A, db }, "bad-file-id")).rejects.toThrow(
      /Invalid file identifier/i
    );
  });

  it("enforces duplicate lead rejection, won-deal-to-onboarding flow, and activity import duplicate protection", async () => {
    const db = createLocalDevSupabaseShim();

    // 1. Duplicate lead rejected with 409 CONFLICT
    const lead = await LeadService.createLead(
      { actor: SDR_A, db },
      {
        companyName: "Epsilon Robotics",
        contactName: "Asha Nair",
        phone: "9845098450",
        email: "asha@epsilon.example",
        status: "warm"
      }
    );
    await expect(
      LeadService.createLead(
        { actor: SDR_A, db },
        {
          companyName: "Epsilon Robotics",
          contactName: "Asha Duplicate",
          phone: "9845098450",
          email: "asha@epsilon.example",
          status: "cold"
        }
      )
    ).rejects.toThrow(/already exists/i);

    // 2. Won deal directly on creation updates client onboarding_status -> in_progress and allows final activation
    const client = await ClientService.registerProspect(
      { actor: SDR_A, db },
      {
        existingLeadId: lead.id,
        companyName: "Epsilon Robotics",
        contactPerson: "Asha Nair",
        phone: "9845098450",
        email: "asha@epsilon.example",
        interestedServices: ["Enterprise Web Platform"],
        scopeSummary: "Web portal build"
      }
    );
    const wonDeal = await DealService.createDeal(
      { actor: ADMIN, db },
      {
        leadId: lead.id,
        clientId: client.id,
        title: "Epsilon Web Build",
        stage: "won",
        valuePaise: 30000000
      }
    );
    expect(wonDeal.stage).toBe("won");

    const pending = await OnboardingService.listPendingActivation({ actor: ADMIN, db });
    expect(pending.items.some((d) => (d as { id: string }).id === wonDeal.id)).toBe(true);

    // 3. Activity import duplicate protection: second upload with same external ref is flagged duplicate
    const actCsv = [
      "lead_reference,work_at,activity_type,outcome,duration_seconds,external_activity_ref",
      `${lead.lead_code},${new Date().toISOString()},call,connected,120,EXT-DUP-001`,
      `${lead.lead_code},${new Date().toISOString()},call,connected,120,EXT-DUP-001`
    ].join("\n");

    const p1 = await ImportService.previewSpreadsheet(
      { actor: SDR_A, db },
      {
        mode: "activity_import",
        filename: "act1.csv",
        fileSizeBytes: Buffer.byteLength(actCsv),
        mimeType: "text/csv",
        r2FileKey: "private/import/act1.csv",
        idempotencyKey: crypto.randomUUID(),
        buffer: Buffer.from(actCsv, "utf8"),
        columnMapping: {
          lead_reference: "lead_reference",
          work_at: "work_at",
          activity_type: "activity_type",
          outcome: "outcome",
          duration_seconds: "duration_seconds",
          external_activity_ref: "external_activity_ref"
        }
      }
    );
    expect(p1.counts).toEqual({ total: 2, valid: 1, duplicate: 1, failed: 0 });
    await ImportService.commitBatch({ actor: SDR_A, db }, "activity_import", String(p1.batch.id));

    // Re-uploading the exact same activity in a second batch must mark it duplicate against DB
    const singleActCsv = [
      "lead_reference,work_at,activity_type,outcome,duration_seconds,external_activity_ref",
      `${lead.lead_code},${new Date().toISOString()},call,connected,120,EXT-DUP-001`
    ].join("\n");
    const p2 = await ImportService.previewSpreadsheet(
      { actor: SDR_A, db },
      {
        mode: "activity_import",
        filename: "act2.csv",
        fileSizeBytes: Buffer.byteLength(singleActCsv),
        mimeType: "text/csv",
        r2FileKey: "private/import/act2.csv",
        idempotencyKey: crypto.randomUUID(),
        buffer: Buffer.from(singleActCsv, "utf8"),
        columnMapping: {
          lead_reference: "lead_reference",
          work_at: "work_at",
          activity_type: "activity_type",
          outcome: "outcome",
          duration_seconds: "duration_seconds",
          external_activity_ref: "external_activity_ref"
        }
      }
    );
    expect(p2.counts).toEqual({ total: 1, valid: 0, duplicate: 1, failed: 0 });

    // Manager A cannot see Team B's upload batches
    await ImportService.previewSpreadsheet(
      { actor: SALES_B, db },
      {
        mode: "lead_import",
        filename: "teamb-leads.csv",
        fileSizeBytes: 80,
        mimeType: "text/csv",
        r2FileKey: "private/import/teamb-leads.csv",
        idempotencyKey: crypto.randomUUID(),
        buffer: Buffer.from("company_name,contact_name,phone\nZeta TeamB,Sam Lee,9877700011\n", "utf8"),
        columnMapping: { company_name: "company_name", contact_name: "contact_name", phone: "phone" }
      }
    );
    const batchesMgrA = await ImportService.listBatches({ actor: MANAGER_A, db }, "lead_import");
    expect(batchesMgrA.some((b) => (b as { uploader_id: string }).uploader_id === SALES_B.userId)).toBe(false);
  });
});
