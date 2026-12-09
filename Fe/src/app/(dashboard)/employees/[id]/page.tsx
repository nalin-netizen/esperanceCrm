import { cache, Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ArrowLeft, Gauge, Pencil } from "lucide-react";
import {
  AttendanceService,
  canPerform,
  formatInrFromPaise,
  getPermissionScope,
  HrLifecycleService,
  HrOnboardingService,
  HRService,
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
import { requireServiceContext } from "@/lib/supabase/server";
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
import { EmployeeDocumentsPanel, EmployeeEditPanel } from "@/features/hr/employee-profile-panels";
import { EmployeePermissionOverridesPanel } from "@/features/hr/employee-permission-overrides-panel";
import { RecordUnavailable, toRecordLoadFailure, type RecordLoad } from "@/lib/record-page";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Loads the profile once per request; shared by generateMetadata and the page.
 * Accepts the employee code ("esp-e-0005") or a legacy UUID link.
 */
const loadEmployee = cache(async (param: string): Promise<RecordLoad<Record<string, unknown>>> => {
  const ctx = await requireServiceContext({ requiredAction: "employee:read_directory" });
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
  canVerifyDocs
}: {
  ctx: ServiceContext;
  employeeId: string;
  canVerifyDocs: boolean;
}) {
  const docs = await HRService.listEmployeeDocuments(ctx, employeeId);
  return <EmployeeDocumentsPanel employeeId={employeeId} docs={docs} canVerifyDocs={canVerifyDocs} />;
}

async function EmployeePrivateSection({ ctx, employeeId }: { ctx: ServiceContext; employeeId: string }) {
  const privateInfo = await HRService.getEmployeePrivate(ctx, employeeId);
  if (!privateInfo) {
    return <p className="text-muted-foreground">No personal information recorded yet.</p>;
  }
  const panRaw = typeof privateInfo.pan_number === "string" ? privateInfo.pan_number : "";
  const maskedPan = panRaw.length >= 6 ? `${panRaw.slice(0, 2)}****${panRaw.slice(-2)}` : panRaw ? "****" : "Not recorded";
  return (
    <dl className="grid gap-2.5 sm:grid-cols-2">
      <div className="grid gap-0.5 sm:grid-cols-[10rem_1fr] sm:items-baseline sm:gap-3">
        <dt className="text-muted-foreground">Annual Salary (CTC)</dt>
        <dd className="min-w-0 break-words text-foreground">
          <span className="tabular-nums font-semibold">
            {privateInfo.salary_ctc_paise ? formatInrFromPaise(Number(privateInfo.salary_ctc_paise)) : "Not recorded"}
          </span>
        </dd>
      </div>
      <div className="grid gap-0.5 sm:grid-cols-[10rem_1fr] sm:items-baseline sm:gap-3">
        <dt className="text-muted-foreground">Bank Account</dt>
        <dd className="min-w-0 break-words text-foreground">
          {privateInfo.bank_name ? `${String(privateInfo.bank_name)} (ending ${String(privateInfo.bank_account_last4 || "—")})` : "Not recorded"}
        </dd>
      </div>
      <div className="grid gap-0.5 sm:grid-cols-[10rem_1fr] sm:items-baseline sm:gap-3">
        <dt className="text-muted-foreground">IFSC / PAN (Masked)</dt>
        <dd className="min-w-0 break-words text-foreground">{String(privateInfo.ifsc_code || "—")} · {maskedPan}</dd>
      </div>
      <div className="grid gap-0.5 sm:grid-cols-[10rem_1fr] sm:items-baseline sm:gap-3">
        <dt className="text-muted-foreground">Emergency Contact</dt>
        <dd className="min-w-0 break-words text-foreground">
          {privateInfo.emergency_contact_name
            ? `${String(privateInfo.emergency_contact_name)} (${String(privateInfo.emergency_contact_phone || "no phone")})`
            : "Not recorded"}
        </dd>
      </div>
    </dl>
  );
}

async function EmployeeLifecycleSection({ ctx, employeeId }: { ctx: ServiceContext; employeeId: string }) {
  const [lifecycle, assets] = await Promise.all([
    HrOnboardingService.listEmployeeLifecycleDetails(ctx, employeeId),
    HrLifecycleService.listMyAssets(ctx, employeeId).catch(() => [])
  ]);
  return (
    <div className="space-y-4 text-xs">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <p className="mb-2 font-semibold text-foreground">Education ({lifecycle.education.length})</p>
          {lifecycle.education.length === 0 ? <p className="text-muted-foreground">No education records.</p> : (
            <ul className="space-y-1.5">{lifecycle.education.map((e: Record<string, unknown>) => (
              <li key={String(e.id)} className="rounded border border-border p-2">{String(e.degree)} · {String(e.institution)} ({String(e.completion_year ?? "—")})</li>
            ))}</ul>
          )}
        </div>
        <div>
          <p className="mb-2 font-semibold text-foreground">Previous Employment ({lifecycle.experience.length})</p>
          {lifecycle.experience.length === 0 ? <p className="text-muted-foreground">No prior employment recorded.</p> : (
            <ul className="space-y-1.5">{lifecycle.experience.map((ex: Record<string, unknown>) => (
              <li key={String(ex.id)} className="rounded border border-border p-2">{String(ex.designation)} at {String(ex.organization_name)}</li>
            ))}</ul>
          )}
        </div>
      </div>
      <div>
        <p className="mb-2 font-semibold text-foreground">Onboarding Checklist & Assigned Assets</p>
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

async function EmployeeEditSection({ ctx, employee }: { ctx: ServiceContext; employee: Record<string, unknown> }) {
  const employeeId = String(employee.id);
  const [teams, managers, accountActivity, permissionSummary] = await Promise.all([
    TeamService.listTeams(ctx),
    UserService.listActiveManagers(ctx),
    UserService.getEmployeeAccountActivity(ctx, employeeId),
    PermissionService.listEmployeeOverrides(ctx, employeeId)
  ]);
  return (
    <div className="space-y-6">
      <EmployeeEditPanel
        employee={employee}
        teams={teams}
        managers={managers}
        accountActivity={accountActivity}
      />
      <EmployeePermissionOverridesPanel
        employeeId={employeeId}
        employeeName={String(employee.full_name)}
        role={employee.role as AppRole}
        roleScopes={permissionSummary.roleScopes}
        initialOverrides={permissionSummary.overrides}
        permissionRevision={permissionSummary.profile.permissionRevision}
      />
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

  const ctx = await requireServiceContext({ requiredAction: "employee:read_directory" });
  const isAdmin = ctx.actor.role === "admin";
  const isSelf = ctx.actor.userId === employeeId;
  const canVerifyDocs = isAdmin || ctx.actor.role === "hr";
  const canReadPrivate = canPerform(ctx.actor, "employee:read_private");
  const canReadDocs = canPerform(ctx.actor, "hr_document:read") && (isAdmin || ctx.actor.role === "hr" || isSelf);
  const canReadAttendance = isSelf || canPerform(ctx.actor, "attendance:read_team");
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

      <header className="flex flex-col gap-4 rounded-[10px] border border-border bg-card p-5 sm:flex-row sm:items-center">
        <EmployeeAvatar name={fullName} presence={liveStatus?.presenceStatus ?? "offline"} size="lg" />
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
            {liveStatus ? (
              <>
                <WorkLocationBadge value={liveStatus.workLocation} />
                <AvailabilityBadge value={liveStatus.availabilityStatus} />
              </>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 self-start sm:self-center">
          {(isSelf || isAdmin || ctx.actor.role === "hr") ? (
            <ButtonLink href={isSelf ? "/my-id-card" : "/hr/id-cards"} variant="outline" size="sm">
              ID Card
            </ButtonLink>
          ) : null}
          {canViewPerformance ? (
            <ButtonLink href={isSelf ? "/my-performance" : `/performance/${employeeId}`} variant="outline" size="sm">
              <Gauge className="h-4 w-4" /> Performance
            </ButtonLink>
          ) : null}
          {isAdmin ? (
            <ButtonLink href={`${canonical}?tab=edit`} variant="outline" size="sm">
              <Pencil className="h-4 w-4" /> Edit Employee
            </ButtonLink>
          ) : null}
        </div>
      </header>

      <EmployeeProfileTabs
        employee={employee}
        canReadPrivate={canReadPrivate}
        canReadDocs={canReadDocs}
        canReadAttendance={canReadAttendance}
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
              <EmployeeDocumentsSection ctx={ctx} employeeId={employeeId} canVerifyDocs={canVerifyDocs} />
            </Suspense>
          ) : null
        }
        privateInfoSlot={
          canReadPrivate ? (
            <Suspense fallback={<FormSkeleton fields={4} />}>
              <EmployeePrivateSection ctx={ctx} employeeId={employeeId} />
            </Suspense>
          ) : null
        }
        lifecycleSlot={
          canReadPrivate || isSelf ? (
            <Suspense fallback={<ListCardSkeleton rows={3} />}>
              <EmployeeLifecycleSection ctx={ctx} employeeId={employeeId} />
            </Suspense>
          ) : null
        }
        editSlot={
          isAdmin ? (
            <Suspense fallback={<FormSkeleton fields={6} />}>
              <EmployeeEditSection ctx={ctx} employee={employee} />
            </Suspense>
          ) : null
        }
      />
    </div>
  );
}
