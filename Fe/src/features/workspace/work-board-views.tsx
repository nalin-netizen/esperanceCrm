"use client";

import * as React from "react";
import { type ColumnDef } from "@tanstack/react-table";
import { CalendarDays, CheckSquare, MessageSquare, Paperclip } from "lucide-react";
import type { PlannerEntry, WorkItem } from "@esperance/ba";
import { tagColorToSemanticTone } from "@esperance/ba/shared-core";
import { PriorityBadge } from "@/components/shared/semantic-badges";
import { DataTable } from "@/components/tables/data-table";
import { Badge, Button, Drawer, FormField, Input, SelectNative } from "@/components/ui/primitives";
import { MonthCalendar } from "./planner-views-grid";
import { DUE_TONE, LIST_META, dueState, formatDue } from "./shared";
import { formatCalendarDate, shiftMonthAnchor } from "./calendar-shared";
import { ChevronLeft, ChevronRight } from "lucide-react";

export function BoardTableView({
  items,
  todayIst,
  onOpenCard
}: {
  items: WorkItem[];
  todayIst: string;
  onOpenCard: (id: string) => void;
}) {
  const columns: ColumnDef<WorkItem>[] = [
    {
      accessorKey: "title",
      header: "Task",
      cell: ({ row }) => {
        const item = row.original;
        const doneCount = item.checklist.filter((c) => c.done).length;
        return (
          <button
            type="button"
            onClick={() => onOpenCard(item.id)}
            className="text-left font-medium text-foreground hover:text-primary hover:underline"
          >
            <span>{item.title}</span>
            <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {item.checklist.length > 0 ? (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <CheckSquare className="h-3 w-3" aria-hidden="true" />
                  {doneCount}/{item.checklist.length}
                </span>
              ) : null}
              {item.attachments.length > 0 ? (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Paperclip className="h-3 w-3" aria-hidden="true" />
                  {item.attachments.length}
                </span>
              ) : null}
              {item.commentCount > 0 ? (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <MessageSquare className="h-3 w-3" aria-hidden="true" />
                  {item.commentCount}
                </span>
              ) : null}
            </span>
          </button>
        );
      }
    },
    {
      accessorKey: "listKey",
      header: "Column",
      cell: ({ row }) => {
        const meta = LIST_META[row.original.listKey];
        return <Badge tone={meta.tone}>{meta.label}</Badge>;
      }
    },
    {
      accessorKey: "priority",
      header: "Priority",
      cell: ({ row }) =>
        row.original.priority === "none" ? (
          <span className="text-xs text-muted-foreground">—</span>
        ) : (
          <PriorityBadge priority={row.original.priority} />
        )
    },
    {
      id: "tags",
      header: "Tags",
      cell: ({ row }) => (
        <div className="flex flex-wrap gap-1">
          {row.original.tags.slice(0, 3).map((t) => (
            <Badge key={t.id} tone={tagColorToSemanticTone(t.color)}>
              {t.name}
            </Badge>
          ))}
        </div>
      )
    },
    {
      accessorKey: "dueDate",
      header: "Due Date (IST)",
      cell: ({ row }) => {
        const item = row.original;
        if (!item.dueDate) return <span className="text-xs text-muted-foreground">No due date</span>;
        return (
          <Badge tone={DUE_TONE[dueState(item, todayIst)]}>
            <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
            {formatDue(item.dueDate, item.dueTime, todayIst)}
          </Badge>
        );
      }
    }
  ];

  return (
    <DataTable
      columns={columns}
      data={items}
      pageSize={15}
      emptyTitle="No matching tasks"
      emptyDescription="Adjust filters or add a new task to get started."
    />
  );
}

export function BoardCalendarView({
  items,
  todayIst,
  onOpenCard,
  onCreateOnDate,
  onRescheduleCard
}: {
  items: WorkItem[];
  todayIst: string;
  onOpenCard: (id: string) => void;
  onCreateOnDate: (date: string) => void;
  onRescheduleCard: (item: WorkItem, nextDate: string) => void;
}) {
  const [anchorDate, setAnchorDate] = React.useState(todayIst);
  const [selectedDate, setSelectedDate] = React.useState(todayIst);

  const entries: PlannerEntry[] = React.useMemo(
    () =>
      items
        .filter((i) => Boolean(i.dueDate || i.startDate))
        .map((i) => {
          const due = (i.dueDate ?? i.startDate)!;
          return {
            kind: i.itemKind === "event" ? "event" : "task",
            id: i.id,
            workItemId: i.id,
            title: i.title,
            date: due,
            startDate: i.startDate ?? due,
            time: i.dueTime,
            endTime: i.endTime,
            isAllDay: i.isAllDay || !i.dueTime,
            href: `/board?card=${i.id}`,
            done: i.listKey === "done",
            overdue: i.listKey !== "done" && due < todayIst,
            priority: i.priority,
            statusLabel: LIST_META[i.listKey].label,
            canReschedule: true,
            canEdit: true,
            canComplete: true
          };
        }),
    [items, todayIst]
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between rounded-[8px] border border-border bg-card px-3 py-2">
        <div className="flex items-center gap-1.5">
          <Button variant="outline" size="sm" onClick={() => setAnchorDate(todayIst)}>
            Today
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Previous month" onClick={() => setAnchorDate((d) => shiftMonthAnchor(d, -1))}>
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Next month" onClick={() => setAnchorDate((d) => shiftMonthAnchor(d, 1))}>
            <ChevronRight aria-hidden="true" />
          </Button>
          <span className="ml-1 text-sm font-semibold text-foreground">
            {formatCalendarDate(anchorDate, { month: "long", year: "numeric" })}
          </span>
        </div>
        <span className="text-xs text-muted-foreground">Showing dated cards from this board</span>
      </div>

      <MonthCalendar
        anchorDate={anchorDate}
        selectedDate={selectedDate}
        todayIst={todayIst}
        entries={entries}
        onSelectDate={setSelectedDate}
        onOpenEntry={(entry) => onOpenCard(entry.id)}
        onCreateOnDate={onCreateOnDate}
        onOpenOverflow={(_d, list) => {
          if (list[0]) onOpenCard(list[0].id);
        }}
        onDropEntryOnDate={(entry, targetDate) => {
          const item = items.find((i) => i.id === entry.id);
          if (item) onRescheduleCard(item, targetDate);
        }}
      />
    </div>
  );
}

export function AddBoardListDrawer({
  open,
  onClose,
  onAdd
}: {
  open: boolean;
  onClose: () => void;
  onAdd: (input: { label: string; listKey: "todo" | "in_progress" | "waiting" | "blocked"; tone: "neutral" | "info" | "brand" | "warning" | "danger" }) => Promise<void>;
}) {
  const [label, setLabel] = React.useState("");
  const [listKey, setListKey] = React.useState<"todo" | "in_progress" | "waiting" | "blocked">("todo");
  const [tone, setTone] = React.useState<"neutral" | "info" | "brand" | "warning" | "danger">("brand");
  const [saving, setSaving] = React.useState(false);

  return (
    <Drawer open={open} onClose={onClose} title="Add Personal Board Column" description="Create a custom column while keeping workflow statuses aligned.">
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!label.trim() || saving) return;
          setSaving(true);
          try {
            await onAdd({ label: label.trim(), listKey, tone });
            setLabel("");
            onClose();
          } finally {
            setSaving(false);
          }
        }}
      >
        <FormField label="Column Title" htmlFor="bl-name" required>
          <Input
            id="bl-name"
            autoFocus
            required
            maxLength={60}
            placeholder="e.g., Upcoming, Under Review"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </FormField>
        <FormField label="Maps to Personal Status" htmlFor="bl-status">
          <SelectNative id="bl-status" value={listKey} onChange={(e) => setListKey(e.target.value as typeof listKey)}>
            <option value="todo">To Do</option>
            <option value="in_progress">In Progress</option>
            <option value="waiting">Waiting</option>
            <option value="blocked">Blocked</option>
          </SelectNative>
        </FormField>
        <FormField label="Indicator Color" htmlFor="bl-tone">
          <SelectNative id="bl-tone" value={tone} onChange={(e) => setTone(e.target.value as typeof tone)}>
            <option value="brand">Green (Brand)</option>
            <option value="info">Blue</option>
            <option value="warning">Amber</option>
            <option value="neutral">Neutral Gray</option>
            <option value="danger">Red</option>
          </SelectNative>
        </FormField>
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving} disabled={!label.trim()}>
            Add Column
          </Button>
        </div>
      </form>
    </Drawer>
  );
}
