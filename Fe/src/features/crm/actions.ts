"use server";

import { revalidatePath } from "next/cache";
import {
  ActivityService,
  ClientService,
  LeadService,
  MeetingService,
  TagService,
  TransferService,
  type LeadPriority,
  type LeadStatus,
  type LeadTemperature,
  type LeadWorkflowStatus
} from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { revalidateDashboards, runAction } from "@/lib/server-action";

// Each action returns an ActionResult (see lib/action-result.ts); callers
// unwrap it with callAction() so validation messages survive production.

export async function createLeadAction(payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const lead = await LeadService.createLead(ctx, payload);
    revalidatePath("/leads");
    revalidateDashboards();
    return lead;
  });
}

export async function qualifyLeadAction(
  leadId: string,
  payload: { status: LeadStatus; interested: boolean; nextFollowUpAt?: string | null; notes?: string | null }
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const updated = await LeadService.qualifyLead(ctx, leadId, payload);
    revalidatePath("/leads");
    revalidatePath("/leads/[id]", "page");
    revalidateDashboards();
    return updated;
  });
}

export async function updateLeadAction(leadId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const updated = await LeadService.updateLead(ctx, leadId, payload);
    revalidatePath("/leads");
    revalidatePath("/leads/[id]", "page");
    revalidateDashboards();
    return updated;
  });
}

export async function assignLeadsAction(payload: { leadIds: string[]; toHandlerId: string; reason: string }) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const updated = await LeadService.assignLeads(ctx, payload);
    revalidatePath("/leads");
    revalidatePath("/leads/[id]", "page");
    revalidatePath("/notifications");
    revalidateDashboards();
    return updated;
  });
}

export async function archiveLeadAction(leadId: string, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const archived = await LeadService.archiveLead(ctx, leadId, reason);
    revalidatePath("/leads");
    revalidatePath("/leads/[id]", "page");
    revalidateDashboards();
    return archived;
  });
}

export async function bulkArchiveLeadsAction(leadIds: string[], reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const archived = await LeadService.bulkArchiveLeads(ctx, leadIds, reason);
    revalidatePath("/leads");
    revalidateDashboards();
    return archived;
  });
}

export async function restoreLeadAction(leadId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const restored = await LeadService.restoreLead(ctx, leadId);
    revalidatePath("/leads");
    revalidatePath("/leads/[id]", "page");
    revalidateDashboards();
    return restored;
  });
}

export async function createTagAction(payload: {
  name: string;
  color?: string;
  category?: "general" | "service" | "source" | "custom";
  description?: string | null;
}) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const tag = await TagService.createTag(ctx, payload);
    revalidatePath("/leads");
    revalidatePath("/clients");
    revalidatePath("/settings");
    return tag;
  });
}

export async function updateTagAction(tagId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const tag = await TagService.updateTag(ctx, tagId, payload);
    revalidatePath("/leads");
    revalidatePath("/clients");
    revalidatePath("/settings");
    return tag;
  });
}

export async function archiveTagAction(tagId: string, reason?: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const tag = await TagService.archiveTag(ctx, tagId, reason);
    revalidatePath("/leads");
    revalidatePath("/clients");
    revalidatePath("/settings");
    return tag;
  });
}

export async function restoreTagAction(tagId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const tag = await TagService.restoreTag(ctx, tagId);
    revalidatePath("/leads");
    revalidatePath("/clients");
    revalidatePath("/settings");
    return tag;
  });
}

export async function bulkUpdateLeadTagsAction(payload: {
  entityIds: string[];
  tagIds: string[];
  mode: "add" | "remove";
}) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await TagService.bulkUpdateLeadTags(ctx, payload);
    revalidatePath("/leads");
    return res;
  });
}

export async function bulkUpdateClientTagsAction(payload: {
  entityIds: string[];
  tagIds: string[];
  mode: "add" | "remove";
}) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await TagService.bulkUpdateClientTags(ctx, payload);
    revalidatePath("/clients");
    return res;
  });
}

export async function updateLeadTemperatureAction(leadId: string, temperature: LeadTemperature) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const updated = await LeadService.updateLeadTemperature(ctx, leadId, temperature);
    revalidatePath("/leads");
    revalidatePath("/leads/[id]", "page");
    revalidateDashboards();
    return updated;
  });
}

export async function updateLeadWorkflowStatusAction(leadId: string, workflowStatus: LeadWorkflowStatus) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const updated = await LeadService.updateLeadWorkflowStatus(ctx, leadId, workflowStatus);
    revalidatePath("/leads");
    revalidatePath("/leads/[id]", "page");
    revalidateDashboards();
    return updated;
  });
}

export async function updateLeadPriorityAction(leadId: string, priority: LeadPriority) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const updated = await LeadService.updateLeadPriority(ctx, leadId, priority);
    revalidatePath("/leads");
    revalidatePath("/leads/[id]", "page");
    return updated;
  });
}

export async function setLeadTagsAction(leadId: string, tagIds: string[]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const tags = await TagService.setLeadTags(ctx, leadId, tagIds);
    revalidatePath("/leads");
    revalidatePath("/leads/[id]", "page");
    return tags;
  });
}

export async function setClientTagsAction(clientId: string, tagIds: string[]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const tags = await TagService.setClientTags(ctx, clientId, tagIds);
    revalidatePath("/clients");
    revalidatePath("/clients/[id]", "page");
    return tags;
  });
}

export async function updateClientAction(clientId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const updated = await ClientService.updateClient(ctx, clientId, payload);
    revalidatePath("/clients");
    revalidatePath("/clients/[id]", "page");
    revalidateDashboards();
    return updated;
  });
}

export async function archiveClientAction(clientId: string, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const archived = await ClientService.archiveClient(ctx, clientId, reason);
    revalidatePath("/clients");
    revalidatePath("/clients/[id]", "page");
    revalidateDashboards();
    return archived;
  });
}

export async function restoreClientAction(clientId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const restored = await ClientService.restoreClient(ctx, clientId);
    revalidatePath("/clients");
    revalidatePath("/clients/[id]", "page");
    revalidateDashboards();
    return restored;
  });
}

export async function addClientContactAction(clientId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const contact = await ClientService.addClientContact(ctx, clientId, payload);
    revalidatePath("/clients");
    revalidatePath("/clients/[id]", "page");
    return contact;
  });
}

export async function removeClientContactAction(clientId: string, contactId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await ClientService.removeClientContact(ctx, clientId, contactId);
    revalidatePath("/clients");
    revalidatePath("/clients/[id]", "page");
    return res;
  });
}

export async function correctActivityAction(
  activityId: string,
  payload: { callOutcome?: string; durationSeconds?: number | null; reason: string }
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const updated = await ActivityService.correctActivity(ctx, activityId, payload);
    revalidatePath("/activities");
    revalidatePath("/leads");
    revalidatePath("/leads/[id]", "page");
    revalidatePath("/clients/[id]", "page");
    revalidatePath("/performance");
    revalidateDashboards();
    return updated;
  });
}

export async function registerProspectAction(payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const client = await ClientService.registerProspect(ctx, payload);
    revalidatePath("/clients");
    revalidatePath("/clients/[id]", "page");
    revalidatePath("/leads");
    revalidatePath("/leads/[id]", "page");
    revalidateDashboards();
    return client;
  });
}

export async function initiateTransferAction(payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const transfer = await TransferService.initiateTransfer(ctx, payload);
    revalidatePath("/transfers");
    revalidatePath("/leads");
    revalidatePath("/leads/[id]", "page");
    revalidatePath("/clients");
    revalidatePath("/clients/[id]", "page");
    revalidatePath("/notifications");
    revalidateDashboards();
    return transfer;
  });
}

export async function logActivityAction(payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const activity = await ActivityService.logActivity(ctx, payload);
    revalidatePath("/activities");
    revalidatePath("/leads");
    revalidatePath("/leads/[id]", "page");
    revalidatePath("/clients/[id]", "page");
    revalidatePath("/performance");
    revalidatePath("/daily-updates");
    revalidatePath("/planner");
    revalidatePath("/workspace");
    revalidateDashboards();
    return activity;
  });
}

export async function scheduleMeetingAction(payload: {
  leadId: string;
  clientId?: string | null;
  title: string;
  scheduledAt: string;
  durationMinutes?: number;
  locationOrLink?: string | null;
}) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const meeting = await MeetingService.scheduleMeeting(ctx, payload);
    revalidatePath("/meetings");
    revalidatePath("/leads");
    revalidatePath("/leads/[id]", "page");
    revalidatePath("/clients/[id]", "page");
    revalidatePath("/planner");
    revalidatePath("/workspace");
    revalidateDashboards();
    return meeting;
  });
}

export async function updateMeetingStatusAction(
  meetingId: string,
  payload: {
    status: "rescheduled" | "completed" | "cancelled" | "no_show";
    scheduledAt?: string;
    outcomeNotes?: string;
    cancelledReason?: string;
  }
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const meeting = await MeetingService.updateMeetingStatus(ctx, meetingId, payload);
    revalidatePath("/meetings");
    revalidatePath("/leads/[id]", "page");
    revalidatePath("/clients/[id]", "page");
    revalidatePath("/performance");
    revalidatePath("/planner");
    revalidatePath("/workspace");
    revalidateDashboards();
    return meeting;
  });
}
