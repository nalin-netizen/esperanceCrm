import { cache, Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import {
  AttendanceService,
  canPerform,
  EmployeeBankingService,
  formatDate,
  formatInrFromPaise,
  getPermissionScope,
  HrLettersAndPoliciesService,
  HrLifecycleService,
  HrOnboardingService,
  HRService,
  IdCardService,
  LeavePolicyService,
  LeaveService,
  PayrollService,
  PermissionService,
  PresenceService,
  RecordRefService,
  ROLE_LABELS,
  routes,
  TeamService,
  UserService,
  type AppRole,
  type ServiceContext
} from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { StatusBadge } from "@/components/shared/kpi-card";
import {
  AttendanceStatusBadge,
  AvailabilityBadge,
  EmployeeAvatar,
  WorkLocationBadge
} from "@/components/shared/attendance-presence";
import { formatIstTimeLabel, formatMinutesLabel } from "@/lib/utils";
import { FormSkeleton, ListCardSkeleton } from "@/components/skeletons";
import { ButtonLink } from "@/components/ui/button-link";
import { RecordCrumb } from "@/components/layout/record-crumb";
import { EmployeeProfileTabs } from "@/features/hr/employee-profile-tabs";
import {
  EmployeeEditPanel,
  EmployeeEducationExperiencePanel,
  EmployeePersonalInfoPanel
} from "@/features/hr/employee-profile-panels";
import { EmployeeDocumentsVault } from "@/features/hr/employee-documents-vault";
import { EmployeeBankAccountsPanel } from "@/features/hr/employee-bank-accounts-panel";
import { EmployeePhotoUploader } from "@/features/hr/employee-photo-uploader";
import { EmployeeHeaderActions } from "@/features/hr/employee-header-actions";
import { EmployeePermissionOverridesPanel } from "@/features/hr/employee-permission-overrides-panel";
import { RecordUnavailable, toRecordLoadFailure, type RecordLoad } from "@/lib/record-page";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Loads the profile once per request; shared by generateMetadata and the page.
 * Accepts the employee code ("esp-e-0005") or a legacy UUID link.
 */
const loadEmployee = cache(async (param: string): Promise<RecordLoad<Record<string, unknown>>> => {
  const ctx = await requirePageAccess("/employees/[id]");
  try {
    const ref = await RecordRefService.resolve(ctx, "employee", param);
    if (ref.status === "not_found") return { status: "unavailable" };
    const employee = await UserService.getEmployeeProfile(ctx, ref.id);
    return { status: "ok", data: employee, viaLegacyId: ref.viaLegacyId };
  } catch (err) {
    return toRecordLoadFailure(err);
  }
});

async function EmployeeDocumentsSection({
  ctx,
  employeeId,
  canManageDocs,
  canVerifyDocs,
  canDeleteDocs
}: {
  ctx: ServiceContext;
  employeeId: string;
  canManageDocs: boolean;
  canVerifyDocs: boolean;
  canDeleteDocs: boolean;
}) {
  const [docs, categories] = await Promise.all([
    HRService.listEmployeeDocuments(ctx, employeeId),
    HRService.listDocumentCategories(ctx).catch(() => [])
  ]);
  return (
    <EmployeeDocumentsVault
      employeeId={employeeId}
      docs={docs}
      categories={categories}
      canUpload={canManageDocs}
      canVerify={canVerifyDocs}
      canDelete={canDeleteDocs}
    />
  );
}

async function EmployeeBankSection({
  ctx,
  employeeId,
  employeeName,
  canManageBank,
  canVerifyBank,
  canReadFullBank
}: {
  ctx: ServiceContext;
  employeeId: string;
  employeeName: string;
  canManageBank: boolean;
  canVerifyBank: boolean;
  canReadFullBank: boolean;
}) {
  const accounts = await EmployeeBankingService.listBankAccounts(ctx, {
    employeeId,
    includeInactive: true
  }).catch(() => []);
  return (
    <EmployeeBankAccountsPanel
      employeeId={employeeId}
      initialAccounts={accounts as unknown as Array<Record<string, unknown>>}
      canManage={canManageBank}
      canVerify={canVerifyBank}
      canReadFull={canReadFullBank}
      defaultHolderName={employeeName}
    />
  );
}

async function EmployeePrivateSection({
  ctx,
  employee,
  canEdit
}: {
  ctx: ServiceContext;
  employee: Record<string, unknown>;
  canEdit: boolean;
}) {
  const privateInfo = await HRService.getEmployeePrivate(ctx, String(employee.id)).catch(() => null);
  return <EmployeePersonalInfoPanel employee={employee} privateInfo={privateInfo} canEdit={canEdit} />;
}

async function EmployeeEduExpSection({
  ctx,
  employeeId,
  canManage
}: {
  ctx: ServiceContext;
  employeeId: string;
  canManage: boolean;
}) {
  const lifecycle = await HrOnboardingService.listEmployeeLifecycleDetails(ctx, employeeId).catch(() => ({
    education: [],
    experience: [],
    certifications: [],
    checklist: [],
    onboarding: null
  }));
  return (
    <EmployeeEducationExperiencePanel
      employeeId={employeeId}
      initialEducation={lifecycle.education as Array<Record<string, unknown>>}
      initialExperience={lifecycle.experience as Array<Record<string, unknown>>}
      canManage={canManage}
    />
  );
}

async function EmployeeEmploymentChecklistSection({
  ctx,
  employeeId
}: {
  ctx: ServiceContext;
  employeeId: string;
}) {
  const [lifecycle, assets] = await Promise.all([
    HrOnboardingService.listEmployeeLifecycleDetails(ctx, employeeId).catch(() => ({
      education: [],
      experience: [],
      certifications: [],
      checklist: [],
      onboarding: null
    })),
    HrLifecycleService.listMyAssets(ctx, employeeId).catch(() => [])
  ]);
  return (
    <div className="space-y-3 text-xs">
      <div className="rounded-lg border border-border p-4">
        <p className="mb-1 font-semibold text-foreground">Onboarding Checklist & Assigned Assets</p>
        <p className="text-muted-foreground">
          Checklist completed: {lifecycle.checklist.filter((c: Record<string, unknown>) => Boolean(c.is_completed)).length}/{lifecycle.checklist.length} · Assigned Assets: {assets.length}
        </p>
      </div>
    </div>
  );
}

async function EmployeeAttendanceSection({ ctx, employeeId, isSelf }: { ctx: ServiceContext; employeeId: string; isSelf: boolean }) {
  const [hist, sess] = await Promise.all([
    AttendanceService.listMyAttendanceHistory(ctx, { userId: employeeId, pageSize: 10 }),
    AttendanceService.listSessions(ctx, { userId: employeeId, pageSize: 5 })
  ]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-secondary-foreground">Recent 10 attendance records and 5 login sessions.</p>
        <ButtonLink href={isSelf ? routes.myAttendance : routes.adminAttendance} variant="outline" size="sm">
          Open Full Attendance
        </ButtonLink>
      </div>
      {hist.items.length === 0 ? (
        <p className="text-muted-foreground">No attendance records recorded yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Date</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 pr-3 font-medium">Location</th>
                <th className="py-2 pr-3 font-medium">Check-in</th>
                <th className="py-2 pr-3 font-medium">Check-out</th>
                <th className="py-2 font-medium">Net Hours</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {hist.items.map((r) => (
                <tr key={String(r.id)}>
                  <td className="py-2 pr-3 font-mono">{String(r.attendance_date)}</td>
                  <td className="py-2 pr-3"><AttendanceStatusBadge value={String(r.status)} /></td>
                  <td className="py-2 pr-3"><WorkLocationBadge value={String(r.work_location ?? "not_confirmed")} /></td>
                  <td className="py-2 pr-3 tabular-nums">{formatIstTimeLabel(r.first_check_in_at as string | null)}</td>
                  <td className="py-2 pr-3 tabular-nums">{formatIstTimeLabel(r.last_check_out_at as string | null)}</td>
                  <td className="py-2 tabular-nums font-medium">{formatMinutesLabel(Number(r.net_work_minutes ?? 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {sess.items.length > 0 ? (
        <div className="border-t border-border pt-3">
          <p className="mb-2 text-xs font-semibold text-foreground">Recent Sessions</p>
          <ul className="space-y-1 text-xs text-muted-foreground">
            {sess.items.map((s) => (
              <li key={String(s.id)} className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-foreground">Login {formatIstTimeLabel(s.login_at as string)}</span>
                <span>· Last active {formatIstTimeLabel(s.last_confirmed_activity_at as string)}</span>
                <span>· {s.logout_at ? `Logout ${formatIstTimeLabel(s.logout_at as string)}` : "No logout recorded"}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

async function EmployeeIdCardSection({
  ctx,
  employee,
  isSelf,
  canEditPhoto
}: {
  ctx: ServiceContext;
  employee: Record<string, unknown>;
  isSelf: boolean;
  canEditPhoto: boolean;
}) {
  const employeeId = String(employee.id);
  const cards = await IdCardService.listCards(ctx, employeeId).catch(() => []);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-secondary-foreground">Official CR80 digital ID cards & R2 employee photograph.</p>
        <ButtonLink href={isSelf ? "/my-id-card" : "/hr/id-cards"} variant="outline" size="sm">
          Open ID Card Console
        </ButtonLink>
      </div>
      {canEditPhoto ? (
        <EmployeePhotoUploader
          employeeId={employeeId}
          currentAvatarFileId={(employee.avatar_file_id as string | null) ?? null}
        />
      ) : null}
      {cards.length === 0 ? (
        <p className="text-muted-foreground">No CR80 ID card issued yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border text-xs">
          {cards.map((c: Record<string, unknown>) => (
            <li key={String(c.id)} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <div>
                <span className="font-mono font-semibold">{String(c.card_number || "CR80")}</span>
                <span className="ml-2 text-muted-foreground">Issued {formatDate(c.issued_at as string | null)}</span>
              </div>
              <StatusBadge value={String(c.status)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

async function EmployeeLettersSection({ ctx, employeeId, isSelf }: { ctx: ServiceContext; employeeId: string; isSelf: boolean }) {
  const letters = await HrLettersAndPoliciesService.listLetters(ctx, employeeId).catch(() => []);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-secondary-foreground">Official employment letters issued via HR & stored privately in Cloudflare R2.</p>
        <ButtonLink href={isSelf ? "/my-hr" : "/hr/letters"} variant="outline" size="sm">
          {isSelf ? "Open My HR" : "Open HR Letters"}
        </ButtonLink>
      </div>
      {letters.length === 0 ? (
        <p className="text-muted-foreground">No employment letters generated or issued yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border text-xs">
          {letters.map((l: Record<string, unknown>) => (
            <li key={String(l.id)} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <div>
                <p className="font-medium text-foreground">{String(l.title)}</p>
                <p className="text-muted-foreground">{String(l.letter_type)} · {formatDate(l.created_at as string | null)}</p>
              </div>
              <StatusBadge value={String(l.status)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

async function EmployeeLeaveSection({ ctx, employeeId, isSelf }: { ctx: ServiceContext; employeeId: string; isSelf: boolean }) {
  const [balances, requests] = await Promise.all([
    LeavePolicyService.ensureAndGetBalances(ctx, employeeId).catch(() => []),
    LeaveService.listLeaveRequests(ctx, { userId: employeeId }).catch(() => [])
  ]);
  const recentRequests = requests.slice(0, 10);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-secondary-foreground">Current year leave balances and recent leave requests.</p>
        <ButtonLink href={isSelf ? "/my-hr" : "/hr/leave"} variant="outline" size="sm">
          Open Leave Management
        </ButtonLink>
      </div>
      {balances.length > 0 ? (
        <div className="grid gap-2 sm:grid-cols-3">
          {balances.map((b: Record<string, unknown>) => {
            const lt = b.leave_type as { name?: string; code?: string } | null;
            return (
              <div key={String(b.id)} className="rounded-md border border-border p-3 text-xs">
                <p className="font-medium text-foreground">{lt?.name || String(b.leave_type_id)}</p>
                <p className="mt-1 tabular-nums text-muted-foreground">
                  Available: <strong className="text-foreground">{String(b.available_days ?? 0)}</strong> · Used: {String(b.used_days ?? 0)}
                </p>
              </div>
            );
          })}
        </div>
      ) : null}
      {recentRequests.length === 0 ? (
        <p className="text-muted-foreground">No leave requests recorded.</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border text-xs">
          {recentRequests.map((r: Record<string, unknown>) => (
            <li key={String(r.id)} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span>{String(r.leave_type)} · {formatDate(r.start_date as string)} to {formatDate(r.end_date as string)} ({String(r.total_days ?? 1)}d)</span>
              <StatusBadge value={String(r.status)} domain="leave" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

async function EmployeePayrollSection({
  ctx,
  employeeId,
  isSelf,
  canReadSalary,
  canReadPayslips
}: {
  ctx: ServiceContext;
  employeeId: string;
  isSelf: boolean;
  canReadSalary: boolean;
  canReadPayslips: boolean;
}) {
  const [compensations, payslips] = await Promise.all([
    canReadSalary || isSelf ? PayrollService.listEmployeeCompensations(ctx, employeeId).catch(() => []) : Promise.resolve([]),
    canReadPayslips ? PayrollService.listPayslips(ctx, employeeId).catch(() => []) : Promise.resolve([])
  ]);
  const activeComp = compensations.find((c: Record<string, unknown>) => Boolean(c.is_active)) ?? compensations[0] ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-secondary-foreground">Approved salary compensation and published payslips.</p>
        <ButtonLink href={isSelf ? "/my-hr" : "/hr/payroll"} variant="outline" size="sm">
          {isSelf ? "Open My Payslips" : "Open Payroll"}
        </ButtonLink>
      </div>
      {activeComp ? (
        <div className="rounded-md border border-border p-3 text-xs">
          <p className="font-semibold text-foreground">
            Active Annual CTC: {formatInrFromPaise(Number((activeComp as Record<string, unknown>).annual_ctc_paise ?? 0))}
          </p>
          <p className="mt-1 text-muted-foreground">
            Monthly Gross: {formatInrFromPaise(Number((activeComp as Record<string, unknown>).monthly_gross_paise ?? 0))} · Effective {formatDate((activeComp as Record<string, unknown>).effective_from as string | null)}
          </p>
        </div>
      ) : (
        <p className="text-muted-foreground">No active compensation structure assigned yet.</p>
      )}
      {payslips.length === 0 ? (
        <p className="text-muted-foreground">No payslips issued yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border text-xs">
          {payslips.map((p: Record<string, unknown>) => (
            <li key={String(p.id)} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <span>Period {String(p.period_code)} · Net Pay {formatInrFromPaise(Number(p.net_pay_paise ?? 0))}</span>
              <StatusBadge value={String(p.status)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

async function EmployeeEditSection({
  ctx,
  employee,
  mode
}: {
  ctx: ServiceContext;
  employee: Record<string, unknown>;
  mode: "employment" | "access";
}) {
  const employeeId = String(employee.id);
  const [teams, managers, departments, designations, workLocations, workSchedules, accountActivity, permissionSummary] = await Promise.all([
    TeamService.listTeams(ctx),
    UserService.listActiveManagers(ctx),
    HrOnboardingService.listDepartments(ctx).catch(() => []),
    HrOnboardingService.listDesignations(ctx).catch(() => []),
    HrOnboardingService.listWorkLocations(ctx).catch(() => []),
    HrOnboardingService.listWorkSchedules(ctx).catch(() => []),
    mode === "access" ? UserService.getEmployeeAccountActivity(ctx, employeeId) : Promise.resolve([]),
    mode === "access" ? PermissionService.listEmployeeOverrides(ctx, employeeId) : Promise.resolve(null)
  ]);
  return (
    <div className="space-y-6">
      <EmployeeEditPanel
        employee={employee}
        teams={teams}
        managers={managers}
        departments={departments as Array<{ id: string; name: string }>}
        designations={designations as Array<{ id: string; name: string }>}
        workLocations={workLocations as Array<{ id: string; name: string }>}
        workSchedules={workSchedules as Array<{ id: string; name: string }>}
        accountActivity={accountActivity}
        section={mode}
      />
      {mode === "access" && permissionSummary ? (
        <EmployeePermissionOverridesPanel
          employeeId={employeeId}
          employeeName={String(employee.full_name)}
          role={employee.role as AppRole}
          roleScopes={permissionSummary.roleScopes}
          initialOverrides={permissionSummary.overrides}
          permissionRevision={permissionSummary.profile.permissionRevision}
        />
      ) : null}
    </div>
  );
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const result = await loadEmployee(id);
  return { title: result.status === "ok" ? `${String(result.data.full_name)} | Employees` : "Employee Profile" };
}

export default async function EmployeeProfilePage({ params }: Params) {
  const { id } = await params;
  const result = await loadEmployee(id);
  if (result.status !== "ok") {
    return <RecordUnavailable status={result.status} backHref={routes.employees} backLabel="Back to Employees" />;
  }
  const employee = result.data;
  const employeeId = String(employee.id);
  const canonical = routes.employee({ id: employeeId, code: employee.employee_code as string | null });
  // Old UUID links and differently-cased codes land on the one canonical URL.
  if (canonical !== `/employees/${id}`) redirect(canonical);

  const ctx = await requirePageAccess("/employees/[id]");
  // Org-wide HR record access (Admin/HR templates, or a custom role granted org scope).
  const hasOrgHrAccess = getPermissionScope(ctx.actor, "hr_document:read") === "all";
  const isAdmin = hasOrgHrAccess;
  const isHr = hasOrgHrAccess;
  const isSelf = ctx.actor.userId === employeeId;
  const canVerifyDocs = isAdmin || isHr;
  const canManageDocs = isAdmin || isHr || isSelf;
  const canDeleteDocs = isAdmin || isHr;
  const canReadPrivate = canPerform(ctx.actor, "employee:read_private");
  const canReadDocs = canPerform(ctx.actor, "hr_document:read") && (isAdmin || isHr || isSelf);
  const canReadBank = EmployeeBankingService.canActorReadEmployeeBank(ctx, employeeId);
  const canManageBank = canPerform(ctx.actor, "bank:manage") && (isAdmin || isHr);
  const canVerifyBank = canPerform(ctx.actor, "bank:verify") && (isAdmin || isHr);
  const canReadFullBank = canPerform(ctx.actor, "bank:read_full") && (isAdmin || isHr);
  const canReadAttendance = isSelf || canPerform(ctx.actor, "attendance:read_team");
  const canReadIdCard = isSelf || isAdmin || isHr;
  const canReadLetters = isSelf || (canPerform(ctx.actor, "hr_letter:read") && (isAdmin || isHr));
  const canReadLeave = isSelf || canPerform(ctx.actor, "attendance:read_team") || canPerform(ctx.actor, "leave_policy:manage");
  const canReadSalary = isSelf || canPerform(ctx.actor, "salary:read");
  const canReadPayslips = isSelf || (canPerform(ctx.actor, "payslip:read") && (isAdmin || isHr));
  const canReadPayroll = canReadSalary || canReadPayslips;
  // Performance is confidential: self, org-wide roles, or the employee's own manager (service re-checks).
  const kpiScope = getPermissionScope(ctx.actor, "kpi:read");
  const canViewPerformance =
    employee.role !== "admin" &&
    (isSelf || kpiScope === "all" || (kpiScope === "team" && String(employee.reporting_manager_id ?? "") === ctx.actor.userId));

  // Initial render only awaits Overview reporting names + status; secondary tabs stream inside Suspense.
  const [reporting, statusMap] = await Promise.all([
    UserService.getReportingNames(ctx, employee),
    PresenceService.getStatusMapForUsers(ctx, [employeeId]).catch(() => ({} as Record<string, { presenceStatus: string; workLocation: string; availabilityStatus: string }>))
  ]);
  const liveStatus = statusMap[employeeId] ?? null;

  const fullName = String(employee.full_name);
  const subtitle = [employee.designation, employee.department].filter(Boolean).map(String).join(" · ");

  return (
    <div className="space-y-6">
      <RecordCrumb title={fullName} />
      <ButtonLink href={routes.employees} variant="ghost" size="sm" className="-ml-2">
        <ArrowLeft className="h-4 w-4" /> Back to Employees
      </ButtonLink>

      {employee.archived_at ? (
        <div className="rounded-[8px] border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-foreground">
          <strong>Archived Employee Record</strong> · Archived {formatDate(String(employee.archived_at))}
          {employee.archive_reason ? ` · Reason: ${String(employee.archive_reason)}` : ""}. Authentication login is disabled while historical records are preserved.
        </div>
      ) : null}

      <header className="flex flex-col gap-4 rounded-[10px] border border-border bg-card p-5 sm:flex-row sm:items-center">
        <EmployeeAvatar
          name={fullName}
          avatarFileId={(employee.avatar_file_id as string | null) ?? null}
          presence={liveStatus?.presenceStatus ?? "offline"}
          size="lg"
        />
        <div className="min-w-0 flex-1">
          <h1 className="text-[22px] font-semibold leading-tight text-foreground">{fullName}</h1>
          <p className="mt-1 text-sm text-secondary-foreground">
            {subtitle || ROLE_LABELS[employee.role as AppRole]}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>
              Employee ID <span className="font-mono font-semibold text-foreground">{String(employee.employee_code)}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span>{ROLE_LABELS[employee.role as AppRole]}</span>
            <StatusBadge value={String(employee.employment_status)} domain="employee" />
            <StatusBadge value={String(employee.account_status || "active")} domain="account_status" />
            {liveStatus ? (
              <>
                <WorkLocationBadge value={liveStatus.workLocation} />
                <AvailabilityBadge value={liveStatus.availabilityStatus} />
              </>
            ) : null}
          </div>
        </div>
        <EmployeeHeaderActions
          employee={{
            id: employeeId,
            employee_code: String(employee.employee_code),
            full_name: fullName,
            employment_status: String(employee.employment_status ?? ""),
            account_status: String(employee.account_status ?? ""),
            archived_at: (employee.archived_at as string | null) ?? null
          }}
          canonicalHref={canonical}
          canEdit={isAdmin || isHr}
          canManageGovernance={isAdmin}
          isSelf={isSelf}
          canViewIdCard={isSelf || isAdmin || isHr}
          canViewPerformance={canViewPerformance}
        />
      </header>

      <EmployeeProfileTabs
        employee={employee}
        canReadPrivate={canReadPrivate}
        canReadDocs={canReadDocs}
        canReadBank={canReadBank}
        canReadAttendance={canReadAttendance}
        canReadIdCard={canReadIdCard}
        canReadLetters={canReadLetters}
        canReadLeave={canReadLeave}
        canReadPayroll={canReadPayroll}
        isAdmin={isAdmin}
        isSelf={isSelf}
        liveStatus={liveStatus}
        teamName={reporting.teamName}
        manager={reporting.manager ? { name: reporting.manager.name, href: routes.employee(reporting.manager) } : null}
        attendanceSlot={
          canReadAttendance ? (
            <Suspense fallback={<ListCardSkeleton rows={4} />}>
              <EmployeeAttendanceSection ctx={ctx} employeeId={employeeId} isSelf={isSelf} />
            </Suspense>
          ) : null
        }
        documentsSlot={
          canReadDocs ? (
            <Suspense fallback={<ListCardSkeleton rows={3} />}>
              <EmployeeDocumentsSection
                ctx={ctx}
                employeeId={employeeId}
                canManageDocs={canManageDocs}
                canVerifyDocs={canVerifyDocs}
                canDeleteDocs={canDeleteDocs}
              />
            </Suspense>
          ) : null
        }
        bankSlot={
          canReadBank ? (
            <Suspense fallback={<FormSkeleton fields={4} />}>
              <EmployeeBankSection
                ctx={ctx}
                employeeId={employeeId}
                employeeName={fullName}
                canManageBank={canManageBank}
                canVerifyBank={canVerifyBank}
                canReadFullBank={canReadFullBank}
              />
            </Suspense>
          ) : null
        }
        idCardSlot={
          canReadIdCard ? (
            <Suspense fallback={<ListCardSkeleton rows={2} />}>
              <EmployeeIdCardSection ctx={ctx} employee={employee} isSelf={isSelf} canEditPhoto={isAdmin || isHr || isSelf} />
            </Suspense>
          ) : null
        }
        lettersSlot={
          canReadLetters ? (
            <Suspense fallback={<ListCardSkeleton rows={2} />}>
              <EmployeeLettersSection ctx={ctx} employeeId={employeeId} isSelf={isSelf} />
            </Suspense>
          ) : null
        }
        leaveSlot={
          canReadLeave ? (
            <Suspense fallback={<ListCardSkeleton rows={3} />}>
              <EmployeeLeaveSection ctx={ctx} employeeId={employeeId} isSelf={isSelf} />
            </Suspense>
          ) : null
        }
        payrollSlot={
          canReadPayroll ? (
            <Suspense fallback={<ListCardSkeleton rows={3} />}>
              <EmployeePayrollSection
                ctx={ctx}
                employeeId={employeeId}
                isSelf={isSelf}
                canReadSalary={canReadSalary}
                canReadPayslips={canReadPayslips}
              />
            </Suspense>
          ) : null
        }
        privateInfoSlot={
          canReadPrivate || isSelf ? (
            <Suspense fallback={<FormSkeleton fields={4} />}>
              <EmployeePrivateSection ctx={ctx} employee={employee} canEdit={isAdmin || isHr} />
            </Suspense>
          ) : null
        }
        educationExperienceSlot={
          canReadPrivate || isSelf ? (
            <Suspense fallback={<ListCardSkeleton rows={3} />}>
              <EmployeeEduExpSection ctx={ctx} employeeId={employeeId} canManage={isAdmin || isHr || isSelf} />
            </Suspense>
          ) : null
        }
        employmentChecklistSlot={
          <div className="space-y-6">
            {canReadPrivate || isSelf ? (
              <Suspense fallback={<ListCardSkeleton rows={2} />}>
                <EmployeeEmploymentChecklistSection ctx={ctx} employeeId={employeeId} />
              </Suspense>
            ) : null}
            {isAdmin ? (
              <Suspense fallback={<FormSkeleton fields={6} />}>
                <EmployeeEditSection ctx={ctx} employee={employee} mode="employment" />
              </Suspense>
            ) : null}
          </div>
        }
        accessSlot={
          isAdmin ? (
            <Suspense fallback={<FormSkeleton fields={6} />}>
              <EmployeeEditSection ctx={ctx} employee={employee} mode="access" />
            </Suspense>
          ) : null
        }
      />
    </div>
  );
}
