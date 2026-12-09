"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Calendar, Clock, Coffee, FileEdit, LogIn, LogOut, Plane, Play, Plus, ShieldCheck, Square } from "lucide-react";
import type { BreakType, LeaveType, WorkArrangementType, WorkLocationStatus } from "@esperance/ba/shared-core";
import { toast } from "sonner";
import {
  AttendanceStatusBadge,
  AvailabilityBadge,
  formatIstTimeLabel,
  formatMinutesLabel,
  PresenceBadge,
  WorkingHoursChip,
  WorkLocationBadge
} from "@/components/shared/attendance-presence";
import { KPICard, PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { Button, Card, CardContent, CardHeader, CardTitle, EmptyState, FormField, Input, SelectNative, tabButtonClass, Textarea } from "@/components/ui/primitives";

type TabKey = "today" | "requests" | "corrections" | "register" | "sessions";

export interface MyAttendanceViewProps {
  initialToday: Record<string, unknown>;
  initialHistory: Array<Record<string, unknown>>;
  initialLeaves: Array<Record<string, unknown>>;
  initialArrangements: Array<Record<string, unknown>>;
  initialCorrections: Array<Record<string, unknown>>;
  initialHolidays: Array<Record<string, unknown>>;
  initialRegister: {
    yearMonth: string;
    daysInMonth: number;
    rows: Array<{
      userId: string;
      days: Array<{ date: string; day: number; code: string; status: string; netMinutes: number }>;
      totals: { presentDays: number; lateDays: number; halfDays: number; absentDays: number; leaveDays: number; totalNetMinutes: number };
    }>;
  };
  initialSessions: Array<Record<string, unknown>>;
  leaveTypes?: Array<{ code: string; name: string }>;
}

export function MyAttendanceView({
  initialToday,
  initialHistory,
  initialLeaves,
  initialArrangements,
  initialCorrections,
  initialHolidays,
  initialRegister,
  initialSessions,
  leaveTypes
}: MyAttendanceViewProps) {
  const router = useRouter();
  const [tab, setTab] = React.useState<TabKey>("today");
  const [busy, setBusy] = React.useState(false);

  const [todayState, setTodayState] = React.useState(initialToday);
  const [leaves, setLeaves] = React.useState(initialLeaves);
  const [arrangements, setArrangements] = React.useState(initialArrangements);
  const [corrections, setCorrections] = React.useState(initialCorrections);

  React.useEffect(() => { setTodayState(initialToday); }, [initialToday]);
  React.useEffect(() => { setLeaves(initialLeaves); }, [initialLeaves]);
  React.useEffect(() => { setArrangements(initialArrangements); }, [initialArrangements]);
  React.useEffect(() => { setCorrections(initialCorrections); }, [initialCorrections]);

  const live = (todayState.liveDurations as Record<string, unknown>) ?? {};
  const statusState = (todayState.statusState as Record<string, unknown>) ?? {};
  const schedule = (todayState.schedule as Record<string, unknown>) ?? {};
  const intervals = (todayState.intervals as Array<Record<string, unknown>>) ?? [];
  const breaks = (todayState.breaks as Array<Record<string, unknown>>) ?? [];
  const isCheckedIn = Boolean(statusState.isCheckedIn);
  const onBreak = Boolean(statusState.onBreak);

  const [workLoc, setWorkLoc] = React.useState<WorkLocationStatus>(
    (statusState.workLocation && statusState.workLocation !== "not_confirmed" && statusState.workLocation !== "on_leave"
      ? String(statusState.workLocation)
      : "in_office") as WorkLocationStatus
  );
  const [breakType, setBreakType] = React.useState<BreakType>("short_break");

  // Leave form state
  const [leaveType, setLeaveType] = React.useState<LeaveType>("casual");
  const [leaveStart, setLeaveStart] = React.useState<string>(String(initialToday.todayDate ?? ""));
  const [leaveEnd, setLeaveEnd] = React.useState<string>(String(initialToday.todayDate ?? ""));
  const [leaveHalfDay, setLeaveHalfDay] = React.useState(false);
  const [leaveReason, setLeaveReason] = React.useState("");

  // Work arrangement (WFH / OOO) form state
  const [arrType, setArrType] = React.useState<WorkArrangementType>("work_from_home");
  const [arrStart, setArrStart] = React.useState<string>(String(initialToday.todayDate ?? ""));
  const [arrEnd, setArrEnd] = React.useState<string>(String(initialToday.todayDate ?? ""));
  const [arrLocLabel, setArrLocLabel] = React.useState("");
  const [arrReason, setArrReason] = React.useState("");

  // Correction form state
  const [corrDate, setCorrDate] = React.useState<string>(String(initialToday.todayDate ?? ""));
  const [corrInTime, setCorrInTime] = React.useState("09:30");
  const [corrOutTime, setCorrOutTime] = React.useState("18:30");
  const [corrBreakMin, setCorrBreakMin] = React.useState("30");
  const [corrLocation, setCorrLocation] = React.useState<WorkLocationStatus>("in_office");
  const [corrReason, setCorrReason] = React.useState("");

  const notifyRefresh = () => {
    window.dispatchEvent(new CustomEvent("eos:attendance-updated"));
    router.refresh();
  };

  const runAttendanceAction = async (payload: Record<string, unknown>, message: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/attendance/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const json = (await res.json()) as { summary?: Record<string, unknown>; error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message || "Action failed.");
      if (json.summary) setTodayState(json.summary);
      toast.success(message);
      notifyRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  };

  const submitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/attendance/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "leave",
          leaveType,
          startDate: leaveStart,
          endDate: leaveHalfDay ? leaveStart : leaveEnd,
          isHalfDay: leaveHalfDay,
          reason: leaveReason
        })
      });
      const json = (await res.json()) as { created?: Record<string, unknown>; error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message || "Unable to submit leave request.");
      if (json.created) setLeaves((prev) => [json.created!, ...prev]);
      toast.success("Leave request submitted.");
      setLeaveReason("");
      notifyRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to submit leave request.");
    } finally {
      setBusy(false);
    }
  };

  const submitArrangement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/attendance/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "work_arrangement",
          arrangementType: arrType,
          startDate: arrStart,
          endDate: arrEnd,
          locationLabel: arrLocLabel || null,
          reason: arrReason
        })
      });
      const json = (await res.json()) as { created?: Record<string, unknown>; error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message || "Unable to submit arrangement.");
      if (json.created) setArrangements((prev) => [json.created!, ...prev]);
      toast.success("Work arrangement request submitted.");
      setArrReason("");
      setArrLocLabel("");
      notifyRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to submit arrangement.");
    } finally {
      setBusy(false);
    }
  };

  const submitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/attendance/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "correction",
          attendanceDate: corrDate,
          requestedCheckInAt: corrInTime ? `${corrDate}T${corrInTime}:00+05:30` : null,
          requestedCheckOutAt: corrOutTime ? `${corrDate}T${corrOutTime}:00+05:30` : null,
          requestedBreakMinutes: Number(corrBreakMin || 0),
          requestedLocation: corrLocation,
          reason: corrReason
        })
      });
      const json = (await res.json()) as { created?: Record<string, unknown>; error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message || "Unable to submit correction.");
      if (json.created) setCorrections((prev) => [json.created!, ...prev]);
      toast.success("Attendance correction submitted for approval.");
      setCorrReason("");
      notifyRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to submit correction.");
    } finally {
      setBusy(false);
    }
  };

  const cancelRequest = async (kind: "leave" | "work_arrangement", id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/attendance/requests/${id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, decision: "cancel" })
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message || "Unable to cancel request.");
      if (kind === "leave") {
        setLeaves((prev) => prev.map((r) => (String(r.id) === id ? { ...r, status: "cancelled" } : r)));
      } else {
        setArrangements((prev) => prev.map((r) => (String(r.id) === id ? { ...r, status: "cancelled" } : r)));
      }
      toast.success("Request cancelled.");
      notifyRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to cancel request.");
    } finally {
      setBusy(false);
    }
  };

  const myRegisterRow = initialRegister.rows[0];

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Attendance & Schedule"
        description={`IST Shift ${String(schedule.shiftStartTime ?? "09:30")} – ${String(schedule.shiftEndTime ?? "18:30")} (${Number(schedule.graceMinutes ?? 15)}m grace)`}
      />

      {/* Top Live Action & Status Strip */}
      <Card>
        <CardContent className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <AttendanceStatusBadge value={String(todayState.computedStatus ?? "pending_review")} />
              <PresenceBadge value={String(statusState.presenceStatus ?? "online")} />
              <WorkLocationBadge value={String(statusState.workLocation ?? "not_confirmed")} />
              <AvailabilityBadge value={String(statusState.availabilityStatus ?? "checked_out")} />
              <WorkingHoursChip
                netMinutes={Number(live.netMinutes ?? 0)}
                breakMinutes={Number(live.breakMinutes ?? 0)}
                isCheckedIn={isCheckedIn}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              First Check-In: <span className="font-medium text-foreground">{formatIstTimeLabel(live.firstCheckInAt as string | null)}</span>
              {" · "}
              Last Check-Out: <span className="font-medium text-foreground">{formatIstTimeLabel(live.lastCheckOutAt as string | null)}</span>
              {" · "}
              Gross: <span className="font-medium tabular-nums text-foreground">{formatMinutesLabel(Number(live.grossMinutes ?? 0))}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isCheckedIn ? (
              <>
                <SelectNative
                  aria-label="Select work location"
                  value={workLoc}
                  onChange={(e) => setWorkLoc(e.target.value as WorkLocationStatus)}
                  className="h-9 w-full sm:w-44 text-xs"
                >
                  <option value="in_office">In Office</option>
                  <option value="work_from_home">Work From Home</option>
                  <option value="client_location">Client Location</option>
                  <option value="out_of_office">Out of Office</option>
                </SelectNative>
                <Button
                  type="button"
                  variant="primary"
                  disabled={busy}
                  onClick={() => runAttendanceAction({ action: "check_in", workLocation: workLoc }, "Checked in cleanly.")}
                >
                  <LogIn className="h-4 w-4" /> Check In
                </Button>
              </>
            ) : (
              <>
                {!onBreak ? (
                  <>
                    <SelectNative
                      aria-label="Break type"
                      value={breakType}
                      onChange={(e) => setBreakType(e.target.value as BreakType)}
                      className="h-9 w-full sm:w-36 text-xs"
                    >
                      <option value="short_break">Short Break</option>
                      <option value="lunch">Lunch Break</option>
                      <option value="personal">Personal Break</option>
                      <option value="meeting_break">Meeting Break</option>
                    </SelectNative>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => runAttendanceAction({ action: "start_break", breakType }, "Break started.")}
                    >
                      <Coffee className="h-4 w-4" /> Start Break
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => runAttendanceAction({ action: "end_break" }, "Break ended.")}
                  >
                    <Play className="h-4 w-4" /> End Break
                  </Button>
                )}
                <Button
                  type="button"
                  variant="danger"
                  disabled={busy}
                  onClick={() => runAttendanceAction({ action: "check_out" }, "Checked out cleanly.")}
                >
                  <LogOut className="h-4 w-4" /> Check Out
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Summary KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KPICard label="Net Hours Today" value={formatMinutesLabel(Number(live.netMinutes ?? 0))} sublabel={`${Number(live.breakMinutes ?? 0)}m break deducted`} />
        <KPICard label="Month Present Days" value={myRegisterRow?.totals.presentDays ?? 0} sublabel={`${myRegisterRow?.totals.lateDays ?? 0} late check-in(s)`} />
        <KPICard label="Month Net Hours" value={formatMinutesLabel(myRegisterRow?.totals.totalNetMinutes ?? 0)} sublabel={initialRegister.yearMonth} />
        <KPICard label="Leave Days (Month)" value={myRegisterRow?.totals.leaveDays ?? 0} sublabel={`${initialLeaves.filter((l) => l.status === "pending").length} pending`} />
      </div>

      {/* Navigation Tabs */}
      <div role="tablist" aria-label="My attendance sections" className="flex flex-wrap gap-1 border-b border-border pb-2">
        {[
          { key: "today", label: "Today & History", icon: Clock },
          { key: "requests", label: "Leave & WFH / OOO", icon: Plane },
          { key: "corrections", label: "Corrections", icon: FileEdit },
          { key: "register", label: "Monthly Register & Holidays", icon: Calendar },
          { key: "sessions", label: "Login Sessions", icon: ShieldCheck }
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={tab === item.key}
              onClick={() => setTab(item.key as TabKey)}
              className={tabButtonClass(tab === item.key)}
            >
              <Icon className="mr-1.5 inline h-3.5 w-3.5" aria-hidden="true" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      {tab === "today" ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Today&apos;s Intervals & Breaks</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Work Sessions</p>
                {intervals.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No check-in intervals recorded today.</p>
                ) : (
                  <ul className="space-y-2 text-xs">
                    {intervals.map((iv) => (
                      <li key={String(iv.id)} className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2">
                        <div>
                          <span className="font-medium text-foreground">
                            {formatIstTimeLabel(iv.check_in_at as string)} → {iv.check_out_at ? formatIstTimeLabel(iv.check_out_at as string) : "Active now"}
                          </span>
                        </div>
                        <WorkLocationBadge value={String(iv.work_location ?? "in_office")} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Breaks</p>
                {breaks.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No breaks logged today.</p>
                ) : (
                  <ul className="space-y-2 text-xs">
                    {breaks.map((b) => (
                      <li key={String(b.id)} className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2">
                        <span className="capitalize text-foreground">{String(b.break_type).replace(/_/g, " ")}</span>
                        <span className="tabular-nums text-muted-foreground">
                          {formatIstTimeLabel(b.started_at as string)} → {b.ended_at ? formatIstTimeLabel(b.ended_at as string) : "Active"}
                          {b.ended_at ? ` (${Number(b.duration_minutes ?? 0)}m)` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Recent Attendance History</CardTitle></CardHeader>
            <CardContent>
              {initialHistory.length === 0 ? (
                <EmptyState title="No past attendance records" description="Your daily check-ins, net hours, and attendance statuses will appear here." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">Date</th>
                        <th className="py-2 pr-3 font-medium">Status</th>
                        <th className="py-2 pr-3 font-medium">Location</th>
                        <th className="py-2 pr-3 font-medium">In / Out</th>
                        <th className="py-2 font-medium">Net</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {initialHistory.map((row) => (
                        <tr key={String(row.id)}>
                          <td className="py-2 pr-3 font-mono">{String(row.attendance_date)}</td>
                          <td className="py-2 pr-3"><AttendanceStatusBadge value={String(row.status)} /></td>
                          <td className="py-2 pr-3"><WorkLocationBadge value={String(row.work_location ?? "not_confirmed")} /></td>
                          <td className="py-2 pr-3 tabular-nums">
                            {formatIstTimeLabel(row.first_check_in_at as string | null)} / {formatIstTimeLabel(row.last_check_out_at as string | null)}
                          </td>
                          <td className="py-2 tabular-nums font-medium">{formatMinutesLabel(Number(row.net_work_minutes ?? 0))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "requests" ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Request Leave</CardTitle></CardHeader>
            <CardContent>
              <form onSubmit={submitLeave} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField label="Leave Type" htmlFor="lv-type">
                    <SelectNative id="lv-type" value={leaveType} onChange={(e) => setLeaveType(e.target.value as LeaveType)}>
                      {leaveTypes && leaveTypes.length > 0 ? (
                        leaveTypes.map((lt) => (
                          <option key={lt.code} value={lt.code}>{lt.name}</option>
                        ))
                      ) : (
                        <>
                          <option value="casual">Casual Leave</option>
                          <option value="sick">Sick Leave</option>
                          <option value="earned">Earned Leave</option>
                          <option value="compensatory">Compensatory Off</option>
                          <option value="optional_holiday">Optional Holiday</option>
                          <option value="unpaid">Unpaid Leave</option>
                        </>
                      )}
                    </SelectNative>
                  </FormField>
                  <FormField label="Half Day?" htmlFor="lv-half">
                    <label className="flex h-9 items-center gap-2 rounded-[6px] border border-border px-3 text-xs text-foreground">
                      <input id="lv-half" type="checkbox" checked={leaveHalfDay} onChange={(e) => setLeaveHalfDay(e.target.checked)} />
                      Apply for Half Day (0.5 day)
                    </label>
                  </FormField>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField label="Start Date" htmlFor="lv-start">
                    <Input id="lv-start" type="date" value={leaveStart} onChange={(e) => setLeaveStart(e.target.value)} required />
                  </FormField>
                  {!leaveHalfDay ? (
                    <FormField label="End Date" htmlFor="lv-end">
                      <Input id="lv-end" type="date" value={leaveEnd} onChange={(e) => setLeaveEnd(e.target.value)} required />
                    </FormField>
                  ) : null}
                </div>
                <FormField label="Reason" htmlFor="lv-reason">
                  <Textarea id="lv-reason" value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} placeholder="State reason for leave request..." required />
                </FormField>
                <Button type="submit" variant="primary" size="sm" disabled={busy}>
                  <Plus className="h-4 w-4" /> Submit Leave Request
                </Button>
              </form>

              <div className="mt-6 border-t border-border pt-4">
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">My Leave Requests</h3>
                {leaves.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No leave requests submitted.</p>
                ) : (
                  <ul className="space-y-2 text-xs">
                    {leaves.map((lv) => (
                      <li key={String(lv.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-border p-2.5">
                        <div>
                          <span className="font-medium capitalize text-foreground">{String(lv.leave_type).replace(/_/g, " ")}</span>
                          <span className="ml-2 font-mono text-muted-foreground">
                            {String(lv.start_date)} → {String(lv.end_date)} ({String(lv.total_days)}d)
                          </span>
                          <p className="text-muted-foreground">{String(lv.reason)}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusBadge value={String(lv.status)} domain="leave" />
                          {lv.status === "pending" ? (
                            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => cancelRequest("leave", String(lv.id))}>
                              Cancel
                            </Button>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Request Work From Home / Out of Office / Client Visit</CardTitle></CardHeader>
            <CardContent>
              <form onSubmit={submitArrangement} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField label="Arrangement Type" htmlFor="arr-type">
                    <SelectNative id="arr-type" value={arrType} onChange={(e) => setArrType(e.target.value as WorkArrangementType)}>
                      <option value="work_from_home">Work From Home (WFH)</option>
                      <option value="out_of_office">Out of Office (OOO)</option>
                      <option value="client_location">Client Location</option>
                      <option value="onsite_visit">Onsite Visit</option>
                    </SelectNative>
                  </FormField>
                  <FormField label="Location / Client Note" htmlFor="arr-loc">
                    <Input id="arr-loc" value={arrLocLabel} onChange={(e) => setArrLocLabel(e.target.value)} placeholder="e.g., Client HQ or Remote" />
                  </FormField>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField label="Start Date" htmlFor="arr-start">
                    <Input id="arr-start" type="date" value={arrStart} onChange={(e) => setArrStart(e.target.value)} required />
                  </FormField>
                  <FormField label="End Date" htmlFor="arr-end">
                    <Input id="arr-end" type="date" value={arrEnd} onChange={(e) => setArrEnd(e.target.value)} required />
                  </FormField>
                </div>
                <FormField label="Reason" htmlFor="arr-reason">
                  <Textarea id="arr-reason" value={arrReason} onChange={(e) => setArrReason(e.target.value)} placeholder="Briefly describe arrangement or client site..." required />
                </FormField>
                <Button type="submit" variant="primary" size="sm" disabled={busy}>
                  <Plus className="h-4 w-4" /> Submit Arrangement Request
                </Button>
              </form>

              <div className="mt-6 border-t border-border pt-4">
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">My Arrangements</h3>
                {arrangements.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No WFH or OOO requests submitted.</p>
                ) : (
                  <ul className="space-y-2 text-xs">
                    {arrangements.map((arr) => (
                      <li key={String(arr.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-border p-2.5">
                        <div>
                          <span className="font-medium capitalize text-foreground">{String(arr.arrangement_type).replace(/_/g, " ")}</span>
                          <span className="ml-2 font-mono text-muted-foreground">
                            {String(arr.start_date)} → {String(arr.end_date)}
                          </span>
                          <p className="text-muted-foreground">{String(arr.reason)}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusBadge value={String(arr.status)} domain="work_arrangement" />
                          {arr.status === "pending" ? (
                            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => cancelRequest("work_arrangement", String(arr.id))}>
                              Cancel
                            </Button>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "corrections" ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Request Attendance Correction</CardTitle></CardHeader>
            <CardContent>
              <form onSubmit={submitCorrection} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField label="Attendance Date" htmlFor="corr-date">
                    <Input id="corr-date" type="date" value={corrDate} onChange={(e) => setCorrDate(e.target.value)} required />
                  </FormField>
                  <FormField label="Work Location" htmlFor="corr-loc">
                    <SelectNative id="corr-loc" value={corrLocation} onChange={(e) => setCorrLocation(e.target.value as WorkLocationStatus)}>
                      <option value="in_office">In Office</option>
                      <option value="work_from_home">Work From Home</option>
                      <option value="client_location">Client Location</option>
                      <option value="out_of_office">Out of Office</option>
                    </SelectNative>
                  </FormField>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <FormField label="Check-In (IST)" htmlFor="corr-in">
                    <Input id="corr-in" type="time" value={corrInTime} onChange={(e) => setCorrInTime(e.target.value)} />
                  </FormField>
                  <FormField label="Check-Out (IST)" htmlFor="corr-out">
                    <Input id="corr-out" type="time" value={corrOutTime} onChange={(e) => setCorrOutTime(e.target.value)} />
                  </FormField>
                  <FormField label="Break (minutes)" htmlFor="corr-brk">
                    <Input id="corr-brk" type="number" min={0} max={480} value={corrBreakMin} onChange={(e) => setCorrBreakMin(e.target.value)} />
                  </FormField>
                </div>
                <FormField label="Correction Reason" htmlFor="corr-reason">
                  <Textarea id="corr-reason" value={corrReason} onChange={(e) => setCorrReason(e.target.value)} placeholder="Explain missed punch or incorrect check-out..." required />
                </FormField>
                <Button type="submit" variant="primary" size="sm" disabled={busy}>
                  <Square className="h-3.5 w-3.5" /> Submit Correction
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>My Correction Requests</CardTitle></CardHeader>
            <CardContent>
              {corrections.length === 0 ? (
                <EmptyState title="No correction requests" description="Need to fix a missed check-in or check-out? Submit a correction request on the left." />
              ) : (
                <ul className="space-y-2 text-xs">
                  {corrections.map((c) => (
                    <li key={String(c.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-border p-3">
                      <div>
                        <p className="font-mono font-semibold text-foreground">{String(c.attendance_date)}</p>
                        <p className="text-muted-foreground">{String(c.reason)}</p>
                        {c.review_notes ? <p className="mt-1 text-secondary-foreground">Note: {String(c.review_notes)}</p> : null}
                      </div>
                      <StatusBadge value={String(c.status)} domain="correction" />
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "register" ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader><CardTitle>Monthly Attendance Register ({initialRegister.yearMonth})</CardTitle></CardHeader>
            <CardContent>
              {!myRegisterRow ? (
                <EmptyState title="No monthly data" description="Register populates automatically as attendance days progress." />
              ) : (
                <div className="grid grid-cols-7 gap-1.5 text-center text-xs">
                  {myRegisterRow.days.map((d) => (
                    <div key={d.date} className="rounded-[6px] border border-border bg-background p-2">
                      <div className="font-mono text-[11px] text-muted-foreground">{d.day}</div>
                      <div className="mt-0.5 font-semibold text-foreground">{d.code}</div>
                      {d.netMinutes > 0 ? (
                        <div className="text-[10px] tabular-nums text-muted-foreground">{formatMinutesLabel(d.netMinutes)}</div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Company Holidays</CardTitle></CardHeader>
            <CardContent>
              {initialHolidays.length === 0 ? (
                <p className="text-sm text-muted-foreground">No holidays configured yet.</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {initialHolidays.map((h) => (
                    <li key={String(h.id)} className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2">
                      <div>
                        <p className="font-medium text-foreground">{String(h.name)}</p>
                        <p className="font-mono text-muted-foreground">{String(h.holiday_date)}</p>
                      </div>
                      <span className="rounded bg-muted px-2 py-0.5 capitalize text-secondary-foreground">{String(h.holiday_type)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "sessions" ? (
        <Card>
          <CardHeader><CardTitle>Confirmed EOS Login & Activity Sessions</CardTitle></CardHeader>
          <CardContent>
            {initialSessions.length === 0 ? (
              <EmptyState title="No recorded sessions yet" description="Login, activity confirmation, and explicit logout events are recorded here without fabricating missing logout times." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Login At</th>
                      <th className="py-2 pr-3 font-medium">Last Confirmed Activity</th>
                      <th className="py-2 pr-3 font-medium">Logout At</th>
                      <th className="py-2 pr-3 font-medium">Logout Type</th>
                      <th className="py-2 font-medium">State</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {initialSessions.map((s) => (
                      <tr key={String(s.id)}>
                        <td className="py-2 pr-3 tabular-nums">{formatIstTimeLabel(s.login_at as string)} ({String(s.login_at).slice(0, 10)})</td>
                        <td className="py-2 pr-3 tabular-nums">{formatIstTimeLabel(s.last_confirmed_activity_at as string)}</td>
                        <td className="py-2 pr-3 tabular-nums">{s.logout_at ? formatIstTimeLabel(s.logout_at as string) : "Not closed / active"}</td>
                        <td className="py-2 pr-3 capitalize text-muted-foreground">{String(s.logout_type ?? "—").replace(/_/g, " ")}</td>
                        <td className="py-2">{s.is_active ? "Active" : "Ended"}</td>
                      </tr>
                    ))}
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
