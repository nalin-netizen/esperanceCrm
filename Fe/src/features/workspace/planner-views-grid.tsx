"use client";

import * as React from "react";
import { CalendarClock, Plus } from "lucide-react";
import type { PlannerEntry } from "@esperance/ba";
import { Button, EmptyState } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import {
  PLANNER_HOURS,
  buildDateList,
  entryOccursOnDate,
  formatCalendarDate,
  getMonthGridBounds,
  getWeekGridBounds
} from "./calendar-shared";
import { CalendarEventChip } from "./planner-components";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function MonthCalendar({
  anchorDate,
  selectedDate,
  todayIst,
  entries,
  onSelectDate,
  onOpenEntry,
  onCreateOnDate,
  onOpenOverflow,
  onDropEntryOnDate
}: {
  anchorDate: string;
  selectedDate: string;
  todayIst: string;
  entries: PlannerEntry[];
  onSelectDate: (date: string) => void;
  onOpenEntry: (entry: PlannerEntry) => void;
  onCreateOnDate: (date: string) => void;
  onOpenOverflow: (date: string, dayEntries: PlannerEntry[]) => void;
  onDropEntryOnDate: (entry: PlannerEntry, targetDate: string) => void;
}) {
  const bounds = React.useMemo(() => getMonthGridBounds(anchorDate), [anchorDate]);
  const days = React.useMemo(() => buildDateList(bounds.from, bounds.to), [bounds.from, bounds.to]);
  const activeMonth = bounds.monthStart.slice(0, 7);
  const [dragEntry, setDragEntry] = React.useState<PlannerEntry | null>(null);
  const [dropDay, setDropDay] = React.useState<string | null>(null);

  const byDay = React.useMemo(() => {
    const map = new Map<string, PlannerEntry[]>();
    for (const day of days) map.set(day, []);
    for (const entry of entries) {
      for (const day of days) {
        if (entryOccursOnDate(entry, day)) {
          map.get(day)!.push(entry);
        }
      }
    }
    return map;
  }, [days, entries]);

  return (
    <div className="flex flex-1 flex-col overflow-hidden rounded-[10px] border border-border bg-card">
      <div className="grid grid-cols-7 border-b border-border bg-muted/40">
        {WEEKDAYS.map((day) => (
          <div key={day} className="border-r border-border px-2 py-2 text-center text-xs font-semibold uppercase tracking-wide text-secondary-foreground last:border-r-0">
            {day}
          </div>
        ))}
      </div>

      <div className="grid flex-1 grid-cols-7 auto-rows-[minmax(108px,1fr)]">
        {days.map((day) => {
          const inMonth = day.slice(0, 7) === activeMonth;
          const isToday = day === todayIst;
          const isSelected = day === selectedDate;
          const list = byDay.get(day) ?? [];
          const visible = list.slice(0, 3);
          const overflowCount = list.length - visible.length;
          const dayNum = Number(day.slice(8, 10));

          return (
            <div
              key={day}
              role="gridcell"
              aria-selected={isSelected}
              onClick={() => {
                onSelectDate(day);
              }}
              onDragOver={(e) => {
                if (!dragEntry) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (dropDay !== day) setDropDay(day);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setDropDay((prev) => (prev === day ? null : prev));
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                const dropped = dragEntry;
                setDragEntry(null);
                setDropDay(null);
                if (dropped) onDropEntryOnDate(dropped, day);
              }}
              className={cn(
                "group relative flex min-w-0 flex-col border-b border-r border-border p-1.5 transition-colors [&:nth-child(7n)]:border-r-0",
                !inMonth && "bg-muted/25 text-muted-foreground",
                isSelected && "bg-[var(--brand-surface)]/50",
                dropDay === day && "ring-2 ring-inset ring-primary bg-accent/40"
              )}
            >
              <div className="mb-1 flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectDate(day);
                  }}
                  className={cn(
                    "inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs tabular-nums transition-colors",
                    isToday
                      ? "bg-primary font-semibold text-primary-foreground"
                      : isSelected
                        ? "bg-accent font-semibold text-accent-foreground"
                        : inMonth
                          ? "font-medium text-foreground hover:bg-[var(--hover-bg)]"
                          : "text-muted-foreground hover:bg-[var(--hover-bg)]"
                  )}
                >
                  {dayNum === 1 ? `${dayNum} ${formatCalendarDate(day, { month: "short" })}` : dayNum}
                </button>
                <button
                  type="button"
                  aria-label={`Create event on ${day}`}
                  title={`Create event on ${day}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCreateOnDate(day);
                  }}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-muted-foreground opacity-0 transition-opacity hover:bg-[var(--hover-bg)] hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              <div className="flex min-w-0 flex-1 flex-col gap-1">
                {visible.map((entry) => (
                  <CalendarEventChip
                    key={`m-${day}-${entry.kind}-${entry.id}`}
                    entry={entry}
                    compact
                    onClick={onOpenEntry}
                    onDragStart={(ent, e) => {
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", ent.id);
                      setDragEntry(ent);
                    }}
                    onDragEnd={() => {
                      setDragEntry(null);
                      setDropDay(null);
                    }}
                  />
                ))}
                {overflowCount > 0 ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenOverflow(day, list);
                    }}
                    className="mt-auto w-fit rounded px-1.5 py-0.5 text-[11px] font-semibold text-primary hover:bg-[var(--hover-bg)]"
                  >
                    +{overflowCount} more
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function WeekCalendar({
  anchorDate,
  todayIst,
  entries,
  onOpenEntry,
  onCreateSlot,
  onDropEntryOnSlot
}: {
  anchorDate: string;
  todayIst: string;
  entries: PlannerEntry[];
  onOpenEntry: (entry: PlannerEntry) => void;
  onCreateSlot: (date: string, time: string | null) => void;
  onDropEntryOnSlot: (entry: PlannerEntry, date: string, time: string | null) => void;
}) {
  const week = React.useMemo(() => getWeekGridBounds(anchorDate), [anchorDate]);
  const days = React.useMemo(() => buildDateList(week.from, week.to), [week.from, week.to]);
  const [dragEntry, setDragEntry] = React.useState<PlannerEntry | null>(null);
  const [dropTarget, setDropTarget] = React.useState<string | null>(null);

  return (
    <div className="flex flex-1 flex-col overflow-x-auto rounded-[10px] border border-border bg-card">
      <div className="min-w-[820px]">
        <div className="grid grid-cols-[68px_repeat(7,minmax(0,1fr))] border-b border-border bg-muted/40">
          <div className="border-r border-border px-2 py-2.5 text-center text-[11px] font-medium text-muted-foreground">IST</div>
          {days.map((day) => {
            const isToday = day === todayIst;
            return (
              <div
                key={`wh-${day}`}
                className={cn(
                  "border-r border-border px-2 py-2 text-center last:border-r-0",
                  isToday && "bg-[var(--brand-surface)]"
                )}
              >
                <span className="block text-[11px] font-semibold uppercase text-muted-foreground">
                  {formatCalendarDate(day, { weekday: "short" })}
                </span>
                <span
                  className={cn(
                    "mt-0.5 inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs tabular-nums font-semibold",
                    isToday ? "bg-primary text-primary-foreground" : "text-foreground"
                  )}
                >
                  {Number(day.slice(8, 10))}
                </span>
              </div>
            );
          })}
        </div>

        {/* All-Day Row */}
        <div className="grid grid-cols-[68px_repeat(7,minmax(0,1fr))] border-b border-border bg-muted/20">
          <div className="border-r border-border px-2 py-2 text-right text-[11px] font-medium text-muted-foreground">All day</div>
          {days.map((day) => {
            const allDay = entries.filter((e) => entryOccursOnDate(e, day) && (e.isAllDay || !e.time));
            const cellKey = `${day}:all`;
            return (
              <div
                key={cellKey}
                onClick={() => onCreateSlot(day, null)}
                onDragOver={(e) => {
                  if (!dragEntry) return;
                  e.preventDefault();
                  setDropTarget(cellKey);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const dropped = dragEntry;
                  setDragEntry(null);
                  setDropTarget(null);
                  if (dropped) onDropEntryOnSlot(dropped, day, null);
                }}
                className={cn(
                  "flex min-h-[42px] flex-col gap-1 border-r border-border p-1 last:border-r-0",
                  dropTarget === cellKey && "bg-accent/40 ring-1 ring-inset ring-primary"
                )}
              >
                {allDay.map((e) => (
                  <CalendarEventChip
                    key={`wa-${day}-${e.kind}-${e.id}`}
                    entry={e}
                    compact
                    onClick={onOpenEntry}
                    onDragStart={(ent, ev) => {
                      ev.dataTransfer.setData("text/plain", ent.id);
                      setDragEntry(ent);
                    }}
                    onDragEnd={() => {
                      setDragEntry(null);
                      setDropTarget(null);
                    }}
                  />
                ))}
              </div>
            );
          })}
        </div>

        {/* Hourly Grid */}
        {PLANNER_HOURS.map((hour) => {
          const hh = String(hour).padStart(2, "0");
          const slotTime = `${hh}:00`;
          const hourLabel = hour === 12 ? "12 PM" : hour > 12 ? `${hour - 12} PM` : `${hour} AM`;
          return (
            <div key={hour} className="grid grid-cols-[68px_repeat(7,minmax(0,1fr))] border-b border-border last:border-b-0">
              <div className="border-r border-border px-2 py-2 text-right text-[11px] tabular-nums text-muted-foreground">
                {hourLabel}
              </div>
              {days.map((day) => {
                const slotEntries = entries.filter(
                  (e) => entryOccursOnDate(e, day) && !e.isAllDay && e.time && Number(e.time.slice(0, 2)) === hour
                );
                const cellKey = `${day}:${slotTime}`;
                return (
                  <div
                    key={cellKey}
                    onClick={() => onCreateSlot(day, slotTime)}
                    onDragOver={(e) => {
                      if (!dragEntry) return;
                      e.preventDefault();
                      setDropTarget(cellKey);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const dropped = dragEntry;
                      setDragEntry(null);
                      setDropTarget(null);
                      if (dropped) onDropEntryOnSlot(dropped, day, slotTime);
                    }}
                    className={cn(
                      "flex min-h-[48px] flex-col gap-1 border-r border-border p-1 transition-colors hover:bg-[var(--hover-bg)]/50 last:border-r-0",
                      dropTarget === cellKey && "bg-accent/40 ring-1 ring-inset ring-primary"
                    )}
                  >
                    {slotEntries.map((e) => (
                      <CalendarEventChip
                        key={`wh-${cellKey}-${e.kind}-${e.id}`}
                        entry={e}
                        compact
                        onClick={onOpenEntry}
                        onDragStart={(ent, ev) => {
                          ev.dataTransfer.setData("text/plain", ent.id);
                          setDragEntry(ent);
                        }}
                        onDragEnd={() => {
                          setDragEntry(null);
                          setDropTarget(null);
                        }}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DayCalendar({
  anchorDate,
  todayIst,
  entries,
  onOpenEntry,
  onCreateSlot,
  onDropEntryOnSlot
}: {
  anchorDate: string;
  todayIst: string;
  entries: PlannerEntry[];
  onOpenEntry: (entry: PlannerEntry) => void;
  onCreateSlot: (date: string, time: string | null) => void;
  onDropEntryOnSlot: (entry: PlannerEntry, date: string, time: string | null) => void;
}) {
  const [dragEntry, setDragEntry] = React.useState<PlannerEntry | null>(null);
  const [dropSlot, setDropSlot] = React.useState<string | null>(null);
  const dayEntries = entries.filter((e) => entryOccursOnDate(e, anchorDate));
  const allDay = dayEntries.filter((e) => e.isAllDay || !e.time);

  return (
    <div className="flex flex-1 flex-col overflow-hidden rounded-[10px] border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-2.5">
        <div>
          <span className="text-sm font-semibold text-foreground">
            {formatCalendarDate(anchorDate, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
          </span>
          {anchorDate === todayIst ? <span className="ml-2 text-xs font-semibold text-primary">Today</span> : null}
        </div>
        <Button size="sm" variant="outline" onClick={() => onCreateSlot(anchorDate, "10:00")}>
          <Plus aria-hidden="true" /> Add on this day
        </Button>
      </div>

      <div
        onClick={() => onCreateSlot(anchorDate, null)}
        onDragOver={(e) => {
          if (!dragEntry) return;
          e.preventDefault();
          setDropSlot("all");
        }}
        onDrop={(e) => {
          e.preventDefault();
          const dropped = dragEntry;
          setDragEntry(null);
          setDropSlot(null);
          if (dropped) onDropEntryOnSlot(dropped, anchorDate, null);
        }}
        className={cn(
          "grid grid-cols-[76px_1fr] border-b border-border bg-muted/20",
          dropSlot === "all" && "bg-accent/40"
        )}
      >
        <div className="border-r border-border px-3 py-2 text-right text-xs font-medium text-muted-foreground">All day</div>
        <div className="flex flex-wrap gap-1.5 p-2">
          {allDay.length === 0 ? (
            <span className="text-xs text-muted-foreground">No all-day items. Click to add.</span>
          ) : (
            allDay.map((e) => (
              <div key={`da-${e.kind}-${e.id}`} className="min-w-[200px] max-w-xs">
                <CalendarEventChip
                  entry={e}
                  onClick={onOpenEntry}
                  onDragStart={(ent, ev) => {
                    ev.dataTransfer.setData("text/plain", ent.id);
                    setDragEntry(ent);
                  }}
                  onDragEnd={() => {
                    setDragEntry(null);
                    setDropSlot(null);
                  }}
                />
              </div>
            ))
          )}
        </div>
      </div>

      {PLANNER_HOURS.map((hour) => {
        const hh = String(hour).padStart(2, "0");
        const slotTime = `${hh}:00`;
        const hourLabel = hour === 12 ? "12:00 PM" : hour > 12 ? `${hour - 12}:00 PM` : `${hour}:00 AM`;
        const slotItems = dayEntries.filter((e) => !e.isAllDay && e.time && Number(e.time.slice(0, 2)) === hour);

        return (
          <div
            key={`dh-${hour}`}
            onClick={() => onCreateSlot(anchorDate, slotTime)}
            onDragOver={(e) => {
              if (!dragEntry) return;
              e.preventDefault();
              setDropSlot(slotTime);
            }}
            onDrop={(e) => {
              e.preventDefault();
              const dropped = dragEntry;
              setDragEntry(null);
              setDropSlot(null);
              if (dropped) onDropEntryOnSlot(dropped, anchorDate, slotTime);
            }}
            className={cn(
              "grid min-h-[54px] grid-cols-[76px_1fr] border-b border-border transition-colors hover:bg-[var(--hover-bg)]/40 last:border-b-0",
              dropSlot === slotTime && "bg-accent/40 ring-1 ring-inset ring-primary"
            )}
          >
            <div className="border-r border-border px-3 py-2 text-right text-xs tabular-nums text-muted-foreground">{hourLabel}</div>
            <div className="flex flex-wrap gap-1.5 p-1.5">
              {slotItems.map((e) => (
                <div key={`di-${e.kind}-${e.id}`} className="min-w-[220px] max-w-sm">
                  <CalendarEventChip
                    entry={e}
                    onClick={onOpenEntry}
                    onDragStart={(ent, ev) => {
                      ev.dataTransfer.setData("text/plain", ent.id);
                      setDragEntry(ent);
                    }}
                    onDragEnd={() => {
                      setDragEntry(null);
                      setDropSlot(null);
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function AgendaView({
  anchorDate,
  todayIst,
  entries,
  onOpenEntry,
  onCreateEvent
}: {
  anchorDate: string;
  todayIst: string;
  entries: PlannerEntry[];
  onOpenEntry: (entry: PlannerEntry) => void;
  onCreateEvent: () => void;
}) {
  const grouped = React.useMemo(() => {
    const map = new Map<string, PlannerEntry[]>();
    const sorted = [...entries].sort(
      (a, b) => a.date.localeCompare(b.date) || (a.time ?? "00:00").localeCompare(b.time ?? "00:00")
    );
    for (const e of sorted) {
      map.set(e.date, [...(map.get(e.date) ?? []), e]);
    }
    return [...map.entries()];
  }, [entries]);

  if (grouped.length === 0) {
    return (
      <EmptyState
        icon={CalendarClock}
        title="No matching schedule items"
        description={`No tasks, meetings, or milestones match your active filters around ${formatCalendarDate(anchorDate, { month: "long", year: "numeric" })}.`}
        action={
          <Button size="sm" onClick={onCreateEvent}>
            <Plus aria-hidden="true" /> Create Event
          </Button>
        }
      />
    );
  }

  return (
    <div className="flex-1 divide-y divide-border overflow-hidden rounded-[10px] border border-border bg-card">
      {grouped.map(([day, list]) => (
        <section key={`ag-${day}`} className="p-4">
          <h3 className={cn("mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide", day === todayIst ? "text-primary" : "text-secondary-foreground")}>
            <span>{formatCalendarDate(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</span>
            {day === todayIst ? <span className="rounded bg-accent px-1.5 py-0.5 text-[11px] text-accent-foreground">Today</span> : null}
          </h3>
          <div className="space-y-1.5">
            {list.map((e) => (
              <CalendarEventChip key={`agc-${day}-${e.kind}-${e.id}`} entry={e} onClick={onOpenEntry} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
