"use client";

import * as React from "react";
import Link from "next/link";
import {
  Archive,
  CalendarDays,
  CheckCircle2,
  Download,
  ExternalLink,
  Lock,
  MessageSquare,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Tag,
  Trash2,
  Upload,
  X
} from "lucide-react";
import { toast } from "sonner";
import type { TagRecord, WorkItem, WorkItemActivityEntry, WorkItemChecklistItem } from "@esperance/ba";
import { routes, tagColorToSemanticTone } from "@esperance/ba/shared-core";
import {
  Badge,
  Button,
  ConfirmDialog,
  Drawer,
  ErrorState,
  FormField,
  Input,
  ProgressBar,
  SelectNative,
  Skeleton,
  Textarea
} from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { cn } from "@/lib/utils";
import {
  addWorkItemCommentAction,
  deleteWorkItemCommentAction,
  editWorkItemCommentAction,
  getWorkItemDetailAction,
  moveWorkItemAction,
  setWorkItemArchivedAction,
  updateWorkItemAction
} from "./actions";
import { ReviewPanel } from "./review-panel";
import { ALL_LISTS, DUE_TONE, LIST_META, PRIORITY_OPTIONS, dueState, formatDue, newChecklistId, type ListKey } from "./shared";

const RELATED_HREF: Record<NonNullable<WorkItem["relatedEntityType"]>, (id: string) => string> = {
  lead: (id) => routes.lead(id),
  client: (id) => routes.client(id),
  deal: () => routes.deals,
  meeting: () => routes.meetings
};

const REMINDER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "", label: "No reminder" },
  { value: "10", label: "10 minutes before" },
  { value: "30", label: "30 minutes before" },
  { value: "60", label: "1 hour before" },
  { value: "1440", label: "1 day before" }
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Shared Trello/Planner detail drawer: supports full CRUD for personal tasks &
 * calendar events (schedule, tags, attachments, checklist, comments, history).
 */
export function CardDetailDrawer({
  cardId,
  initialItem,
  currentUserId,
  todayIst,
  availableTags = [],
  onClose,
  onItemChange,
  endPositionFor,
  isAdmin = false
}: {
  cardId: string | null;
  initialItem: WorkItem | null;
  currentUserId: string;
  todayIst: string;
  availableTags?: TagRecord[];
  onClose: () => void;
  onItemChange: (item: WorkItem) => void;
  endPositionFor: (listKey: ListKey, excludeId: string) => number;
  isAdmin?: boolean;
}) {
  const [item, setItem] = React.useState<WorkItem | null>(initialItem);
  const [activity, setActivity] = React.useState<WorkItemActivityEntry[] | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);

  React.useEffect(() => {
    setItem(initialItem);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardId]);

  React.useEffect(() => {
    if (!cardId) return;
    let cancelled = false;
    setActivity(null);
    setLoadError(null);
    callAction(getWorkItemDetailAction(cardId))
      .then((res) => {
        if (cancelled) return;
        setItem(res.item);
        setActivity(res.activity);
      })
      .catch((err: Error) => {
        if (!cancelled) setLoadError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [cardId, reloadKey]);

  const refreshActivity = React.useCallback(() => {
    if (!cardId) return;
    callAction(getWorkItemDetailAction(cardId))
      .then((res) => setActivity(res.activity))
      .catch(() => undefined);
  }, [cardId]);

  const commit = React.useCallback(
    async (run: (current: WorkItem) => Promise<WorkItem>, success?: string) => {
      if (!item || saving) return false;
      setSaving(true);
      try {
        const saved = await run(item);
        setItem(saved);
        onItemChange(saved);
        if (success) toast.success(success);
        refreshActivity();
        return true;
      } catch (err) {
        toast.error((err as Error).message);
        if ((err as { code?: string }).code === "CONFLICT") setReloadKey((k) => k + 1);
        return false;
      } finally {
        setSaving(false);
      }
    },
    [item, saving, onItemChange, refreshActivity]
  );

  const save = (patch: Record<string, unknown>, success?: string) =>
    commit((current) => callAction(updateWorkItemAction(current.id, { ...patch, expectedVersion: current.version })), success);

  const open = Boolean(cardId);
  const canEdit = Boolean(item && (item.ownerId === currentUserId || item.createdBy === currentUserId));
  const archived = Boolean(item?.archivedAt);
  const editable = canEdit && !archived;
  const isDone = item?.listKey === "done";
  // Review-required work is completed by the reviewer's approval, not by the assignee.
  const completesByReview = Boolean(item?.reviewRequired && item.reviewStatus !== "approved");

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={item?.title ?? "Work Item"}
      description={
        item
          ? `${item.itemKind === "event" ? "Calendar Event" : "Task"} · In ${LIST_META[item.listKey].label}`
          : undefined
      }
      size="lg"
    >
      {loadError && !item ? (
        <ErrorState title="Unable to open this card" message={loadError} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : !item ? (
        <div className="space-y-4" aria-busy="true">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : (
        <div className="space-y-6">
          {archived ? (
            <div className="flex items-center justify-between gap-3 rounded-[8px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning)]">
              <span>This card is archived. Restore it to edit or move it.</span>
              {canEdit ? (
                <Button
                  size="sm"
                  variant="outline"
                  loading={saving}
                  onClick={() => commit((c) => callAction(setWorkItemArchivedAction(c.id, false)), "Card restored")}
                >
                  <RotateCcw aria-hidden="true" /> Restore
                </Button>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge tone={item.itemKind === "event" ? "emerald" : "brand"}>
                {item.itemKind === "event" ? "Event" : "Task"}
              </Badge>
              {item.assignedByName ? <Badge tone="purple">Assigned by {item.assignedByName}</Badge> : null}
              {item.isPrivate ? (
                <Badge tone="neutral">
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" /> Private
                </Badge>
              ) : null}
              {item.dueDate ? (
                <Badge tone={DUE_TONE[dueState(item, todayIst)]}>
                  <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                  {formatDue(item.dueDate, item.dueTime, todayIst)}
                </Badge>
              ) : null}
              {item.relatedEntityType && item.relatedEntityId ? (
                <Link
                  href={RELATED_HREF[item.relatedEntityType](item.relatedEntityId)}
                  className="inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline"
                >
                  {item.relatedRecordLabel ?? `Open related ${item.relatedEntityType}`}
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              ) : null}
            </div>

            {editable && !completesByReview ? (
              <Button
                size="sm"
                variant={isDone ? "outline" : "primary"}
                disabled={saving}
                onClick={() => {
                  const targetList: ListKey = isDone ? "todo" : "done";
                  void commit(
                    (c) =>
                      callAction(
                        moveWorkItemAction(c.id, {
                          expectedVersion: c.version,
                          listKey: targetList,
                          position: endPositionFor(targetList, c.id)
                        })
                      ),
                    isDone ? "Reopened to To Do" : "Marked completed"
                  );
                }}
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                {isDone ? "Reopen Task" : "Mark Completed"}
              </Button>
            ) : null}
          </div>

          <ReviewPanel
            item={item}
            currentUserId={currentUserId}
            isAdmin={isAdmin}
            todayIst={todayIst}
            onItemChange={(next) => {
              setItem(next);
              onItemChange(next);
              refreshActivity();
            }}
          />

          <TitleEditor item={item} disabled={!editable || saving} onSave={(title) => save({ title }, "Title updated")} />

          <div className="grid gap-4 sm:grid-cols-3">
            <FormField label="Status / List" htmlFor="card-list">
              <SelectNative
                id="card-list"
                value={item.listKey}
                disabled={!editable || saving}
                onChange={(e) => {
                  const listKey = e.target.value as ListKey;
                  void commit(
                    (c) =>
                      callAction(
                        moveWorkItemAction(c.id, { expectedVersion: c.version, listKey, position: endPositionFor(listKey, c.id) })
                      ),
                    `Moved to ${LIST_META[listKey].label}`
                  );
                }}
              >
                {ALL_LISTS.map((k) => (
                  <option key={k} value={k}>
                    {LIST_META[k].label}
                  </option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Priority" htmlFor="card-priority">
              <SelectNative
                id="card-priority"
                value={item.priority}
                disabled={!editable || saving}
                onChange={(e) => void save({ priority: e.target.value }, "Priority updated")}
              >
                {PRIORITY_OPTIONS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Reminder" htmlFor="card-reminder">
              <SelectNative
                id="card-reminder"
                value={item.reminderMinutes == null ? "" : String(item.reminderMinutes)}
                disabled={!editable || saving || !item.dueDate}
                onChange={(e) =>
                  void save({ reminderMinutes: e.target.value ? Number(e.target.value) : null }, "Reminder updated")
                }
              >
                {REMINDER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </SelectNative>
            </FormField>
          </div>

          <ScheduleEditor item={item} disabled={!editable || saving} onSave={(patch) => save(patch, "Schedule updated")} />

          {item.ownerId === item.createdBy ? (
            <label className="flex w-fit items-center gap-2 text-xs font-medium text-foreground">
              <input
                id="card-private"
                type="checkbox"
                className="h-4 w-4 accent-[var(--primary)]"
                checked={item.isPrivate}
                disabled={!editable || saving}
                onChange={(e) => void save({ isPrivate: e.target.checked }, e.target.checked ? "Marked private" : "Visible to your manager")}
              />
              Private note (hidden from manager)
            </label>
          ) : null}

          {availableTags.length > 0 ? (
            <TagPickerSection
              item={item}
              availableTags={availableTags}
              disabled={!editable || saving}
              onSaveTags={(tagIds) => save({ tagIds }, "Tags updated")}
            />
          ) : null}

          <DescriptionEditor item={item} disabled={!editable || saving} onSave={(description) => save({ description }, "Description saved")} />

          <ChecklistEditor item={item} disabled={!editable} busy={saving} onSave={(checklist) => save({ checklist })} />

          <AttachmentsSection
            item={item}
            editable={editable}
            busy={saving}
            onUpdated={(nextItem) => {
              setItem(nextItem);
              onItemChange(nextItem);
              refreshActivity();
            }}
            onRemoveAttachment={(fileId) =>
              save({ attachmentIds: item.attachmentIds.filter((id) => id !== fileId) }, "Attachment removed")
            }
          />

          <CommentsSection cardId={item.id} activity={activity} canComment={!archived} onChanged={refreshActivity} />

          {canEdit && !archived ? (
            <div className="flex justify-end border-t border-border pt-4">
              <ArchiveButton
                busy={saving}
                onConfirm={() => commit((c) => callAction(setWorkItemArchivedAction(c.id, true)), "Card archived")}
              />
            </div>
          ) : null}
        </div>
      )}
    </Drawer>
  );
}

function TitleEditor({ item, disabled, onSave }: { item: WorkItem; disabled: boolean; onSave: (title: string) => Promise<boolean> }) {
  const [value, setValue] = React.useState(item.title);
  React.useEffect(() => setValue(item.title), [item.title]);
  const commit = async () => {
    const trimmed = value.trim();
    if (!trimmed) {
      toast.error("Title is required.");
      setValue(item.title);
      return;
    }
    if (trimmed !== item.title) {
      const ok = await onSave(trimmed);
      if (!ok) setValue(item.title);
    }
  };
  return (
    <FormField label="Title" htmlFor="card-title">
      <Input
        id="card-title"
        value={value}
        maxLength={200}
        disabled={disabled}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            (e.target as HTMLInputElement).blur();
          } else if (e.key === "Escape") {
            e.stopPropagation();
            setValue(item.title);
          }
        }}
        className="h-10 text-[15px] font-semibold"
      />
    </FormField>
  );
}

function ScheduleEditor({
  item,
  disabled,
  onSave
}: {
  item: WorkItem;
  disabled: boolean;
  onSave: (patch: Record<string, unknown>) => Promise<boolean>;
}) {
  return (
    <div className="space-y-2 rounded-[8px] border border-border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13px] font-semibold text-foreground">Schedule (IST)</span>
        <label className="flex items-center gap-1.5 text-xs text-secondary-foreground">
          <input
            type="checkbox"
            className="h-3.5 w-3.5 accent-[var(--primary)]"
            checked={item.isAllDay}
            disabled={disabled || !item.dueDate}
            onChange={(e) =>
              void onSave({
                isAllDay: e.target.checked,
                dueTime: e.target.checked ? null : item.dueTime ?? "10:00",
                endTime: e.target.checked ? null : item.endTime ?? "11:00"
              })
            }
          />
          All-day
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <FormField label="Start Date" htmlFor="card-start">
          <Input
            id="card-start"
            type="date"
            value={item.startDate ?? item.dueDate ?? ""}
            disabled={disabled}
            onChange={(e) => {
              const nextStart = e.target.value || null;
              const nextDue = item.dueDate && nextStart && item.dueDate < nextStart ? nextStart : (item.dueDate ?? nextStart);
              void onSave({ startDate: nextStart, dueDate: nextDue });
            }}
          />
        </FormField>
        <FormField label="Due / End Date" htmlFor="card-due">
          <div className="flex gap-1">
            <Input
              id="card-due"
              type="date"
              value={item.dueDate ?? ""}
              disabled={disabled}
              onChange={(e) => {
                const nextDue = e.target.value || null;
                void onSave({
                  dueDate: nextDue,
                  startDate: nextDue && item.startDate && item.startDate > nextDue ? nextDue : item.startDate,
                  dueTime: nextDue ? item.dueTime : null,
                  endTime: nextDue ? item.endTime : null
                });
              }}
            />
            {item.dueDate ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Clear due date"
                title="Clear due date"
                disabled={disabled}
                onClick={() => void onSave({ startDate: null, dueDate: null, dueTime: null, endTime: null, isAllDay: true })}
              >
                <X aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        </FormField>
        <FormField label="Start Time" htmlFor="card-start-time">
          <Input
            id="card-start-time"
            aria-label="Start time (IST)"
            type="time"
            value={item.dueTime ?? ""}
            disabled={disabled || !item.dueDate || item.isAllDay}
            onChange={(e) =>
              void onSave({
                dueDate: item.dueDate,
                dueTime: e.target.value || null,
                isAllDay: !e.target.value
              })
            }
          />
        </FormField>
        <FormField label="End Time" htmlFor="card-end-time">
          <Input
            id="card-end-time"
            aria-label="End time (IST)"
            type="time"
            value={item.endTime ?? ""}
            disabled={disabled || !item.dueDate || item.isAllDay || !item.dueTime}
            onChange={(e) =>
              void onSave({
                dueDate: item.dueDate,
                dueTime: item.dueTime,
                endTime: e.target.value || null
              })
            }
          />
        </FormField>
      </div>
    </div>
  );
}

function TagPickerSection({
  item,
  availableTags,
  disabled,
  onSaveTags
}: {
  item: WorkItem;
  availableTags: TagRecord[];
  disabled: boolean;
  onSaveTags: (tagIds: string[]) => Promise<boolean>;
}) {
  const [picking, setPicking] = React.useState(false);
  const activeIds = new Set(item.tagIds);

  const toggle = (tagId: string) => {
    const next = activeIds.has(tagId) ? item.tagIds.filter((id) => id !== tagId) : [...item.tagIds, tagId];
    void onSaveTags(next);
  };

  return (
    <section aria-label="Task tags" className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
          <Tag className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Tags
        </span>
        {!disabled ? (
          <Button variant="ghost" size="sm" onClick={() => setPicking((v) => !v)}>
            {picking ? "Done" : "+ Manage tags"}
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {item.tags.length === 0 ? (
          <span className="text-xs text-muted-foreground">No tags assigned.</span>
        ) : (
          item.tags.map((t) => (
            <Badge key={t.id} tone={tagColorToSemanticTone(t.color)}>
              {t.name}
            </Badge>
          ))
        )}
      </div>
      {picking && !disabled ? (
        <div className="flex flex-wrap gap-1.5 rounded-[8px] border border-border bg-muted/30 p-2.5">
          {availableTags.map((t) => {
            const selected = activeIds.has(t.id);
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => toggle(t.id)}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                  selected
                    ? "border-primary bg-accent text-accent-foreground"
                    : "border-border bg-card text-secondary-foreground hover:bg-[var(--hover-bg)]"
                )}
              >
                {selected ? "✓ " : "+ "}
                {t.name}
              </button>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

function DescriptionEditor({ item, disabled, onSave }: { item: WorkItem; disabled: boolean; onSave: (d: string) => Promise<boolean> }) {
  const [value, setValue] = React.useState(item.description ?? "");
  React.useEffect(() => setValue(item.description ?? ""), [item.description]);
  const dirty = value !== (item.description ?? "");
  return (
    <FormField label="Description" htmlFor="card-description">
      <Textarea
        id="card-description"
        value={value}
        maxLength={5000}
        disabled={disabled}
        placeholder="Add details, context or next steps…"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && dirty) {
            e.stopPropagation();
            setValue(item.description ?? "");
          }
        }}
      />
      {dirty ? (
        <div className="flex gap-2">
          <Button size="sm" disabled={disabled} onClick={() => void onSave(value)}>
            Save
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setValue(item.description ?? "")}>
            Cancel
          </Button>
        </div>
      ) : null}
    </FormField>
  );
}

function ChecklistEditor({
  item,
  disabled,
  busy,
  onSave
}: {
  item: WorkItem;
  disabled: boolean;
  busy: boolean;
  onSave: (checklist: WorkItemChecklistItem[]) => Promise<boolean>;
}) {
  const [draft, setDraft] = React.useState("");
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editText, setEditText] = React.useState("");
  const list = item.checklist;
  const doneCount = list.filter((c) => c.done).length;

  const add = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    if (list.length >= 50) {
      toast.error("A checklist can have at most 50 items.");
      return;
    }
    if (await onSave([...list, { id: newChecklistId(), text, done: false }])) setDraft("");
  };
  const move = (idx: number, dir: -1 | 1) => {
    const next = [...list];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target]!, next[idx]!];
    void onSave(next);
  };

  return (
    <section aria-labelledby="checklist-heading" className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 id="checklist-heading" className="text-[13px] font-semibold text-foreground">
          Checklist
        </h3>
        {list.length ? (
          <span className="text-xs tabular-nums text-muted-foreground">
            {doneCount} of {list.length} completed
          </span>
        ) : null}
      </div>
      {list.length ? <ProgressBar value={doneCount} max={list.length} tone={doneCount === list.length ? "success" : "brand"} /> : null}
      <ul className="space-y-1">
        {list.map((c, idx) => (
          <li key={c.id} className="group flex items-center gap-2 rounded-[6px] px-1 py-1 hover:bg-[var(--hover-bg)]">
            <input
              type="checkbox"
              aria-label={`Mark "${c.text}" ${c.done ? "not done" : "done"}`}
              className="h-4 w-4 shrink-0 accent-[var(--primary)]"
              checked={c.done}
              disabled={disabled || busy}
              onChange={() => void onSave(list.map((x) => (x.id === c.id ? { ...x, done: !x.done } : x)))}
            />
            {editingId === c.id ? (
              <Input
                autoFocus
                aria-label="Checklist item"
                value={editText}
                maxLength={300}
                onChange={(e) => setEditText(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const text = editText.trim();
                    if (text && (await onSave(list.map((x) => (x.id === c.id ? { ...x, text } : x))))) setEditingId(null);
                  } else if (e.key === "Escape") {
                    e.stopPropagation();
                    setEditingId(null);
                  }
                }}
                onBlur={() => setEditingId(null)}
                className="h-8"
              />
            ) : (
              <span className={cn("flex-1 text-sm", c.done && "text-muted-foreground line-through")}>{c.text}</span>
            )}
            {!disabled && editingId !== c.id ? (
              <span className="flex shrink-0 items-center opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                <Button variant="ghost" size="icon-sm" aria-label={`Move "${c.text}" up`} title="Move up" disabled={idx === 0 || busy} onClick={() => move(idx, -1)}>
                  <span aria-hidden="true">↑</span>
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label={`Move "${c.text}" down`} title="Move down" disabled={idx === list.length - 1 || busy} onClick={() => move(idx, 1)}>
                  <span aria-hidden="true">↓</span>
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Edit "${c.text}"`}
                  title="Edit"
                  disabled={busy}
                  onClick={() => {
                    setEditingId(c.id);
                    setEditText(c.text);
                  }}
                >
                  <Pencil aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove "${c.text}"`}
                  title="Remove"
                  disabled={busy}
                  onClick={() => void onSave(list.filter((x) => x.id !== c.id))}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {!disabled ? (
        <div className="flex gap-2">
          <Input
            aria-label="New checklist item"
            placeholder="Add an item"
            value={draft}
            maxLength={300}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void add();
              }
            }}
          />
          <Button variant="outline" onClick={() => void add()} disabled={!draft.trim() || busy}>
            <Plus aria-hidden="true" /> Add
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function AttachmentsSection({
  item,
  editable,
  busy,
  onUpdated,
  onRemoveAttachment
}: {
  item: WorkItem;
  editable: boolean;
  busy: boolean;
  onUpdated: (item: WorkItem) => void;
  onRemoveAttachment: (fileId: string) => Promise<boolean>;
}) {
  const [uploading, setUploading] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const handleUpload = async (file: File) => {
    if (uploading) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.set("workItemId", item.id);
      fd.set("file", file);
      const res = await fetch("/api/workspace/attachments", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || "Attachment upload failed.");
      onUpdated(data.item as WorkItem);
      toast.success(`Attached "${file.name}".`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to attach file.");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handleDownload = async (fileId: string, filename: string) => {
    try {
      const res = await fetch(`/api/files/download?fileId=${encodeURIComponent(fileId)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || "Unable to access file.");
      if (data.downloadUrl) {
        window.open(String(data.downloadUrl), "_blank", "noopener,noreferrer");
      } else {
        toast.info(`File "${filename}" is stored in local preview metadata.`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Download failed.");
    }
  };

  return (
    <section aria-labelledby="attachments-heading" className="space-y-2.5">
      <div className="flex items-center justify-between">
        <h3 id="attachments-heading" className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
          <Paperclip className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          Attachments {item.attachments.length ? `(${item.attachments.length})` : ""}
        </h3>
        {editable ? (
          <>
            <input
              ref={inputRef}
              type="file"
              accept=".pdf,.csv,.xls,.xlsx,.png,.jpg,.jpeg"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUpload(file);
              }}
            />
            <Button size="sm" variant="outline" loading={uploading} disabled={busy} onClick={() => inputRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" aria-hidden="true" /> Attach file
            </Button>
          </>
        ) : null}
      </div>
      {item.attachments.length === 0 ? (
        <p className="text-xs text-muted-foreground">No attachments yet (PDF, CSV, Excel, PNG, or JPG up to 15 MB).</p>
      ) : (
        <ul className="divide-y divide-border rounded-[8px] border border-border bg-card">
          {item.attachments.map((att) => (
            <li key={att.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
              <div className="min-w-0">
                <p className="truncate font-medium text-foreground">{att.originalFilename}</p>
                <p className="text-muted-foreground">{formatBytes(att.sizeBytes)}</p>
              </div>
              <div className="flex items-center gap-1">
                <Button size="sm" variant="ghost" onClick={() => void handleDownload(att.id, att.originalFilename)}>
                  <Download className="h-3.5 w-3.5" aria-hidden="true" /> Open
                </Button>
                {editable ? (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove ${att.originalFilename}`}
                    disabled={busy}
                    onClick={() => void onRemoveAttachment(att.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CommentsSection({
  cardId,
  activity,
  canComment,
  onChanged
}: {
  cardId: string;
  activity: WorkItemActivityEntry[] | null;
  canComment: boolean;
  onChanged: () => void;
}) {
  const [body, setBody] = React.useState("");
  const [posting, setPosting] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editBody, setEditBody] = React.useState("");
  const [savingEdit, setSavingEdit] = React.useState(false);
  const [deleteId, setDeleteId] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  const post = async () => {
    if (!body.trim() || posting) return;
    setPosting(true);
    try {
      await callAction(addWorkItemCommentAction(cardId, body));
      setBody("");
      onChanged();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setPosting(false);
    }
  };

  return (
    <section aria-labelledby="activity-heading" className="space-y-3">
      <h3 id="activity-heading" className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
        <MessageSquare className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Comments & activity
      </h3>
      {canComment ? (
        <div className="space-y-2">
          <Textarea
            aria-label="Write a comment"
            placeholder="Write a comment…"
            value={body}
            maxLength={4000}
            className="min-h-[64px]"
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void post();
              }
            }}
          />
          <Button size="sm" onClick={() => void post()} loading={posting} disabled={!body.trim()}>
            Comment
          </Button>
        </div>
      ) : null}
      {activity === null ? (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : activity.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">No comments yet.</p>
      ) : (
        <ol className="space-y-3">
          {activity.map((a) => (
            <li key={a.id} className={cn("text-sm", a.kind === "event" && "text-[13px] text-secondary-foreground")}>
              <div className="flex items-baseline justify-between gap-2">
                <p>
                  <span className="font-medium text-foreground">{a.authorName}</span>{" "}
                  {a.kind === "event" ? <span>{a.body}</span> : null}
                </p>
                <time className="shrink-0 text-xs text-muted-foreground" dateTime={a.createdAt}>
                  {new Date(a.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                </time>
              </div>
              {a.kind === "comment" ? (
                editingId === a.id ? (
                  <div className="mt-1 space-y-2">
                    <Textarea aria-label="Edit comment" value={editBody} maxLength={4000} onChange={(e) => setEditBody(e.target.value)} className="min-h-[64px]" />
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        loading={savingEdit}
                        disabled={!editBody.trim() || savingEdit}
                        onClick={async () => {
                          if (savingEdit) return;
                          setSavingEdit(true);
                          try {
                            await callAction(editWorkItemCommentAction(a.id, editBody));
                            setEditingId(null);
                            onChanged();
                          } catch (err) {
                            toast.error((err as Error).message);
                          } finally {
                            setSavingEdit(false);
                          }
                        }}
                      >
                        Save
                      </Button>
                      <Button size="sm" variant="ghost" disabled={savingEdit} onClick={() => setEditingId(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="mt-1 whitespace-pre-wrap rounded-[6px] border border-border bg-card px-3 py-2 text-foreground">{a.body}</p>
                    <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
                      {a.editedAt ? <span>Edited</span> : null}
                      {a.canEdit ? (
                        <>
                          <button
                            type="button"
                            className="hover:text-foreground hover:underline"
                            onClick={() => {
                              setEditingId(a.id);
                              setEditBody(a.body);
                            }}
                          >
                            Edit
                          </button>
                          <button type="button" className="hover:text-[var(--danger)] hover:underline" onClick={() => setDeleteId(a.id)}>
                            Delete
                          </button>
                        </>
                      ) : null}
                    </div>
                  </>
                )
              ) : null}
            </li>
          ))}
        </ol>
      )}
      <ConfirmDialog
        open={deleteId !== null}
        onClose={() => setDeleteId(null)}
        title="Delete comment?"
        description="The comment is removed for everyone who can see this card. The card's history of changes is kept."
        confirmLabel="Delete"
        danger
        busy={deleting}
        onConfirm={async () => {
          if (!deleteId) return;
          setDeleting(true);
          try {
            await callAction(deleteWorkItemCommentAction(deleteId));
            setDeleteId(null);
            onChanged();
          } catch (err) {
            toast.error((err as Error).message);
          } finally {
            setDeleting(false);
          }
        }}
      />
    </section>
  );
}

function ArchiveButton({ busy, onConfirm }: { busy: boolean; onConfirm: () => Promise<boolean> }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} disabled={busy}>
        <Archive aria-hidden="true" /> Archive card
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Archive this card?"
        description="It leaves your board and Inbox. You can restore it from Inbox → Archived at any time. Any related lead, client or deal is not affected."
        confirmLabel="Archive"
        busy={busy}
        onConfirm={async () => {
          if (await onConfirm()) setOpen(false);
        }}
      />
    </>
  );
}
