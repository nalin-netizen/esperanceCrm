import { describe, expect, it } from "vitest";
import {
  ClientService,
  createLocalDevSupabaseShim,
  DEFAULT_KPI_THRESHOLDS,
  evaluateFollowUpTiming,
  evaluateKpiPerformance,
  KPIService,
  LeadService,
  RecordRefService,
  resolveSemanticStatus,
  TAG_PALETTE,
  tagColorToSemanticTone,
  TagService,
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
const HR_USER = devActor("22222222-2222-4222-8222-222222222204", "hr", "Ananya Sharma");
const SDR = devActor("22222222-2222-4222-8222-222222222205", "sdr", "Kabir Verma", "11111111-1111-4111-8111-111111111101");
const BDM = devActor("22222222-2222-4222-8222-222222222206", "bdm", "Meera Iyer", "11111111-1111-4111-8111-111111111102");

describe("KPI Performance Evaluation Engine (6-Tier + Not Evaluated)", () => {
  it("classifies every threshold boundary accurately with default thresholds", () => {
    expect(evaluateKpiPerformance({ actual: 0, target: 100 }).level).toBe("critical");
    expect(evaluateKpiPerformance({ actual: 39.9, target: 100 }).level).toBe("critical");

    expect(evaluateKpiPerformance({ actual: 40, target: 100 }).level).toBe("below_target");
    expect(evaluateKpiPerformance({ actual: 59.9, target: 100 }).level).toBe("below_target");

    expect(evaluateKpiPerformance({ actual: 60, target: 100 }).level).toBe("needs_improvement");
    expect(evaluateKpiPerformance({ actual: 79.9, target: 100 }).level).toBe("needs_improvement");

    expect(evaluateKpiPerformance({ actual: 80, target: 100 }).level).toBe("on_track");
    expect(evaluateKpiPerformance({ actual: 99.9, target: 100 }).level).toBe("on_track");

    expect(evaluateKpiPerformance({ actual: 100, target: 100 }).level).toBe("target_achieved");
    expect(evaluateKpiPerformance({ actual: 119.9, target: 100 }).level).toBe("target_achieved");

    const exceptional = evaluateKpiPerformance({ actual: 120, target: 100 });
    expect(exceptional.level).toBe("exceptional");
    expect(exceptional.tone).toBe("emerald");

    const overachieved = evaluateKpiPerformance({ actual: 150, target: 100 });
    expect(overachieved.level).toBe("exceptional");
    expect(overachieved.achievementPercent).toBe(150);
    expect(overachieved.progressBarPercent).toBe(100);
    expect(overachieved.remaining).toBe(0);
  });

  it("returns not_evaluated for zero, negative, or missing target/actual inputs", () => {
    for (const bad of [
      { actual: 10, target: 0 },
      { actual: 10, target: -5 },
      { actual: 10, target: null },
      { actual: null, target: 50 },
      { actual: -1, target: 50 }
    ]) {
      const res = evaluateKpiPerformance(bad);
      expect(res.level).toBe("not_evaluated");
      expect(res.tone).toBe("neutral");
      expect(res.isEvaluated).toBe(false);
      expect(res.achievementPercent).toBeNull();
      expect(res.progressBarPercent).toBe(0);
    }
  });

  it("supports lower_is_better, binary_completion, compliance_percentage, and partial-period pacing", () => {
    const lowZero = evaluateKpiPerformance({ actual: 0, target: 5, direction: "lower_is_better" });
    expect(lowZero.level).toBe("exceptional");

    const lowGood = evaluateKpiPerformance({ actual: 5, target: 5, direction: "lower_is_better" });
    expect(lowGood.level).toBe("target_achieved");

    const lowBreach = evaluateKpiPerformance({ actual: 10, target: 5, direction: "lower_is_better" });
    expect(lowBreach.level).toBe("below_target");
    expect(lowBreach.achievementPercent).toBe(50);

    const paced = evaluateKpiPerformance({ actual: 12, target: 20, elapsedPeriodRatio: 0.5 });
    expect(paced.effectiveTarget).toBe(10);
    expect(paced.achievementPercent).toBe(120);
    expect(paced.level).toBe("exceptional");

    const binaryDone = evaluateKpiPerformance({ actual: 1, target: 1, direction: "binary_completion" });
    expect(binaryDone.level).toBe("target_achieved");
    expect(binaryDone.achievementPercent).toBe(100);

    const compliance = evaluateKpiPerformance({ actual: 90, target: 100, direction: "compliance_percentage" });
    expect(compliance.level).toBe("on_track");
  });
});

describe("Global Semantic Registry & Follow-Up IST Timing", () => {
  it("resolves domain-qualified statuses and falls back neutrally on unknown values", () => {
    expect(resolveSemanticStatus("hot", "lead_temperature")).toMatchObject({ tone: "danger", isFallback: false });
    expect(resolveSemanticStatus("won", "deal")).toMatchObject({ tone: "success", isFallback: false });
    expect(resolveSemanticStatus("awaiting_handover", "onboarding")).toMatchObject({
      label: "Ready for Handover",
      tone: "cyan",
      isFallback: false
    });
    expect(resolveSemanticStatus("rejected", "proposal")).toMatchObject({ tone: "danger", isFallback: false });
    expect(resolveSemanticStatus("completed", "import")).toMatchObject({ tone: "success", isFallback: false });
    expect(resolveSemanticStatus("verified", "hr_document")).toMatchObject({ tone: "success", isFallback: false });
    expect(resolveSemanticStatus("submitted_late", "daily_update")).toMatchObject({ tone: "orange", isFallback: false });
    expect(resolveSemanticStatus("critical", "priority")).toMatchObject({ tone: "danger", isFallback: false });

    const unknown = resolveSemanticStatus("some_brand_new_state", "deal");
    expect(unknown.isFallback).toBe(true);
    expect(unknown.tone).toBe("neutral");
    expect(unknown.label).toBe("Some Brand New State");
  });

  it("classifies follow-up timestamps accurately in IST and respects completed/cancelled", () => {
    const now = new Date("2026-08-15T06:00:00.000Z"); // 11:30 AM IST on 2026-08-15
    expect(evaluateFollowUpTiming("2026-08-14T10:00:00.000Z", { now }).state).toBe("overdue");
    expect(evaluateFollowUpTiming("2026-08-15T04:00:00.000Z", { now }).state).toBe("overdue"); // 09:30 AM IST today
    expect(evaluateFollowUpTiming("2026-08-15T09:00:00.000Z", { now }).state).toBe("due_today"); // 02:30 PM IST today
    expect(evaluateFollowUpTiming("2026-08-16T09:00:00.000Z", { now }).state).toBe("upcoming");
    expect(evaluateFollowUpTiming("2026-08-10T09:00:00.000Z", { now, isCompleted: true }).state).toBe("completed");
    expect(evaluateFollowUpTiming("2026-08-10T09:00:00.000Z", { now, isCancelled: true }).state).toBe("cancelled");
  });

  it("maps every TAG_PALETTE color to a valid semantic tone", () => {
    expect(TAG_PALETTE.length).toBeGreaterThanOrEqual(15);
    for (const entry of TAG_PALETTE) {
      expect(tagColorToSemanticTone(entry.key)).toBe(entry.tone);
    }
  });
});

describe("Lead Decoupled Temperature / Workflow Status / Priority & Tag Lifecycle", () => {
  it("keeps Lead Temperature independent from Qualification workflow status and updates Board cleanly", async () => {
    const db = createLocalDevSupabaseShim();
    const lead = await LeadService.createLead(
      { actor: SDR, db },
      {
        companyName: "Aurora Robotics Pvt Ltd",
        contactName: "Devika Rao",
        phone: "9810011223",
        leadSource: "outbound_call",
        status: "cold",
        priority: "medium",
        interested: false
      }
    );

    expect(lead.temperature).toBe("cold");
    expect(lead.workflow_status).toBe("new");

    // Marking temperature HOT must NOT auto-qualify or force workflow_status = qualified
    const hotLead = await LeadService.updateLeadTemperature({ actor: SDR, db }, lead.id, "hot");
    expect(hotLead.temperature).toBe("hot");
    expect(hotLead.status).toBe("hot");
    expect(hotLead.workflow_status).toBe("new");
    expect(hotLead.interested).toBe(false);

    // Moving workflow stage updates workflow_status without corrupting temperature
    const contacted = await LeadService.updateLeadWorkflowStatus({ actor: SDR, db }, lead.id, "follow_up_required");
    expect(contacted.workflow_status).toBe("follow_up_required");
    expect(contacted.temperature).toBe("hot");

    // Updating priority updates priority independently
    const prioritized = await LeadService.updateLeadPriority({ actor: SDR, db }, lead.id, "critical");
    expect(prioritized.priority).toBe("critical");

    const columns = await LeadService.getLeadBoard({ actor: SDR, db }, { temperature: "hot" });
    const followUpCol = columns.find((c) => c.stage === "follow_up_required");
    expect(followUpCol).toBeDefined();
    expect(followUpCol?.items.some((x) => x.id === lead.id)).toBe(true);
  });

  it("enforces Tag duplicate normalization, edit, archive/restore, bulk lead & client tagging, and RBAC", async () => {
    const db = createLocalDevSupabaseShim();

    const created = await TagService.createTag(
      { actor: SDR, db },
      { name: "Enterprise West", color: "purple", category: "custom", description: "High ACV western region" }
    );
    expect(created.color).toBe("purple");
    expect(created.category).toBe("custom");

    // Duplicate check ignoring case & extra whitespace
    await expect(
      TagService.createTag({ actor: SDR, db }, { name: "  enterprise   west ", color: "blue" })
    ).rejects.toThrow(/already exists/i);

    // Invalid non-palette hex color must be rejected
    await expect(
      TagService.createTag({ actor: SDR, db }, { name: "Bad Color", color: "#ff00ff" as never })
    ).rejects.toThrow();

    // HR lacks permission to create CRM tags
    await expect(
      TagService.createTag({ actor: HR_USER, db }, { name: "HR Tag", color: "blue" })
    ).rejects.toThrow();

    // Admin renames & recolors tag cleanly
    const renamed = await TagService.updateTag(
      { actor: ADMIN, db },
      created.id,
      { name: "Enterprise West Tier-1", color: "emerald", category: "service" }
    );
    expect(renamed.name).toBe("Enterprise West Tier-1");
    expect(renamed.color).toBe("emerald");

    // Bulk assign & remove on leads
    const leads = await LeadService.listLeads({ actor: ADMIN, db }, { pageSize: 2 });
    const leadIds = leads.items.map((l) => l.id);
    expect(leadIds.length).toBeGreaterThan(0);

    await TagService.bulkUpdateLeadTags({ actor: ADMIN, db }, { entityIds: leadIds, tagIds: [created.id], mode: "add" });
    const afterAdd = await LeadService.getLeadDetail({ actor: ADMIN, db }, leadIds[0]!);
    expect(afterAdd.tags.some((t) => t.id === created.id)).toBe(true);

    // Archive hides tag from active list & entity chips, Restore brings it back
    await TagService.archiveTag({ actor: ADMIN, db }, created.id, "Quarterly cleanup");
    const activeOnly = await TagService.listTags({ actor: ADMIN, db });
    expect(activeOnly.some((t) => t.id === created.id)).toBe(false);
    const withArchived = await TagService.listTags({ actor: ADMIN, db }, { includeArchived: true });
    expect(withArchived.some((t) => t.id === created.id && Boolean(t.archived_at))).toBe(true);

    await TagService.restoreTag({ actor: ADMIN, db }, created.id);
    await TagService.bulkUpdateLeadTags({ actor: ADMIN, db }, { entityIds: leadIds, tagIds: [created.id], mode: "remove" });
    const afterRemove = await LeadService.getLeadDetail({ actor: ADMIN, db }, leadIds[0]!);
    expect(afterRemove.tags.some((t) => t.id === created.id)).toBe(false);

    // Bulk assign & remove on clients
    const clients = await ClientService.listClients({ actor: BDM, db }, { pageSize: 1 });
    if (clients.items[0]) {
      await TagService.bulkUpdateClientTags(
        { actor: BDM, db },
        { entityIds: [clients.items[0].id], tagIds: [created.id], mode: "add" }
      );
      const clientDetail = await ClientService.getClientDetail({ actor: BDM, db }, clients.items[0].id);
      expect(clientDetail.tags.some((t) => t.id === created.id)).toBe(true);
      await TagService.bulkUpdateClientTags(
        { actor: BDM, db },
        { entityIds: [clients.items[0].id], tagIds: [created.id], mode: "remove" }
      );
    }
  });

  it("persists configurable KPI thresholds for Admin and enforces strict descending order & RBAC", async () => {
    const db = createLocalDevSupabaseShim();

    const initial = await KPIService.getKpiThresholds({ actor: ADMIN, db });
    expect(initial).toEqual(DEFAULT_KPI_THRESHOLDS);

    // Non-admin cannot change global KPI thresholds
    await expect(
      KPIService.updateKpiThresholds(
        { actor: SDR, db },
        { exceptional: 125, target_achieved: 100, on_track: 85, needs_improvement: 65, below_target: 45 },
        "Unauthorized attempt"
      )
    ).rejects.toThrow();

    // Non-descending threshold validation rejection
    await expect(
      KPIService.updateKpiThresholds(
        { actor: ADMIN, db },
        { exceptional: 110, target_achieved: 120, on_track: 80, needs_improvement: 60, below_target: 40 },
        "Broken ordering"
      )
    ).rejects.toThrow();

    const updated = await KPIService.updateKpiThresholds(
      { actor: ADMIN, db },
      { exceptional: 125, target_achieved: 100, on_track: 85, needs_improvement: 65, below_target: 45 },
      "Q4 stretch benchmark"
    );
    expect(updated.exceptional).toBe(125);
    expect(updated.on_track).toBe(85);

    const reloaded = await KPIService.getKpiThresholds({ actor: ADMIN, db });
    expect(reloaded.exceptional).toBe(125);
    expect(reloaded.below_target).toBe(45);
  });

  it("resolves human-readable record codes, legacy UUIDs, and rejects invalid refs securely", async () => {
    const db = createLocalDevSupabaseShim();

    const emp = await RecordRefService.resolve({ actor: ADMIN, db }, "employee", "esp-e-0005");
    expect(emp).toEqual({ status: "found", id: "22222222-2222-4222-8222-222222222205", viaLegacyId: false });

    const empLegacy = await RecordRefService.resolve(
      { actor: ADMIN, db },
      "employee",
      "22222222-2222-4222-8222-222222222201"
    );
    expect(empLegacy).toEqual({ status: "found", id: "22222222-2222-4222-8222-222222222201", viaLegacyId: true });

    const leadRef = await RecordRefService.resolve({ actor: ADMIN, db }, "lead", "ESP-L-000001");
    expect(leadRef).toEqual({ status: "found", id: "33333333-3333-4333-8333-333333333301", viaLegacyId: false });

    const clientRef = await RecordRefService.resolve({ actor: ADMIN, db }, "client", "esp-c-000001");
    expect(clientRef).toEqual({ status: "found", id: "44444444-4444-4444-8444-444444444401", viaLegacyId: false });

    expect(await RecordRefService.resolve({ actor: ADMIN, db }, "employee", "not-a-valid-code")).toEqual({
      status: "not_found"
    });
    expect(await RecordRefService.resolve({ actor: ADMIN, db }, "employee", "ESP-E-9999")).toEqual({
      status: "not_found"
    });
  });
});
