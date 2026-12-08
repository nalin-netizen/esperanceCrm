"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Calendar, CalendarCheck2, Check, Download, Plus, ShieldCheck, Trash2, Users, X } from "lucide-react";
import { ROLE_SHORT_LABELS, routes, type AppRole } from "@esperance/ba/shared-core";
import { toast } from "sonner";
import {
  AttendanceStatusBadge,
  AvailabilityBadge,
  EmployeeAvatar,
  formatIstTimeLabel,
  formatMinutesLabel,
  WorkLocationBadge
} from "@/components/shared/attendance-presence";
import { KPICard, PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { Button, Card, CardContent, CardHeader, CardTitle, EmptyState, FormField, Input, SelectNative, tabButtonClass } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button-link";

type AdminAttTab = "daily" | "approvals" | "register" | "schedules" | "sessions";

export interface TeamAttendanceItem {
  userId: string;
  employeeCode: string;
  fullName: string;
  email: string;
  role: string;
  department: string | null;
  teamId: string | null;
  attendanceDate: string;
  status: string;
  workLocation: string;
  firstCheckInAt: string | null;
  lastCheckOutAt: string | null;
  isCheckedIn: boolean;
  grossWorkMinutes: number;
  breakMinutes: number;
  netWorkMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  presenceStatus: string;
  availabilityStatus: string;
  onBreak: boolean;
  needsReview: boolean;
}

export interface TeamAttendanceViewProps {
  title: string;
  description: string;
  canApprove: boolean;
  canManageSchedules: boolean;
  canExportReports: boolean;
  initialDaily: {
    date: string;
    items: TeamAttendanceItem[];
    summary: {
      total: number;
      present: number;
      late: number;
      absent: number;
      onLeave: number;
      wfh: number;
      checkedInNow: number;
      pendingReview: number;
    };
  };
  initialRegister: {
    yearMonth: string;
    daysInMonth: number;
    rows: Array<{
      userId: string;
      employeeCode: string;
      fullName: string;
      role: string;
      days: Array<{ date: string; day: number; code: string; status: string; netMinutes: number }>;
      totals: { presentDays: number; lateDays: number; halfDays: number; absentDays: number; leaveDays: number; totalNetMinutes: number };
    }>;
  };
  initialLeaves: Array<Record<string, unknown>>;
  initialArrangements: Array<Record<string, unknown>>;
  initialCorrections: Array<Record<string, unknown>>;
  initialSchedules: Array<Record<string, unknown>>;
  initialHolidays: Array<Record<string, unknown>>;
  initialSessions: Array<Record<string, unknown>>;
}

export function TeamAttendanceView({
  title,
  description,
  canApprove,
  canManageSchedules,
  canExportReports,
  initialDaily,
  initialRegister,
  initialLeaves,
  initialArrangements,
  initialCorrections,
  initialSchedules,
  initialHolidays,
  initialSessions
}: TeamAttendanceViewProps) {
  const router = useRouter();
  const [tab, setTab] = React.useState<AdminAttTab>("daily");
  const [busy, setBusy] = React.useState(false);

  const [leaves, setLeaves] = React.useState(initialLeaves);
  const [arrangements, setArrangements] = React.useState(initialArrangements);
  const [corrections, setCorrections] = React.useState(initialCorrections);
  const [schedules, setSchedules] = React.useState(initialSchedules);
  const [holidays, setHolidays] = React.useState(initialHolidays);

  React.useEffect(() => { setLeaves(initialLeaves); }, [initialLeaves]);
  React.useEffect(() => { setArrangements(initialArrangements); }, [initialArrangements]);
  React.useEffect(() => { setCorrections(initialCorrections); }, [initialCorrections]);
  React.useEffect(() => { setSchedules(initialSchedules); }, [initialSchedules]);
  React.useEffect(() => { setHolidays(initialHolidays); }, [initialHolidays]);

  // Filters
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("all");
  const [locFilter, setLocFilter] = React.useState("all");

  // Schedule form state (Admin & HR)
  const [schedName, setSchedName] = React.useState("");
  const [schedCode, setSchedCode] = React.useState("");
  const [schedStart, setSchedStart] = React.useState("09:30");
  const [schedEnd, setSchedEnd] = React.useState("18:30");
  const [schedGrace, setSchedGrace] = React.useState("15");

  // Holiday form state
  const [holDate, setHolDate] = React.useState(initialDaily.date);
  const [holName, setHolName] = React.useState("");
  const [holType, setHolType] = React.useState<"public" | "company" | "optional">("public");

  const filteredItems = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return initialDaily.items.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (locFilter !== "all" && item.workLocation !== locFilter) return false;
      if (
        q &&
        !item.fullName.toLowerCase().includes(q) &&
        !item.employeeCode.toLowerCase().includes(q) &&
        !item.email.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [initialDaily.items, search, statusFilter, locFilter]);

  const pendingLeaves = leaves.filter((l) => l.status === "pending");
  const pendingArrs = arrangements.filter((a) => a.status === "pending");
  const pendingCorrs = corrections.filter((c) => c.status === "pending");
  const pendingTotal = pendingLeaves.length + pendingArrs.length + pendingCorrs.length;

  const reviewRequest = async (kind: "leave" | "work_arrangement" | "correction", id: string, decision: "approve" | "reject") => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/attendance/requests/${id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, decision })
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message || "Unable to review request.");
      const nextStatus = decision === "approve" ? "approved" : "rejected";
      if (kind === "leave") setLeaves((prev) => prev.map((r) => (String(r.id) === id ? { ...r, status: nextStatus } : r)));
      if (kind === "work_arrangement") setArrangements((prev) => prev.map((r) => (String(r.id) === id ? { ...r, status: nextStatus } : r)));
      if (kind === "correction") setCorrections((prev) => prev.map((r) => (String(r.id) === id ? { ...r, status: nextStatus } : r)));
      toast.success(`Request ${decision === "approve" ? "approved" : "rejected"}.`);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to review request.");
    } finally {
      setBusy(false);
    }
  };

  const saveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/attendance/schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "schedule",
          name: schedName,
          code: schedCode,
          shiftStartTime: schedStart,
          shiftEndTime: schedEnd,
          graceMinutes: Number(schedGrace || 15)
        })
      });
      const json = (await res.json()) as { saved?: Record<string, unknown>; error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message || "Unable to save schedule.");
      if (json.saved) setSchedules((prev) => [json.saved!, ...prev.filter((s) => String(s.id) !== String(json.saved!.id))]);
      toast.success("Work schedule saved.");
      setSchedName("");
      setSchedCode("");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save schedule.");
    } finally {
      setBusy(false);
    }
  };

  const saveHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/attendance/schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "holiday",
          holidayDate: holDate,
          name: holName,
          holidayType: holType,
          isMandatory: holType !== "optional"
        })
      });
      const json = (await res.json()) as { saved?: Record<string, unknown>; error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message || "Unable to save holiday.");
      if (json.saved) setHolidays((prev) => [...prev.filter((h) => String(h.id) !== String(json.saved!.id)), json.saved!]);
      toast.success("Holiday added.");
      setHolName("");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save holiday.");
    } finally {
      setBusy(false);
    }
  };

  const deleteHoliday = async (holidayId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/attendance/schedules?holidayId=${encodeURIComponent(holidayId)}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Unable to remove holiday.");
      setHolidays((prev) => prev.filter((h) => String(h.id) !== holidayId));
      toast.success("Holiday deleted.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to remove holiday.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={title}
        description={description}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ButtonLink href={routes.employeeAvailability} variant="outline" size="sm">
              <Users className="h-4 w-4" /> Live Availability
            </ButtonLink>
            {canExportReports ? (
              <a
                href="/api/reports/export?type=attendance_daily"
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-[var(--hover-bg)]"
              >
                <Download className="h-3.5 w-3.5" /> Export Daily CSV
              </a>
            ) : null}
          </div>
        }
      />

      {/* Daily Summary KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
        <KPICard label="Total Employees" value={initialDaily.summary.total} sublabel={initialDaily.date} />
        <KPICard label="Checked In Now" value={initialDaily.summary.checkedInNow} rag="green" sublabel={`${initialDaily.summary.present} present today`} />
        <KPICard label="Late Check-in" value={initialDaily.summary.late} rag={initialDaily.summary.late > 0 ? "yellow" : undefined} />
        <KPICard label="Work From Home" value={initialDaily.summary.wfh} />
        <KPICard label="On Leave" value={initialDaily.summary.onLeave} />
        <KPICard label="Pending Approvals" value={pendingTotal} rag={pendingTotal > 0 ? "yellow" : undefined} sublabel={`${initialDaily.summary.pendingReview} unclosed check-outs`} />
      </div>

      {/* Tabs */}
      <div role="tablist" aria-label="Attendance management sections" className="flex flex-wrap gap-1 border-b border-border pb-2">
        {[
          { key: "daily", label: "Daily Overview", icon: CalendarCheck2 },
          { key: "approvals", label: `Pending Approvals (${pendingTotal})`, icon: Check },
          { key: "register", label: "Monthly Register", icon: Calendar },
          ...(canManageSchedules ? [{ key: "schedules", label: "Schedules & Holidays", icon: Plus }] : []),
          { key: "sessions", label: "Login Sessions", icon: ShieldCheck }
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key as AdminAttTab)}
              className={tabButtonClass(tab === t.key)}
            >
              <Icon className="mr-1.5 inline h-3.5 w-3.5" aria-hidden="true" />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === "daily" ? (
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle>Daily Attendance ({initialDaily.date})</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search employee or ESP-E code..."
                className="h-8 w-52 text-xs"
              />
              <SelectNative aria-label="Filter attendance status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-8 w-36 text-xs">
                <option value="all">All Statuses</option>
                <option value="present">Present</option>
                <option value="late_check_in">Late Check-in</option>
                <option value="early_check_out">Early Check-out</option>
                <option value="half_day">Half Day</option>
                <option value="on_leave">On Leave</option>
                <option value="pending_review">Pending Review</option>
                <option value="absent">Absent</option>
              </SelectNative>
              <SelectNative aria-label="Filter work location" value={locFilter} onChange={(e) => setLocFilter(e.target.value)} className="h-8 w-40 text-xs">
                <option value="all">All Locations</option>
                <option value="in_office">In Office</option>
                <option value="work_from_home">Work From Home</option>
                <option value="client_location">Client Location</option>
                <option value="out_of_office">Out of Office</option>
                <option value="on_leave">On Leave</option>
                <option value="not_confirmed">Not Confirmed</option>
              </SelectNative>
            </div>
          </CardHeader>
          <CardContent>
            {filteredItems.length === 0 ? (
              <EmptyState title="No employees match filters" description="Try clearing the status or location filters." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Employee</th>
                      <th className="py-2 pr-3 font-medium">Attendance</th>
                      <th className="py-2 pr-3 font-medium">Location</th>
                      <th className="py-2 pr-3 font-medium">Availability</th>
                      <th className="py-2 pr-3 font-medium">First In</th>
                      <th className="py-2 pr-3 font-medium">Last Out</th>
                      <th className="py-2 pr-3 font-medium">Net / Break</th>
                      <th className="py-2 font-medium">Late</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredItems.map((item) => (
                      <tr key={item.userId}>
                        <td className="py-2.5 pr-3">
                          <div className="flex items-center gap-2.5">
                            <EmployeeAvatar name={item.fullName} presence={item.presenceStatus} size="sm" />
                            <div>
                              <Link
                                href={routes.employee({ id: item.userId, code: item.employeeCode })}
                                className="font-medium text-foreground hover:text-primary hover:underline"
                              >
                                {item.fullName}
                              </Link>
                              <p className="text-[11px] text-muted-foreground">
                                <span className="font-mono">{item.employeeCode}</span> · {ROLE_SHORT_LABELS[item.role as AppRole] ?? item.role}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 pr-3"><AttendanceStatusBadge value={item.status} /></td>
                        <td className="py-2.5 pr-3"><WorkLocationBadge value={item.workLocation} /></td>
                        <td className="py-2.5 pr-3"><AvailabilityBadge value={item.availabilityStatus} /></td>
                        <td className="py-2.5 pr-3 tabular-nums">{formatIstTimeLabel(item.firstCheckInAt)}</td>
                        <td className="py-2.5 pr-3 tabular-nums">{item.isCheckedIn ? "Checked in" : formatIstTimeLabel(item.lastCheckOutAt)}</td>
                        <td className="py-2.5 pr-3 tabular-nums">
                          <span className="font-medium text-foreground">{formatMinutesLabel(item.netWorkMinutes)}</span>
                          {item.breakMinutes > 0 ? <span className="text-muted-foreground"> ({item.breakMinutes}m brk)</span> : null}
                        </td>
                        <td className="py-2.5 tabular-nums">{item.lateMinutes > 0 ? `${item.lateMinutes}m` : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {tab === "approvals" ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card>
            <CardHeader><CardTitle>Leave Requests ({pendingLeaves.length})</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {pendingLeaves.length === 0 ? (
                <p className="text-xs text-muted-foreground">No pending leave requests.</p>
              ) : (
                pendingLeaves.map((lv) => {
                  const emp = lv.employee as { full_name?: string; employee_code?: string } | null;
                  return (
                    <div key={String(lv.id)} className="rounded-[8px] border border-border p-3 text-xs space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground">{emp?.full_name ?? "Employee"}</span>
                        <StatusBadge value={String(lv.status)} domain="leave" />
                      </div>
                      <p className="font-mono text-muted-foreground">
                        {String(lv.leave_type).replace(/_/g, " ")} · {String(lv.start_date)} → {String(lv.end_date)} ({String(lv.total_days)}d)
                      </p>
                      <p className="text-secondary-foreground">{String(lv.reason)}</p>
                      {canApprove ? (
                        <div className="flex gap-2">
                          <Button type="button" size="sm" variant="primary" disabled={busy} onClick={() => reviewRequest("leave", String(lv.id), "approve")}>
                            <Check className="h-3.5 w-3.5" /> Approve
                          </Button>
                          <Button type="button" size="sm" variant="danger" disabled={busy} onClick={() => reviewRequest("leave", String(lv.id), "reject")}>
                            <X className="h-3.5 w-3.5" /> Reject
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>WFH / OOO / Client Requests ({pendingArrs.length})</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {pendingArrs.length === 0 ? (
                <p className="text-xs text-muted-foreground">No pending WFH or OOO requests.</p>
              ) : (
                pendingArrs.map((arr) => {
                  const emp = arr.employee as { full_name?: string } | null;
                  return (
                    <div key={String(arr.id)} className="rounded-[8px] border border-border p-3 text-xs space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground">{emp?.full_name ?? "Employee"}</span>
                        <StatusBadge value={String(arr.status)} domain="work_arrangement" />
                      </div>
                      <p className="capitalize text-muted-foreground">
                        {String(arr.arrangement_type).replace(/_/g, " ")} · {String(arr.start_date)} → {String(arr.end_date)}
                      </p>
                      <p className="text-secondary-foreground">{String(arr.reason)}</p>
                      {canApprove ? (
                        <div className="flex gap-2">
                          <Button type="button" size="sm" variant="primary" disabled={busy} onClick={() => reviewRequest("work_arrangement", String(arr.id), "approve")}>
                            <Check className="h-3.5 w-3.5" /> Approve
                          </Button>
                          <Button type="button" size="sm" variant="danger" disabled={busy} onClick={() => reviewRequest("work_arrangement", String(arr.id), "reject")}>
                            <X className="h-3.5 w-3.5" /> Reject
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Attendance Corrections ({pendingCorrs.length})</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {pendingCorrs.length === 0 ? (
                <p className="text-xs text-muted-foreground">No pending attendance corrections.</p>
              ) : (
                pendingCorrs.map((c) => {
                  const emp = c.employee as { full_name?: string } | null;
                  return (
                    <div key={String(c.id)} className="rounded-[8px] border border-border p-3 text-xs space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground">{emp?.full_name ?? "Employee"}</span>
                        <StatusBadge value={String(c.status)} domain="correction" />
                      </div>
                      <p className="font-mono text-muted-foreground">Date: {String(c.attendance_date)}</p>
                      <p className="text-secondary-foreground">{String(c.reason)}</p>
                      {canApprove ? (
                        <div className="flex gap-2">
                          <Button type="button" size="sm" variant="primary" disabled={busy} onClick={() => reviewRequest("correction", String(c.id), "approve")}>
                            <Check className="h-3.5 w-3.5" /> Approve & Recalculate
                          </Button>
                          <Button type="button" size="sm" variant="danger" disabled={busy} onClick={() => reviewRequest("correction", String(c.id), "reject")}>
                            <X className="h-3.5 w-3.5" /> Reject
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "register" ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Monthly Attendance Register ({initialRegister.yearMonth})</CardTitle>
            {canExportReports ? (
              <a
                href="/api/reports/export?type=attendance_monthly"
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-[var(--hover-bg)]"
              >
                <Download className="h-3.5 w-3.5" /> Export Monthly CSV
              </a>
            ) : null}
          </CardHeader>
          <CardContent>
            <p className="mb-3 text-xs text-muted-foreground">Codes: P = Present, L = Late, HD = Half Day, A = Absent, LVE = Leave, H = Holiday, WO = Weekly Off, PR = Pending Review</p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px]">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="sticky left-0 bg-card py-2 pr-3 font-medium">Employee</th>
                    {Array.from({ length: initialRegister.daysInMonth }, (_, i) => i + 1).map((day) => (
                      <th key={day} className="px-1 py-2 text-center font-mono">{day}</th>
                    ))}
                    <th className="pl-3 py-2 font-medium">P</th>
                    <th className="px-2 py-2 font-medium">L</th>
                    <th className="px-2 py-2 font-medium">A</th>
                    <th className="pl-2 py-2 font-medium">Hours</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {initialRegister.rows.map((row) => (
                    <tr key={row.userId}>
                      <td className="sticky left-0 bg-card py-2 pr-3 font-medium text-foreground whitespace-nowrap">
                        {row.fullName}
                      </td>
                      {row.days.map((d) => (
                        <td key={d.date} className="px-1 py-2 text-center font-mono text-secondary-foreground" title={`${d.date}: ${d.status}`}>
                          {d.code}
                        </td>
                      ))}
                      <td className="pl-3 py-2 tabular-nums font-semibold">{row.totals.presentDays}</td>
                      <td className="px-2 py-2 tabular-nums">{row.totals.lateDays}</td>
                      <td className="px-2 py-2 tabular-nums">{row.totals.absentDays}</td>
                      <td className="pl-2 py-2 tabular-nums whitespace-nowrap">{formatMinutesLabel(row.totals.totalNetMinutes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {tab === "schedules" && canManageSchedules ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Work Schedules & Shifts</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <ul className="space-y-2 text-xs">
                {schedules.map((s) => (
                  <li key={String(s.id)} className="flex items-center justify-between rounded-[6px] border border-border p-3">
                    <div>
                      <p className="font-semibold text-foreground">{String(s.name)} <span className="font-mono text-muted-foreground">({String(s.code)})</span></p>
                      <p className="text-muted-foreground">
                        {String(s.shift_start_time)} – {String(s.shift_end_time)} IST · Grace {String(s.grace_minutes)}m
                      </p>
                    </div>
                    {s.is_default ? <span className="rounded bg-accent px-2 py-0.5 font-medium text-accent-foreground">Default</span> : null}
                  </li>
                ))}
              </ul>

              <form onSubmit={saveSchedule} className="space-y-3 border-t border-border pt-4">
                <p className="text-xs font-semibold text-foreground">Create / Update Shift Rule</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField label="Schedule Name" htmlFor="sc-name">
                    <Input id="sc-name" value={schedName} onChange={(e) => setSchedName(e.target.value)} placeholder="e.g., SDR Morning Shift" required />
                  </FormField>
                  <FormField label="Code" htmlFor="sc-code">
                    <Input id="sc-code" value={schedCode} onChange={(e) => setSchedCode(e.target.value)} placeholder="SDR-MORNING" required />
                  </FormField>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <FormField label="Start Time" htmlFor="sc-start">
                    <Input id="sc-start" type="time" value={schedStart} onChange={(e) => setSchedStart(e.target.value)} required />
                  </FormField>
                  <FormField label="End Time" htmlFor="sc-end">
                    <Input id="sc-end" type="time" value={schedEnd} onChange={(e) => setSchedEnd(e.target.value)} required />
                  </FormField>
                  <FormField label="Grace (min)" htmlFor="sc-grace">
                    <Input id="sc-grace" type="number" min={0} max={180} value={schedGrace} onChange={(e) => setSchedGrace(e.target.value)} />
                  </FormField>
                </div>
                <Button type="submit" size="sm" variant="primary" disabled={busy}>Save Work Schedule</Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Company Holidays</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={saveHoliday} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  <FormField label="Date" htmlFor="hol-date">
                    <Input id="hol-date" type="date" value={holDate} onChange={(e) => setHolDate(e.target.value)} required />
                  </FormField>
                  <FormField label="Holiday Name" htmlFor="hol-name">
                    <Input id="hol-name" value={holName} onChange={(e) => setHolName(e.target.value)} placeholder="Diwali / Company Offsite" required />
                  </FormField>
                  <FormField label="Type" htmlFor="hol-type">
                    <SelectNative id="hol-type" value={holType} onChange={(e) => setHolType(e.target.value as "public" | "company" | "optional")}>
                      <option value="public">Public</option>
                      <option value="company">Company</option>
                      <option value="optional">Optional</option>
                    </SelectNative>
                  </FormField>
                </div>
                <Button type="submit" size="sm" variant="primary" disabled={busy}>
                  <Plus className="h-3.5 w-3.5" /> Add Holiday
                </Button>
              </form>

              <ul className="space-y-2 border-t border-border pt-3 text-xs">
                {holidays.map((h) => (
                  <li key={String(h.id)} className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2">
                    <div>
                      <span className="font-medium text-foreground">{String(h.name)}</span>
                      <span className="ml-2 font-mono text-muted-foreground">{String(h.holiday_date)}</span>
                    </div>
                    <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => deleteHoliday(String(h.id))} aria-label={`Delete ${String(h.name)}`}>
                      <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                    </Button>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "sessions" ? (
        <Card>
          <CardHeader><CardTitle>Confirmed EOS Login & Activity Sessions</CardTitle></CardHeader>
          <CardContent>
            {initialSessions.length === 0 ? (
              <EmptyState title="No sessions logged" description="Employee login, activity confirmation, and explicit logout records appear here." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Employee</th>
                      <th className="py-2 pr-3 font-medium">Login At</th>
                      <th className="py-2 pr-3 font-medium">Last Activity</th>
                      <th className="py-2 pr-3 font-medium">Logout At</th>
                      <th className="py-2 pr-3 font-medium">Logout Type</th>
                      <th className="py-2 font-medium">Active</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {initialSessions.map((s) => {
                      const emp = s.employee as { full_name?: string; employee_code?: string } | null;
                      return (
                        <tr key={String(s.id)}>
                          <td className="py-2 pr-3 font-medium text-foreground">
                            {emp ? `${emp.full_name} (${emp.employee_code})` : String(s.user_id)}
                          </td>
                          <td className="py-2 pr-3 tabular-nums">{formatIstTimeLabel(s.login_at as string)} ({String(s.login_at).slice(0, 10)})</td>
                          <td className="py-2 pr-3 tabular-nums">{formatIstTimeLabel(s.last_confirmed_activity_at as string)}</td>
                          <td className="py-2 pr-3 tabular-nums">{s.logout_at ? formatIstTimeLabel(s.logout_at as string) : "Still active / unclosed"}</td>
                          <td className="py-2 pr-3 capitalize text-muted-foreground">{String(s.logout_type ?? "—").replace(/_/g, " ")}</td>
                          <td className="py-2">{s.is_active ? "Yes" : "No"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
