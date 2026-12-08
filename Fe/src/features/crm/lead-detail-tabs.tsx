"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { Archive, RotateCcw, Flame, Pencil, PhoneCall, Tags, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { formatDateTime, type LeadPriority, type LeadRecord, type LeadStatus, type LeadTemperature, type LeadWorkflowStatus, type TagRecord } from "@esperance/ba/shared";
import {
  LeadTemperatureBadge,
  PriorityBadge,
  StatusBadge,
  TagList,
  Timeline,
  type TimelineItem
} from "@/components/shared/kpi-card";
import { PrioritySelector, StatusSelector, TemperatureSelector } from "@/components/forms/semantic-selectors";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Button, Card, CardContent, ConfirmDialog, FormField, Input, SelectNative, Textarea, tabButtonClass } from "@/components/ui/primitives";
import {
  archiveLeadAction,
  logActivityAction,
  qualifyLeadAction,
  restoreLeadAction,
  setLeadTagsAction,
  updateLeadPriorityAction,
  updateLeadTemperatureAction,
  updateLeadWorkflowStatusAction
} from "./actions";
import { callAction } from "@/lib/action-result";

const AssignLeadsDrawer = dynamic(() => import("./lead-crud-drawers").then((m) => m.AssignLeadsDrawer), { ssr: false });
const LeadFormDrawer = dynamic(() => import("./lead-crud-drawers").then((m) => m.LeadFormDrawer), { ssr: false });
const ManageTagsDrawer = dynamic(() => import("./tag-selector").then((m) => m.ManageTagsDrawer), { ssr: false });

const TABS = [
  { key: "timeline", label: "Activity Timeline" },
  { key: "overview", label: "Overview & Notes" },
  { key: "meetings", label: "Meetings" },
  { key: "transfers", label: "Transfer History" },
  { key: "assignments", label: "Assignment History" }
] as const;

export function LeadDetailWorkspace({
  lead,
  availableTags,
  timeline,
  meetings,
  transfers,
  assignments,
  employeeNames = {},
  canUpdate,
  canAssign
}: {
  lead: LeadRecord;
  availableTags: TagRecord[];
  timeline: TimelineItem[];
  meetings: Array<Record<string, unknown>>;
  transfers: Array<Record<string, unknown>>;
  assignments: Array<Record<string, unknown>>;
  employeeNames?: Record<string, string>;
  canUpdate: boolean;
  canAssign: boolean;
}) {
  const [tab, setTab] = React.useState<(typeof TABS)[number]["key"]>("timeline");
  const [editOpen, setEditOpen] = React.useState(false);
  const [assignOpen, setAssignOpen] = React.useState(false);
  const [tagsOpen, setTagsOpen] = React.useState(false);
  const [archiveOpen, setArchiveOpen] = React.useState(false);
  const [restoreOpen, setRestoreOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const [qualStatus, setQualStatus] = React.useState<LeadStatus>(lead.status);
  const [qualInterested, setQualInterested] = React.useState<boolean>(lead.interested);
  const [qualFollowUp, setQualFollowUp] = React.useState("");
  const [callNotes, setCallNotes] = React.useState("");
  const [callOutcome, setCallOutcome] = React.useState("connected");

  const handleQualify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    let nextFollowUpAt: string | undefined;
    if (qualFollowUp) {
      const dt = new Date(qualFollowUp);
      if (Number.isNaN(dt.getTime())) {
        toast.error("Please select a valid follow-up date and time.");
        return;
      }
      nextFollowUpAt = dt.toISOString();
    }
    setBusy(true);
    try {
      await callAction(
        qualifyLeadAction(lead.id, {
          status: qualStatus,
          interested: qualInterested,
          nextFollowUpAt
        })
      );
      toast.success("Lead qualification updated.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to qualify lead");
    } finally {
      setBusy(false);
    }
  };

  const handleLogCall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await callAction(
        logActivityAction({
          leadId: lead.id,
          activityType: "call",
          callOutcome,
          workAt: new Date().toISOString(),
          notes: callNotes || `Call logged (${callOutcome})`
        })
      );
      toast.success("Call activity recorded.");
      setCallNotes("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to log call");
    } finally {
      setBusy(false);
    }
  };

  const handleArchive = async (reason: string) => {
    setBusy(true);
    try {
      await callAction(archiveLeadAction(lead.id, reason));
      toast.success(`Lead ${lead.lead_code} archived.`);
      setArchiveOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to archive lead");
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    setBusy(true);
    try {
      await callAction(restoreLeadAction(lead.id));
      toast.success(`Lead ${lead.lead_code} restored.`);
      setRestoreOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to restore lead");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-border bg-card p-3">
        <div className="flex flex-wrap items-center gap-2">
          <LeadTemperatureBadge temperature={lead.temperature ?? lead.status} />
          <StatusBadge value={lead.workflow_status ?? "new"} domain="lead_workflow" />
          <PriorityBadge priority={lead.priority || "medium"} />
          {lead.archived_at ? <StatusBadge value="archived" domain="system" /> : null}
          <TagList tags={lead.tags} maxVisible={6} />
        </div>
        <div className="flex flex-wrap gap-2">
          {canUpdate && !lead.archived_at ? (
            <>
              <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}>
                <Pencil className="h-3.5 w-3.5" /> Edit Lead
              </Button>
              <Button size="sm" variant="outline" onClick={() => setTagsOpen(true)}>
                <Tags className="h-3.5 w-3.5" /> Tags
              </Button>
            </>
          ) : null}
          {canAssign && !lead.archived_at ? (
            <Button size="sm" variant="outline" onClick={() => setAssignOpen(true)}>
              <UserCheck className="h-3.5 w-3.5" /> Assign
            </Button>
          ) : null}
          {canUpdate && !lead.archived_at ? (
            <Button size="sm" variant="outline" onClick={() => setArchiveOpen(true)}>
              <Archive className="h-3.5 w-3.5" /> Archive
            </Button>
          ) : null}
          {canAssign && lead.archived_at ? (
            <Button size="sm" variant="outline" onClick={() => setRestoreOpen(true)}>
              <RotateCcw className="h-3.5 w-3.5" /> Restore Lead
            </Button>
          ) : null}
        </div>
      </div>

      {canUpdate && !lead.archived_at ? (
        <Card>
          <CardContent className="grid gap-3 p-4 text-xs md:grid-cols-3">
            <FormField label="Lead Temperature">
              <TemperatureSelector
                value={lead.temperature ?? lead.status}
                showBadgePreview={false}
                onChange={async (t) => {
                  try {
                    await callAction(updateLeadTemperatureAction(lead.id, t as LeadTemperature));
                    toast.success(`Temperature updated to ${t}.`);
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Failed to update temperature");
                  }
                }}
              />
            </FormField>
            <FormField label="Workflow Status">
              <StatusSelector
                domain="lead_workflow"
                value={lead.workflow_status ?? "new"}
                showBadgePreview={false}
                options={[
                  { value: "new" },
                  { value: "assigned" },
                  { value: "contacted" },
                  { value: "interested" },
                  { value: "follow_up_required" },
                  { value: "qualified" },
                  { value: "nurturing" },
                  { value: "unreachable" },
                  { value: "not_interested" },
                  { value: "disqualified" },
                  { value: "converted" }
                ]}
                onChange={async (next) => {
                  try {
                    await callAction(updateLeadWorkflowStatusAction(lead.id, next as LeadWorkflowStatus));
                    toast.success("Workflow status updated.");
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Failed to update workflow status");
                  }
                }}
              />
            </FormField>
            <FormField label="Priority">
              <PrioritySelector
                value={lead.priority ?? "medium"}
                showBadgePreview={false}
                onChange={async (p) => {
                  try {
                    await callAction(updateLeadPriorityAction(lead.id, p as LeadPriority));
                    toast.success("Priority updated.");
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Failed to update priority");
                  }
                }}
              />
            </FormField>
          </CardContent>
        </Card>
      ) : null}

      {canUpdate && !lead.archived_at ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardContent className="space-y-3 p-4 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-foreground">
                <Flame className="h-3.5 w-3.5 text-[var(--warning)]" /> Qualify & Schedule Follow-Up
              </p>
              <form onSubmit={handleQualify} className="space-y-2.5">
                <div className="grid gap-2 sm:grid-cols-2">
                  <FormField label="Status">
                    <SelectNative value={qualStatus} onChange={(e) => setQualStatus(e.target.value as LeadStatus)}>
                      <option value="cold">Cold</option>
                      <option value="warm">Warm</option>
                      <option value="hot">Hot</option>
                    </SelectNative>
                  </FormField>
                  <FormField label="Next Follow-Up">
                    <Input type="datetime-local" value={qualFollowUp} onChange={(e) => setQualFollowUp(e.target.value)} />
                  </FormField>
                </div>
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={qualInterested}
                    onChange={(e) => setQualInterested(e.target.checked)}
                    className="accent-primary"
                  />
                  Interested (moves to Hot)
                </label>
                <Button type="submit" size="sm" disabled={busy}>Update Qualification</Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-3 p-4 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-foreground">
                <PhoneCall className="h-3.5 w-3.5 text-primary" /> Quick Log Call
              </p>
              <form onSubmit={handleLogCall} className="space-y-2.5">
                <FormField label="Outcome">
                  <SelectNative value={callOutcome} onChange={(e) => setCallOutcome(e.target.value)}>
                    <option value="connected">Connected</option>
                    <option value="interested">Interested</option>
                    <option value="follow_up_scheduled">Follow-Up Scheduled</option>
                    <option value="no_answer">No Answer</option>
                    <option value="busy">Busy</option>
                    <option value="not_interested">Not Interested</option>
                  </SelectNative>
                </FormField>
                <FormField label="Notes">
                  <Textarea rows={2} placeholder="Summary of conversation..." value={callNotes} onChange={(e) => setCallNotes(e.target.value)} />
                </FormField>
                <Button type="submit" size="sm" disabled={busy}>Save Call Log</Button>
              </form>
            </CardContent>
          </Card>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-1 border-b border-border pb-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={tabButtonClass(tab === t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <Card>
        <CardContent className="p-5 text-xs">
          {tab === "timeline" ? <Timeline items={timeline} /> : null}
          {tab === "overview" ? (
            <p className="text-sm text-secondary-foreground whitespace-pre-wrap">
              {lead.notes || "No qualification notes recorded yet."}
            </p>
          ) : null}
          {tab === "meetings" ? (
            meetings.length === 0 ? (
              <p className="text-muted-foreground">No meetings scheduled for this lead.</p>
            ) : (
              <div className="divide-y divide-border">
                {meetings.map((m) => (
                  <div key={String(m.id)} className="flex items-center justify-between py-2.5">
                    <div>
                      <span className="font-medium text-foreground">{String(m.title)}</span>
                      <span className="ml-2"><StatusBadge value={String(m.status)} domain="meeting" /></span>
                    </div>
                    <span className="text-muted-foreground">
                      {formatDateTime(String(m.scheduled_at))}
                    </span>
                  </div>
                ))}
              </div>
            )
          ) : null}
          {tab === "transfers" ? (
            transfers.length === 0 ? (
              <p className="text-muted-foreground">No transfer requests for this lead.</p>
            ) : (
              <div className="divide-y divide-border">
                {transfers.map((t) => (
                  <div key={String(t.id)} className="flex items-center justify-between py-2.5">
                    <span>{String(t.reason)}</span>
                    <StatusBadge value={String(t.status)} domain="transfer" />
                  </div>
                ))}
              </div>
            )
          ) : null}
          {tab === "assignments" ? (
            assignments.length === 0 ? (
              <p className="text-muted-foreground">No assignment changes recorded yet.</p>
            ) : (
              <div className="divide-y divide-border">
                {assignments.map((a) => (
                  <div key={String(a.id)} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <p className="font-medium text-foreground">{String(a.assignment_reason || "Assigned")}</p>
                      <p className="text-[13px] text-muted-foreground">
                        {a.previous_handler_id
                          ? `${employeeNames[String(a.previous_handler_id)] ?? "Previous owner"} → `
                          : "Initial assignment → "}
                        {employeeNames[String(a.new_handler_id)] ?? "Assigned employee"}
                      </p>
                    </div>
                    <span className="text-muted-foreground">
                      {formatDateTime(String(a.created_at))}
                    </span>
                  </div>
                ))}
              </div>
            )
          ) : null}
        </CardContent>
      </Card>

      {editOpen ? <LeadFormDrawer open={editOpen} lead={lead} onClose={() => setEditOpen(false)} /> : null}
      {assignOpen ? <AssignLeadsDrawer open={assignOpen} leadIds={[lead.id]} leadLabel={lead.lead_code} onClose={() => setAssignOpen(false)} /> : null}
      {tagsOpen ? (
        <ManageTagsDrawer
          open={tagsOpen}
          title={`Manage Tags · ${lead.lead_code}`}
          availableTags={availableTags}
          selectedTagIds={(lead.tags ?? []).map((t) => t.id)}
          onClose={() => setTagsOpen(false)}
          onSave={async (tagIds) => {
            await callAction(setLeadTagsAction(lead.id, tagIds));
            toast.success("Lead tags updated.");
          }}
        />
      ) : null}
      <ReasonDialog
        open={archiveOpen}
        title={`Archive ${lead.lead_code}`}
        description="Soft-archives this lead from the active pipeline while preserving activity and attribution history."
        confirmLabel="Archive Lead"
        confirmVariant="danger"
        busy={busy}
        onClose={() => setArchiveOpen(false)}
        onConfirm={handleArchive}
      />
      <ConfirmDialog
        open={restoreOpen}
        title={`Restore ${lead.lead_code}?`}
        description="Returns this lead to the active CRM pipeline."
        confirmLabel="Restore Lead"
        busy={busy}
        onClose={() => setRestoreOpen(false)}
        onConfirm={handleRestore}
      />
    </div>
  );
}

export { LeadDetailWorkspace as LeadDetailTabs };
