import { describe, expect, it } from "vitest";
import {
  AppError,
  ClientService,
  createLocalDevSupabaseShim,
  DealService,
  LeadService,
  LeadServiceRequirementService,
  ProjectService,
  ProposalService,
  ServiceCatalogService,
  validateAndPreviewLeadRows,
  WorkItemService,
  type ActorContext
} from "@esperance/ba";

const POD_A = "11111111-1111-4111-8111-111111111101";
function actor(userId: string, role: ActorContext["role"], teamId: string | null): ActorContext {
  return { userId, email: `${role}@esperancetech.local`, fullName: role, role, teamId, reportingManagerId: null, employmentStatus: "active", mustChangePassword: false };
}
const ADMIN = actor("22222222-2222-4222-8222-222222222201", "admin", null);
const SDR = actor("22222222-2222-4222-8222-222222222205", "sdr", POD_A);
const HR = actor("22222222-2222-4222-8222-222222222204", "hr", null);
const BDM = actor("22222222-2222-4222-8222-222222222206", "bdm", null);
const LEAD_B = "33333333-3333-4333-8333-333333333302"; // SDR's own lead

const ctxFor = (a: ActorContext) => ({ actor: a, db: createLocalDevSupabaseShim(a.userId) });

async function expectAppError(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toBeInstanceOf(AppError);
  await expect(p).rejects.toMatchObject({ code });
}

let seq = 0;
async function newService(name: string, opts: { active?: boolean } = {}) {
  seq += 1;
  const cat = await ServiceCatalogService.saveCategory(ctxFor(ADMIN), { name: `Test Category ${Date.now()}-${seq}` });
  const svc = await ServiceCatalogService.saveService(ctxFor(ADMIN), { name: `${name} ${seq}`, categoryId: String(cat.id) });
  if (opts.active !== false) await ServiceCatalogService.setServiceState(ctxFor(ADMIN), String(svc.id), "enable");
  return { categoryId: String(cat.id), serviceId: String(svc.id), code: String(svc.code) };
}

describe("service catalogue", () => {
  it("Admin creates services as inactive drafts with an SRV code; only active ones are selectable", async () => {
    const draft = await newService("Draft Service", { active: false });
    expect(draft.code).toMatch(/^SRV-\d{4}$/);
    let sel = await ServiceCatalogService.list(ctxFor(SDR), { selectable: true });
    expect(sel.categories.flatMap((c) => c.services).some((s) => s.id === draft.serviceId)).toBe(false);
    await ServiceCatalogService.setServiceState(ctxFor(ADMIN), draft.serviceId, "enable");
    sel = await ServiceCatalogService.list(ctxFor(SDR), { selectable: true });
    expect(sel.categories.flatMap((c) => c.services).some((s) => s.id === draft.serviceId)).toBe(true);
  });

  it("non-admins cannot change the catalogue or prices", async () => {
    const { serviceId } = await newService("Locked Service");
    await expectAppError(ServiceCatalogService.saveService(ctxFor(SDR), { name: "Nope" }), "FORBIDDEN");
    await expectAppError(ServiceCatalogService.setServiceState(ctxFor(BDM), serviceId, "disable"), "FORBIDDEN");
    await expectAppError(
      ServiceCatalogService.addPricing(ctxFor(BDM), serviceId, { billingModel: "one_time", basePricePaise: 100, reason: "try" }),
      "FORBIDDEN"
    );
  });

  it("prices are versioned and visible only to deal roles and Admin", async () => {
    const { serviceId } = await newService("Priced Service");
    await ServiceCatalogService.addPricing(ctxFor(ADMIN), serviceId, { billingModel: "monthly_retainer", basePricePaise: 5_000_000, reason: "initial price" });
    await ServiceCatalogService.addPricing(ctxFor(ADMIN), serviceId, { billingModel: "monthly_retainer", basePricePaise: 6_000_000, reason: "revision" });
    const find = async (a: ActorContext) =>
      (await ServiceCatalogService.list(ctxFor(a))).categories.flatMap((c) => c.services).find((s) => s.id === serviceId)!;
    expect((await find(ADMIN)).currentPrice).toMatchObject({ version: 2, basePricePaise: 6_000_000 });
    expect((await find(BDM)).currentPrice?.version).toBe(2);
    expect((await find(SDR)).currentPrice).toBeUndefined();
    expect((await find(HR)).currentPrice).toBeUndefined();
    expect((await ServiceCatalogService.pricingHistory(ctxFor(ADMIN), serviceId)).length).toBe(2);
  });

  it("a service used by a lead cannot be deleted, only archived; an unused one can be deleted", async () => {
    const used = await newService("Used Service");
    await LeadServiceRequirementService.add(ctxFor(SDR), LEAD_B, { serviceId: used.serviceId });
    await expectAppError(ServiceCatalogService.deleteService(ctxFor(ADMIN), used.serviceId), "IN_USE");
    await ServiceCatalogService.setServiceState(ctxFor(ADMIN), used.serviceId, "archive");
    const lead = await LeadServiceRequirementService.list(ctxFor(SDR), LEAD_B);
    expect(lead.items.find((i) => i.serviceId === used.serviceId)).toMatchObject({ serviceActive: false });

    const unused = await newService("Unused Service");
    await ServiceCatalogService.deleteService(ctxFor(ADMIN), unused.serviceId);
    const all = await ServiceCatalogService.list(ctxFor(ADMIN));
    expect(all.categories.flatMap((c) => c.services).some((s) => s.id === unused.serviceId)).toBe(false);
  });

  it("duplicate copies deliverables", async () => {
    const { serviceId } = await newService("Packaged Service");
    await ServiceCatalogService.setDeliverables(ctxFor(ADMIN), serviceId, [
      { name: "Technical audit" },
      { name: "Keyword research", defaultQuantity: 1, unit: "report" }
    ]);
    const copy = await ServiceCatalogService.duplicateService(ctxFor(ADMIN), serviceId);
    const all = await ServiceCatalogService.list(ctxFor(ADMIN));
    const dup = all.categories.flatMap((c) => c.services).find((s) => s.id === String(copy.id))!;
    expect(dup.deliverables.map((d) => d.name)).toEqual(["Technical audit", "Keyword research"]);
    expect(dup.isActive).toBe(false);
  });
});

describe("lead services", () => {
  it("creates a lead with several services and filters the list by service", async () => {
    const web = await newService("Website Development");
    const smm = await newService("Social Media Management");
    const lead = await LeadService.createLead(ctxFor(SDR), {
      companyName: `Synthetic Services Co ${Date.now()}`,
      contactName: "Test Contact",
      email: `svc-${Date.now()}@example.test`,
      services: [
        { serviceId: web.serviceId, requirements: "Five-page site", budgetPaise: 20_000_000 },
        { serviceId: smm.serviceId, isPrimary: true },
        { otherDescription: "Podcast production" }
      ]
    });
    const items = (await LeadServiceRequirementService.list(ctxFor(SDR), lead.id)).items;
    expect(items).toHaveLength(3);
    expect(items.filter((i) => i.isPrimary).map((i) => i.serviceId)).toEqual([smm.serviceId]);
    expect(items.find((i) => i.isOther)?.serviceName).toBe("Other: Podcast production");

    const filtered = await LeadService.listLeads(ctxFor(SDR), { serviceId: web.serviceId });
    expect(filtered.items.map((l) => l.id)).toContain(lead.id);
    expect(filtered.items.find((l) => l.id === lead.id)?.services?.length).toBe(3);
    const byCategory = await LeadService.listLeads(ctxFor(SDR), { serviceCategoryId: smm.categoryId });
    expect(byCategory.items.map((l) => l.id)).toEqual([lead.id]);
  });

  it("refuses inactive services, duplicates, and removal after a proposal", async () => {
    const off = await newService("Inactive Offer", { active: false });
    await expectAppError(LeadServiceRequirementService.add(ctxFor(SDR), LEAD_B, { serviceId: off.serviceId }), "VALIDATION_ERROR");
    const on = await newService("Active Offer");
    const item = await LeadServiceRequirementService.add(ctxFor(SDR), LEAD_B, { serviceId: on.serviceId });
    await expectAppError(LeadServiceRequirementService.add(ctxFor(SDR), LEAD_B, { serviceId: on.serviceId }), "DUPLICATE");
    await LeadServiceRequirementService.update(ctxFor(SDR), item.id, { status: "proposed" });
    await expectAppError(LeadServiceRequirementService.remove(ctxFor(SDR), item.id), "INVALID_STATE");
  });

  it("requirements can stay unconfirmed, and cannot be confirmed with no services", async () => {
    const lead = await LeadService.createLead(ctxFor(SDR), {
      companyName: `Unknown Needs Ltd ${Date.now()}`,
      contactName: "Early Contact",
      email: `early-${Date.now()}@example.test`
    });
    const listed = await LeadServiceRequirementService.list(ctxFor(SDR), lead.id);
    expect(listed.items).toHaveLength(0);
    await expectAppError(LeadServiceRequirementService.setRequirementsStatus(ctxFor(SDR), lead.id, "confirmed"), "VALIDATION_ERROR");
  });
});

describe("service pipeline: deals, proposals, projects, workflows & reports", () => {
  it("flows services cleanly from lead -> prospect -> deal -> proposal PDF -> project workflow tasks -> non-double-counted report", async () => {
    const web = await newService("Web App Build");
    const seo = await newService("SEO Retainer");

    // 1. Configure workflow templates on Web App Build
    await ServiceCatalogService.setWorkflowTemplates(ctxFor(ADMIN), web.serviceId, [
      { taskTitle: "Architecture & Sitemap", workType: "operations", relativeDueDays: 3, estimatedMinutes: 120, reviewRequired: true },
      { taskTitle: "Build & UAT Deploy", workType: "development", relativeDueDays: 10, estimatedMinutes: 480, reviewRequired: true }
    ]);
    const templates = await ServiceCatalogService.listWorkflowTemplates(ctxFor(ADMIN), web.serviceId);
    expect(templates).toHaveLength(2);

    // 2. Create Lead with two services (still 1 unique lead!)
    const stamp = Date.now();
    const lead = await LeadService.createLead(ctxFor(SDR), {
      companyName: `Pipeline Corp ${stamp}`,
      contactName: "Riya Sen",
      email: `riya-${stamp}@example.test`,
      services: [
        { serviceId: web.serviceId, isPrimary: true, budgetPaise: 15_000_000 },
        { serviceId: seo.serviceId, budgetPaise: 5_000_000 }
      ]
    });

    // 3. Register Prospect (pulls lead services cleanly without duplicate client)
    const client = await ClientService.registerProspect(ctxFor(SDR), {
      existingLeadId: lead.id,
      companyName: `Pipeline Corp ${stamp}`,
      contactPerson: "Riya Sen",
      email: `riya-${stamp}@example.test`,
      scopeSummary: "Full website rebuild plus monthly technical SEO",
      country: "India"
    });
    expect(client.status).toBe("prospect");

    // Transfer lead + client ownership to BDM before BDM opens the commercial deal
    await ctxFor(ADMIN).db.from("leads").update({ current_handler_id: BDM.userId }).eq("id", lead.id);
    await ctxFor(ADMIN).db.from("clients").update({ current_handler_id: BDM.userId }).eq("id", client.id);

    // 4. Create Deal (auto-prefills deal_service_items + sums value when valuePaise is 0)
    const deal = await DealService.createDeal(ctxFor(BDM), {
      leadId: lead.id,
      clientId: client.id,
      title: `Pipeline Corp Engagement ${stamp}`,
      stage: "proposal_sent",
      valuePaise: 0
    });
    expect(deal.value_paise).toBe(20_000_000);
    const dealDetail = await DealService.getDealDetail(ctxFor(BDM), String(deal.id));
    expect(dealDetail.serviceItems).toHaveLength(2);

    // 5. Generate Proposal PDF + immutable line item snapshot + approval workflow
    const proposal = await ProposalService.generateProposalPdf(ctxFor(BDM), {
      dealId: deal.id,
      clientId: client.id,
      title: `Q4 Growth Proposal ${stamp}`,
      scopeSummary: "Custom site and recurring SEO",
      paymentTerms: "50% upfront, 50% on launch",
      items: [
        {
          serviceId: web.serviceId,
          serviceCodeSnapshot: web.code,
          serviceNameSnapshot: "Web App Build",
          deliverablesSnapshot: ["Sitemap", "Production Site"],
          quantity: 1,
          unit: "project",
          unitPricePaise: 15_000_000,
          lineTotalPaise: 15_000_000
        },
        {
          serviceId: seo.serviceId,
          serviceCodeSnapshot: seo.code,
          serviceNameSnapshot: "SEO Retainer",
          deliverablesSnapshot: ["Technical Audit"],
          quantity: 1,
          unit: "month",
          unitPricePaise: 5_000_000,
          lineTotalPaise: 5_000_000
        }
      ]
    });
    expect(proposal.proposed_value_paise).toBe(20_000_000);
    await ProposalService.submitForApproval(ctxFor(BDM), String(proposal.id));
    const approved = await ProposalService.reviewApproval(ctxFor(ADMIN), String(proposal.id), "approved", "Looks solid");
    expect(approved.approval_status).toBe("approved");

    // 6. Win Deal -> Create Project -> Auto-link project_services -> Allocate Template Tasks
    await DealService.updateStage(ctxFor(BDM), String(deal.id), { stage: "won" });
    const project = await ProjectService.create(ctxFor(ADMIN), {
      clientId: client.id,
      dealId: deal.id,
      managerId: ADMIN.userId,
      name: `Pipeline Corp Delivery ${stamp}`
    });
    expect(project.services.map((s) => s.serviceId)).toContain(web.serviceId);

    const alloc = await ProjectService.allocateTasksFromTemplates(ctxFor(ADMIN), project.id, {
      defaultOwnerId: BDM.userId,
      reviewerId: ADMIN.userId
    });
    expect(alloc.created).toHaveLength(2);
    expect(alloc.created.every((t) => t.serviceId === web.serviceId)).toBe(true);

    // Re-running template allocation skips duplicates cleanly
    const alloc2 = await ProjectService.allocateTasksFromTemplates(ctxFor(ADMIN), project.id);
    expect(alloc2.created).toHaveLength(0);
    expect(alloc2.skipped).toBe(2);

    const bdmWebTasks = await WorkItemService.listMine(ctxFor(BDM), { serviceId: web.serviceId });
    expect(bdmWebTasks).toHaveLength(2);

    // 7. Service Business Report: multi-service deal value stays exact (not doubled!)
    const report = await ServiceCatalogService.getServiceBusinessReport(ctxFor(ADMIN));
    const webRow = report.rows.find((r) => r.serviceId === web.serviceId)!;
    const seoRow = report.rows.find((r) => r.serviceId === seo.serviceId)!;
    expect(webRow.leadsCount).toBe(1);
    expect(webRow.wonDealsCount).toBe(1);
    expect(webRow.wonRevenuePaise).toBe(15_000_000);
    expect(seoRow.wonRevenuePaise).toBe(5_000_000);
    expect(webRow.activeProjectsCount).toBe(1);
    // Delete guard prevents deleting services tied to deals/projects
    await expectAppError(ServiceCatalogService.deleteService(ctxFor(ADMIN), web.serviceId), "IN_USE");
  });

  it("spreadsheet lead import validates active service names & rejects unmatched ones", async () => {
    const web = await newService("Importable Web Dev");
    const preview = validateAndPreviewLeadRows({
      rows: [
        { company_name: "Valid Co", contact_name: "Asha", email: "asha@co.test", interested_services: `${web.code}` },
        { company_name: "Bad Svc Co", contact_name: "Ravi", email: "ravi@co.test", interested_services: "NonExistent Service XYZ" }
      ],
      columnMapping: { company_name: "company_name", contact_name: "contact_name", email: "email", interested_services: "interested_services" },
      existingFingerprints: new Set(),
      activeServices: [{ id: web.serviceId, code: web.code, name: "Importable Web Dev" }]
    });
    expect(preview.counts.valid).toBe(1);
    expect(preview.counts.failed).toBe(1);
    expect(preview.previewRows[0]?.normalized?.serviceIds).toEqual([web.serviceId]);
    expect(preview.previewRows[1]?.errors[0]).toContain("NonExistent Service XYZ");
  });

  it("syncOnEdit lets Edit Lead add, remove, change primary, and toggle Other cleanly", async () => {
    const web = await newService("Edit Web");
    const smm = await newService("Edit SMM");
    const lead = await LeadService.createLead(ctxFor(SDR), {
      companyName: `Edit Sync Co ${Date.now()}`,
      contactName: "Sam",
      email: `edit-${Date.now()}@example.test`,
      services: [{ serviceId: web.serviceId, isPrimary: true }]
    });

    await LeadServiceRequirementService.syncOnEdit(ctxFor(SDR), lead.id, [
      { serviceId: smm.serviceId, isPrimary: true },
      { otherDescription: "Video production" }
    ]);

    const after = await LeadServiceRequirementService.list(ctxFor(SDR), lead.id);
    expect(after.items.map((i) => i.serviceId).filter(Boolean)).toEqual([smm.serviceId]);
    expect(after.items.find((i) => i.serviceId === smm.serviceId)?.isPrimary).toBe(true);
    expect(after.items.some((i) => i.isOther && i.serviceName.includes("Video production"))).toBe(true);
  });
});
