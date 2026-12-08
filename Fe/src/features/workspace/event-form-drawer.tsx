"use client";

import * as React from "react";
import { toast } from "sonner";
import type { CalendarEmployeeOption, TagRecord, WorkItem } from "@esperance/ba";
import { type WorkItemKind, type WorkItemListKey } from "@esperance/ba/shared-core";
import { SearchSelect, type SearchSelectOption } from "@/components/forms/search-select";
import { Button, Drawer, FormField, Input, SelectNative, Textarea } from "@/components/ui/primitives";
import { PRIORITY_OPTIONS, LIST_META } from "./shared";

export interface EventFormDefaults {
  startDate: string;
  dueDate: string;
  dueTime?: string | null;
  endTime?: string | null;
  isAllDay?: boolean;
  itemKind?: WorkItemKind;
  listKey?: WorkItemListKey;
  customListId?: string | null;
}

export function EventFormDrawer({
  open,
  defaults,
  todayIst,
  currentUserId,
  employees = [],
  availableTags = [],
  onClose,
  onCreate
}: {
  open: boolean;
  defaults: EventFormDefaults | null;
  todayIst: string;
  currentUserId: string;
  employees?: CalendarEmployeeOption[];
  availableTags?: TagRecord[];
  onClose: () => void;
  onCreate: (input: {
    title: string;
    listKey: WorkItemListKey;
    itemKind: WorkItemKind;
    description?: string | null;
    priority: WorkItem["priority"];
    startDate?: string | null;
    dueDate?: string | null;
    dueTime?: string | null;
    endTime?: string | null;
    isAllDay?: boolean;
    reminderMinutes?: number | null;
    customListId?: string | null;
    tagIds?: string[];
    ownerId?: string | null;
    relatedEntityType?: WorkItem["relatedEntityType"];
    relatedEntityId?: string | null;
    isPrivate?: boolean;
  }) => Promise<WorkItem | null>;
}) {
  const [saving, setSaving] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [itemKind, setItemKind] = React.useState<WorkItemKind>("event");
  const [listKey, setListKey] = React.useState<WorkItemListKey>("todo");
  const [startDate, setStartDate] = React.useState(todayIst);
  const [dueDate, setDueDate] = React.useState(todayIst);
  const [isAllDay, setIsAllDay] = React.useState(true);
  const [startTime, setStartTime] = React.useState("10:00");
  const [endTime, setEndTime] = React.useState("11:00");
  const [priority, setPriority] = React.useState<WorkItem["priority"]>("medium");
  const [reminderMinutes, setReminderMinutes] = React.useState<string>("");
  const [description, setDescription] = React.useState("");
  const [ownerId, setOwnerId] = React.useState(currentUserId);
  const [relatedKind, setRelatedKind] = React.useState<"none" | "lead" | "client">("none");
  const [relatedOption, setRelatedOption] = React.useState<SearchSelectOption | null>(null);
  const [selectedTags, setSelectedTags] = React.useState<string[]>([]);
  const [isPrivate, setIsPrivate] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    const d = defaults;
    setTitle("");
    setItemKind(d?.itemKind ?? "event");
    setListKey(d?.listKey ?? "todo");
    setStartDate(d?.startDate ?? todayIst);
    setDueDate(d?.dueDate ?? todayIst);
    const hasTime = Boolean(d?.dueTime);
    setIsAllDay(d?.isAllDay !== undefined ? d.isAllDay : !hasTime);
    setStartTime(d?.dueTime ?? "10:00");
    setEndTime(d?.endTime ?? "11:00");
    setPriority("medium");
    setReminderMinutes("");
    setDescription("");
    setOwnerId(currentUserId);
    setRelatedKind("none");
    setRelatedOption(null);
    setSelectedTags([]);
    setIsPrivate(false);
  }, [open, defaults, todayIst, currentUserId]);

  const toggleTag = (id: string) => {
    setSelectedTags((prev) => (prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const trimmed = title.trim();
    if (!trimmed) {
      toast.error("Please enter a title.");
      return;
    }
    if (startDate && dueDate && startDate > dueDate) {
      toast.error("End date must be on or after the start date.");
      return;
    }
    if (!isAllDay && (!startTime || (endTime && endTime < startTime))) {
      toast.error("End time must be after start time.");
      return;
    }

    setSaving(true);
    try {
      const created = await onCreate({
        title: trimmed,
        listKey,
        itemKind,
        description: description.trim() || null,
        priority,
        startDate: startDate || null,
        dueDate: dueDate || startDate || null,
        dueTime: !isAllDay && (dueDate || startDate) ? startTime : null,
        endTime: !isAllDay && (dueDate || startDate) ? endTime : null,
        isAllDay,
        reminderMinutes: reminderMinutes ? Number(reminderMinutes) : null,
        customListId: defaults?.customListId ?? null,
        tagIds: selectedTags,
        ownerId: ownerId !== currentUserId ? ownerId : null,
        relatedEntityType: relatedKind !== "none" && relatedOption ? relatedKind : null,
        relatedEntityId: relatedKind !== "none" && relatedOption ? relatedOption.value : null,
        isPrivate: ownerId === currentUserId ? isPrivate : false
      });
      if (created) {
        toast.success(itemKind === "event" ? "Event scheduled." : "Task added.");
        onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={itemKind === "event" ? "Create Calendar Event" : "Create Work Task"}
      description="Synced automatically across Planner, Board, and My Workspace."
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <FormField label="Event Type" htmlFor="ev-kind">
            <SelectNative
              id="ev-kind"
              value={itemKind}
              onChange={(e) => setItemKind(e.target.value as WorkItemKind)}
            >
              <option value="event">Scheduled Event</option>
              <option value="task">Personal Task</option>
              <option value="reminder">Reminder</option>
            </SelectNative>
          </FormField>
          <FormField label="Board Status" htmlFor="ev-list">
            <SelectNative
              id="ev-list"
              value={listKey}
              onChange={(e) => setListKey(e.target.value as WorkItemListKey)}
            >
              {(["todo", "in_progress", "waiting", "blocked", "inbox"] as const).map((k) => (
                <option key={k} value={k}>
                  {LIST_META[k].label}
                </option>
              ))}
            </SelectNative>
          </FormField>
          <FormField label="Priority" htmlFor="ev-priority">
            <SelectNative
              id="ev-priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as WorkItem["priority"])}
            >
              {PRIORITY_OPTIONS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </SelectNative>
          </FormField>
        </div>

        <FormField label="Title" htmlFor="ev-title" required>
          <Input
            id="ev-title"
            autoFocus
            required
            maxLength={200}
            placeholder={itemKind === "event" ? "e.g., Q1 Account Review Prep" : "e.g., Prepare follow-up deck"}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </FormField>

        <div className="space-y-3 rounded-[8px] border border-border bg-muted/30 p-3">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-foreground">Date & Time (IST)</span>
            <label className="flex items-center gap-2 text-xs font-medium text-foreground">
              <input
                type="checkbox"
                checked={isAllDay}
                onChange={(e) => setIsAllDay(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--primary)]"
              />
              All-day
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <FormField label="Start Date" htmlFor="ev-start-date">
              <Input
                id="ev-start-date"
                type="date"
                value={startDate}
                onChange={(e) => {
                  const val = e.target.value;
                  setStartDate(val);
                  if (val && (!dueDate || dueDate < val)) setDueDate(val);
                }}
              />
            </FormField>
            <FormField label="End / Due Date" htmlFor="ev-due-date">
              <Input
                id="ev-due-date"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </FormField>
            <FormField label="Start Time" htmlFor="ev-start-time">
              <Input
                id="ev-start-time"
                type="time"
                disabled={isAllDay}
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </FormField>
            <FormField label="End Time" htmlFor="ev-end-time">
              <Input
                id="ev-end-time"
                type="time"
                disabled={isAllDay}
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </FormField>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Reminder" htmlFor="ev-reminder">
            <SelectNative
              id="ev-reminder"
              value={reminderMinutes}
              onChange={(e) => setReminderMinutes(e.target.value)}
            >
              <option value="">None</option>
              <option value="10">10 minutes before</option>
              <option value="30">30 minutes before</option>
              <option value="60">1 hour before</option>
              <option value="1440">1 day before</option>
            </SelectNative>
          </FormField>

          {employees.length > 1 ? (
            <FormField label="Assigned Employee" htmlFor="ev-assignee">
              <SelectNative
                id="ev-assignee"
                value={ownerId}
                onChange={(e) => setOwnerId(e.target.value)}
              >
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.fullName} {emp.id === currentUserId ? "(Me)" : `(${emp.role.toUpperCase()})`}
                  </option>
                ))}
              </SelectNative>
            </FormField>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <FormField label="Related Record" htmlFor="ev-rel-kind">
            <SelectNative
              id="ev-rel-kind"
              value={relatedKind}
              onChange={(e) => {
                setRelatedKind(e.target.value as "none" | "lead" | "client");
                setRelatedOption(null);
              }}
            >
              <option value="none">None</option>
              <option value="lead">Lead</option>
              <option value="client">Client</option>
            </SelectNative>
          </FormField>
          {relatedKind !== "none" ? (
            <FormField label={relatedKind === "lead" ? "Select Lead" : "Select Client"} className="sm:col-span-2">
              <SearchSelect
                kind={relatedKind}
                value={relatedOption}
                onChange={setRelatedOption}
                placeholder={`Search ${relatedKind}...`}
                ariaLabel={`Related ${relatedKind}`}
              />
            </FormField>
          ) : null}
        </div>

        {availableTags.length > 0 ? (
          <div className="space-y-1.5">
            <span className="block text-[13px] font-medium text-foreground">Tags</span>
            <div className="flex flex-wrap gap-1.5">
              {availableTags.slice(0, 12).map((tag) => {
                const active = selectedTags.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => toggleTag(tag.id)}
                    className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                      active
                        ? "border-primary bg-accent text-accent-foreground"
                        : "border-border bg-card text-secondary-foreground hover:bg-[var(--hover-bg)]"
                    }`}
                  >
                    {active ? "✓ " : "+ "}
                    {tag.name}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <FormField label="Description & Notes" htmlFor="ev-desc">
          <Textarea
            id="ev-desc"
            maxLength={5000}
            placeholder="Agenda, notes, or action items..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </FormField>

        {ownerId === currentUserId ? (
          <label className="flex w-fit items-center gap-2 text-xs text-secondary-foreground">
            <input
              type="checkbox"
              checked={isPrivate}
              onChange={(e) => setIsPrivate(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--primary)]"
            />
            Private note (visible only to me)
          </label>
        ) : null}

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving} disabled={!title.trim()}>
            {itemKind === "event" ? "Save Event" : "Save Task"}
          </Button>
        </div>
      </form>
    </Drawer>
  );
}
