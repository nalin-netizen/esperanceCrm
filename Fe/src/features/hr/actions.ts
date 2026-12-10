"use server";

import { revalidatePath } from "next/cache";
import {
  HRService,
  KPIService,
  NotificationService,
  PermissionService,
  SettingsService,
  TeamService,
  UserService,
  type AccessScope,
  type AppRole,
  type CandidateStage,
  type EmployeeAccountStatus,
  type EmploymentStatus,
  type PermissionOverrideMode
} from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { revalidateDashboards, runAction } from "@/lib/server-action";

// Each action returns an ActionResult (see lib/action-result.ts); callers
// unwrap it with callAction() so validation messages survive production.

export async function createJobOpeningAction(payload: {
  title: string;
  department?: string;
  location?: string;
  openingsCount?: number;
}) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HRService.createJobOpening(ctx, payload);
    revalidatePath("/hr");
    revalidateDashboards();
    return res;
  });
}

export async function createCandidateAction(payload: {
  jobOpeningId: string;
  fullName: string;
  email: string;
  phone?: string;
  source?: string;
  resumeFileKey?: string;
  resumeFileId?: string | null;
}) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HRService.createCandidate(ctx, payload);
    revalidatePath("/hr");
    revalidateDashboards();
    return res;
  });
}

export async function updateCandidateStageAction(candidateId: string, stage: CandidateStage) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HRService.updateCandidateStage(ctx, candidateId, stage);
    revalidatePath("/hr");
    revalidateDashboards();
    return res;
  });
}

export async function scheduleInterviewAction(payload: {
  candidateId: string;
  roundName: string;
  scheduledAt: string;
}) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HRService.scheduleInterview(ctx, payload);
    revalidatePath("/hr");
    revalidateDashboards();
    return res;
  });
}

export async function adminCreateEmployeeAction(payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await UserService.createEmployee(ctx, payload);
    revalidatePath("/employees");
    revalidatePath("/teams");
    revalidateDashboards();
    return res;
  });
}

export async function adminEditEmployeeAction(userId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await UserService.editEmployeeDetails(ctx, userId, payload);
    revalidatePath("/employees");
    revalidatePath("/employees/[id]", "page");
    revalidateDashboards();
    return res;
  });
}

export async function adminResetPasswordAction(userId: string, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await UserService.resetEmployeePassword(ctx, userId, reason);
    revalidatePath("/employees/[id]", "page");
    return res;
  });
}

export async function adminRevokeSessionsAction(userId: string, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await UserService.revokeEmployeeSessions(ctx, userId, reason);
    revalidatePath("/employees/[id]", "page");
    return res;
  });
}

export async function setEmploymentStatusAction(userId: string, status: EmploymentStatus, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await UserService.setEmploymentStatus(ctx, userId, status, reason);
    revalidatePath("/employees");
    revalidatePath("/employees/[id]", "page");
    revalidateDashboards();
    return res;
  });
}

export async function adminChangeEmailAction(userId: string, payload: { email: string; reason: string }) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await UserService.changeEmployeeEmail(ctx, userId, payload);
    revalidatePath("/employees");
    revalidatePath("/employees/[id]", "page");
    revalidateDashboards();
    return res;
  });
}

export async function setAccountStatusAction(userId: string, accountStatus: EmployeeAccountStatus, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await UserService.setAccountStatus(ctx, userId, accountStatus, reason);
    revalidatePath("/employees");
    revalidatePath("/employees/[id]", "page");
    revalidateDashboards();
    return res;
  });
}

export async function archiveEmployeeAction(userId: string, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await UserService.archiveEmployee(ctx, userId, { reason });
    revalidatePath("/employees");
    revalidatePath("/employees/[id]", "page");
    revalidatePath("/teams");
    revalidateDashboards();
    return res;
  });
}

export async function restoreEmployeeAction(userId: string, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await UserService.restoreEmployee(ctx, userId, { reason });
    revalidatePath("/employees");
    revalidatePath("/employees/[id]", "page");
    revalidatePath("/teams");
    revalidateDashboards();
    return res;
  });
}

export async function inspectEmployeeDeleteEligibilityAction(userId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    return UserService.inspectEmployeeDeletionEligibility(ctx, userId);
  });
}

export async function deleteEmployeeAction(
  userId: string,
  payload: { reason: string; confirmEmployeeCode: string }
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await UserService.deleteEmployee(ctx, userId, payload);
    revalidatePath("/employees");
    revalidatePath("/teams");
    revalidateDashboards();
    return res;
  });
}

export async function updateRoleAction(
  userId: string,
  payload: { role?: AppRole; teamId?: string | null; reportingManagerId?: string | null; reason: string }
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await UserService.updateRoleAndTeam(ctx, userId, payload);
    revalidatePath("/employees");
    revalidatePath("/employees/[id]", "page");
    revalidatePath("/teams");
    revalidateDashboards();
    return res;
  });
}

export async function createTeamAction(payload: { name: string; code: string; description?: string }) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await TeamService.createTeam(ctx, payload);
    revalidatePath("/teams");
    revalidatePath("/employees");
    return res;
  });
}

export async function markAllNotificationsReadAction() {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    await NotificationService.markAllRead(ctx);
    revalidatePath("/notifications");
    revalidateDashboards();
  });
}

export async function updateSettingAction(key: string, value: Record<string, unknown>, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await SettingsService.updateSetting(ctx, key, value, reason);
    revalidatePath("/settings");
    return res;
  });
}

export async function updateJobOpeningAction(jobOpeningId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HRService.updateJobOpening(ctx, jobOpeningId, payload);
    revalidatePath("/hr");
    revalidateDashboards();
    return res;
  });
}

export async function updateCandidateAction(candidateId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HRService.updateCandidate(ctx, candidateId, payload);
    revalidatePath("/hr");
    revalidateDashboards();
    return res;
  });
}

export async function archiveCandidateAction(candidateId: string, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HRService.archiveCandidate(ctx, candidateId, reason);
    revalidatePath("/hr");
    revalidateDashboards();
    return res;
  });
}

export async function restoreCandidateAction(candidateId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HRService.restoreCandidate(ctx, candidateId);
    revalidatePath("/hr");
    revalidateDashboards();
    return res;
  });
}

export async function updateInterviewAction(interviewId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HRService.updateInterview(ctx, interviewId, payload);
    revalidatePath("/hr");
    revalidateDashboards();
    return res;
  });
}

export async function verifyEmployeeDocumentAction(
  documentId: string,
  employeeId: string,
  payload: { status: "verified" | "rejected"; reason?: string }
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HRService.verifyEmployeeDocument(ctx, documentId, payload);
    revalidatePath("/employees/[id]", "page");
    revalidatePath("/hr");
    revalidatePath("/notifications");
    revalidateDashboards();
    return res;
  });
}

export async function archiveEmployeeDocumentAction(documentId: string, employeeId: string, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HRService.archiveEmployeeDocument(ctx, documentId, reason);
    revalidatePath("/employees/[id]", "page");
    revalidateDashboards();
    return res;
  });
}

export async function updateTeamAction(teamId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await TeamService.updateTeam(ctx, teamId, payload);
    revalidatePath("/teams");
    revalidatePath("/employees");
    return res;
  });
}

export async function markNotificationReadAction(notificationId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await NotificationService.markRead(ctx, notificationId);
    revalidatePath("/notifications");
    revalidateDashboards();
    return res;
  });
}

export async function markNotificationUnreadAction(notificationId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await NotificationService.markUnread(ctx, notificationId);
    revalidatePath("/notifications");
    revalidateDashboards();
    return res;
  });
}

export async function upsertServiceAction(payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await SettingsService.upsertService(ctx, payload);
    revalidatePath("/settings");
    revalidatePath("/onboarding");
    return res;
  });
}

export async function upsertTermsTemplateAction(payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await SettingsService.upsertTermsTemplate(ctx, payload);
    revalidatePath("/settings");
    revalidatePath("/onboarding");
    return res;
  });
}

export async function updateKpiThresholdsAction(payload: Record<string, unknown>, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await KPIService.updateKpiThresholds(ctx, payload, reason);
    revalidatePath("/settings");
    revalidatePath("/performance");
    revalidateDashboards();
    return res;
  });
}

export async function updateRolePermissionAction(payload: {
  role: AppRole;
  action: string;
  scope: AccessScope;
  reason: string;
}) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await PermissionService.updateRolePermission(ctx, payload);
    revalidatePath("/settings");
    revalidatePath("/", "layout");
    revalidateDashboards();
    return res;
  });
}

export async function upsertEmployeePermissionOverrideAction(
  userId: string,
  payload: {
    action: string;
    mode: PermissionOverrideMode;
    scope?: AccessScope | null;
    isTemporary?: boolean;
    effectiveFrom?: string;
    expiresAt?: string | null;
    reason: string;
  }
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await PermissionService.upsertEmployeeOverride(ctx, userId, payload);
    revalidatePath("/employees");
    revalidatePath("/employees/[id]", "page");
    revalidatePath("/", "layout");
    revalidateDashboards();
    return res;
  });
}
