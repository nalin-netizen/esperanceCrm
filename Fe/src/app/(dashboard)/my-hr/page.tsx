import type { Metadata } from "next";
import {
  HrLettersAndPoliciesService,
  HrLifecycleService,
  HrOnboardingService,
  HRService,
  LeavePolicyService,
  PayrollService,
  UserService
} from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { MyHrView } from "@/features/hr/my-hr-view";

export const metadata: Metadata = { title: "My HR & Self-Service" };
export const dynamic = "force-dynamic";

export default async function MyHrPage() {
  const ctx = await requireServiceContext({ requiredAction: "payslip:read" });
  const uid = ctx.actor.userId;

  const [
    profile,
    documents,
    leaveBalances,
    leaveTransactions,
    payslips,
    letters,
    policies,
    assets,
    reimbursements,
    lifecycle,
    profileRequests,
    documentCategories
  ] = await Promise.all([
    UserService.getEmployeeProfile(ctx, uid),
    HRService.listEmployeeDocuments(ctx, uid),
    LeavePolicyService.ensureAndGetBalances(ctx, uid),
    LeavePolicyService.listLeaveTransactions(ctx, uid),
    PayrollService.listPayslips(ctx, uid),
    HrLettersAndPoliciesService.listLetters(ctx, uid),
    HrLettersAndPoliciesService.listPoliciesWithAcknowledgements(ctx),
    HrLifecycleService.listMyAssets(ctx, uid),
    PayrollService.listReimbursements(ctx, true),
    HrLifecycleService.listProbationAndAppraisals(ctx, uid),
    HrOnboardingService.listProfileRequests(ctx, true),
    HRService.listDocumentCategories(ctx)
  ]);

  return (
    <MyHrView
      profile={profile as Record<string, unknown>}
      documents={documents as Array<Record<string, unknown>>}
      leaveBalances={leaveBalances as Array<Record<string, unknown>>}
      leaveTransactions={leaveTransactions as Array<Record<string, unknown>>}
      payslips={payslips as Array<Record<string, unknown>>}
      letters={letters as Array<Record<string, unknown>>}
      policies={policies as Array<Record<string, unknown>>}
      assets={assets as Array<Record<string, unknown>>}
      reimbursements={reimbursements as Array<Record<string, unknown>>}
      trainings={lifecycle.trainings as Array<Record<string, unknown>>}
      profileRequests={profileRequests as Array<Record<string, unknown>>}
      documentCategories={documentCategories as Array<{ code: string; name: string }>}
    />
  );
}
