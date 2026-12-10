"use server";

import { revalidatePath } from "next/cache";
import {
  CompanySettingsService,
  EmployeeBankingService,
  FileService,
  HrLettersAndPoliciesService,
  HrLifecycleService,
  HrOnboardingService,
  HRService,
  IdCardService,
  LeavePolicyService,
  LeaveService,
  PayrollService,
  UserService,
  type AppRole,
  type HrDocumentType
} from "@esperance/ba";
import { runAction } from "@/lib/server-action";
import { requireServiceContext } from "@/lib/supabase/server";

function revalidateHrms() {
  for (const path of [
    "/hr",
    "/hr/dashboard",
    "/hr/onboarding",
    "/hr/documents",
    "/hr/leave",
    "/hr/payroll",
    "/hr/letters",
    "/hr/id-cards",
    "/hr/offboarding",
    "/employees",
    "/my-hr",
    "/my-id-card",
    "/my-attendance",
    "/notifications"
  ]) {
    revalidatePath(path);
  }
  revalidatePath("/employees/[id]", "page");
}

// ------------------------------------------------------------------ Recruitment & Onboarding
export async function convertCandidateToOnboardingAction(
  candidateId: string,
  payload: { targetRole?: AppRole; department?: string; designation?: string; joiningDate?: string }
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.convertCandidateToOnboarding(ctx, candidateId, payload);
    revalidateHrms();
    return res;
  });
}

export async function saveOnboardingFormAction(payload: Parameters<typeof HrOnboardingService.saveOnboardingForm>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.saveOnboardingForm(ctx, payload);
    // Narrow revalidation: a draft save only affects the onboarding page itself.
    revalidatePath("/hr/onboarding");
    return res;
  });
}

export async function approveOnboardingCompensationAction(onboardingId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.approveOnboardingCompensation(ctx, onboardingId);
    revalidatePath("/hr/onboarding");
    return res;
  });
}

export async function evaluateOnboardingCompletionAction(onboardingId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.evaluateCompletion(ctx, onboardingId);
    return { ready: res.ready, issues: res.issues };
  });
}

/** Complete Onboarding: server-enforced readiness, then Admin provisioning or hand-off to Admin. */
export async function completeOnboardingAction(onboardingId: string, payload: { provisionAccount: boolean }) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.completeOnboarding(ctx, onboardingId, payload);
    if (res.completed) revalidateHrms();
    return res;
  });
}

export async function addEmployeeEducationAction(payload: Parameters<typeof HrOnboardingService.addEducation>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.addEducation(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function addEmployeeExperienceAction(payload: Parameters<typeof HrOnboardingService.addExperience>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.addExperience(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function addEmployeeCertificationAction(payload: Parameters<typeof HrOnboardingService.addCertification>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.addCertification(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function toggleChecklistItemAction(itemId: string, isCompleted: boolean) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.toggleChecklistItem(ctx, itemId, isCompleted);
    revalidateHrms();
    return res;
  });
}

export async function createDepartmentAction(payload: { name: string; code: string; description?: string | null }) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.createDepartment(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function createDesignationAction(payload: {
  name: string;
  code: string;
  departmentId?: string | null;
  description?: string | null;
}) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.createDesignation(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function submitProfileUpdateRequestAction(payload: Parameters<typeof HrOnboardingService.submitProfileRequest>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.submitProfileRequest(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function reviewProfileUpdateRequestAction(requestId: string, decision: "approved" | "rejected", reviewNotes?: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.reviewProfileRequest(ctx, requestId, decision, reviewNotes);
    revalidateHrms();
    return res;
  });
}

// ------------------------------------------------------------------ HR Documents Register
export async function verifyAndRegisterHrDocumentAction(payload: {
  fileId: string;
  employeeId?: string | null;
  onboardingId?: string | null;
  documentType: HrDocumentType;
  categoryCode?: string | null;
  title: string;
  r2FileKey: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType?: string | null;
  issueDate?: string | null;
  expiryDate?: string | null;
  notes?: string | null;
  replaceDocumentId?: string | null;
}) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    await FileService.verifyUpload(ctx, payload.fileId);
    const res = payload.replaceDocumentId
      ? await HRService.replaceEmployeeDocumentVersion(ctx, payload.replaceDocumentId, {
          r2FileKey: payload.r2FileKey,
          fileName: payload.fileName,
          fileSizeBytes: payload.fileSizeBytes,
          mimeType: payload.mimeType ?? undefined,
          fileId: payload.fileId,
          expiryDate: payload.expiryDate ?? null,
          notes: payload.notes ?? null
        })
      : await HRService.registerEmployeeDocument(ctx, {
          employeeId: payload.employeeId ?? null,
          onboardingId: payload.onboardingId ?? null,
          documentType: payload.documentType,
          categoryCode: payload.categoryCode ?? null,
          title: payload.title,
          r2FileKey: payload.r2FileKey,
          fileName: payload.fileName,
          fileSizeBytes: payload.fileSizeBytes,
          mimeType: payload.mimeType ?? null,
          fileId: payload.fileId,
          issueDate: payload.issueDate ?? null,
          expiryDate: payload.expiryDate ?? null,
          notes: payload.notes ?? null
        });
    revalidateHrms();
    return res;
  });
}

export async function deleteHrDocumentAction(documentId: string, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HRService.deleteEmployeeDocument(ctx, documentId, reason);
    revalidateHrms();
    return res;
  });
}

export async function getOnboardingDetailsAction(onboardingId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    return HrOnboardingService.getOnboardingDetails(ctx, onboardingId);
  });
}

export async function deleteOnboardingDraftAction(onboardingId: string, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.deleteOnboardingDraft(ctx, onboardingId, reason);
    revalidateHrms();
    return res;
  });
}

export async function updateEmployeeEducationAction(
  educationId: string,
  payload: Parameters<typeof HrOnboardingService.updateEducation>[2]
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.updateEducation(ctx, educationId, payload);
    revalidateHrms();
    return res;
  });
}

export async function deleteEmployeeEducationAction(educationId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.deleteEducation(ctx, educationId);
    revalidateHrms();
    return res;
  });
}

export async function updateEmployeeExperienceAction(
  experienceId: string,
  payload: Parameters<typeof HrOnboardingService.updateExperience>[2]
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.updateExperience(ctx, experienceId, payload);
    revalidateHrms();
    return res;
  });
}

export async function deleteEmployeeExperienceAction(experienceId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrOnboardingService.deleteExperience(ctx, experienceId);
    revalidateHrms();
    return res;
  });
}

export async function upsertEmployeePersonalInfoAction(employeeId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HRService.upsertEmployeePrivate(ctx, employeeId, payload);
    revalidateHrms();
    return res;
  });
}

export async function removeEmployeeAvatarAction(employeeId: string, reason?: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await UserService.removeEmployeeAvatar(ctx, employeeId, reason);
    revalidateHrms();
    return res;
  });
}

export async function listEmployeeBankAccountsAction(input: {
  employeeId?: string | null;
  onboardingId?: string | null;
  includeInactive?: boolean;
  unmask?: boolean;
}) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    return EmployeeBankingService.listBankAccounts(ctx, input);
  });
}

export async function upsertEmployeeBankAccountAction(payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await EmployeeBankingService.upsertBankAccount(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function verifyEmployeeBankAccountAction(
  bankAccountId: string,
  payload: { status: "verified" | "rejected"; reason?: string }
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await EmployeeBankingService.verifyBankAccount(ctx, bankAccountId, payload);
    revalidateHrms();
    return res;
  });
}

export async function deactivateEmployeeBankAccountAction(bankAccountId: string, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await EmployeeBankingService.deactivateBankAccount(ctx, bankAccountId, reason);
    revalidateHrms();
    return res;
  });
}

export async function deleteEmployeeBankAccountAction(bankAccountId: string, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await EmployeeBankingService.deleteBankAccount(ctx, bankAccountId, reason);
    revalidateHrms();
    return res;
  });
}

export async function updateHrDocumentMetadataAction(
  documentId: string,
  payload: { title?: string; expiryDate?: string | null; notes?: string | null; replacementRequired?: boolean }
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HRService.updateEmployeeDocumentMetadata(ctx, documentId, payload);
    revalidateHrms();
    return res;
  });
}

// ------------------------------------------------------------------ Leave Policies, Ledger, Comp-Off & Holidays
export async function upsertLeaveTypeAction(payload: Parameters<typeof LeavePolicyService.upsertLeaveType>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await LeavePolicyService.upsertLeaveType(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function adjustLeaveBalanceAction(payload: Parameters<typeof LeavePolicyService.adjustBalance>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await LeavePolicyService.adjustBalance(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function requestCompOffAction(payload: Parameters<typeof LeavePolicyService.requestCompOff>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await LeavePolicyService.requestCompOff(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function reviewCompOffAction(id: string, decision: "approved" | "rejected", reviewNotes?: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await LeavePolicyService.reviewCompOff(ctx, id, decision, reviewNotes);
    revalidateHrms();
    return res;
  });
}

export async function createCompanyHolidayAction(payload: Parameters<typeof LeavePolicyService.createHoliday>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await LeavePolicyService.createHoliday(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function reviewLeaveRequestHrAction(
  leaveId: string,
  decision: "approve" | "reject" | "cancel",
  reviewNotes?: string
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await LeaveService.reviewLeaveRequest(ctx, leaveId, { decision, reviewNotes });
    revalidateHrms();
    return res;
  });
}

// ------------------------------------------------------------------ Payroll, Salary, Statutory, Reimbursements & Payslips
export async function createSalaryStructureAction(payload: Parameters<typeof PayrollService.createSalaryStructure>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await PayrollService.createSalaryStructure(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function assignEmployeeCompensationAction(payload: Parameters<typeof PayrollService.assignEmployeeCompensation>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await PayrollService.assignEmployeeCompensation(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function updateStatutoryRuleAction(ruleCode: string, payload: Parameters<typeof PayrollService.updateStatutoryRule>[2]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await PayrollService.updateStatutoryRule(ctx, ruleCode, payload);
    revalidateHrms();
    return res;
  });
}

export async function createPayrollPeriodAction(payload: Parameters<typeof PayrollService.createPayrollPeriod>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await PayrollService.createPayrollPeriod(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function calculatePayrollPeriodAction(periodId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await PayrollService.calculatePayrollPeriod(ctx, periodId);
    revalidateHrms();
    return res;
  });
}

export async function updatePayrollAdjustmentAction(
  itemId: string,
  payload: Parameters<typeof PayrollService.updatePayrollItemAdjustment>[2]
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await PayrollService.updatePayrollItemAdjustment(ctx, itemId, payload);
    revalidateHrms();
    return res;
  });
}

export async function transitionPayrollPeriodAction(
  periodId: string,
  action: Parameters<typeof PayrollService.transitionPayrollPeriod>[2]
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await PayrollService.transitionPayrollPeriod(ctx, periodId, action);
    revalidateHrms();
    return res;
  });
}

export async function submitReimbursementAction(payload: Parameters<typeof PayrollService.submitReimbursement>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await PayrollService.submitReimbursement(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function reviewReimbursementAction(claimId: string, decision: "approved" | "rejected", notes?: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await PayrollService.reviewReimbursement(ctx, claimId, decision, notes);
    revalidateHrms();
    return res;
  });
}

// ------------------------------------------------------------------ HR Letters & Policies
export async function createHrLetterTemplateAction(payload: Parameters<typeof HrLettersAndPoliciesService.createLetterTemplate>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLettersAndPoliciesService.createLetterTemplate(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function generateHrLetterDraftAction(payload: Parameters<typeof HrLettersAndPoliciesService.generateLetterDraft>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLettersAndPoliciesService.generateLetterDraft(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function transitionHrLetterAction(
  letterId: string,
  action: Parameters<typeof HrLettersAndPoliciesService.transitionLetter>[2],
  note?: string
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLettersAndPoliciesService.transitionLetter(ctx, letterId, action, note);
    revalidateHrms();
    return res;
  });
}

export async function createCompanyPolicyAction(payload: Parameters<typeof HrLettersAndPoliciesService.createPolicy>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLettersAndPoliciesService.createPolicy(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function acknowledgePolicyAction(policyId: string, note?: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLettersAndPoliciesService.acknowledgePolicy(ctx, policyId, note);
    revalidateHrms();
    return res;
  });
}

// ------------------------------------------------------------------ Assets, Probation, Appraisals & Offboarding
export async function createAssetAction(payload: Parameters<typeof HrLifecycleService.createAsset>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLifecycleService.createAsset(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function assignAssetAction(payload: Parameters<typeof HrLifecycleService.assignAsset>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLifecycleService.assignAsset(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function returnAssetAction(assignmentId: string, payload: Parameters<typeof HrLifecycleService.returnAsset>[2]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLifecycleService.returnAsset(ctx, assignmentId, payload);
    revalidateHrms();
    return res;
  });
}

export async function submitResignationAction(payload: Parameters<typeof HrLifecycleService.submitResignation>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLifecycleService.submitResignation(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function transitionResignationAction(
  resignationId: string,
  payload: Parameters<typeof HrLifecycleService.transitionResignation>[2]
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLifecycleService.transitionResignation(ctx, resignationId, payload);
    revalidateHrms();
    return res;
  });
}

export async function toggleExitChecklistItemAction(itemId: string, isCleared: boolean, notes?: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLifecycleService.toggleExitChecklistItem(ctx, itemId, isCleared, notes);
    revalidateHrms();
    return res;
  });
}

export async function generateFinalSettlementAction(
  resignationId: string,
  payload: Parameters<typeof HrLifecycleService.generateFinalSettlement>[2]
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLifecycleService.generateFinalSettlement(ctx, resignationId, payload);
    revalidateHrms();
    return res;
  });
}

export async function submitProbationReviewAction(payload: Parameters<typeof HrLifecycleService.submitProbationReview>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLifecycleService.submitProbationReview(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function createAppraisalAction(payload: Parameters<typeof HrLifecycleService.createAppraisal>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLifecycleService.createAppraisal(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function assignTrainingAction(payload: Parameters<typeof HrLifecycleService.assignTraining>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLifecycleService.assignTraining(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function completeTrainingAction(trainingId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLifecycleService.completeTraining(ctx, trainingId);
    revalidateHrms();
    return res;
  });
}

// ------------------------------------------------------------------ Digital ID Cards, Templates & Company Document Settings
export async function updateCompanyDocumentSettingsAction(
  payload: Parameters<typeof CompanySettingsService.updateSettings>[1]
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await CompanySettingsService.updateSettings(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function createIdCardTemplateAction(payload: Parameters<typeof IdCardService.createTemplate>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await IdCardService.createTemplate(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function updateIdCardTemplateAction(
  templateId: string,
  payload: Parameters<typeof IdCardService.updateTemplate>[2]
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await IdCardService.updateTemplate(ctx, templateId, payload);
    revalidateHrms();
    return res;
  });
}

export async function generateIdCardAction(payload: Parameters<typeof IdCardService.generateOrReissueCard>[1]) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await IdCardService.generateOrReissueCard(ctx, payload);
    revalidateHrms();
    return res;
  });
}

export async function revokeIdCardAction(cardId: string, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await IdCardService.revokeCard(ctx, cardId, reason);
    revalidateHrms();
    return res;
  });
}

export async function requestIdCardReplacementAction(cardId: string, reason: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await IdCardService.requestReplacement(ctx, cardId, reason);
    revalidateHrms();
    return res;
  });
}

export async function updateEmployeeCardProfileAction(
  employeeId: string,
  payload: Parameters<typeof IdCardService.updateEmployeePhotoAndCardMeta>[2]
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await IdCardService.updateEmployeePhotoAndCardMeta(ctx, employeeId, payload);
    revalidateHrms();
    return res;
  });
}

export async function renderIdCardLivePreviewAction(
  payload: Parameters<typeof IdCardService.renderLivePreview>[1]
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    return IdCardService.renderLivePreview(ctx, payload);
  });
}

export async function updateLetterTemplateAction(
  templateId: string,
  payload: Parameters<typeof HrLettersAndPoliciesService.updateLetterTemplate>[2]
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLettersAndPoliciesService.updateLetterTemplate(ctx, templateId, payload);
    revalidateHrms();
    return res;
  });
}

export async function duplicateLetterTemplateAction(templateId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await HrLettersAndPoliciesService.duplicateLetterTemplate(ctx, templateId);
    revalidateHrms();
    return res;
  });
}

export async function listEmployeeLettersAndCardsAction(employeeId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const [letters, cards] = await Promise.all([
      HrLettersAndPoliciesService.listLetters(ctx, employeeId),
      IdCardService.listCards(ctx, employeeId)
    ]);
    return { letters, cards };
  });
}
