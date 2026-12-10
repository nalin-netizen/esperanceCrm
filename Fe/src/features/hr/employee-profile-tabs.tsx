"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { BarChart3, ClipboardCheck } from "lucide-react";
import {
  formatDate,
  humanizeValue,
  ROLE_LABELS,
  routes,
  type AppRole
} from "@esperance/ba/shared";
import { StatusBadge } from "@/components/shared/kpi-card";
import { AvailabilityBadge, PresenceBadge, WorkLocationBadge } from "@/components/shared/attendance-presence";
import { ButtonLink } from "@/components/ui/button-link";
import { Card, CardContent, tabButtonClass } from "@/components/ui/primitives";

const EMP_TABS = [
  "Overview",
  "Personal",
  "Employment",
  "Documents",
  "Compensation",
  "Work & Performance",
  "Access & Activity"
] as const;
type EmpTab = (typeof EMP_TABS)[number];

type WorkSubSection = "Attendance" | "Leave" | "Performance" | "Daily Reports";

/** Preserve deep-link ?tab= compatibility across canonical and legacy parameter names. */
const TAB_PARAMS: Record<string, EmpTab> = {
  overview: "Overview",
  personal: "Personal",
  employment: "Employment",
  lifecycle: "Employment",
  documents: "Documents",
  "id-card": "Documents",
  letters: "Documents",
  compensation: "Compensation",
  bank: "Compensation",
  payroll: "Compensation",
  work: "Work & Performance",
  attendance: "Work & Performance",
  leave: "Work & Performance",
  performance: "Work & Performance",
  "daily-reports": "Work & Performance",
  access: "Access & Activity",
  edit: "Access & Activity"
};

const WORK_PARAM_SECTION: Record<string, WorkSubSection> = {
  attendance: "Attendance",
  leave: "Leave",
  performance: "Performance",
  "daily-reports": "Daily Reports"
};

export function EmployeeProfileTabs({
  employee,
  canReadPrivate,
  canReadDocs,
  canReadBank,
  canReadAttendance,
  canReadIdCard,
  canReadLetters,
  canReadLeave,
  canReadPayroll,
  isAdmin,
  isSelf,
  teamName,
  manager,
  liveStatus,
  attendanceSlot,
  documentsSlot,
  bankSlot,
  privateInfoSlot,
  educationExperienceSlot,
  employmentChecklistSlot,
  idCardSlot,
  lettersSlot,
  leaveSlot,
  payrollSlot,
  accessSlot
}: {
  employee: Record<string, unknown>;
  canReadPrivate: boolean;
  canReadDocs: boolean;
  canReadBank?: boolean;
  canReadAttendance?: boolean;
  canReadIdCard?: boolean;
  canReadLetters?: boolean;
  canReadLeave?: boolean;
  canReadPayroll?: boolean;
  isAdmin: boolean;
  isSelf: boolean;
  teamName: string | null;
  manager: { name: string; href: string } | null;
  liveStatus?: { presenceStatus: string; workLocation: string; availabilityStatus: string } | null;
  attendanceSlot?: React.ReactNode;
  documentsSlot?: React.ReactNode;
  bankSlot?: React.ReactNode;
  privateInfoSlot?: React.ReactNode;
  educationExperienceSlot?: React.ReactNode;
  employmentChecklistSlot?: React.ReactNode;
  idCardSlot?: React.ReactNode;
  lettersSlot?: React.ReactNode;
  leaveSlot?: React.ReactNode;
  payrollSlot?: React.ReactNode;
  accessSlot?: React.ReactNode;
}) {
  const searchParams = useSearchParams();
  const rawTabParam = searchParams.get("tab") ?? "";
  const requestedTab = TAB_PARAMS[rawTabParam];
  const requestedWorkSub = WORK_PARAM_SECTION[rawTabParam];

  const [tab, setTab] = React.useState<EmpTab>(requestedTab ?? "Overview");
  const [workSub, setWorkSub] = React.useState<WorkSubSection>(requestedWorkSub ?? "Attendance");

  React.useEffect(() => {
    if (requestedTab) setTab(requestedTab);
    if (requestedWorkSub) setWorkSub(requestedWorkSub);
  }, [requestedTab, requestedWorkSub]);

  const canSeeDocuments = Boolean(canReadDocs || canReadIdCard || canReadLetters || isSelf);
  const canSeeCompensation = Boolean(canReadBank || canReadPayroll);
  const visibleTabs = EMP_TABS.filter((t) => {
    if (t === "Personal") return canReadPrivate || isSelf;
    if (t === "Employment") return canReadPrivate || isSelf || isAdmin;
    if (t === "Documents") return canSeeDocuments;
    if (t === "Compensation") return canSeeCompensation;
    if (t === "Access & Activity") return isAdmin;
    return true;
  });

  const activeTab: EmpTab = visibleTabs.includes(tab) ? tab : "Overview";
  const firstName = String(employee.full_name || "").split(" ")[0] || "this employee";

  const availableWorkSections: WorkSubSection[] = [
    ...(canReadAttendance || isSelf ? (["Attendance"] as const) : []),
    ...(canReadLeave || isSelf ? (["Leave"] as const) : []),
    "Performance",
    "Daily Reports"
  ];
  const activeWorkSub: WorkSubSection = availableWorkSections.includes(workSub)
    ? workSub
    : (availableWorkSections[0] ?? "Performance");

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Employee profile sections" className="flex flex-wrap gap-1 border-b border-border pb-2">
        {visibleTabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={activeTab === t}
            onClick={() => setTab(t)}
            className={tabButtonClass(activeTab === t)}
          >
            {t}
          </button>
        ))}
      </div>

      <Card>
        <CardContent className="p-5 text-sm">
          {activeTab === "Overview" ? (
            <div className="grid gap-6 lg:grid-cols-2">
              <section aria-labelledby="emp-contact">
                <h2 id="emp-contact" className="mb-3 text-sm font-semibold text-foreground">Summary & Contact</h2>
                <dl className="space-y-2.5">
                  <Detail label="Employee ID"><span className="font-mono font-semibold">{String(employee.employee_code)}</span></Detail>
                  <Detail label="Full Name">{String(employee.full_name)}</Detail>
                  <Detail label="Work Email">{String(employee.email)}</Detail>
                  <Detail label="Phone Number">{String(employee.phone || "Not added")}</Detail>
                  <Detail label="Work Location">{String(employee.work_location_base || "Not assigned")}</Detail>
                </dl>
              </section>
              <section aria-labelledby="emp-employment">
                <h2 id="emp-employment" className="mb-3 text-sm font-semibold text-foreground">Reporting & Status</h2>
                <dl className="space-y-2.5">
                  <Detail label="Role">{ROLE_LABELS[employee.role as AppRole] ?? humanizeValue(String(employee.role))}</Detail>
                  <Detail label="Department">{String(employee.department || "Not set")}</Detail>
                  <Detail label="Designation">{String(employee.designation || "Not set")}</Detail>
                  <Detail label="Team">{teamName ?? (employee.team_id ? "Not available" : "No team")}</Detail>
                  <Detail label="Reporting Manager">
                    {manager ? (
                      <Link href={manager.href} className="font-medium text-primary hover:underline">{manager.name}</Link>
                    ) : employee.reporting_manager_id ? (
                      "Not available"
                    ) : (
                      "None"
                    )}
                  </Detail>
                  <Detail label="Employment Status"><StatusBadge value={String(employee.employment_status)} domain="employee" /></Detail>
                  <Detail label="Account Access"><StatusBadge value={String(employee.account_status || "active")} domain="account_status" /></Detail>
                  {liveStatus ? (
                    <>
                      <Detail label="Presence"><PresenceBadge value={liveStatus.presenceStatus} /></Detail>
                      <Detail label="Live Location"><WorkLocationBadge value={liveStatus.workLocation} /></Detail>
                      <Detail label="Availability"><AvailabilityBadge value={liveStatus.availabilityStatus} /></Detail>
                    </>
                  ) : null}
                </dl>
              </section>
            </div>
          ) : null}

          {activeTab === "Personal" ? (
            <div className="space-y-8">
              {privateInfoSlot}
              {educationExperienceSlot ? (
                <div className="border-t border-border pt-6">{educationExperienceSlot}</div>
              ) : null}
            </div>
          ) : null}

          {activeTab === "Employment" ? (
            <div className="space-y-6">
              <section aria-labelledby="emp-job-meta">
                <h2 id="emp-job-meta" className="mb-3 text-sm font-semibold text-foreground">Employment Terms & Timeline</h2>
                <dl className="grid gap-3 sm:grid-cols-2">
                  <Detail label="Employee ID"><span className="font-mono font-semibold">{String(employee.employee_code)}</span></Detail>
                  <Detail label="Joining Date">{formatDate(employee.joining_date as string | null)}</Detail>
                  <Detail label="Employment Type">{humanizeValue(String(employee.employment_type || "permanent"))}</Detail>
                  <Detail label="Work Location">{String(employee.work_location_base || "Not assigned")}</Detail>
                  <Detail label="Notice Period">{String(employee.notice_period_days ?? 30)} days</Detail>
                  <Detail label="Probation End">{formatDate(employee.probation_end_date as string | null)}</Detail>
                  {employee.exit_date ? <Detail label="Exit Date">{formatDate(String(employee.exit_date))}</Detail> : null}
                </dl>
              </section>
              {employmentChecklistSlot ? (
                <div className="border-t border-border pt-5">{employmentChecklistSlot}</div>
              ) : null}
            </div>
          ) : null}

          {activeTab === "Documents" ? (
            <div className="space-y-8">
              {idCardSlot ? <div>{idCardSlot}</div> : null}
              {documentsSlot ? (
                <div className="border-t border-border pt-6">{documentsSlot}</div>
              ) : null}
              {lettersSlot ? (
                <div className="border-t border-border pt-6">{lettersSlot}</div>
              ) : null}
            </div>
          ) : null}

          {activeTab === "Compensation" ? (
            <div className="space-y-8">
              {bankSlot}
              {payrollSlot ? (
                <div className="border-t border-border pt-6">{payrollSlot}</div>
              ) : null}
            </div>
          ) : null}

          {activeTab === "Work & Performance" ? (
            <div className="space-y-5">
              <div className="flex flex-wrap gap-1 border-b border-border pb-2">
                {availableWorkSections.map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setWorkSub(sec)}
                    className={tabButtonClass(activeWorkSub === sec)}
                  >
                    {sec}
                  </button>
                ))}
              </div>
              {activeWorkSub === "Attendance" ? attendanceSlot ?? null : null}
              {activeWorkSub === "Leave" ? leaveSlot ?? null : null}
              {activeWorkSub === "Performance" ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-secondary-foreground">
                    {isSelf ? "Your" : `${firstName}'s`} targets, achievements and KPI metrics.
                  </p>
                  <ButtonLink href={isSelf ? routes.performance : `/performance/${String(employee.id)}`} variant="outline" size="sm">
                    <BarChart3 className="h-4 w-4" /> Open Performance
                  </ButtonLink>
                </div>
              ) : null}
              {activeWorkSub === "Daily Reports" ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-secondary-foreground">
                    {isSelf ? "Your daily reports are" : `Daily reports from ${firstName} are`} on the Daily Reports page.
                  </p>
                  <ButtonLink href={routes.dailyReports} variant="outline" size="sm">
                    <ClipboardCheck className="h-4 w-4" /> Open Daily Reports
                  </ButtonLink>
                </div>
              ) : null}
            </div>
          ) : null}

          {activeTab === "Access & Activity" && isAdmin ? accessSlot ?? null : null}
        </CardContent>
      </Card>
    </div>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
      <dt className="w-40 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="text-foreground">{children}</dd>
    </div>
  );
}
