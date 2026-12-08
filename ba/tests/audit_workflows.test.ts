import { describe, expect, it } from "vitest";
import {
  ActivityService,
  AuthService,
  authenticateLocalDevUser,
  ClientService,
  createLocalDevSupabaseShim,
  DealService,
  FileService,
  getIstMonthlyWorkingDayProgress,
  HRService,
  ImportService,
  isValidIndianGstin,
  isValidIsoCalendarDate,
  KPIService,
  LeadService,
  MeetingService,
  normalizeAndValidatePhone,
  normalizeAndValidateWebsite,
  OnboardingService,
  ProposalService,
  ReportService,
  sanitizePostgrestSearch,
  TeamService,
  TransferService,
  UserService,
  type ActorContext,
  DailyUpdateService
} from "@esperance/ba";
import { changePasswordFormSchema } from "@esperance/ba/shared";

function devActor(userId: string, role: ActorContext["role"], fullName: string, teamId: string | null = null): ActorContext {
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

describe("Field-Level Validation & Sanitization", () => {
  it("validates E.164 Indian and international phones and rejects invalid formats", () => {
    expect(normalizeAndValidatePhone("98201 11222")).toBe("+919820111222");
    expect(normalizeAndValidatePhone("09820111222")).toBe("+919820111222");
    expect(normalizeAndValidatePhone("+1 415 555 2671")).toBe("+14155552671");
    expect(normalizeAndValidatePhone("123")).toBeNull();
    expect(normalizeAndValidatePhone("not-a-phone")).toBeNull();
  });

  it("validates HTTP/HTTPS websites and rejects javascript/data schemes", () => {
    expect(normalizeAndValidateWebsite("kinetix.example")).toBe("https://kinetix.example/");
    expect(normalizeAndValidateWebsite("https://esperancetech.local/portal")).toBe("https://esperancetech.local/portal");
    expect(normalizeAndValidateWebsite("javascript:alert(1)")).toBeNull();
    expect(normalizeAndValidateWebsite("data:text/html,<script>")).toBeNull();
  });

  it("rejects impossible calendar dates and validates GSTIN & 12-char passwords", () => {
    expect(isValidIsoCalendarDate("2026-02-28")).toBe(true);
    expect(isValidIsoCalendarDate("2026-02-30")).toBe(false);
    expect(isValidIsoCalendarDate("2026-13-01")).toBe(false);
    expect(isValidIndianGstin("29ABCDE1234F1Z5")).toBe(true);
    expect(isValidIndianGstin("INVALID-GST")).toBe(false);

    expect(
      changePasswordFormSchema.safeParse({ newPassword: "Short123!", confirmPassword: "Short123!" }).success
    ).toBe(false);
    expect(
      changePasswordFormSchema.safeParse({ newPassword: "StrongPassword123", confirmPassword: "MismatchPassword123" }).success
    ).toBe(false);
    expect(
      changePasswordFormSchema.safeParse({ newPassword: "StrongPassword123", confirmPassword: "StrongPassword123" }).success
    ).toBe(true);
  });

  it("sanitizes PostgREST OR filter syntax and computes monthly IST working days", () => {
    expect(sanitizePostgrestSearch("Acme,status.eq(hot)")).toBe("Acme status.eq hot");
    const progress = getIstMonthlyWorkingDayProgress(new Date("2026-06-15T10:00:00Z"), [
      { calendar_date: "2026-06-12", is_working_day: false }
    ]);
    expect(progress.totalWorkingDays).toBeGreaterThan(15);
    expect(progress.elapsedWorkingDays).toBeGreaterThan(0);
    expect(progress.elapsedWorkingDays).toBeLessThanOrEqual(progress.totalWorkingDays);
  });
});

describe("End-to-End Business Workflows (Scenarios A–F)", () => {
  it("Scenario A: Admin creates employee -> first login forces password change -> daily update -> deactivation revokes access", async () => {
    const db = createLocalDevSupabaseShim();
    const ctxAdmin = { actor: ADMIN, db };

    const created = await UserService.createEmployee(ctxAdmin, {
      fullName: "Ritu Sharma",
      email: "ritu.audit@esperancetech.local",
      phone: "9811122233",
      role: "sdr",
      department: "Inside Sales",
      teamId: "11111111-1111-4111-8111-111111111101",
      employmentStatus: "active"
    });

    expect(created.temporaryPassword.length).toBeGreaterThanOrEqual(12);
    expect(created.profile.must_change_password).toBe(true);

    // Duplicate email rejected
    await expect(
      UserService.createEmployee(ctxAdmin, {
        fullName: "Duplicate User",
        email: "RITU.AUDIT@esperancetech.local",
        role: "sdr"
      })
    ).rejects.toThrow(/already exists/i);

    // Employee signs in with temporary password
    const login = authenticateLocalDevUser("ritu.audit@esperancetech.local", created.temporaryPassword);
    expect(login?.actor.mustChangePassword).toBe(true);

    // Employee changes temporary password
    const pwRes = await AuthService.changeTemporaryPassword(login!.actor, {
      newPassword: "MyNewSecurePassword99",
      confirmPassword: "MyNewSecurePassword99"
    });
    expect(pwRes.redirectTo).toBe("/sdr/dashboard"); // SDR lands directly on SDR Dashboard

    // Employee submits daily work update
    const updatedLogin = authenticateLocalDevUser("ritu.audit@esperancetech.local", "MyNewSecurePassword99");
    expect(updatedLogin?.actor.mustChangePassword).toBe(false);
    const update = await DailyUpdateService.submitUpdate(
      { actor: updatedLogin!.actor, db },
      {
        workDate: "2026-12-03",
        summary: "Completed outbound discovery calls and updated pipeline.",
        accomplishments: "Qualified two logistics prospects.",
        tomorrowPlan: "Follow up on sent case studies."
      }
    );
    expect(update.user_id).toBe(created.profile.id);

    // Admin deactivates account -> immediate login denial
    await UserService.setEmploymentStatus(ctxAdmin, String(created.profile.id), "inactive", "Audit test offboarding");
    const blocked = authenticateLocalDevUser("ritu.audit@esperancetech.local", "MyNewSecurePassword99");
    expect(blocked?.errorCode).toBe("ACCOUNT_DISABLED");
  });

  it("Scenario B & D: SDR lead -> prospect -> transfer approval/acceptance preserves attribution -> deal won -> final onboarding -> ops ack", async () => {
    const db = createLocalDevSupabaseShim();

    // Verify SDR gets non-empty transfer recipients (P1-01 fix)
    const recipients = await UserService.listEligibleTransferRecipients({ actor: SDR, db });
    expect(recipients.some((r) => r.id === BDM.userId)).toBe(true);

    // 1. SDR creates lead
    const lead = await LeadService.createLead(
      { actor: SDR, db },
      {
        companyName: "Orbital Retail Pvt. Ltd.",
        contactName: "Ankur Jain",
        phone: "9810998877",
        email: "ankur@orbital.example",
        website: "orbital.example",
        leadSource: "outbound_call",
        status: "warm",
        interested: true
      }
    );
    expect(lead.status).toBe("hot");
    expect(lead.original_generator_id).toBe(SDR.userId);

    // Duplicate lead rejected cleanly
    await expect(
      LeadService.createLead(
        { actor: SDR, db },
        {
          companyName: "Orbital Retail Pvt. Ltd.",
          contactName: "Ankur Jain",
          phone: "+919810998877",
          email: "ankur@orbital.example"
        }
      )
    ).rejects.toThrow(/matching lead already exists/i);

    // 2. SDR logs call & registers prospective client
    await ActivityService.logActivity(
      { actor: SDR, db },
      {
        leadId: lead.id,
        activityType: "call",
        callOutcome: "interested",
        durationSeconds: 320,
        workAt: new Date().toISOString(),
        notes: "Qualified discovery call"
      }
    );

    const client = await ClientService.registerProspect(
      { actor: SDR, db },
      {
        existingLeadId: lead.id,
        companyName: lead.company_name,
        contactPerson: lead.contact_name,
        phone: lead.phone,
        email: lead.email,
        interestedServices: ["Enterprise Web Platform"],
        scopeSummary: "Internal operations dashboard rollout across 5 warehouses.",
        budgetPaise: 50000000,
        interested: true
      }
    );
    expect(client.status).toBe("prospect");
    expect(client.original_generator_id).toBe(SDR.userId);

    // 3. SDR initiates transfer -> duplicate transfer rejected -> Manager approves -> BDM accepts
    const transfer = await TransferService.initiateTransfer(
      { actor: SDR, db },
      {
        leadId: lead.id,
        toHandlerId: BDM.userId,
        reason: "Qualified enterprise scope ready for commercial proposal"
      }
    );
    expect(transfer.status).toBe("pending_approval");

    await expect(
      TransferService.initiateTransfer(
        { actor: SDR, db },
        {
          leadId: lead.id,
          toHandlerId: SALES.userId,
          reason: "Duplicate pending transfer attempt"
        }
      )
    ).rejects.toThrow(/already active/i);

    const approved = await TransferService.approveTransfer({ actor: MANAGER, db }, transfer.id);
    expect(approved.status).toBe("pending_acceptance");

    await TransferService.acceptTransfer({ actor: BDM, db }, transfer.id);

    const refreshedLead = await LeadService.getLeadDetail({ actor: ADMIN, db }, lead.id);
    expect(refreshedLead.lead.current_handler_id).toBe(BDM.userId);
    expect(refreshedLead.lead.original_generator_id).toBe(SDR.userId);

    // 4. BDM creates deal, versioned proposals, closes Won, lists delivery contacts & activates client
    const deal = await DealService.createDeal(
      { actor: BDM, db },
      {
        leadId: lead.id,
        clientId: client.id,
        title: "Orbital Operations Rollout",
        stage: "meeting_completed",
        valuePaise: 50000000
      }
    );

    const propV1 = await ProposalService.createVersionedProposal(
      { actor: BDM, db },
      {
        dealId: deal.id,
        clientId: client.id,
        title: "Orbital Commercial Proposal",
        r2FileKey: "private/proposal/orbital-v1.pdf",
        fileName: "orbital-v1.pdf",
        fileSizeBytes: 102400,
        proposedValuePaise: 50000000,
        status: "sent"
      }
    );
    expect(propV1.version).toBe(1);

    await DealService.updateStage({ actor: BDM, db }, deal.id, { stage: "won" });

    // BDM gets delivery contacts (P1-02 fix)
    const deliveryContacts = await UserService.listDeliveryContacts({ actor: BDM, db });
    expect(deliveryContacts.some((c) => c.id === OPS.userId)).toBe(true);

    const activated = await OnboardingService.finalizeAndActivate(
      { actor: BDM, db },
      {
        clientId: client.id,
        dealId: deal.id,
        gstin: "29ABCDE1234F1Z5",
        billingAddress: "12 MG Road, Indiranagar, Bengaluru 560038",
        services: [
          {
            serviceId: "99999999-9999-4999-8999-999999999901",
            serviceName: "Enterprise Web Platform",
            isCustom: false,
            negotiatedPricePaise: 50000000
          }
        ],
        termsTemplateId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        termsVersion: "v1.1",
        acceptanceMethod: "signed_pdf",
        acceptedByName: "Ankur Jain",
        acceptedByEmail: "ankur@orbital.example",
        deliveryContactId: OPS.userId
      }
    );
    expect((activated as { onboarding_status: string }).onboarding_status).toBe("awaiting_handover");

    const handoff = await OnboardingService.acknowledgeDeliveryHandover({ actor: OPS, db }, client.id, "Kickoff scheduled");
    expect(handoff.onboarding_status).toBe("completed");
  });

  it("Scenario C: Sales spreadsheet import -> activity import -> KPI stats reflect work without counting uploaded leads as calls", async () => {
    const db = createLocalDevSupabaseShim();
    const beforeStats = await KPIService.getSalesWorkStats({ actor: SALES, db }, { employeeId: SALES.userId });

    const leadCsv = [
      "company_name,contact_name,phone,email,status",
      "Zenith Aero Systems,Maya Rao,9845112233,maya@zenithaero.example,warm",
      "Bad Row,,invalid-phone,bad-email,unknown"
    ].join("\n");

    const previewLead = await ImportService.previewSpreadsheet(
      { actor: SALES, db },
      {
        mode: "lead_import",
        filename: "sales-leads.csv",
        fileSizeBytes: Buffer.byteLength(leadCsv),
        mimeType: "text/csv",
        r2FileKey: "private/import/sales-leads.csv",
        idempotencyKey: `lead-batch-${Date.now()}`,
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
    expect(previewLead.counts).toEqual({ total: 2, valid: 1, duplicate: 0, failed: 1 });
    const committedLeads = await ImportService.commitBatch({ actor: SALES, db }, "lead_import", previewLead.batch.id);
    expect(committedLeads.added_rows).toBe(1);

    const midStats = await KPIService.getSalesWorkStats({ actor: SALES, db }, { employeeId: SALES.userId });
    expect(midStats.callsCompleted).toBe(beforeStats.callsCompleted);

    // Activity sheet referencing created lead by email
    const workCsv = [
      "lead_reference,work_at,activity_type,outcome,duration_seconds,external_activity_ref",
      `maya@zenithaero.example,${new Date().toISOString()},call,connected,210,CALL-AUDIT-1`
    ].join("\n");

    const previewAct = await ImportService.previewSpreadsheet(
      { actor: SALES, db },
      {
        mode: "activity_import",
        filename: "work-stats.csv",
        fileSizeBytes: Buffer.byteLength(workCsv),
        mimeType: "text/csv",
        r2FileKey: "private/import/work-stats.csv",
        idempotencyKey: `act-batch-${Date.now()}`,
        buffer: Buffer.from(workCsv, "utf-8"),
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
    expect(previewAct.counts.valid).toBe(1);
    await ImportService.commitBatch({ actor: SALES, db }, "activity_import", previewAct.batch.id);

    const afterStats = await KPIService.getSalesWorkStats({ actor: SALES, db }, { employeeId: SALES.userId });
    expect(afterStats.callsCompleted).toBe(beforeStats.callsCompleted + 1);
  });

  it("Scenario E & F: HR isolation, circular hierarchy guard, Meeting completion & unauthorized API guards", async () => {
    const db = createLocalDevSupabaseShim();

    // HR creates opening, candidate, and interview
    const opening = await HRService.createJobOpening({ actor: HR_USER, db }, { title: "Staff Backend Engineer" });
    const candidate = await HRService.createCandidate(
      { actor: HR_USER, db },
      { jobOpeningId: opening.id, fullName: "Arjun Nair", email: "arjun.c@example.com", phone: "9800112233" }
    );
    const interview = await HRService.scheduleInterview(
      { actor: HR_USER, db },
      { candidateId: candidate.id, roundName: "System Design", scheduledAt: new Date(Date.now() + 86400_000).toISOString() }
    );
    expect(interview.status).toBe("scheduled");

    // Admin prevents self-demotion and circular reporting hierarchy
    await expect(
      UserService.updateRoleAndTeam({ actor: ADMIN, db }, ADMIN.userId, { role: "sales", reason: "Self demotion test" })
    ).rejects.toThrow(/cannot remove admin/i);

    await expect(
      UserService.updateRoleAndTeam({ actor: ADMIN, db }, BDM.userId, { reportingManagerId: BDM.userId, reason: "Self loop" })
    ).rejects.toThrow(/cannot report directly to themselves/i);

    // Circular 2-node loop: OPS reports to ADMIN (seed). Try making ADMIN report to OPS -> circular!
    await expect(
      UserService.updateRoleAndTeam({ actor: ADMIN, db }, ADMIN.userId, { reportingManagerId: OPS.userId, reason: "Circular loop" })
    ).rejects.toThrow(/circular reporting/i);

    // SDR blocked from commercial pipeline summary & other handlers' leads
    await expect(ReportService.getPipelineSummary({ actor: SDR, db })).rejects.toThrow(/cannot access commercial pipeline/i);

    // Non-HR/Admin blocked from private employee record
    await expect(HRService.getEmployeePrivate({ actor: SALES, db }, SDR.userId)).rejects.toThrow(/not authorized/i);

    // Team creation validation
    const team = await TeamService.createTeam({ actor: ADMIN, db }, { name: "Audit Squad", code: "AUD-1" });
    expect(team.code).toBe("AUD-1");

    // Meeting transition works for organizer
    const scheduledMtg = await MeetingService.scheduleMeeting(
      { actor: BDM, db },
      {
        leadId: "33333333-3333-4333-8333-333333333301",
        title: "Security Architecture Review",
        scheduledAt: new Date(Date.now() + 3600_000).toISOString()
      }
    );
    const completedMtg = await MeetingService.updateMeetingStatus({ actor: BDM, db }, scheduledMtg.id, { status: "completed" });
    expect(completedMtg.status).toBe("completed");
    await expect(
      MeetingService.updateMeetingStatus({ actor: BDM, db }, scheduledMtg.id, { status: "cancelled", cancelledReason: "Too late" })
    ).rejects.toThrow(/already completed/i);

    // Private file download blocked for unauthorized role (HR reading proposal file metadata)
    const propFileRes = await db
      .from("files")
      .insert({
        bucket_scope: "private",
        r2_object_key: "private/proposal/test.pdf",
        original_filename: "test.pdf",
        mime_type: "application/pdf",
        size_bytes: 1000,
        owner_id: BDM.userId,
        entity_type: "proposal",
        status: "verified"
      })
      .select("*")
      .single();

    await expect(FileService.requestDownloadUrl({ actor: HR_USER, db }, String(propFileRes.data.id))).rejects.toThrow(
      /cannot access private commercial/i
    );
    await expect(FileService.requestDownloadUrl({ actor: SDR, db }, String(propFileRes.data.id))).rejects.toThrow(
      /cannot download commercial proposal/i
    );
  });
});
