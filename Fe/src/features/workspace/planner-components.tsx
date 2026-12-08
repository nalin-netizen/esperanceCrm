"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Briefcase,
  Building2,
  Calendar,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleCheck,
  ClipboardCheck,
  Clock,
  ExternalLink,
  Filter,
  Home,
  Laptop,
  PanelLeftClose,
  PanelLeftOpen,
  PhoneCall,
  Plane,
  Plus,
  Search,
  Sparkles,
  UserCheck,
  Users,
  X
} from "lucide-react";
import { toast } from "sonner";
import type { CalendarEmployeeOption, PlannerCategory, PlannerEntry, PlannerViewMode } from "@esperance/ba";
import { Badge, Button, Drawer, FormField, Input, SelectNative, tabButtonClass } from "@/components/ui/primitives";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { updateMeetingStatusAction } from "@/features/crm/actions";
import { callAction } from "@/lib/action-result";
import { cn } from "@/lib/utils";
import {
  PLANNER_CATEGORY_META,
  buildDateList,
  formatCalendarDate,
  getMonthGridBounds,
  shiftMonthAnchor
} from "./calendar-shared";
import { formatTime } from "./shared";

const CATEGORY_ICONS: Record<PlannerCategory, React.ComponentType<{ className?: string }>> = {
  meeting: Users,
  task: Circle,
  event: CalendarDays,
  follow_up: PhoneCall,
  daily_report: ClipboardCheck,
  onboarding: Building2,
  commercial: Briefcase,
  interview: UserCheck,
  leave: Plane,
  wfh: Home,
  out_of_office: Laptop,
  holiday: Sparkles
};

export interface PlannerFiltersState {
  search: string;
  type: "all" | PlannerCategory;
  status: "all" | "open" | "done" | "overdue";
  priority: "all" | "critical" | "high" | "medium" | "low";
  relatedQuery: string;
}

export function CalendarEventChip({
  entry,
  compact = false,
  onClick,
  onDragStart,
  onDragEnd
}: {
  entry: PlannerEntry;
  compact?: boolean;
  onClick: (entry: PlannerEntry, e: React.MouseEvent) => void;
  onDragStart?: (entry: PlannerEntry, e: React.DragEvent<HTMLButtonElement>) => void;
  onDragEnd?: () => void;
}) {
  const meta = PLANNER_CATEGORY_META[entry.kind];
  const Icon = entry.done ? CircleCheck : CATEGORY_ICONS[entry.kind];
  const timeText = entry.isAllDay ? "" : entry.time ? formatTime(entry.time) : "";
  const fullTooltip = [entry.title, timeText || "All day", meta.label, entry.statusLabel].filter(Boolean).join(" · ");

  return (
    <button
      type="button"
      title={fullTooltip}
      draggable={Boolean(entry.canReschedule)}
      onDragStart={(e) => onDragStart?.(entry, e)}
      onDragEnd={onDragEnd}
      onClick={(e) => {
        e.stopPropagation();
        onClick(entry, e);
      }}
      className={cn(
        "group flex w-full items-center gap-1.5 rounded-[5px] border px-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        compact ? "min-h-[24px] py-0.5 text-[11px]" : "min-h-[28px] px-2 py-1 text-xs",
        entry.overdue && !entry.done
          ? "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger)]"
          : entry.done || entry.cancelled
            ? "border-[var(--neutral-border)] bg-[var(--neutral-bg)] text-[var(--neutral)]"
            : meta.chipClass,
        entry.canReschedule ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
        "hover:opacity-90"
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {timeText ? <span className="shrink-0 tabular-nums font-medium">{timeText.replace(" ", "")}</span> : null}
      <span className={cn("min-w-0 flex-1 truncate font-medium", (entry.done || entry.cancelled) && "line-through opacity-80")}>
        {entry.title}
      </span>
      {entry.overdue && !entry.done ? (
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--danger)]" aria-label="Overdue" />
      ) : null}
    </button>
  );
}

export function MiniCalendar({
  anchorDate,
  selectedDate,
  todayIst,
  entryDates,
  onSelectDate
}: {
  anchorDate: string;
  selectedDate: string;
  todayIst: string;
  entryDates: ReadonlySet<string>;
  onSelectDate: (date: string) => void;
}) {
  const [browseAnchor, setBrowseAnchor] = React.useState(anchorDate);
  React.useEffect(() => setBrowseAnchor(anchorDate), [anchorDate]);

  const bounds = React.useMemo(() => getMonthGridBounds(browseAnchor), [browseAnchor]);
  const days = React.useMemo(() => buildDateList(bounds.from, bounds.to), [bounds.from, bounds.to]);
  const currentMonth = bounds.monthStart.slice(0, 7);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-foreground">
          {formatCalendarDate(bounds.monthStart, { month: "long", year: "numeric" })}
        </span>
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Mini calendar previous month"
            onClick={() => setBrowseAnchor((d) => shiftMonthAnchor(d, -1))}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Mini calendar next month"
            onClick={() => setBrowseAnchor((d) => shiftMonthAnchor(d, 1))}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-7 text-center text-[11px] font-medium text-muted-foreground">
        {["M", "T", "W", "T", "F", "S", "S"].map((lbl, idx) => (
          <span key={idx} className="py-1">
            {lbl}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-0.5 text-center text-xs">
        {days.map((d) => {
          const inMonth = d.slice(0, 7) === currentMonth;
          const isToday = d === todayIst;
          const isSelected = d === selectedDate;
          const hasItem = entryDates.has(d);
          return (
            <button
              key={d}
              type="button"
              onClick={() => onSelectDate(d)}
              className={cn(
                "relative flex h-7 w-7 mx-auto flex-col items-center justify-center rounded-full text-xs tabular-nums transition-colors",
                isToday
                  ? "bg-primary font-semibold text-primary-foreground"
                  : isSelected
                    ? "bg-accent font-semibold text-accent-foreground ring-1 ring-primary"
                    : inMonth
                      ? "text-foreground hover:bg-[var(--hover-bg)]"
                      : "text-muted-foreground/60 hover:bg-[var(--hover-bg)]"
              )}
            >
              <span>{Number(d.slice(8, 10))}</span>
              {hasItem && !isToday ? (
                <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-primary" aria-hidden="true" />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function CalendarSidebar({
  open,
  anchorDate,
  selectedDate,
  todayIst,
  entryDates,
  authorizedCategories,
  visibleCategories,
  overdueEntries,
  onToggleCategory,
  onSelectDate,
  onCreateEvent,
  onOpenEntry
}: {
  open: boolean;
  anchorDate: string;
  selectedDate: string;
  todayIst: string;
  entryDates: ReadonlySet<string>;
  authorizedCategories: PlannerCategory[];
  visibleCategories: ReadonlySet<PlannerCategory>;
  overdueEntries: PlannerEntry[];
  onToggleCategory: (category: PlannerCategory) => void;
  onSelectDate: (date: string) => void;
  onCreateEvent: () => void;
  onOpenEntry: (entry: PlannerEntry) => void;
}) {
  if (!open) return null;

  return (
    <aside
      aria-label="Calendar controls and layers"
      className="w-full shrink-0 space-y-4 rounded-[10px] border border-border bg-card p-3.5 lg:w-[248px]"
    >
      <Button className="w-full justify-center" onClick={onCreateEvent}>
        <Plus aria-hidden="true" /> Create Event
      </Button>

      <MiniCalendar
        anchorDate={anchorDate}
        selectedDate={selectedDate}
        todayIst={todayIst}
        entryDates={entryDates}
        onSelectDate={onSelectDate}
      />

      <div className="border-t border-border pt-3">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Calendars</p>
        <ul className="space-y-1.5">
          {authorizedCategories.map((cat) => {
            const meta = PLANNER_CATEGORY_META[cat];
            const checked = visibleCategories.has(cat);
            return (
              <li key={cat}>
                <label className="flex cursor-pointer items-center gap-2 rounded-[6px] px-1.5 py-1 text-xs text-foreground hover:bg-[var(--hover-bg)]">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggleCategory(cat)}
                    className="h-3.5 w-3.5 accent-[var(--primary)]"
                  />
                  <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", meta.dotClass)} aria-hidden="true" />
                  <span className="truncate">{meta.label}</span>
                </label>
              </li>
            );
          })}
        </ul>
      </div>

      {overdueEntries.length > 0 ? (
        <div className="border-t border-border pt-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--danger)]">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            Overdue ({overdueEntries.length})
          </p>
          <ul className="space-y-1">
            {overdueEntries.slice(0, 5).map((item) => (
              <li key={`side-over-${item.id}`}>
                <button
                  type="button"
                  onClick={() => onOpenEntry(item)}
                  className="flex w-full items-center justify-between gap-2 rounded-[6px] px-2 py-1 text-left text-xs text-foreground hover:bg-[var(--danger-bg)]"
                >
                  <span className="truncate font-medium">{item.title}</span>
                  <span className="shrink-0 tabular-nums text-[11px] text-[var(--danger)]">
                    {formatCalendarDate(item.date, { day: "numeric", month: "short" })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </aside>
  );
}

export function CalendarToolbar({
  mode,
  anchorDate,
  rangeLabel,
  sidebarOpen,
  loading,
  filters,
  authorizedCategories,
  employees,
  selectedEmployeeId,
  currentUserId,
  onToggleSidebar,
  onNavigate,
  onToday,
  onJumpMonth,
  onChangeMode,
  onChangeFilters,
  onChangeEmployee,
  onCreateEvent
}: {
  mode: PlannerViewMode;
  anchorDate: string;
  rangeLabel: string;
  sidebarOpen: boolean;
  loading: boolean;
  filters: PlannerFiltersState;
  authorizedCategories: PlannerCategory[];
  employees: CalendarEmployeeOption[];
  selectedEmployeeId: string;
  currentUserId: string;
  onToggleSidebar: () => void;
  onNavigate: (delta: -1 | 1) => void;
  onToday: () => void;
  onJumpMonth: (yyyyMm: string) => void;
  onChangeMode: (next: PlannerViewMode) => void;
  onChangeFilters: (next: PlannerFiltersState) => void;
  onChangeEmployee: (employeeId: string) => void;
  onCreateEvent: () => void;
}) {
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const activeFilterCount =
    (filters.type !== "all" ? 1 : 0) +
    (filters.status !== "all" ? 1 : 0) +
    (filters.priority !== "all" ? 1 : 0) +
    (filters.relatedQuery.trim() ? 1 : 0);

  return (
    <div className="space-y-2.5 rounded-[10px] border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            variant="outline"
            size="icon"
            onClick={onToggleSidebar}
            aria-label={sidebarOpen ? "Collapse calendar sidebar" : "Expand calendar sidebar"}
            title={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
          >
            {sidebarOpen ? <PanelLeftClose aria-hidden="true" /> : <PanelLeftOpen aria-hidden="true" />}
          </Button>
          <Button variant="outline" size="sm" onClick={onToday}>
            Today
          </Button>
          <div className="flex items-center">
            <Button variant="ghost" size="icon" aria-label="Previous period" title="Previous" onClick={() => onNavigate(-1)}>
              <ChevronLeft aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon" aria-label="Next period" title="Next" onClick={() => onNavigate(1)}>
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
          <h2 className="text-[16px] font-semibold text-foreground" aria-live="polite">
            {rangeLabel}
          </h2>
          <input
            type="month"
            aria-label="Jump to month and year"
            value={anchorDate.slice(0, 7)}
            onChange={(e) => {
              if (e.target.value) onJumpMonth(e.target.value);
            }}
            className="h-8 rounded-[6px] border border-border bg-input px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          {loading ? <span className="text-xs text-muted-foreground">Syncing...</span> : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input
              aria-label="Search calendar events"
              placeholder="Search events..."
              value={filters.search}
              onChange={(e) => onChangeFilters({ ...filters, search: e.target.value })}
              className="h-9 w-44 pl-8 text-xs sm:w-52"
            />
          </div>

          <Button
            variant={activeFilterCount > 0 || filtersOpen ? "secondary" : "outline"}
            size="sm"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((v) => !v)}
          >
            <Filter aria-hidden="true" />
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
          </Button>

          {employees.length > 1 ? (
            <SelectNative
              aria-label="Calendar owner filter"
              value={selectedEmployeeId}
              onChange={(e) => onChangeEmployee(e.target.value)}
              className="h-9 w-auto text-xs"
            >
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.id === currentUserId ? "My Calendar" : `${emp.fullName} (${emp.role.toUpperCase()})`}
                </option>
              ))}
            </SelectNative>
          ) : null}

          <nav aria-label="Planner view mode" className="flex items-center gap-1 rounded-[8px] border border-border bg-muted/40 p-0.5">
            {(["month", "week", "day", "agenda"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onChangeMode(m)}
                aria-pressed={mode === m}
                className={tabButtonClass(mode === m, "h-8 px-2.5 text-xs")}
              >
                {m === "month" ? "Month" : m === "week" ? "Week" : m === "day" ? "Day" : "Agenda"}
              </button>
            ))}
          </nav>

          {!sidebarOpen ? (
            <Button size="sm" onClick={onCreateEvent}>
              <Plus aria-hidden="true" /> Create Event
            </Button>
          ) : null}
        </div>
      </div>

      {filtersOpen ? (
        <div className="grid gap-2.5 border-t border-border pt-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <FormField label="Category" htmlFor="pf-type">
            <SelectNative
              id="pf-type"
              value={filters.type}
              onChange={(e) => onChangeFilters({ ...filters, type: e.target.value as PlannerFiltersState["type"] })}
              className="h-8 text-xs"
            >
              <option value="all">All categories</option>
              {authorizedCategories.map((c) => (
                <option key={c} value={c}>
                  {PLANNER_CATEGORY_META[c].label}
                </option>
              ))}
            </SelectNative>
          </FormField>

          <FormField label="Status" htmlFor="pf-status">
            <SelectNative
              id="pf-status"
              value={filters.status}
              onChange={(e) => onChangeFilters({ ...filters, status: e.target.value as PlannerFiltersState["status"] })}
              className="h-8 text-xs"
            >
              <option value="all">All statuses</option>
              <option value="open">Open / Scheduled</option>
              <option value="overdue">Overdue only</option>
              <option value="done">Completed</option>
            </SelectNative>
          </FormField>

          <FormField label="Priority" htmlFor="pf-priority">
            <SelectNative
              id="pf-priority"
              value={filters.priority}
              onChange={(e) => onChangeFilters({ ...filters, priority: e.target.value as PlannerFiltersState["priority"] })}
              className="h-8 text-xs"
            >
              <option value="all">Any priority</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </SelectNative>
          </FormField>

          <FormField label="Related Lead / Client" htmlFor="pf-rel">
            <Input
              id="pf-rel"
              placeholder="Filter by company or code..."
              value={filters.relatedQuery}
              onChange={(e) => onChangeFilters({ ...filters, relatedQuery: e.target.value })}
              className="h-8 text-xs"
            />
          </FormField>

          <div className="flex items-end">
            <Button
              variant="ghost"
              size="sm"
              className="h-8"
              disabled={activeFilterCount === 0 && !filters.search.trim()}
              onClick={() =>
                onChangeFilters({ search: "", type: "all", status: "all", priority: "all", relatedQuery: "" })
              }
            >
              <X aria-hidden="true" /> Clear filters
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function DateOverflowDrawer({
  date,
  entries,
  todayIst,
  onClose,
  onSelectEntry,
  onCreateOnDate
}: {
  date: string | null;
  entries: PlannerEntry[];
  todayIst: string;
  onClose: () => void;
  onSelectEntry: (entry: PlannerEntry) => void;
  onCreateOnDate: (date: string) => void;
}) {
  return (
    <Drawer
      open={Boolean(date)}
      onClose={onClose}
      title={date ? formatCalendarDate(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : ""}
      description={date === todayIst ? "Today (IST)" : `${entries.length} scheduled item${entries.length === 1 ? "" : "s"}`}
    >
      <div className="space-y-4">
        <div className="flex justify-end">
          {date ? (
            <Button
              size="sm"
              onClick={() => {
                onClose();
                onCreateOnDate(date);
              }}
            >
              <Plus aria-hidden="true" /> Add Event on this Day
            </Button>
          ) : null}
        </div>
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">No events scheduled for this date.</p>
        ) : (
          <ul className="space-y-2">
            {entries.map((entry) => (
              <li key={`overflow-${entry.kind}-${entry.id}`}>
                <CalendarEventChip
                  entry={entry}
                  onClick={(clicked) => {
                    onClose();
                    onSelectEntry(clicked);
                  }}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Drawer>
  );
}

export function EventDetailsDrawer({
  entry,
  onClose,
  onRescheduled,
  onRescheduleRecord
}: {
  entry: PlannerEntry | null;
  onClose: () => void;
  onRescheduled: () => void;
  onRescheduleRecord: (payload: {
    kind: "task" | "event" | "meeting" | "follow_up" | "commercial" | "interview";
    id: string;
    date: string;
    time?: string | null;
  }) => Promise<boolean>;
}) {
  const [date, setDate] = React.useState(entry?.date ?? "");
  const [time, setTime] = React.useState(entry?.time ?? "10:00");
  const [busy, setBusy] = React.useState(false);
  const [cancelOpen, setCancelOpen] = React.useState(false);

  React.useEffect(() => {
    setDate(entry?.date ?? "");
    setTime(entry?.time ?? "10:00");
  }, [entry]);

  if (!entry) return null;
  const meta = PLANNER_CATEGORY_META[entry.kind];
  const reschedulable =
    Boolean(entry.canReschedule) &&
    (entry.kind === "meeting" || entry.kind === "follow_up" || entry.kind === "commercial" || entry.kind === "interview");

  const handleReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !reschedulable || !date) return;
    setBusy(true);
    try {
      const ok = await onRescheduleRecord({
        kind: entry.kind as "meeting" | "follow_up" | "commercial" | "interview",
        id: entry.id,
        date,
        time: entry.kind === "commercial" ? null : time
      });
      if (ok) {
        toast.success("Schedule updated on source record.");
        onRescheduled();
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteMeeting = async () => {
    if (busy || entry.kind !== "meeting") return;
    setBusy(true);
    try {
      await callAction(updateMeetingStatusAction(entry.id, { status: "completed", outcomeNotes: "Completed via Planner" }));
      toast.success("Meeting marked completed.");
      onRescheduled();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update meeting.");
    } finally {
      setBusy(false);
    }
  };

  const handleCancelMeeting = async (reason: string) => {
    if (busy || entry.kind !== "meeting") return;
    setBusy(true);
    try {
      await callAction(updateMeetingStatusAction(entry.id, { status: "cancelled", cancelledReason: reason }));
      toast.success("Meeting cancelled.");
      setCancelOpen(false);
      onRescheduled();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to cancel meeting.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Drawer open={Boolean(entry)} onClose={onClose} title={entry.title} description={`${meta.label} · Synced EOS Record`}>
        <div className="space-y-5 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={meta.tone}>{meta.label}</Badge>
            {entry.statusLabel ? <Badge tone={entry.done ? "success" : entry.cancelled ? "neutral" : "info"}>{entry.statusLabel}</Badge> : null}
            {entry.overdue && !entry.done ? <Badge tone="danger">Overdue</Badge> : null}
          </div>

          <div className="space-y-2 rounded-[8px] border border-border bg-muted/30 p-3 text-xs">
            <div className="flex items-center gap-2 text-foreground">
              <Calendar className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <span>
                {formatCalendarDate(entry.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
              </span>
            </div>
            <div className="flex items-center gap-2 text-secondary-foreground">
              <Clock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <span>
                {entry.isAllDay ? "All day" : `${entry.time ? formatTime(entry.time) : "Scheduled"}${entry.endTime ? ` – ${formatTime(entry.endTime)}` : ""} IST`}
              </span>
            </div>
            {entry.ownerName ? <p className="text-secondary-foreground">Owner: {entry.ownerName}</p> : null}
            {entry.relatedEntityLabel ? <p className="text-secondary-foreground">Record: {entry.relatedEntityLabel}</p> : null}
          </div>

          {entry.subtitle || entry.description ? (
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Details</p>
              <p className="rounded-[6px] border border-border bg-card p-3 text-xs text-foreground">
                {entry.description || entry.subtitle}
              </p>
            </div>
          ) : null}

          {reschedulable ? (
            <form onSubmit={handleReschedule} className="space-y-3 rounded-[8px] border border-border bg-card p-3">
              <p className="text-xs font-semibold text-foreground">Reschedule in Source Record</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Date (IST)" htmlFor="ed-date">
                  <Input id="ed-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
                </FormField>
                {entry.kind !== "commercial" ? (
                  <FormField label="Time (IST)" htmlFor="ed-time">
                    <Input id="ed-time" type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
                  </FormField>
                ) : null}
              </div>
              <Button type="submit" size="sm" loading={busy}>
                Save New Schedule
              </Button>
            </form>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            <Link href={entry.href} className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline">
              Open full record <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            {entry.kind === "meeting" && entry.canComplete && !entry.done && !entry.cancelled ? (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setCancelOpen(true)}>
                  Cancel Meeting
                </Button>
                <Button size="sm" loading={busy} onClick={() => void handleCompleteMeeting()}>
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Mark Completed
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      </Drawer>

      <ReasonDialog
        open={cancelOpen}
        title="Cancel Meeting"
        description="Provide a reason before cancelling this meeting."
        label="Cancellation reason"
        placeholder="Client requested next week..."
        required
        minLength={3}
        confirmLabel="Cancel Meeting"
        busy={busy}
        onClose={() => setCancelOpen(false)}
        onConfirm={handleCancelMeeting}
      />
    </>
  );
}
