"use server";

import { revalidatePath } from "next/cache";
import {
  DealService,
  FileService,
  LeadServiceRequirementService,
  ProjectService,
  ProposalService,
  ServiceCatalogService,
  type LeadRequirementStatus,
  type LeadServiceInput
} from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { runAction } from "@/lib/server-action";

// Catalogue reads for pickers (any employee; inactive/archived services are excluded).
export async function listSelectableServicesAction() {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "services" });
    const { categories, uncategorised } = await ServiceCatalogService.list(ctx, { selectable: true });
    return [
      ...categories.flatMap((c) => c.services.map((s) => ({ id: s.id, code: s.code, name: s.name, category: c.name }))),
      ...uncategorised.map((s) => ({ id: s.id, code: s.code, name: s.name, category: "Other services" }))
    ];
  });
}

// Lead services ---------------------------------------------------------------------
function refreshLead(leadId: string) {
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/leads");
}

export async function addLeadServiceAction(leadId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "services" });
    const item = await LeadServiceRequirementService.add(ctx, leadId, payload);
    refreshLead(leadId);
    return item;
  });
}

export async function updateLeadServiceAction(leadId: string, itemId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "services" });
    const item = await LeadServiceRequirementService.update(ctx, itemId, payload);
    refreshLead(leadId);
    return item;
  });
}

export async function removeLeadServiceAction(leadId: string, itemId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "services" });
    await LeadServiceRequirementService.remove(ctx, itemId);
    refreshLead(leadId);
    return { ok: true };
  });
}

export async function setLeadRequirementsStatusAction(leadId: string, status: LeadRequirementStatus) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "services" });
    await LeadServiceRequirementService.setRequirementsStatus(ctx, leadId, status);
    refreshLead(leadId);
    return { ok: true };
  });
}

export async function listLeadServicesAction(leadId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "services" });
    return LeadServiceRequirementService.list(ctx, leadId);
  });
}

export async function syncLeadServicesAction(
  leadId: string,
  payload: { items: LeadServiceInput[]; requirementsStatus?: LeadRequirementStatus }
) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "services" });
    await LeadServiceRequirementService.syncOnEdit(ctx, leadId, payload.items, payload.requirementsStatus);
    refreshLead(leadId);
    return { ok: true };
  });
}

// Catalogue administration (Admin; enforced again in the service layer and by RLS) -------
function refreshAdmin() {
  revalidatePath("/admin/services");
}

export async function saveServiceCategoryAction(payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "service:manage", feature: "services" });
    await ServiceCatalogService.saveCategory(ctx, payload);
    refreshAdmin();
    return { ok: true };
  });
}

export async function setServiceCategoryStateAction(id: string, state: "enable" | "disable" | "archive" | "restore") {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "service:manage", feature: "services" });
    await ServiceCatalogService.setCategoryState(ctx, id, state);
    refreshAdmin();
    return { ok: true };
  });
}

export async function saveServiceAction(payload: Record<string, unknown>, deliverables?: unknown) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "service:manage", feature: "services" });
    const row = await ServiceCatalogService.saveService(ctx, payload);
    if (deliverables !== undefined) await ServiceCatalogService.setDeliverables(ctx, String(row.id), deliverables);
    refreshAdmin();
    return { id: String(row.id) };
  });
}

export async function setServiceStateAction(id: string, state: "enable" | "disable" | "archive" | "restore") {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "service:manage", feature: "services" });
    await ServiceCatalogService.setServiceState(ctx, id, state);
    refreshAdmin();
    return { ok: true };
  });
}

export async function duplicateServiceAction(id: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "service:manage", feature: "services" });
    const row = await ServiceCatalogService.duplicateService(ctx, id);
    refreshAdmin();
    return { id: String(row.id) };
  });
}

export async function deleteServiceAction(id: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "service:manage", feature: "services" });
    await ServiceCatalogService.deleteService(ctx, id);
    refreshAdmin();
    return { ok: true };
  });
}

export async function addServicePricingAction(id: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "service:configure_pricing", feature: "services" });
    const res = await ServiceCatalogService.addPricing(ctx, id, payload);
    refreshAdmin();
    return res;
  });
}

export async function getServicePricingHistoryAction(id: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "service:configure_pricing", feature: "services" });
    return ServiceCatalogService.pricingHistory(ctx, id);
  });
}

export async function reorderServicesAction(orderedIds: string[]) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "service:manage", feature: "services" });
    await ServiceCatalogService.reorder(ctx, "service", orderedIds);
    refreshAdmin();
    return { ok: true };
  });
}

export async function reorderCategoriesAction(orderedIds: string[]) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "service:manage", feature: "services" });
    await ServiceCatalogService.reorder(ctx, "category", orderedIds);
    refreshAdmin();
    return { ok: true };
  });
}

export async function setServiceWorkflowTemplatesAction(serviceId: string, templates: unknown) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "service:manage", feature: "services" });
    await ServiceCatalogService.setWorkflowTemplates(ctx, serviceId, templates);
    refreshAdmin();
    return { ok: true };
  });
}

export async function getServiceBusinessReportAction() {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "report:export", feature: "services" });
    return ServiceCatalogService.getServiceBusinessReport(ctx);
  });
}

// Deal, Proposal & Project Service Lifecycle Actions -----------------------------------
export async function setDealServicesAction(dealId: string, items: unknown, syncDealValue = true) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "deal:write" });
    const updated = await DealService.setDealServices(ctx, dealId, items, syncDealValue);
    revalidatePath(`/deals/${dealId}`);
    revalidatePath("/deals");
    return updated;
  });
}

export async function generateProposalPdfAction(payload: unknown) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "proposal:manage" });
    const proposal = await ProposalService.generateProposalPdf(ctx, payload);
    revalidatePath("/proposals");
    revalidatePath("/deals");
    if (proposal && typeof proposal === "object" && "deal_id" in proposal) {
      revalidatePath(`/deals/${String((proposal as { deal_id: string }).deal_id)}`);
    }
    return proposal;
  });
}

export async function submitProposalApprovalAction(proposalId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "proposal:manage" });
    const updated = await ProposalService.submitForApproval(ctx, proposalId);
    revalidatePath("/proposals");
    return updated;
  });
}

export async function reviewProposalApprovalAction(
  proposalId: string,
  decision: "approved" | "changes_requested",
  notes?: string
) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "proposal:manage" });
    const updated = await ProposalService.reviewApproval(ctx, proposalId, decision, notes);
    revalidatePath("/proposals");
    return updated;
  });
}

export async function restoreProposalAction(proposalId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "proposal:manage" });
    const restored = await ProposalService.restoreProposal(ctx, proposalId);
    revalidatePath("/proposals");
    return restored;
  });
}

export async function getProposalDownloadUrlAction(proposalId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "proposal:manage" });
    const { proposal } = await ProposalService.getProposalDetail(ctx, proposalId);
    const p = proposal as Record<string, unknown>;
    if (p.file_id) {
      return FileService.requestDownloadUrl(ctx, String(p.file_id));
    }
    throw new Error("This proposal PDF does not have a verified private file attachment.");
  });
}

export async function setProjectServicesAction(projectId: string, serviceIds: string[]) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "project:manage" });
    const detail = await ProjectService.setProjectServices(ctx, projectId, serviceIds);
    revalidatePath(`/projects/${projectId}`);
    revalidatePath("/projects");
    return detail;
  });
}

export async function allocateProjectTemplateTasksAction(
  projectId: string,
  opts: { serviceId?: string; defaultOwnerId?: string; reviewerId?: string | null } = {}
) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ requiredAction: "project:manage" });
    const result = await ProjectService.allocateTasksFromTemplates(ctx, projectId, opts);
    revalidatePath(`/projects/${projectId}`);
    revalidatePath("/board");
    revalidatePath("/planner");
    return result;
  });
}
