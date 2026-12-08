"use client";

import * as React from "react";
import { Calendar, CheckCircle2, Clock, Pencil, PhoneCall, Plus, UserX, XCircle } from "lucide-react";
import { toast } from "sonner";
import { createActivitySchema, evaluateFollowUpTiming, formatDateTime, humanizeValue, scheduleMeetingSchema } from "@esperance/ba/shared-core";
import { PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { SearchSelect, type SearchSelectOption } from "@/components/forms/search-select";
import { Pagination } from "@/components/tables/pagination-bar";
import { useListQueryState } from "@/components/tables/use-list-query-state";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Button, Card, CardContent, ConfirmDialog, Drawer, EmptyState, FormField, Input, SelectNative, Textarea, tabButtonClass } from "@/components/ui/primitives";
import { correctActivityAction, logActivityAction, scheduleMeetingAction, updateMeetingStatusAction } from "./actions";

import { callAction } from "@/lib/action-result";
const ACT_TABS = [
  { key: "today", label: "Today" },
  { key: "upcoming", label: "Upcoming Follow-Ups" },
  { key: "overdue", label: "Overdue" },
  { key: "all", label: "All Activities" }
] as const;

export function ActivitiesView({
  activities,
  total,
  page,
  pageSize,
  view,
  canCorrect = false
}: {
  activities: Array<Record<string, unknown>>;
  total: number;
  page: number;
  pageSize: number;
  view: (typeof ACT_TABS)[number]["key"];
  canCorrect?: boolean;
}) {
  const listState = useListQueryState();
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [correcting, setCorrecting] = React.useState<Record<string, unknown> | null>(null);
  const [corrForm, setCorrForm] = React.useState({ callOutcome: "connected", durationSeconds: "", reason: "" });
  const [saving, setSaving] = React.useState(false);
  const [actError, setActError] = React.useState<string | null>(null);
  const [selectedLead, setSelectedLead] = React.useState<SearchSelectOption | null>(null);
  const [form, setForm] = React.useState({
    activityType: "call",
    callOutcome: "connected",
    durationSeconds: "180",
    scheduledFollowUpAt: "",
    notes: ""
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const durationRaw = form.durationSeconds.trim();
    const durationNum = durationRaw === "" ? null : Number(durationRaw);
    if (durationNum !== null && (!Number.isFinite(durationNum) || durationNum < 0)) {
      setActError("Enter a valid non-negative call duration in seconds.");
      return;
    }

    let scheduledFollowUpAt: string | null = null;
    if (form.scheduledFollowUpAt) {
      const dt = new Date(form.scheduledFollowUpAt);
      if (Number.isNaN(dt.getTime())) {
        setActError("Please select a valid follow-up date and time.");
        return;
      }
      scheduledFollowUpAt = dt.toISOString();
    }

    const parsed = createActivitySchema.safeParse({
      leadId: selectedLead?.value ?? "",
      activityType: form.activityType,
      callOutcome: form.activityType === "call" ? form.callOutcome : null,
      durationSeconds: durationNum === null ? null : Math.round(durationNum),
      workAt: new Date().toISOString(),
      scheduledFollowUpAt,
      notes: form.notes || null
    });

    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || "Please verify the activity details.";
      setActError(msg);
      toast.error(msg);
      return;
    }

    setActError(null);
    setSaving(true);
    try {
      await callAction(logActivityAction(parsed.data));
      toast.success("Activity logged.");
      setDrawerOpen(false);
      setSelectedLead(null);
      setForm((f) => ({ ...f, notes: "", scheduledFollowUpAt: "" }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to log activity");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Activities"
        description="Calls, outreach, and scheduled follow-ups attributed to the performing employee."
        actions={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" /> Log Activity
          </Button>
        }
      />

      <div className="flex flex-wrap gap-1.5 border-b border-border pb-2">
        {ACT_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => listState.update({ view: t.key === "today" ? null : t.key })}
            aria-pressed={view === t.key}
            className={tabButtonClass(view === t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activities.length === 0 ? (
        <EmptyState title="No activities in this view" description="Log a call or import a validated Sales work sheet." />
      ) : (
        <Card>
          <CardContent className="divide-y divide-border p-0 text-sm">
            {activities.map((a) => {
              const followTiming = a.scheduled_follow_up_at
                ? evaluateFollowUpTiming(String(a.scheduled_follow_up_at), {
                    isCompleted: Boolean(a.is_corrected) && !a.scheduled_follow_up_at
                  })
                : null;
              return (
              <div key={String(a.id)} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3.5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground">{humanizeValue(String(a.activity_type))}</span>
                    {a.call_outcome ? <StatusBadge value={String(a.call_outcome)} domain="activity" /> : null}
                    {followTiming && a.scheduled_follow_up_at ? (
                      <StatusBadge value={followTiming.state} domain="activity" />
                    ) : null}
                    {a.is_corrected ? <StatusBadge value="corrected" domain="activity" /> : null}
                  </div>
                  {a.notes ? <p className="mt-1 text-secondary-foreground">{String(a.notes)}</p> : null}
                  {a.correction_reason ? (
                    <p className="mt-0.5 text-xs text-muted-foreground">Correction: {String(a.correction_reason)}</p>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <span className="tabular-nums text-[13px] text-muted-foreground">
                    {formatDateTime(String(a.work_at))}
                  </span>
                  {canCorrect ? (
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Edit activity details"
                      title="Edit activity details"
                      onClick={() => {
                        setCorrecting(a);
                        setCorrForm({
                          callOutcome: String(a.call_outcome || "connected"),
                          durationSeconds: a.duration_seconds != null ? String(a.duration_seconds) : "",
                          reason: ""
                        });
                      }}
                    >
                      <Pencil className="h-[18px] w-[18px]" />
                    </Button>
                  ) : null}
                </div>
              </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      <Pagination page={page} pageSize={pageSize} total={total} pending={listState.pending} />

      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title="Log Activity" description="Records verified work directly against the selected lead.">
        <form onSubmit={handleSubmit} className="space-y-4">
          {actError ? (
            <div role="alert" className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger)]">
              {actError}
            </div>
          ) : null}
          <FormField label="Lead / Client" required>
            <SearchSelect
              kind="lead"
              value={selectedLead}
              onChange={setSelectedLead}
              placeholder="Search lead by code, company, or contact..."
              ariaLabel="Lead or Client"
            />
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Activity Type" required>
              <SelectNative value={form.activityType} onChange={(e) => setForm({ ...form, activityType: e.target.value })}>
                <option value="call">Call</option>
                <option value="email">Email</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="follow_up">Follow-up</option>
              </SelectNative>
            </FormField>
            <FormField label="Call Outcome">
              <SelectNative value={form.callOutcome} onChange={(e) => setForm({ ...form, callOutcome: e.target.value })} disabled={form.activityType !== "call"}>
                <option value="connected">Connected</option>
                <option value="no_answer">No Answer</option>
                <option value="callback">Callback</option>
                <option value="interested">Interested</option>
                <option value="not_interested">Not Interested</option>
              </SelectNative>
            </FormField>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Duration (Seconds)">
              <Input type="number" min={0} value={form.durationSeconds} onChange={(e) => setForm({ ...form, durationSeconds: e.target.value })} />
            </FormField>
            <FormField label="Next Follow-Up">
              <Input type="datetime-local" value={form.scheduledFollowUpAt} onChange={(e) => setForm({ ...form, scheduledFollowUpAt: e.target.value })} />
            </FormField>
          </div>
          <FormField label="Notes">
            <Textarea placeholder="Summary of conversation and next steps..." value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button variant="outline" onClick={() => setDrawerOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>
              <PhoneCall className="h-3.5 w-3.5" /> {saving ? "Saving..." : "Save Activity"}
            </Button>
          </div>
        </form>
      </Drawer>

      <Drawer
        open={Boolean(correcting)}
        onClose={() => setCorrecting(null)}
        title="Correct Logged Activity"
        description="Requires management authorization and records a permanent before/after audit trail."
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!correcting || saving) return;
            if (corrForm.reason.trim().length < 3) {
              toast.error("Correction reason must be at least 3 characters.");
              return;
            }
            setSaving(true);
            try {
              const dur = corrForm.durationSeconds.trim() ? Math.max(0, Math.round(Number(corrForm.durationSeconds))) : null;
              await callAction(
                correctActivityAction(String(correcting.id), {
                  callOutcome: corrForm.callOutcome,
                  durationSeconds: dur,
                  reason: corrForm.reason.trim()
                })
              );
              toast.success("Activity corrected and logged.");
              setCorrecting(null);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Unable to correct activity");
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-4"
        >
          <FormField label="Corrected Call Outcome">
            <SelectNative value={corrForm.callOutcome} onChange={(e) => setCorrForm({ ...corrForm, callOutcome: e.target.value })}>
              <option value="connected">Connected</option>
              <option value="no_answer">No Answer</option>
              <option value="callback">Callback</option>
              <option value="interested">Interested</option>
              <option value="not_interested">Not Interested</option>
            </SelectNative>
          </FormField>
          <FormField label="Duration (Seconds)">
            <Input type="number" min={0} value={corrForm.durationSeconds} onChange={(e) => setCorrForm({ ...corrForm, durationSeconds: e.target.value })} />
          </FormField>
          <FormField label="Audit Reason" required>
            <Textarea required minLength={3} placeholder="Explain correction..." value={corrForm.reason} onChange={(e) => setCorrForm({ ...corrForm, reason: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setCorrecting(null)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Apply Correction"}</Button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}

const MEETING_TABS = [
  { key: "all", label: "All Meetings" },
  { key: "scheduled", label: "Scheduled" },
  { key: "rescheduled", label: "Rescheduled" },
  { key: "completed", label: "Completed" },
  { key: "no_show", label: "No Show" },
  { key: "cancelled", label: "Cancelled" }
] as const;

export function MeetingsView({
  meetings,
  total,
  page,
  pageSize,
  statusFilter
}: {
  meetings: Array<Record<string, unknown>>;
  total: number;
  page: number;
  pageSize: number;
  statusFilter: string;
}) {
  const listState = useListQueryState();
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [cancelMeetingId, setCancelMeetingId] = React.useState<string | null>(null);
  const [reschedTarget, setReschedTarget] = React.useState<{ id: string; title: string } | null>(null);
  const [reschedAt, setReschedAt] = React.useState("");
  const [reschedNotes, setReschedNotes] = React.useState("");
  const [noShowTarget, setNoShowTarget] = React.useState<{ id: string; title: string } | null>(null);
  const [selectedLead, setSelectedLead] = React.useState<SearchSelectOption | null>(null);
  const [form, setForm] = React.useState({
    title: "",
    scheduledAt: "",
    locationOrLink: ""
  });

  const handleSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const scheduledDate = form.scheduledAt ? new Date(form.scheduledAt) : new Date(NaN);
    if (Number.isNaN(scheduledDate.getTime())) {
      toast.error("Please select a valid meeting date and time.");
      return;
    }

    const parsed = scheduleMeetingSchema.safeParse({
      leadId: selectedLead?.value ?? "",
      title: form.title,
      scheduledAt: scheduledDate.toISOString(),
      locationOrLink: form.locationOrLink || undefined
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Please verify meeting fields.");
      return;
    }

    setSaving(true);
    try {
      await callAction(scheduleMeetingAction(parsed.data));
      toast.success("Meeting scheduled.");
      setDrawerOpen(false);
      setForm((f) => ({ ...f, title: "", scheduledAt: "", locationOrLink: "" }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to schedule meeting");
    } finally {
      setSaving(false);
    }
  };

  const handleComplete = async (meetingId: string) => {
    if (saving) return;
    setSaving(true);
    try {
      await callAction(updateMeetingStatusAction(meetingId, {
        status: "completed",
        outcomeNotes: "Marked completed from Meetings workspace"
      }));
      toast.success("Meeting marked completed. Attendance KPI updated.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to mark meeting completed");
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = async (reason: string) => {
    if (!cancelMeetingId) return;
    setSaving(true);
    try {
      await callAction(updateMeetingStatusAction(cancelMeetingId, {
        status: "cancelled",
        cancelledReason: reason
      }));
      toast.success("Meeting cancelled.");
      setCancelMeetingId(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to cancel meeting");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Meetings"
        description="Schedule discovery calls and client demos with deduplicated meeting tracking."
        actions={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Calendar className="h-4 w-4" /> Schedule Meeting
          </Button>
        }
      />

      <div className="flex flex-wrap gap-1.5 border-b border-border pb-2">
        {MEETING_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => listState.update({ status: t.key })}
            aria-pressed={statusFilter === t.key}
            className={tabButtonClass(statusFilter === t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {meetings.length === 0 ? (
        <EmptyState
          title={statusFilter === "all" ? "No meetings scheduled" : "No meetings with this status"}
          description={
            statusFilter === "all"
              ? "Schedule discovery or proposal walkthrough meetings."
              : "Choose another status or view all meetings."
          }
        />
      ) : (
        <Card>
          <CardContent className="divide-y divide-border p-0 text-[13px]">
            {meetings.map((m) => {
              const id = String(m.id);
              const status = String(m.status);
              const canTransition = status === "scheduled" || status === "rescheduled";
              return (
                <div key={id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <p className="text-sm font-medium text-foreground">{String(m.title)}</p>
                    <p className="text-muted-foreground">
                      {formatDateTime(String(m.scheduled_at))}
                      {m.location_or_link ? ` · ${String(m.location_or_link)}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge value={status} domain="meeting" />
                    {canTransition || status === "no_show" ? (
                      <>
                        {canTransition ? (
                          <Button size="sm" variant="outline" disabled={saving} onClick={() => handleComplete(id)}>
                            <CheckCircle2 className="h-4 w-4 text-[var(--success)]" /> Complete
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={saving}
                          onClick={() => {
                            setReschedTarget({ id, title: String(m.title) });
                            setReschedAt("");
                            setReschedNotes("");
                          }}
                        >
                          <Clock className="h-4 w-4" /> Reschedule
                        </Button>
                        {canTransition ? (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={saving}
                              onClick={() => setNoShowTarget({ id, title: String(m.title) })}
                            >
                              <UserX className="h-4 w-4 text-[var(--warning)]" /> No Show
                            </Button>
                            <Button size="sm" variant="ghost" disabled={saving} onClick={() => setCancelMeetingId(id)}>
                              <XCircle className="h-4 w-4 text-[var(--danger)]" /> Cancel
                            </Button>
                          </>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      <Pagination page={page} pageSize={pageSize} total={total} pending={listState.pending} />

      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title="Schedule Meeting">
        <form onSubmit={handleSchedule} className="space-y-4">
          <FormField label="Lead / Client" required>
            <SearchSelect
              kind="lead"
              value={selectedLead}
              onChange={setSelectedLead}
              placeholder="Search lead by code, company, or contact..."
              ariaLabel="Lead or Client"
            />
          </FormField>
          <FormField label="Meeting Title" required>
            <Input required placeholder="Discovery & Requirements Walkthrough" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </FormField>
          <FormField label="Date & Time" required>
            <Input required type="datetime-local" value={form.scheduledAt} onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} />
          </FormField>
          <FormField label="Meeting Link or Location">
            <Input placeholder="https://meet.google.com/..." value={form.locationOrLink} onChange={(e) => setForm({ ...form, locationOrLink: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button variant="outline" onClick={() => setDrawerOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Scheduling..." : "Schedule"}</Button>
          </div>
        </form>
      </Drawer>

      <ReasonDialog
        open={Boolean(cancelMeetingId)}
        title="Cancel Scheduled Meeting"
        description="Provide a brief cancellation reason for the meeting log."
        label="Cancellation Reason"
        confirmLabel="Cancel Meeting"
        confirmVariant="danger"
        busy={saving}
        onClose={() => setCancelMeetingId(null)}
        onConfirm={handleCancel}
      />

      <Drawer
        open={Boolean(reschedTarget)}
        onClose={() => setReschedTarget(null)}
        title={`Reschedule · ${reschedTarget?.title ?? ""}`}
        description="Select the updated date and time for this client meeting."
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!reschedTarget || saving) return;
            const d = reschedAt ? new Date(reschedAt) : new Date(NaN);
            if (Number.isNaN(d.getTime())) {
              toast.error("Please select a valid new date and time.");
              return;
            }
            setSaving(true);
            try {
              await callAction(
                updateMeetingStatusAction(reschedTarget.id, {
                  status: "rescheduled",
                  scheduledAt: d.toISOString(),
                  outcomeNotes: reschedNotes || undefined
                })
              );
              toast.success("Meeting rescheduled.");
              setReschedTarget(null);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Unable to reschedule meeting");
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-4"
        >
          <FormField label="New Date & Time" required>
            <Input type="datetime-local" required value={reschedAt} onChange={(e) => setReschedAt(e.target.value)} />
          </FormField>
          <FormField label="Notes">
            <Textarea placeholder="Reschedule reason or agenda..." value={reschedNotes} onChange={(e) => setReschedNotes(e.target.value)} />
          </FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setReschedTarget(null)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Confirm Reschedule"}</Button>
          </div>
        </form>
      </Drawer>

      <ConfirmDialog
        open={Boolean(noShowTarget)}
        title={`Mark "${noShowTarget?.title ?? ""}" as No Show?`}
        description="Records that attendees did not join; you can reschedule afterward if needed."
        confirmLabel="Mark No Show"
        busy={saving}
        onClose={() => setNoShowTarget(null)}
        onConfirm={async () => {
          if (!noShowTarget || saving) return;
          setSaving(true);
          try {
            await callAction(updateMeetingStatusAction(noShowTarget.id, { status: "no_show" }));
            toast.success("Meeting marked as No Show.");
            setNoShowTarget(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Unable to update meeting");
          } finally {
            setSaving(false);
          }
        }}
      />
    </div>
  );
}
