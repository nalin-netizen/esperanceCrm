import { describe, expect, it } from "vitest";
import {
  ClientService,
  createLocalDevSupabaseShim,
  DailyUpdateService,
  DealService,
  HRService,
  ImportService,
  LeadService,
  MeetingService,
  NotificationService,
  OnboardingService,
  ProposalService,
  SettingsService,
  TagService,
  TeamService,
  TransferService,
  UserService,
  type ActorContext
} from "@esperance/ba";

function devActor(
  userId: string,
  role: ActorContext["role"],
  fullName: string,
  teamId: string | null = null
): ActorContext {
  return {
    userId,
    email: `${role}@esperancetech.local`,
    fullName,
    role,
    teamId,
    reportingManagerId: null,
    employmentStatus: "active",
    mustChangePassword: false
  };
}

const ADMIN = devActor("22222222-2222-4222-8222-222222222201", "admin", "Aarav Mehta");
const OPS = devActor("22222222-2222-4222-8222-222222222202", "ops_manager", "Priya Nair");
const MANAGER = devActor("22222222-2222-4222-8222-222222222203", "manager", "Rohan Kulkarni", "11111111-1111-4111-8111-111111111101");
const HR_USER = devActor("22222222-2222-4222-8222-222222222204", "hr", "Ananya Sharma");
const SDR = devActor("22222222-2222-4222-8222-222222222205", "sdr", "Kabir Verma", "11111111-1111-4111-8111-111111111101");
const BDM = devActor("22222222-2222-4222-8222-222222222206", "bdm", "Meera Iyer", "11111111-1111-4111-8111-111111111102");
const SALES = devActor("22222222-2222-4222-8222-222222222207", "sales", "Vikram Joshi", "11111111-1111-4111-8111-111111111102");

describe("Complete CRUD & 8 End-to-End CRM Workflows", () => {
  it("Workflow 1: Lead Create -> Edit -> Tag -> Bulk Assign (preserves generator) -> Archive -> Restore", async () => {
    const db = createLocalDevSupabaseShim();

    const created = await LeadService.createLead(
      { actor: SDR, db },
      {
        companyName: "Quantum Freight Pvt Ltd",
        contactName: "Riya Sen",
        phone: "9820998877",
        alternatePhone: "9820998878",
        email: "riya@quantumfreight.example",
        leadSource: "outbound_call",
        status: "cold",
        priority: "high",
        interested: false
      }
    );
    expect(created.original_generator_id).toBe(SDR.userId);
    expect(created.priority).toBe("high");

    const updated = await LeadService.updateLead(
      { actor: SDR, db },
      created.id,
      {
        companyName: "Quantum Freight & Logistics",
        contactName: "Riya Sen",
        phone: "9820998877",
        alternatePhone: "9820998878",
        email: "riya@quantumfreight.example",
        leadSource: "linkedin",
        status: "warm",
        priority: "high",
        interested: false,
        notes: "Updated decision maker phone."
      }
    );
    expect(updated.company_name).toBe("Quantum Freight & Logistics");
    expect(updated.original_generator_id).toBe(SDR.userId);

    // Create tag & tag lead & filter by tag
    const tag = await TagService.createTag({ actor: SDR, db }, { name: "West Enterprise", color: "blue" });
    await TagService.setLeadTags({ actor: SDR, db }, created.id, [tag.id]);
    const taggedList = await LeadService.listLeads({ actor: ADMIN, db }, { tagId: tag.id, priority: "high" });
    expect(taggedList.items.some((l) => l.id === created.id)).toBe(true);

    // Non-manager (SDR) cannot bulk-assign directly
    await expect(
      LeadService.assignLeads({ actor: SDR, db }, { leadIds: [created.id], toHandlerId: BDM.userId, reason: "Unauthorized assign" })
    ).rejects.toThrow();

    // Admin assigns lead to BDM while preserving original_generator_id = SDR
    const [assigned] = await LeadService.assignLeads(
      { actor: ADMIN, db },
      { leadIds: [created.id], toHandlerId: BDM.userId, reason: "Commercial BDM takeover" }
    );
    expect(assigned?.current_handler_id).toBe(BDM.userId);
    expect(assigned?.original_generator_id).toBe(SDR.userId);

    const detail = await LeadService.getLeadDetail({ actor: ADMIN, db }, created.id);
    expect(detail.assignments.length).toBeGreaterThanOrEqual(2);
    expect(detail.tags.some((t) => t.id === tag.id)).toBe(true);

    // Archive excludes from default list, appears in archivedOnly list, and Restore returns it
    await LeadService.archiveLead({ actor: ADMIN, db }, created.id, "Duplicate client subsidiary");
    const activeAfterArchive = await LeadService.listLeads({ actor: ADMIN, db }, { search: "Quantum Freight" });
    expect(activeAfterArchive.items.some((l) => l.id === created.id)).toBe(false);

    const archivedList = await LeadService.listLeads({ actor: ADMIN, db }, { archivedOnly: true, search: "Quantum Freight" });
    expect(archivedList.items.some((l) => l.id === created.id)).toBe(true);

    const restored = await LeadService.restoreLead({ actor: ADMIN, db }, created.id);
    expect(restored.archived_at).toBeNull();
  });

  it("Workflow 2 & 3 & 4: Prospect -> Transfer (BDM) -> Multi-Contact -> Deal CRUD -> Draft Proposal Lock -> Final Onboarding & Ops Ack", async () => {
    const db = createLocalDevSupabaseShim();

    // 1. SDR registers prospective client + activity + meeting
    const client = await ClientService.registerProspect(
      { actor: SDR, db },
      {
        companyName: "Aether Mobility Systems",
        contactPerson: "Dev Kulkarni",
        phone: "9811223344",
        email: "dev@aethermobility.example",
        leadStatus: "hot",
        interested: true,
        interestedServices: ["CRM Workflow Implementation", "Custom API Integrations"],
        scopeSummary: "End-to-end CRM rollout with ERP sync",
        budgetPaise: 750000_00
      }
    );
    expect(client.status).toBe("prospect");
    expect(client.original_generator_id).toBe(SDR.userId);

    const mtg = await MeetingService.scheduleMeeting(
      { actor: SDR, db },
      {
        leadId: client.lead_id,
        clientId: client.id,
        title: "Initial Discovery Demo",
        scheduledAt: new Date(Date.now() + 86400_000).toISOString()
      }
    );
    await MeetingService.updateMeetingStatus({ actor: SDR, db }, mtg.id, { status: "no_show" });
    const reschedMtg = await MeetingService.updateMeetingStatus({ actor: SDR, db }, mtg.id, {
      status: "rescheduled",
      scheduledAt: new Date(Date.now() + 172800_000).toISOString(),
      outcomeNotes: "Client asked to move by 24h"
    });
    expect(reschedMtg.status).toBe("rescheduled");

    // 2. SDR Transfer -> Manager Approval -> BDM Acceptance
    const transfer = await TransferService.initiateTransfer(
      { actor: SDR, db },
      {
        leadId: client.lead_id,
        clientId: client.id,
        toHandlerId: BDM.userId,
        reason: "SDR qualified prospect ready for commercial closing"
      }
    );
    await TransferService.approveTransfer({ actor: ADMIN, db }, transfer.id);
    await TransferService.acceptTransfer({ actor: BDM, db }, transfer.id);

    // BDM edits client details + adds & removes stakeholder contact + tags client
    const updatedClient = await ClientService.updateClient(
      { actor: BDM, db },
      client.id,
      {
        companyName: "Aether Mobility Pvt Ltd",
        primaryContactName: "Dev Kulkarni",
        primaryContactPhone: "9811223344",
        primaryContactEmail: "dev@aethermobility.example",
        city: "Bengaluru",
        notes: "Expanding to 3 hubs"
      }
    );
    expect(updatedClient.company_name).toBe("Aether Mobility Pvt Ltd");

    const stakeholder = await ClientService.addClientContact(
      { actor: BDM, db },
      client.id,
      { fullName: "Sonal Rao", designation: "Finance Controller", email: "sonal@aethermobility.example", isPrimary: true }
    );
    expect(stakeholder.full_name).toBe("Sonal Rao");

    const clientTag = await TagService.createTag({ actor: BDM, db }, { name: "EV Mobility", color: "green" });
    await TagService.setClientTags({ actor: BDM, db }, client.id, [clientTag.id]);
    const detail = await ClientService.getClientDetail({ actor: BDM, db }, client.id);
    expect((detail.contacts as Array<{ id: string }>).some((c) => c.id === stakeholder.id)).toBe(true);

    await ClientService.removeClientContact({ actor: BDM, db }, client.id, stakeholder.id);

    // 3. Deal Create -> Edit -> Won & Draft Proposal Edit -> Lock when Sent
    const deal = await DealService.createDeal(
      { actor: BDM, db },
      {
        leadId: client.lead_id,
        clientId: client.id,
        title: "Aether CRM Suite v1",
        stage: "meeting_completed",
        valuePaise: 700000_00
      }
    );
    const editedDeal = await DealService.updateDeal(
      { actor: BDM, db },
      deal.id,
      { title: "Aether CRM Suite + ERP Sync", valuePaise: 850000_00, notes: "Scope expanded" }
    );
    expect(editedDeal.value_paise).toBe(850000_00);

    const draftProp = await ProposalService.createVersionedProposal(
      { actor: BDM, db },
      {
        dealId: deal.id,
        clientId: client.id,
        title: "Draft Commercial Proposal",
        r2FileKey: "private/proposal/aether-v1.pdf",
        fileName: "aether-v1.pdf",
        fileSizeBytes: 256000,
        proposedValuePaise: 800000_00,
        status: "draft"
      }
    );
    const editedDraft = await ProposalService.updateDraftProposal(
      { actor: BDM, db },
      draftProp.id,
      { title: "Revised Draft Commercial Proposal", proposedValuePaise: 850000_00 }
    );
    expect(editedDraft.title).toBe("Revised Draft Commercial Proposal");

    await ProposalService.updateProposalStatus({ actor: BDM, db }, draftProp.id, "sent");
    // Editing a sent proposal MUST be rejected
    await expect(
      ProposalService.updateDraftProposal({ actor: BDM, db }, draftProp.id, { title: "Tampered Title" })
    ).rejects.toThrow();

    await ProposalService.updateProposalStatus({ actor: BDM, db }, draftProp.id, "accepted");
    // Archiving an accepted proposal MUST be rejected
    await expect(
      ProposalService.archiveProposal({ actor: BDM, db }, draftProp.id, "Should not archive")
    ).rejects.toThrow();

    // Mark Deal Won & finalize onboarding & Ops acknowledge handover
    await DealService.updateStage({ actor: BDM, db }, deal.id, { stage: "won" });
    await OnboardingService.finalizeAndActivate(
      { actor: BDM, db },
      {
        clientId: client.id,
        dealId: deal.id,
        gstin: "29ABCDE1234F1Z5",
        billingAddress: "Indiranagar 100ft Rd, Bengaluru 560038",
        acceptedByName: "Dev Kulkarni",
        acceptedByEmail: "dev@aethermobility.example",
        acceptanceMethod: "signed_pdf",
        termsTemplateId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        termsVersion: "v1.0",
        deliveryContactId: OPS.userId,
        services: [{ serviceId: "99999999-9999-4999-8999-999999999901", serviceName: "CRM Workflow Implementation", isCustom: false, negotiatedPricePaise: 850000_00 }]
      }
    );
    const handover = await OnboardingService.acknowledgeDeliveryHandover(
      { actor: OPS, db },
      client.id,
      "Ops pod assigned and kickoff scheduled."
    );
    expect(handover.onboarding_status).toBe("completed");
    expect(handover.original_generator_id).toBe(SDR.userId);
  });

  it("Workflow 5 & 7: Admin Team Update, Settings Catalogue/Terms CRUD, HR Recruitment CRUD, Interview Feedback & Doc Verification", async () => {
    const db = createLocalDevSupabaseShim();

    // Admin creates and updates Team
    const team = await TeamService.createTeam(
      { actor: ADMIN, db },
      { name: "Enterprise Pod C", code: "POD-C", description: "Initial desc", managerId: MANAGER.userId }
    );
    const updatedTeam = await TeamService.updateTeam(
      { actor: ADMIN, db },
      team.id,
      { name: "Enterprise Pod South", description: "Updated scope", managerId: MANAGER.userId, isActive: true }
    );
    expect(updatedTeam.name).toBe("Enterprise Pod South");

    // Admin upserts Service Catalogue & Terms Template
    const newSrv = await SettingsService.upsertService(
      { actor: ADMIN, db },
      { code: "BI-ANALYTICS", name: "Executive BI Analytics", isStandard: true, basePricePaise: 120000_00, isActive: true }
    );
    expect(newSrv.code).toBe("BI-ANALYTICS");
    const newTerms = await SettingsService.upsertTermsTemplate(
      { actor: ADMIN, db },
      { name: "Enterprise SLA MSA", version: "v2.0", bodyMarkdown: "All enterprise services follow 99.9% uptime SLA.", isActive: true }
    );
    expect(newTerms.version).toBe("v2.0");

    // HR creates & updates Job Opening, Candidate (Edit/Archive/Restore), Interview Feedback, and Document Verification
    const opening = await HRService.createJobOpening({ actor: HR_USER, db }, { title: "Senior Solutions Architect", openingsCount: 2 });
    const updatedOpening = await HRService.updateJobOpening({ actor: HR_USER, db }, opening.id, { status: "paused", openingsCount: 1 });
    expect(updatedOpening.status).toBe("paused");

    const cand = await HRService.createCandidate(
      { actor: HR_USER, db },
      { jobOpeningId: opening.id, fullName: "Arjun Kapoor", email: "arjun.k@example.com", phone: "9820112233" }
    );
    const updatedCand = await HRService.updateCandidate(
      { actor: HR_USER, db },
      cand.id,
      { fullName: "Arjun K.", email: "arjun.k@example.com", phone: "9820112233", source: "Referral", notes: "Strong system design" }
    );
    expect(updatedCand.full_name).toBe("Arjun K.");

    const interview = await HRService.scheduleInterview(
      { actor: HR_USER, db },
      { candidateId: cand.id, roundName: "Architecture Round", scheduledAt: new Date(Date.now() + 86400_000).toISOString() }
    );
    const feedback = await HRService.updateInterview(
      { actor: HR_USER, db },
      interview.id,
      { status: "completed", rating: 5, feedbackNotes: "Cleared all distributed design criteria." }
    );
    expect(feedback.rating).toBe(5);
    expect(feedback.status).toBe("completed");

    await HRService.archiveCandidate({ actor: HR_USER, db }, cand.id, "Position put on hold");
    const activeCands = await HRService.listCandidatesPage({ actor: HR_USER, db }, { search: "Arjun" });
    expect(activeCands.items.some((c) => String(c.id) === String(cand.id))).toBe(false);
    await HRService.restoreCandidate({ actor: HR_USER, db }, cand.id);

    // Employee Document Verification RBAC: SDR cannot verify own document, HR can verify & reject
    const doc = await HRService.registerEmployeeDocument(
      { actor: SDR, db },
      {
        employeeId: SDR.userId,
        documentType: "pan",
        title: "PAN Card Copy",
        r2FileKey: "private/hr/sdr-pan.pdf",
        fileName: "sdr-pan.pdf",
        fileSizeBytes: 50000
      }
    );
    await expect(
      HRService.verifyEmployeeDocument({ actor: SDR, db }, doc.id, { status: "verified" })
    ).rejects.toThrow();

    const verified = await HRService.verifyEmployeeDocument({ actor: HR_USER, db }, doc.id, { status: "verified" });
    expect(verified.verification_status).toBe("verified");
  });

  it("Workflow 6 & 8: Daily Update, Import & Notification Read/Unread + Multi-role RBAC negative guards", async () => {
    const db = createLocalDevSupabaseShim();

    // Daily Update + Review
    const dup = await DailyUpdateService.submitUpdate(
      { actor: SALES, db },
      {
        workDate: new Date().toISOString().slice(0, 10),
        summary: "Completed enterprise outreach calls.",
        accomplishments: "Conducted 18 qualified discovery calls and 2 demos.",
        blockers: "Awaiting pricing approval",
        tomorrowPlan: "Follow up on 3 proposals"
      }
    );
    const reviewed = await DailyUpdateService.reviewUpdate({ actor: ADMIN, db }, dup.id, "Solid momentum.");
    expect(reviewed.review_notes).toBe("Solid momentum.");

    // Bulk Lead Spreadsheet Import preview + commit
    const leadCsv = [
      "company_name,contact_name,phone,email,status",
      "Summit Labs,Neha Gupta,9820776655,neha@summitlabs.example,warm"
    ].join("\n");
    const batch = await ImportService.previewSpreadsheet(
      { actor: ADMIN, db },
      {
        mode: "lead_import",
        filename: "q4-outreach.csv",
        fileSizeBytes: Buffer.byteLength(leadCsv),
        mimeType: "text/csv",
        r2FileKey: "private/import/q4-outreach.csv",
        idempotencyKey: `crud-batch-${Date.now()}`,
        buffer: Buffer.from(leadCsv, "utf-8"),
        columnMapping: {
          company_name: "company_name",
          contact_name: "contact_name",
          phone: "phone",
          email: "email",
          status: "status"
        }
      }
    );
    const commitRes = await ImportService.commitBatch({ actor: ADMIN, db }, "lead_import", batch.batch.id);
    expect(commitRes.added_rows).toBe(1);

    // Notification Read / Unread toggle
    const notifs = await NotificationService.listForActor({ actor: ADMIN, db });
    if (notifs[0]?.id) {
      const nId = String(notifs[0].id);
      const readRes = await NotificationService.markRead({ actor: ADMIN, db }, nId);
      expect(readRes.is_read).toBe(true);
      const unreadRes = await NotificationService.markUnread({ actor: ADMIN, db }, nId);
      expect(unreadRes.is_read).toBe(false);
    }

    // RBAC cross-role rejections: HR cannot read commercial deals; SDR cannot archive clients; Sales cannot upsert settings
    await expect(DealService.listDealsPage({ actor: HR_USER, db })).rejects.toThrow();
    await expect(
      SettingsService.upsertService({ actor: SALES, db }, { code: "NOPE", name: "Nope", basePricePaise: 1000 })
    ).rejects.toThrow();
    await expect(UserService.createEmployee({ actor: OPS, db }, { fullName: "Fail", email: "fail@example.com", role: "sdr" })).rejects.toThrow();
  });
});
