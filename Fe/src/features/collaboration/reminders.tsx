"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlarmClock, Bell, CheckCircle2, RotateCcw, Trash2, XCircle } from "lucide-react";
import { toast } from "sonner";
import type { Reminder } from "@esperance/ba";
import type { ReminderEntityType } from "@esperance/ba/shared";
import { Badge, Button, ConfirmDialog, EmptyState, FormField, Input, SelectNative, Textarea } from "@/components/ui/primitives";
import { SearchSelect, type SearchSelectOption } from "@/components/forms/search-select";
import { callAction } from "@/lib/action-result";
import { createReminderAction, deleteReminderAction, editReminderAction, reminderStateAction } from "./actions";

const ENTITY_LABELS: Record<ReminderEntityType, string> = {
  lead: "Lead",
  client: "Client",
  deal: "Deal",
  proposal: "Proposal",
  project: "Project",
  meeting: "Meeting"
};

function entityHref(type: ReminderEntityType, id: string): string {
  switch (type) {
    case "lead":
      return `/leads/${id}`;
    case "client":
      return `/clients/${id}`;
    case "project":
      return `/projects/${id}`;
    case "deal":
      return "/deals";
    case "proposal":
      return "/proposals";
    default:
      return "/meetings";
  }
}

function formatWhen(iso: string) {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(
    new Date(iso)
  );
}

/** `datetime-local` value (local browser time) → ISO string. */
function localInputToIso(value: string): string {
  return new Date(value).toISOString();
}

function defaultLocalInput(hoursAhead = 1): string {
  const d = new Date(Date.now() + hoursAhead * 3600_000);
  d.setMinutes(0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function statusBadge(r: Reminder) {
  if (r.status === "completed") return <Badge tone="success">Completed</Badge>;
  if (r.status === "cancelled") return <Badge tone="neutral">Cancelled</Badge>;
  if (r.overdue) return <Badge tone="danger">Overdue</Badge>;
  if (r.status === "snoozed") return <Badge tone="info">Snoozed</Badge>;
  return <Badge tone="warning">Upcoming</Badge>;
}

export function ReminderList({
  reminders,
  showOwner = false,
  showRecord = true,
  emptyTitle = "No reminders",
  emptyDescription = "Reminders you set on leads, clients and projects appear here."
}: {
  reminders: Reminder[];
  showOwner?: boolean;
  showRecord?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
}) {
  const [items, setItems] = React.useState(reminders);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [deleteId, setDeleteId] = React.useState<string | null>(null);
  const [rescheduleId, setRescheduleId] = React.useState<string | null>(null);
  const [rescheduleAt, setRescheduleAt] = React.useState("");

  React.useEffect(() => setItems(reminders), [reminders]);

  async function run(id: string, op: "complete" | "cancel" | "reopen" | "snooze", minutes?: number) {
    setBusyId(id);
    try {
      const updated = await callAction(reminderStateAction(id, op, minutes));
      setItems((prev) => prev.map((r) => (r.id === id ? updated : r)));
      toast.success(
        op === "complete" ? "Reminder completed." : op === "cancel" ? "Reminder cancelled." : op === "reopen" ? "Reminder reopened." : "Reminder snoozed."
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function reschedule(id: string) {
    if (!rescheduleAt) return;
    setBusyId(id);
    try {
      const updated = await callAction(editReminderAction(id, { remindAt: localInputToIso(rescheduleAt) }));
      setItems((prev) => prev.map((r) => (r.id === id ? updated : r)));
      setRescheduleId(null);
      toast.success("Reminder rescheduled.");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteId) return;
    setBusyId(deleteId);
    try {
      await callAction(deleteReminderAction(deleteId));
      setItems((prev) => prev.filter((r) => r.id !== deleteId));
      setDeleteId(null);
      toast.success("Reminder deleted.");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  if (!items.length) return <EmptyState compact icon={Bell} title={emptyTitle} description={emptyDescription} />;

  return (
    <>
      <ul className="divide-y divide-border rounded-[8px] border border-border bg-card">
        {items.map((r) => {
          const open = r.status === "pending" || r.status === "snoozed";
          const busy = busyId === r.id;
          return (
            <li key={r.id} className="space-y-2 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">{r.title}</p>
                  <p className="text-xs text-secondary-foreground">
                    Due {formatWhen(r.dueAt)}
                    {showOwner ? ` · for ${r.ownerName}` : ""}
                    {r.createdBy !== r.ownerId ? ` · set by ${r.createdByName}` : ""}
                  </p>
                  {showRecord ? (
                    <Link href={entityHref(r.relatedEntityType, r.relatedEntityId)} className="text-xs text-[var(--primary)] hover:underline">
                      Open {ENTITY_LABELS[r.relatedEntityType].toLowerCase()}
                    </Link>
                  ) : null}
                  {r.notes ? <p className="mt-1 whitespace-pre-wrap text-[13px] text-secondary-foreground">{r.notes}</p> : null}
                </div>
                {statusBadge(r)}
              </div>
              {r.canManage ? (
                <div className="flex flex-wrap gap-1">
                  {open ? (
                    <>
                      <Button size="sm" variant="outline" onClick={() => run(r.id, "complete")} disabled={busy}>
                        <CheckCircle2 aria-hidden="true" /> Complete
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => run(r.id, "snooze", 60)} disabled={busy}>
                        <AlarmClock aria-hidden="true" /> Snooze 1h
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => run(r.id, "snooze", 24 * 60)} disabled={busy}>
                        Tomorrow
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setRescheduleId(rescheduleId === r.id ? null : r.id);
                          setRescheduleAt(defaultLocalInput(24));
                        }}
                        disabled={busy}
                      >
                        Reschedule
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => run(r.id, "cancel")} disabled={busy}>
                        <XCircle aria-hidden="true" /> Cancel
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" variant="ghost" onClick={() => run(r.id, "reopen")} disabled={busy}>
                      <RotateCcw aria-hidden="true" /> Reopen
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setDeleteId(r.id)} disabled={busy}>
                    <Trash2 aria-hidden="true" /> Delete
                  </Button>
                </div>
              ) : null}
              {rescheduleId === r.id ? (
                <div className="flex flex-wrap items-end gap-2">
                  <FormField label="New date and time" htmlFor={`resched-${r.id}`}>
                    <Input
                      id={`resched-${r.id}`}
                      type="datetime-local"
                      value={rescheduleAt}
                      onChange={(e) => setRescheduleAt(e.target.value)}
                    />
                  </FormField>
                  <Button size="sm" onClick={() => reschedule(r.id)} loading={busy}>
                    Save
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <ConfirmDialog
        open={Boolean(deleteId)}
        onClose={() => setDeleteId(null)}
        onConfirm={confirmDelete}
        title="Delete this reminder?"
        description="This permanently removes the reminder. To keep a record, cancel it instead."
        confirmLabel="Delete"
        danger
        busy={Boolean(deleteId && busyId === deleteId)}
      />
    </>
  );
}

/**
 * Creates a reminder. On a record page pass `entityType`/`entityId`; on the
 * Reminder Center the user picks a lead or client. Managers may pick one of
 * their reports as the owner (`allowOwnerPick`).
 */
export function ReminderForm({
  entityType,
  entityId,
  allowOwnerPick = false,
  onCreated
}: {
  entityType?: ReminderEntityType;
  entityId?: string;
  allowOwnerPick?: boolean;
  onCreated?: (r: Reminder) => void;
}) {
  const [title, setTitle] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [when, setWhen] = React.useState(defaultLocalInput(1));
  const [pickType, setPickType] = React.useState<"lead" | "client">("lead");
  const [record, setRecord] = React.useState<SearchSelectOption | null>(null);
  const [owner, setOwner] = React.useState<SearchSelectOption | null>(null);
  const [saving, setSaving] = React.useState(false);
  const formId = React.useId();
  const router = useRouter();

  const fixed = Boolean(entityType && entityId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const relatedEntityType = fixed ? entityType! : pickType;
    const relatedEntityId = fixed ? entityId! : record?.value;
    if (!relatedEntityId) {
      toast.error(`Choose a ${pickType} for this reminder.`);
      return;
    }
    if (!when) {
      toast.error("Pick when to be reminded.");
      return;
    }
    setSaving(true);
    try {
      const created = await callAction(
        createReminderAction({
          title,
          notes: notes || null,
          remindAt: localInputToIso(when),
          relatedEntityType,
          relatedEntityId,
          ownerId: owner?.value ?? null
        })
      );
      toast.success("Reminder set.");
      setTitle("");
      setNotes("");
      setRecord(null);
      setOwner(null);
      if (onCreated) onCreated(created);
      else router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-[8px] border border-border bg-card p-3" aria-label="New reminder">
      <FormField label="Reminder" htmlFor={`${formId}-title`} required>
        <Input
          id={`${formId}-title`}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Follow up on proposal"
          maxLength={200}
          required
        />
      </FormField>
      {!fixed ? (
        <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
          <FormField label="Record type" htmlFor={`${formId}-type`}>
            <SelectNative
              id={`${formId}-type`}
              value={pickType}
              onChange={(e) => {
                setPickType(e.target.value as "lead" | "client");
                setRecord(null);
              }}
            >
              <option value="lead">Lead</option>
              <option value="client">Client</option>
            </SelectNative>
          </FormField>
          <FormField label={pickType === "lead" ? "Lead" : "Client"} htmlFor={`${formId}-record`} required>
            <SearchSelect id={`${formId}-record`} kind={pickType} value={record} onChange={setRecord} />
          </FormField>
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Remind me at" htmlFor={`${formId}-when`} required>
          <Input id={`${formId}-when`} type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} required />
        </FormField>
        {allowOwnerPick ? (
          <FormField label="For (optional)" htmlFor={`${formId}-owner`} hint="Leave empty to set it for yourself.">
            <SearchSelect id={`${formId}-owner`} kind="employee" value={owner} onChange={setOwner} placeholder="Myself" />
          </FormField>
        ) : null}
      </div>
      <FormField label="Notes" htmlFor={`${formId}-notes`}>
        <Textarea id={`${formId}-notes`} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} />
      </FormField>
      <div className="flex justify-end">
        <Button type="submit" size="sm" loading={saving} disabled={title.trim().length < 2}>
          Set reminder
        </Button>
      </div>
    </form>
  );
}

/** Reminders block for a record page: list + create. */
export function RecordReminders({
  entityType,
  entityId,
  initialReminders,
  allowOwnerPick
}: {
  entityType: ReminderEntityType;
  entityId: string;
  initialReminders: Reminder[];
  allowOwnerPick: boolean;
}) {
  const [items, setItems] = React.useState(initialReminders);
  React.useEffect(() => setItems(initialReminders), [initialReminders]);
  return (
    <section aria-label="Reminders" className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <Bell className="h-4 w-4" aria-hidden="true" /> Reminders & follow-ups
      </h3>
      <ReminderList
        reminders={items}
        showOwner
        showRecord={false}
        emptyTitle="No open reminders"
        emptyDescription="Set a follow-up so it lands in the Reminder Center and notifications when it is due."
      />
      <ReminderForm
        entityType={entityType}
        entityId={entityId}
        allowOwnerPick={allowOwnerPick}
        onCreated={(r) => setItems((prev) => [...prev, r].sort((a, b) => a.dueAt.localeCompare(b.dueAt)))}
      />
    </section>
  );
}
