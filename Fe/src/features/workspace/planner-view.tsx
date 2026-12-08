"use client";

import * as React from "react";
import { toast } from "sonner";
import type {
  CalendarEmployeeOption,
  PlannerCategory,
  PlannerEntry,
  PlannerViewMode,
  TagRecord,
  WorkItem,
  WorkspacePreferences
} from "@esperance/ba";
import { callAction } from "@/lib/action-result";
import { reschedulePlannerEntryAction, updateWorkspacePreferencesAction } from "./actions";
import {
  buildDateList,
  formatCalendarDate,
  getMonthGridBounds,
  getWeekGridBounds,
  shiftMonthAnchor
} from "./calendar-shared";
import { CardDetailDrawer } from "./card-detail-drawer";
import { EventFormDrawer, type EventFormDefaults } from "./event-form-drawer";
import {
  CalendarSidebar,
  CalendarToolbar,
  DateOverflowDrawer,
  EventDetailsDrawer,
  type PlannerFiltersState
} from "./planner-components";
import { AgendaView, DayCalendar, MonthCalendar, WeekCalendar } from "./planner-views-grid";
import { addDays, setCardParam } from "./shared";
import { useWorkItems } from "./use-work-items";

export type PlannerMode = PlannerViewMode;

interface CachedRangePayload {
  from: string;
  to: string;
  entries: PlannerEntry[];
  overdue: PlannerEntry[];
  items: WorkItem[];
}

function getBoundsForMode(mode: PlannerMode, anchorDate: string): { from: string; to: string } {
  if (mode === "month") {
    const m = getMonthGridBounds(anchorDate);
    return { from: m.from, to: m.to };
  }
  if (mode === "week") return getWeekGridBounds(anchorDate);
  if (mode === "day") return { from: anchorDate, to: anchorDate };
  return { from: anchorDate, to: addDays(anchorDate, 20) };
}

function addHour(time: string): string {
  const [h, m] = time.split(":").map(Number);
  const next = Math.min(23, (h ?? 0) + 1);
  return `${String(next).padStart(2, "0")}:${String(m ?? 0).padStart(2, "0")}`;
}

export function PlannerView({
  initialMode,
  anchorDate: initialAnchorDate,
  range: initialRange,
  entries: initialEntries,
  overdue: initialOverdue,
  items: initialItems,
  todayIst,
  currentUserId,
  initialCardId,
  authorizedCategories,
  initialPreferences,
  employees,
  availableTags
}: {
  initialMode: PlannerMode;
  anchorDate: string;
  range: { from: string; to: string };
  entries: PlannerEntry[];
  overdue: PlannerEntry[];
  items: WorkItem[];
  todayIst: string;
  currentUserId: string;
  initialCardId: string | null;
  authorizedCategories: PlannerCategory[];
  initialPreferences: WorkspacePreferences;
  employees: CalendarEmployeeOption[];
  availableTags: TagRecord[];
}) {
  const store = useWorkItems(initialItems);
  const [mode, setMode] = React.useState<PlannerMode>(initialMode);
  const [anchorDate, setAnchorDate] = React.useState(initialAnchorDate);
  const [selectedDate, setSelectedDate] = React.useState(initialAnchorDate);
  const [selectedEmployeeId, setSelectedEmployeeId] = React.useState(currentUserId);
  const [entries, setEntries] = React.useState<PlannerEntry[]>(initialEntries);
  const [overdue, setOverdue] = React.useState<PlannerEntry[]>(initialOverdue);
  const [loadedRange, setLoadedRange] = React.useState(initialRange);
  const [loadingRange, setLoadingRange] = React.useState(false);

  const [sidebarOpen, setSidebarOpen] = React.useState(true);
  const [visibleCategories, setVisibleCategories] = React.useState<Set<PlannerCategory>>(() => {
    const allowed = new Set(authorizedCategories);
    const saved = initialPreferences.plannerVisibleCategories.filter((c) => allowed.has(c));
    return new Set(saved.length > 0 ? saved : authorizedCategories);
  });
  const [filters, setFilters] = React.useState<PlannerFiltersState>({
    search: "",
    type: "all",
    status: "all",
    priority: "all",
    relatedQuery: ""
  });

  const [openCardId, setOpenCardId] = React.useState<string | null>(initialCardId);
  const [detailEntry, setDetailEntry] = React.useState<PlannerEntry | null>(null);
  const [overflowDay, setOverflowDay] = React.useState<{ date: string; entries: PlannerEntry[] } | null>(null);
  const [createDefaults, setCreateDefaults] = React.useState<EventFormDefaults | null>(null);

  const cacheRef = React.useRef<Map<string, CachedRangePayload>>(new Map());
  const abortRef = React.useRef<AbortController | null>(null);

  // Seed initial SSR window into client cache so Month/Week/Day switching within this month needs 0 extra requests.
  React.useEffect(() => {
    cacheRef.current.set(`${initialRange.from}:${initialRange.to}:${currentUserId}`, {
      from: initialRange.from,
      to: initialRange.to,
      entries: initialEntries,
      overdue: initialOverdue,
      items: initialItems
    });
  }, [initialRange.from, initialRange.to, currentUserId, initialEntries, initialOverdue, initialItems]);

  // Sync URL query params cleanly without triggering Next full navigation.
  const syncBrowserUrl = React.useCallback((nextMode: PlannerMode, nextDate: string) => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.set("view", nextMode);
    url.searchParams.set("date", nextDate);
    window.history.replaceState(window.history.state, "", url.toString());
  }, []);

  const fetchWindow = React.useCallback(
    async (reqFrom: string, reqTo: string, empId: string, force = false) => {
      abortRef.current?.abort();
      abortRef.current = null;
      if (!force) {
        for (const [cacheKey, cached] of cacheRef.current.entries()) {
          if (cacheKey.endsWith(`:${empId}`) && cached.from <= reqFrom && cached.to >= reqTo) {
            setLoadingRange(false);
            setEntries(cached.entries);
            setOverdue(cached.overdue);
            store.setItems(cached.items);
            setLoadedRange({ from: cached.from, to: cached.to });
            return;
          }
        }
      }

      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLoadingRange(true);
      try {
        const qs = new URLSearchParams({ from: reqFrom, to: reqTo });
        if (empId && empId !== currentUserId) qs.set("ownerId", empId);
        const res = await fetch(`/api/workspace/planner?${qs.toString()}`, { signal: ctrl.signal });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error?.message || "Unable to load planner schedule.");

        const payload: CachedRangePayload = {
          from: reqFrom,
          to: reqTo,
          entries: (data.entries ?? []) as PlannerEntry[],
          overdue: (data.overdue ?? []) as PlannerEntry[],
          items: (data.items ?? []) as WorkItem[]
        };
        cacheRef.current.set(`${reqFrom}:${reqTo}:${empId}`, payload);
        setEntries(payload.entries);
        setOverdue(payload.overdue);
        store.setItems(payload.items);
        setLoadedRange({ from: reqFrom, to: reqTo });
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          toast.error(err instanceof Error ? err.message : "Unable to load calendar events.");
        }
      } finally {
        if (abortRef.current === ctrl) setLoadingRange(false);
      }
    },
    [currentUserId, store]
  );

  // When a WorkItem is created/updated via Board Drawer inside Planner, keep Planner entries live without full reload.
  const applyWorkItemLocally = React.useCallback(
    (saved: WorkItem) => {
      store.applyItem(saved);
      cacheRef.current.clear();
      setEntries((prev) => {
        const without = prev.filter((e) => e.id !== saved.id);
        const due = saved.dueDate ?? saved.startDate;
        if (saved.archivedAt || !due || due > loadedRange.to || (saved.startDate ?? due) < loadedRange.from) {
          return without;
        }
        const entry: PlannerEntry = {
          kind: saved.itemKind === "event" ? "event" : "task",
          id: saved.id,
          workItemId: saved.id,
          title: saved.title,
          date: due,
          startDate: saved.startDate ?? due,
          time: saved.dueTime,
          endTime: saved.endTime,
          isAllDay: saved.isAllDay || !saved.dueTime,
          href: `/board?card=${saved.id}`,
          done: saved.listKey === "done",
          overdue: saved.listKey !== "done" && due < todayIst,
          priority: saved.priority,
          statusLabel: saved.listKey.replace(/_/g, " "),
          subtitle: saved.relatedRecordLabel ?? saved.listKey.replace(/_/g, " "),
          description: saved.description,
          ownerId: saved.ownerId,
          relatedEntityType: saved.relatedEntityType,
          relatedEntityId: saved.relatedEntityId,
          relatedEntityLabel: saved.relatedRecordLabel,
          reminderMinutes: saved.reminderMinutes,
          canEdit: saved.ownerId === currentUserId || saved.createdBy === currentUserId,
          canReschedule: saved.ownerId === currentUserId || saved.createdBy === currentUserId,
          canComplete: saved.ownerId === currentUserId || saved.createdBy === currentUserId,
          listKey: saved.listKey
        };
        return [...without, entry];
      });
    },
    [store, loadedRange.from, loadedRange.to, todayIst, currentUserId]
  );

  const goToDateAndMode = (nextMode: PlannerMode, nextDate: string, persistView = false) => {
    setMode(nextMode);
    setAnchorDate(nextDate);
    setSelectedDate(nextDate);
    syncBrowserUrl(nextMode, nextDate);

    // Fetch covering Month grid when navigating or switching so sub-views stay instant.
    const bounds =
      nextMode === "month"
        ? getBoundsForMode("month", nextDate)
        : nextMode === "agenda"
          ? { from: nextDate, to: addDays(nextDate, 20) }
          : getBoundsForMode("month", nextDate);
    void fetchWindow(bounds.from, bounds.to, selectedEmployeeId);

    if (persistView) {
      void callAction(updateWorkspacePreferencesAction({ plannerDefaultView: nextMode })).catch(() => undefined);
    }
  };

  const handleNavigate = (delta: -1 | 1) => {
    const nextDate =
      mode === "month"
        ? shiftMonthAnchor(anchorDate, delta)
        : mode === "week"
          ? addDays(anchorDate, delta * 7)
          : mode === "day"
            ? addDays(anchorDate, delta)
            : addDays(anchorDate, delta * 14);
    goToDateAndMode(mode, nextDate);
  };

  const handleToggleCategory = (cat: PlannerCategory) => {
    setVisibleCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      void callAction(updateWorkspacePreferencesAction({ plannerVisibleCategories: [...next] })).catch(() => undefined);
      return next;
    });
  };

  const openCard = (id: string | null) => {
    setOpenCardId(id);
    setCardParam(id);
  };

  const handleOpenEntry = (entry: PlannerEntry) => {
    if (entry.kind === "task" || entry.kind === "event") {
      openCard(entry.id);
    } else {
      setDetailEntry(entry);
    }
  };

  const handleRescheduleRecord = async (payload: {
    kind: "task" | "event" | "meeting" | "follow_up" | "commercial" | "interview";
    id: string;
    date: string;
    time?: string | null;
    endTime?: string | null;
  }): Promise<boolean> => {
    const prevEntries = entries;
    setEntries((cur) =>
      cur.map((e) => {
        if (e.id !== payload.id || e.kind !== payload.kind) return e;
        const span =
          e.startDate && e.date
            ? Math.round((Date.parse(`${e.date}T00:00:00Z`) - Date.parse(`${e.startDate}T00:00:00Z`)) / 86_400_000)
            : 0;
        const nextDue = span > 0 ? addDays(payload.date, span) : payload.date;
        const nextTime = payload.time !== undefined ? payload.time : e.time;
        return {
          ...e,
          startDate: e.startDate ? payload.date : payload.date,
          date: nextDue,
          time: nextTime,
          endTime: payload.endTime !== undefined ? payload.endTime : e.endTime,
          isAllDay: payload.time !== undefined ? !payload.time : e.isAllDay,
          overdue: !e.done && nextDue < todayIst
        };
      })
    );

    try {
      await callAction(reschedulePlannerEntryAction(payload));
      cacheRef.current.clear();
      void fetchWindow(loadedRange.from, loadedRange.to, selectedEmployeeId, true);
      toast.success(`Rescheduled to ${formatCalendarDate(payload.date, { weekday: "short", day: "numeric", month: "short" })}.`);
      return true;
    } catch (err) {
      setEntries(prevEntries);
      toast.error(err instanceof Error ? err.message : "Unable to reschedule item.");
      return false;
    }
  };

  const filteredEntries = React.useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    const rq = filters.relatedQuery.trim().toLowerCase();
    return entries.filter((e) => {
      if (!visibleCategories.has(e.kind)) return false;
      if (filters.type !== "all" && e.kind !== filters.type) return false;
      if (filters.status === "open" && (e.done || e.cancelled)) return false;
      if (filters.status === "done" && !e.done) return false;
      if (filters.status === "overdue" && !(e.overdue && !e.done)) return false;
      if (filters.priority !== "all" && e.priority !== filters.priority) return false;
      if (q && !e.title.toLowerCase().includes(q) && !(e.subtitle ?? "").toLowerCase().includes(q)) return false;
      if (rq && !(e.relatedEntityLabel ?? e.subtitle ?? "").toLowerCase().includes(rq)) return false;
      return true;
    });
  }, [entries, visibleCategories, filters]);

  const entryDates = React.useMemo(() => {
    const set = new Set<string>();
    for (const e of filteredEntries) {
      const start = e.startDate ?? e.date;
      for (const d of buildDateList(start < loadedRange.from ? loadedRange.from : start, e.date > loadedRange.to ? loadedRange.to : e.date)) {
        set.add(d);
      }
    }
    return set;
  }, [filteredEntries, loadedRange.from, loadedRange.to]);

  const rangeLabel = React.useMemo(() => {
    if (mode === "month") return formatCalendarDate(anchorDate, { month: "long", year: "numeric" });
    if (mode === "day") return formatCalendarDate(anchorDate, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    if (mode === "week") {
      const w = getWeekGridBounds(anchorDate);
      return `${formatCalendarDate(w.from, { day: "numeric", month: "short" })} – ${formatCalendarDate(w.to, { day: "numeric", month: "short", year: "numeric" })}`;
    }
    return `Agenda from ${formatCalendarDate(anchorDate, { day: "numeric", month: "short", year: "numeric" })}`;
  }, [mode, anchorDate]);

  const openItem = store.items.find((i) => i.id === openCardId) ?? null;

  return (
    <div className="flex min-h-[calc(100vh-13rem)] flex-col gap-3">
      <CalendarToolbar
        mode={mode}
        anchorDate={anchorDate}
        rangeLabel={rangeLabel}
        sidebarOpen={sidebarOpen}
        loading={loadingRange}
        filters={filters}
        authorizedCategories={authorizedCategories}
        employees={employees}
        selectedEmployeeId={selectedEmployeeId}
        currentUserId={currentUserId}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onNavigate={handleNavigate}
        onToday={() => goToDateAndMode(mode, todayIst)}
        onJumpMonth={(yyyyMm) => goToDateAndMode(mode, `${yyyyMm}-01`)}
        onChangeMode={(nextMode) => goToDateAndMode(nextMode, anchorDate, true)}
        onChangeFilters={setFilters}
        onChangeEmployee={(empId) => {
          setSelectedEmployeeId(empId);
          void fetchWindow(loadedRange.from, loadedRange.to, empId, true);
        }}
        onCreateEvent={() =>
          setCreateDefaults({ startDate: selectedDate, dueDate: selectedDate, isAllDay: true, itemKind: "event" })
        }
      />

      <div className="flex flex-1 flex-col gap-3 lg:flex-row">
        <CalendarSidebar
          open={sidebarOpen}
          anchorDate={anchorDate}
          selectedDate={selectedDate}
          todayIst={todayIst}
          entryDates={entryDates}
          authorizedCategories={authorizedCategories}
          visibleCategories={visibleCategories}
          overdueEntries={overdue}
          onToggleCategory={handleToggleCategory}
          onSelectDate={(d) => {
            setSelectedDate(d);
            if (d < loadedRange.from || d > loadedRange.to) {
              goToDateAndMode(mode, d);
            } else {
              setAnchorDate(d);
            }
          }}
          onCreateEvent={() =>
            setCreateDefaults({ startDate: selectedDate, dueDate: selectedDate, isAllDay: true, itemKind: "event" })
          }
          onOpenEntry={handleOpenEntry}
        />

        {mode === "month" ? (
          <MonthCalendar
            anchorDate={anchorDate}
            selectedDate={selectedDate}
            todayIst={todayIst}
            entries={filteredEntries}
            onSelectDate={setSelectedDate}
            onOpenEntry={handleOpenEntry}
            onCreateOnDate={(d) => setCreateDefaults({ startDate: d, dueDate: d, isAllDay: true, itemKind: "event" })}
            onOpenOverflow={(date, dayEntries) => setOverflowDay({ date, entries: dayEntries })}
            onDropEntryOnDate={(entry, targetDate) => {
              if (!entry.canReschedule) return;
              if (entry.kind === "daily_report" || entry.kind === "onboarding" || entry.kind === "leave" || entry.kind === "wfh" || entry.kind === "out_of_office" || entry.kind === "holiday") return;
              void handleRescheduleRecord({ kind: entry.kind, id: entry.id, date: targetDate });
            }}
          />
        ) : mode === "week" ? (
          <WeekCalendar
            anchorDate={anchorDate}
            todayIst={todayIst}
            entries={filteredEntries}
            onOpenEntry={handleOpenEntry}
            onCreateSlot={(d, time) =>
              setCreateDefaults({
                startDate: d,
                dueDate: d,
                dueTime: time,
                endTime: time ? addHour(time) : null,
                isAllDay: !time,
                itemKind: "event"
              })
            }
            onDropEntryOnSlot={(entry, date, time) => {
              if (!entry.canReschedule) return;
              if (entry.kind === "daily_report" || entry.kind === "onboarding" || entry.kind === "leave" || entry.kind === "wfh" || entry.kind === "out_of_office" || entry.kind === "holiday") return;
              void handleRescheduleRecord({
                kind: entry.kind,
                id: entry.id,
                date,
                time,
                endTime: time ? addHour(time) : null
              });
            }}
          />
        ) : mode === "day" ? (
          <DayCalendar
            anchorDate={anchorDate}
            todayIst={todayIst}
            entries={filteredEntries}
            onOpenEntry={handleOpenEntry}
            onCreateSlot={(d, time) =>
              setCreateDefaults({
                startDate: d,
                dueDate: d,
                dueTime: time,
                endTime: time ? addHour(time) : null,
                isAllDay: !time,
                itemKind: "event"
              })
            }
            onDropEntryOnSlot={(entry, date, time) => {
              if (!entry.canReschedule) return;
              if (entry.kind === "daily_report" || entry.kind === "onboarding" || entry.kind === "leave" || entry.kind === "wfh" || entry.kind === "out_of_office" || entry.kind === "holiday") return;
              void handleRescheduleRecord({
                kind: entry.kind,
                id: entry.id,
                date,
                time,
                endTime: time ? addHour(time) : null
              });
            }}
          />
        ) : (
          <AgendaView
            anchorDate={anchorDate}
            todayIst={todayIst}
            entries={filteredEntries}
            onOpenEntry={handleOpenEntry}
            onCreateEvent={() =>
              setCreateDefaults({ startDate: selectedDate, dueDate: selectedDate, isAllDay: true, itemKind: "event" })
            }
          />
        )}
      </div>

      <DateOverflowDrawer
        date={overflowDay?.date ?? null}
        entries={overflowDay?.entries ?? []}
        todayIst={todayIst}
        onClose={() => setOverflowDay(null)}
        onSelectEntry={handleOpenEntry}
        onCreateOnDate={(d) => setCreateDefaults({ startDate: d, dueDate: d, isAllDay: true, itemKind: "event" })}
      />

      <EventDetailsDrawer
        entry={detailEntry}
        onClose={() => setDetailEntry(null)}
        onRescheduled={() => {
          cacheRef.current.clear();
          void fetchWindow(loadedRange.from, loadedRange.to, selectedEmployeeId, true);
        }}
        onRescheduleRecord={handleRescheduleRecord}
      />

      <EventFormDrawer
        open={Boolean(createDefaults)}
        defaults={createDefaults}
        todayIst={todayIst}
        currentUserId={currentUserId}
        employees={employees}
        availableTags={availableTags}
        onClose={() => setCreateDefaults(null)}
        onCreate={async (input) => {
          const created = await store.createCard(input);
          if (created && created.ownerId === selectedEmployeeId) {
            applyWorkItemLocally(created);
          } else if (created) {
            cacheRef.current.clear();
          }
          return created;
        }}
      />

      <CardDetailDrawer
        cardId={openCardId}
        initialItem={openItem}
        currentUserId={currentUserId}
        todayIst={todayIst}
        availableTags={availableTags}
        onClose={() => openCard(null)}
        onItemChange={applyWorkItemLocally}
        endPositionFor={store.endPositionFor}
      />
    </div>
  );
}
