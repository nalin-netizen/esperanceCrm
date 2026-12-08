"use client";

import * as React from "react";
import {
  Archive,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Filter,
  Inbox,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  SearchX,
  Star,
  Table2,
  X
} from "lucide-react";
import { toast } from "sonner";
import type {
  CalendarEmployeeOption,
  TagRecord,
  WorkBoardColumnConfig,
  WorkItem,
  WorkspacePreferences
} from "@esperance/ba";
import { Button, ConfirmDialog, Drawer, FormField, Input, SelectNative, Textarea, tabButtonClass } from "@/components/ui/primitives";
import { SearchInput } from "@/components/forms/search-input";
import { callAction } from "@/lib/action-result";
import { cn } from "@/lib/utils";
import {
  archiveCompletedWorkItemsAction,
  migrateBoardColumnAction,
  updateWorkItemAction,
  updateWorkspacePreferencesAction
} from "./actions";
import { CardDetailDrawer } from "./card-detail-drawer";
import { EventFormDrawer, type EventFormDefaults } from "./event-form-drawer";
import { LIST_META, addDays, dueState, setCardParam } from "./shared";
import { useWorkItems } from "./use-work-items";
import { AddBoardListDrawer, BoardCalendarView, BoardTableView } from "./work-board-views";
import { WorkCard } from "./work-card";

export type DueFilter = "all" | "overdue" | "today" | "week" | "none";
export type BoardViewMode = "board" | "table" | "calendar";

const DUE_FILTERS: Array<{ value: DueFilter; label: string }> = [
  { value: "all", label: "Any due date" },
  { value: "overdue", label: "Overdue" },
  { value: "today", label: "Due today" },
  { value: "week", label: "Due in 7 days" },
  { value: "none", label: "No due date" }
];

const INITIAL_COLUMN_SLICE = 25;

interface DropTarget {
  columnKey: string;
  index: number;
}

export function WorkBoard({
  initialItems,
  todayIst,
  currentUserId,
  initialCardId,
  initialDue = "all",
  initialShowInbox = false,
  initialPreferences,
  availableTags = [],
  employees = []
}: {
  initialItems: WorkItem[];
  todayIst: string;
  currentUserId: string;
  initialCardId: string | null;
  initialDue?: DueFilter;
  initialShowInbox?: boolean;
  initialPreferences: WorkspacePreferences;
  availableTags?: TagRecord[];
  employees?: CalendarEmployeeOption[];
}) {
  const store = useWorkItems(initialItems);
  const { items, moveCard, createCard, pending, announcement } = store;

  const [viewMode, setViewMode] = React.useState<BoardViewMode>("board");
  const [favorite, setFavorite] = React.useState(initialPreferences.boardFavorite);
  const [columnsConfig, setColumnsConfig] = React.useState<WorkBoardColumnConfig[]>(initialPreferences.boardColumns);
  const [selectedEmployeeId, setSelectedEmployeeId] = React.useState(currentUserId);
  const [loadingOwner, setLoadingOwner] = React.useState(false);

  const [openCardId, setOpenCardId] = React.useState<string | null>(initialCardId);
  const [createDefaults, setCreateDefaults] = React.useState<EventFormDefaults | null>(null);
  const [addListOpen, setAddListOpen] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [renameTarget, setRenameTarget] = React.useState<{ key: string; label: string } | null>(null);
  const [archiveColTarget, setArchiveColTarget] = React.useState<WorkBoardColumnConfig | null>(null);
  const [migrateToKey, setMigrateToKey] = React.useState<string>("todo");

  // Filters
  const [query, setQuery] = React.useState("");
  const [due, setDue] = React.useState<DueFilter>(initialDue);
  const [priority, setPriority] = React.useState<string>("all");
  const [tagFilter, setTagFilter] = React.useState<string>("all");
  const [statusFilter, setStatusFilter] = React.useState<"all" | "open" | "completed" | "assigned">("all");
  const [relatedQuery, setRelatedQuery] = React.useState("");
  const [filtersExpanded, setFiltersExpanded] = React.useState(false);
  const [showInbox, setShowInbox] = React.useState(initialShowInbox);
  const [columnLimits, setColumnLimits] = React.useState<Record<string, number>>({});

  const [dragId, setDragId] = React.useState<string | null>(null);
  const [drop, setDrop] = React.useState<DropTarget | null>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);

  const readOnlyOtherEmployee = selectedEmployeeId !== currentUserId;

  const activeFilterCount =
    (query.trim() ? 1 : 0) +
    (due !== "all" ? 1 : 0) +
    (priority !== "all" ? 1 : 0) +
    (tagFilter !== "all" ? 1 : 0) +
    (statusFilter !== "all" ? 1 : 0) +
    (relatedQuery.trim() ? 1 : 0);

  const matches = React.useCallback(
    (i: WorkItem) => {
      const q = query.trim().toLowerCase();
      if (q && !i.title.toLowerCase().includes(q) && !(i.description ?? "").toLowerCase().includes(q)) return false;
      if (priority !== "all" && i.priority !== priority) return false;
      if (tagFilter !== "all" && !i.tagIds.includes(tagFilter)) return false;
      if (statusFilter === "open" && i.listKey === "done") return false;
      if (statusFilter === "completed" && i.listKey !== "done") return false;
      if (statusFilter === "assigned" && !i.assignedByName) return false;
      if (relatedQuery.trim() && !(i.relatedRecordLabel ?? "").toLowerCase().includes(relatedQuery.trim().toLowerCase())) {
        return false;
      }
      const s = dueState(i, todayIst);
      if (due === "overdue" && s !== "overdue") return false;
      if (due === "today" && s !== "today") return false;
      if (due === "week" && !(i.dueDate && i.listKey !== "done" && i.dueDate >= todayIst && i.dueDate <= addDays(todayIst, 7))) return false;
      if (due === "none" && i.dueDate) return false;
      return true;
    },
    [query, priority, tagFilter, statusFilter, relatedQuery, due, todayIst]
  );

  // Active visible columns
  const activeColumns = React.useMemo(() => {
    const base = columnsConfig.filter((c) => !c.archived);
    if (showInbox) {
      return [
        { key: "inbox", label: "Inbox", listKey: "inbox" as const, tone: "neutral" as const, archived: false, isCore: true },
        ...base
      ];
    }
    return base;
  }, [columnsConfig, showInbox]);

  const customKeys = React.useMemo(
    () => new Set(columnsConfig.filter((c) => c.key !== c.listKey).map((c) => c.key)),
    [columnsConfig]
  );

  const cardsForColumn = React.useCallback(
    (col: WorkBoardColumnConfig, applyFilter = true) => {
      const isCustom = col.key !== col.listKey;
      return items
        .filter((i) => {
          if (isCustom) return i.customListId === col.key;
          const validCustom = i.customListId && customKeys.has(i.customListId);
          return i.listKey === col.listKey && !validCustom;
        })
        .filter((i) => (applyFilter ? matches(i) : true))
        .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    },
    [items, customKeys, matches]
  );

  const allFilteredItems = React.useMemo(() => items.filter(matches), [items, matches]);

  const persistColumns = async (next: WorkBoardColumnConfig[]) => {
    const prev = columnsConfig;
    setColumnsConfig(next);
    try {
      await callAction(updateWorkspacePreferencesAction({ boardColumns: next }));
    } catch (err) {
      setColumnsConfig(prev);
      toast.error(err instanceof Error ? err.message : "Unable to update board columns.");
    }
  };

  const toggleFavorite = async () => {
    const next = !favorite;
    setFavorite(next);
    try {
      await callAction(updateWorkspacePreferencesAction({ boardFavorite: next }));
      toast.success(next ? "Board added to favourites." : "Removed from favourites.");
    } catch {
      setFavorite(!next);
    }
  };

  const handleEmployeeSwitch = async (empId: string) => {
    setSelectedEmployeeId(empId);
    setLoadingOwner(true);
    try {
      const qs = new URLSearchParams({ from: todayIst, to: addDays(todayIst, 14) });
      if (empId !== currentUserId) qs.set("ownerId", empId);
      const res = await fetch(`/api/workspace/planner?${qs.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || "Unable to load employee board.");
      store.setItems((data.items ?? []) as WorkItem[]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to load employee board.");
      setSelectedEmployeeId(currentUserId);
    } finally {
      setLoadingOwner(false);
    }
  };

  const openCard = (id: string | null) => {
    setOpenCardId(id);
    setCardParam(id);
  };

  // Drag & drop helpers
  const computeIndex = (listEl: HTMLElement, clientY: number) => {
    const cards = Array.from(listEl.querySelectorAll<HTMLElement>("[data-card-id]")).filter((el) => el.dataset.cardId !== dragId);
    const idx = cards.findIndex((el) => {
      const r = el.getBoundingClientRect();
      return clientY < r.top + r.height / 2;
    });
    return idx === -1 ? cards.length : idx;
  };

  const onListDragOver = (columnKey: string) => (e: React.DragEvent<HTMLElement>) => {
    if (!dragId || readOnlyOtherEmployee) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const index = computeIndex(e.currentTarget, e.clientY);
    setDrop((d) => (d && d.columnKey === columnKey && d.index === index ? d : { columnKey, index }));
  };

  const onListDrop = (col: WorkBoardColumnConfig) => (e: React.DragEvent<HTMLElement>) => {
    if (readOnlyOtherEmployee) return;
    e.preventDefault();
    const id = dragId ?? e.dataTransfer.getData("text/plain");
    const index = computeIndex(e.currentTarget, e.clientY);
    setDragId(null);
    setDrop(null);
    if (id) {
      const customId = col.key !== col.listKey ? col.key : null;
      void moveCard(id, col.listKey, index, cardsForColumn(col), customId);
    }
  };

  React.useEffect(() => {
    if (!dragId) return;
    const reset = () => {
      setDragId(null);
      setDrop(null);
    };
    window.addEventListener("dragend", reset);
    window.addEventListener("drop", reset);
    return () => {
      window.removeEventListener("dragend", reset);
      window.removeEventListener("drop", reset);
    };
  }, [dragId]);

  const onBoardDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el || !dragId) return;
    const r = el.getBoundingClientRect();
    if (e.clientX > r.right - 64) el.scrollLeft += 16;
    else if (e.clientX < r.left + 64) el.scrollLeft -= 16;
  };

  const onCardKeyDown = (item: WorkItem, currentCol: WorkBoardColumnConfig) => (e: React.KeyboardEvent<HTMLElement>) => {
    if (readOnlyOtherEmployee || !e.altKey || !e.shiftKey) return;
    const colIdx = activeColumns.findIndex((c) => c.key === currentCol.key);
    const currentCards = cardsForColumn(currentCol);
    const pos = currentCards.findIndex((i) => i.id === item.id);
    let targetCol: WorkBoardColumnConfig | null = null;
    let targetIndex = pos;

    if (e.key === "ArrowLeft" && colIdx > 0) {
      targetCol = activeColumns[colIdx - 1]!;
      targetIndex = Number.MAX_SAFE_INTEGER;
    } else if (e.key === "ArrowRight" && colIdx < activeColumns.length - 1) {
      targetCol = activeColumns[colIdx + 1]!;
      targetIndex = Number.MAX_SAFE_INTEGER;
    } else if (e.key === "ArrowUp" && pos > 0) {
      targetCol = currentCol;
      targetIndex = pos - 1;
    } else if (e.key === "ArrowDown" && pos < currentCards.length - 1) {
      targetCol = currentCol;
      targetIndex = pos + 1;
    }
    if (!targetCol) return;
    e.preventDefault();
    const customId = targetCol.key !== targetCol.listKey ? targetCol.key : null;
    void moveCard(item.id, targetCol.listKey, targetIndex, cardsForColumn(targetCol), customId).then(() =>
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-card-id="${item.id}"]`)?.focus())
    );
  };

  const moveColumnOrder = (colKey: string, dir: -1 | 1) => {
    const next = [...columnsConfig];
    const idx = next.findIndex((c) => c.key === colKey);
    const target = idx + dir;
    if (idx === -1 || target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target]!, next[idx]!];
    void persistColumns(next);
  };

  const openItem = items.find((i) => i.id === openCardId) ?? null;

  return (
    <div className="flex min-h-0 flex-col gap-3">
      {/* Compact Board Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-border bg-card px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void toggleFavorite()}
            aria-pressed={favorite}
            aria-label={favorite ? "Remove board from favourites" : "Add board to favourites"}
            title={favorite ? "Favourited" : "Add to favourites"}
            className={cn(
              "inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-border transition-colors hover:bg-[var(--hover-bg)]",
              favorite ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning)]" : "text-muted-foreground"
            )}
          >
            <Star className={cn("h-4 w-4", favorite && "fill-current")} aria-hidden="true" />
          </button>

          {employees.length > 1 ? (
            <SelectNative
              aria-label="Board employee filter"
              value={selectedEmployeeId}
              onChange={(e) => void handleEmployeeSwitch(e.target.value)}
              className="h-8 w-auto text-xs"
            >
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.id === currentUserId ? "My Board" : `${emp.fullName} (${emp.role.toUpperCase()})`}
                </option>
              ))}
            </SelectNative>
          ) : (
            <span className="text-xs font-medium text-secondary-foreground">Personal Workspace Board</span>
          )}
          {loadingOwner ? <span className="text-xs text-muted-foreground">Loading...</span> : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="Board view switcher" className="flex items-center gap-1 rounded-[8px] border border-border bg-muted/40 p-0.5">
            {(
              [
                { key: "board", label: "Board", icon: Columns3 },
                { key: "table", label: "Table", icon: Table2 },
                { key: "calendar", label: "Calendar", icon: CalendarDays }
              ] as const
            ).map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => setViewMode(key)}
                aria-pressed={viewMode === key}
                className={tabButtonClass(viewMode === key, "h-8 px-2.5 text-xs")}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {label}
              </button>
            ))}
          </nav>

          <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
            Board Settings
          </Button>
          {!readOnlyOtherEmployee ? (
            <Button
              size="sm"
              onClick={() => setCreateDefaults({ startDate: todayIst, dueDate: todayIst, itemKind: "task", listKey: "todo" })}
            >
              <Plus aria-hidden="true" /> Add Task
            </Button>
          ) : null}
        </div>
      </div>

      {/* Board Search & Filter Toolbar */}
      <div className="space-y-2.5 rounded-[10px] border border-border bg-card p-3" role="toolbar" aria-label="Board filters">
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput
            value={query}
            onSearch={setQuery}
            debounceMs={150}
            placeholder="Search tasks..."
            ariaLabel="Search cards"
            className="sm:w-60"
          />
          <SelectNative
            aria-label="Filter by due date"
            value={due}
            onChange={(e) => setDue(e.target.value as DueFilter)}
            className="h-9 w-auto text-xs"
          >
            {DUE_FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </SelectNative>
          <SelectNative
            aria-label="Filter by priority"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            className="h-9 w-auto text-xs"
          >
            <option value="all">Any priority</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
            <option value="none">No priority</option>
          </SelectNative>

          <Button
            variant={filtersExpanded || tagFilter !== "all" || statusFilter !== "all" || relatedQuery ? "secondary" : "outline"}
            size="sm"
            onClick={() => setFiltersExpanded((v) => !v)}
          >
            <Filter aria-hidden="true" />
            More Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
          </Button>

          {activeFilterCount > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setQuery("");
                setDue("all");
                setPriority("all");
                setTagFilter("all");
                setStatusFilter("all");
                setRelatedQuery("");
              }}
            >
              <X aria-hidden="true" /> Clear all
            </Button>
          ) : null}

          <Button
            variant={showInbox ? "secondary" : "outline"}
            size="sm"
            className="ml-auto"
            aria-pressed={showInbox}
            onClick={() => setShowInbox((v) => !v)}
          >
            <Inbox aria-hidden="true" /> {showInbox ? "Hide Inbox" : "Show Inbox"}
            <span className="tabular-nums text-muted-foreground">
              {items.filter((i) => i.listKey === "inbox").length}
            </span>
          </Button>
        </div>

        {filtersExpanded ? (
          <div className="grid gap-2.5 border-t border-border pt-2.5 sm:grid-cols-3">
            <FormField label="Task Status & Ownership" htmlFor="bf-status">
              <SelectNative
                id="bf-status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
                className="h-8 text-xs"
              >
                <option value="all">All open & completed</option>
                <option value="open">Open tasks only</option>
                <option value="completed">Completed only</option>
                <option value="assigned">Assigned to me</option>
              </SelectNative>
            </FormField>

            <FormField label="Tag" htmlFor="bf-tag">
              <SelectNative
                id="bf-tag"
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                className="h-8 text-xs"
              >
                <option value="all">All tags</option>
                {availableTags.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </SelectNative>
            </FormField>

            <FormField label="Related Lead / Client" htmlFor="bf-rel">
              <Input
                id="bf-rel"
                placeholder="Company or code..."
                value={relatedQuery}
                onChange={(e) => setRelatedQuery(e.target.value)}
                className="h-8 text-xs"
              />
            </FormField>
          </div>
        ) : null}
      </div>

      <p id="board-dnd-help" className="sr-only">
        Press Enter to open a card. Drag to move between lists, or use Alt+Shift with arrow keys.
      </p>
      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>

      {activeFilterCount > 0 && allFilteredItems.length === 0 && viewMode === "board" ? (
        <div className="flex items-center gap-2 rounded-[8px] border border-dashed border-border bg-card px-4 py-3 text-sm text-secondary-foreground">
          <SearchX className="h-4 w-4" aria-hidden="true" /> No cards match these filters.
        </div>
      ) : null}

      {/* Main Board / Table / Calendar Switch */}
      {viewMode === "table" ? (
        <BoardTableView items={allFilteredItems} todayIst={todayIst} onOpenCard={(id) => openCard(id)} />
      ) : viewMode === "calendar" ? (
        <BoardCalendarView
          items={allFilteredItems}
          todayIst={todayIst}
          onOpenCard={(id) => openCard(id)}
          onCreateOnDate={(d) => setCreateDefaults({ startDate: d, dueDate: d, itemKind: "task", listKey: "todo" })}
          onRescheduleCard={(item, nextDate) => {
            if (readOnlyOtherEmployee) return;
            void callAction(updateWorkItemAction(item.id, { expectedVersion: item.version, dueDate: nextDate, dueTime: item.dueTime }))
              .then((saved) => {
                store.applyItem(saved);
                toast.success(`Updated due date to ${nextDate}.`);
              })
              .catch((err: Error) => toast.error(err.message));
          }}
        />
      ) : (
        <div
          ref={scrollRef}
          onDragOver={onBoardDragOver}
          className="relative -mx-4 flex min-h-[460px] items-start gap-3 overflow-x-auto px-4 pb-4 lg:-mx-6 lg:px-6"
        >
          {activeColumns.map((col, colIndex) => {
            const cards = cardsForColumn(col, true);
            const totalCount = cardsForColumn(col, false).length;
            const limit = columnLimits[col.key] ?? INITIAL_COLUMN_SLICE;
            const sliced = cards.slice(0, limit);
            return (
              <BoardList
                key={col.key}
                col={col}
                cards={sliced}
                totalFiltered={cards.length}
                totalCount={totalCount}
                todayIst={todayIst}
                dragId={dragId}
                pending={pending}
                dropIndex={drop?.columnKey === col.key ? drop.index : null}
                readOnly={readOnlyOtherEmployee}
                canMoveLeft={colIndex > (showInbox ? 1 : 0)}
                canMoveRight={colIndex < activeColumns.length - 1 && col.key !== "inbox"}
                onDragOver={onListDragOver(col.key)}
                onDrop={onListDrop(col)}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setDrop((d) => (d?.columnKey === col.key ? null : d));
                  }
                }}
                onCardDragStart={(id) => (e) => {
                  if (readOnlyOtherEmployee) return;
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", id);
                  setDragId(id);
                }}
                onCardDragEnd={() => {
                  setDragId(null);
                  setDrop(null);
                }}
                onCardKeyDown={(item) => onCardKeyDown(item, col)}
                onOpen={openCard}
                onCreate={(title) =>
                  createCard({
                    title,
                    listKey: col.listKey,
                    customListId: col.key !== col.listKey ? col.key : null
                  })
                }
                onOpenFullCreate={() =>
                  setCreateDefaults({
                    startDate: todayIst,
                    dueDate: todayIst,
                    itemKind: "task",
                    listKey: col.listKey,
                    customListId: col.key !== col.listKey ? col.key : null
                  })
                }
                onLoadMore={() => setColumnLimits((prev) => ({ ...prev, [col.key]: limit + INITIAL_COLUMN_SLICE }))}
                onRename={() => setRenameTarget({ key: col.key, label: col.label })}
                onMoveLeft={() => moveColumnOrder(col.key, -1)}
                onMoveRight={() => moveColumnOrder(col.key, 1)}
                onArchiveColumn={() => {
                  setArchiveColTarget(col);
                  setMigrateToKey("todo");
                }}
              />
            );
          })}

          {!readOnlyOtherEmployee ? (
            <button
              type="button"
              onClick={() => setAddListOpen(true)}
              className="flex h-11 w-[260px] shrink-0 items-center justify-center gap-2 rounded-[10px] border border-dashed border-border bg-muted/30 px-4 text-xs font-semibold text-secondary-foreground transition-colors hover:border-primary hover:bg-[var(--hover-bg)] hover:text-foreground"
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> Add List
            </button>
          ) : null}
        </div>
      )}

      {/* Drawers & Modals */}
      <AddBoardListDrawer
        open={addListOpen}
        onClose={() => setAddListOpen(false)}
        onAdd={async ({ label, listKey, tone }) => {
          const slug = `custom_${label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 24) || "list"}_${Date.now().toString().slice(-4)}`;
          const next = [...columnsConfig, { key: slug, label, listKey, tone, archived: false, isCore: false }];
          await persistColumns(next);
          toast.success(`Added list "${label}".`);
        }}
      />

      <Drawer open={Boolean(renameTarget)} onClose={() => setRenameTarget(null)} title="Rename Column">
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!renameTarget || !renameTarget.label.trim()) return;
            const next = columnsConfig.map((c) => (c.key === renameTarget.key ? { ...c, label: renameTarget.label.trim() } : c));
            await persistColumns(next);
            setRenameTarget(null);
            toast.success("Column renamed.");
          }}
        >
          <FormField label="Column Name" htmlFor="rename-col" required>
            <Input
              id="rename-col"
              autoFocus
              required
              maxLength={60}
              value={renameTarget?.label ?? ""}
              onChange={(e) => setRenameTarget((prev) => (prev ? { ...prev, label: e.target.value } : null))}
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setRenameTarget(null)}>
              Cancel
            </Button>
            <Button type="submit">Save Name</Button>
          </div>
        </form>
      </Drawer>

      <Drawer open={Boolean(archiveColTarget)} onClose={() => setArchiveColTarget(null)} title={`Archive "${archiveColTarget?.label}"?`}>
        <div className="space-y-4 text-sm">
          <p className="text-secondary-foreground">
            Archiving hides this column from your board without deleting any cards. Choose where any open cards in this column should move:
          </p>
          <FormField label="Move existing cards to" htmlFor="migrate-col">
            <SelectNative id="migrate-col" value={migrateToKey} onChange={(e) => setMigrateToKey(e.target.value)}>
              {columnsConfig
                .filter((c) => !c.archived && c.key !== archiveColTarget?.key)
                .map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
            </SelectNative>
          </FormField>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setArchiveColTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                if (!archiveColTarget) return;
                const dest = columnsConfig.find((c) => c.key === migrateToKey);
                if (archiveColTarget.key !== archiveColTarget.listKey && dest) {
                  await callAction(
                    migrateBoardColumnAction({
                      fromCustomListId: archiveColTarget.key,
                      targetListKey: dest.listKey,
                      targetCustomListId: dest.key !== dest.listKey ? dest.key : null
                    })
                  ).catch((err: Error) => toast.error(err.message));
                }
                await persistColumns(columnsConfig.map((c) => (c.key === archiveColTarget.key ? { ...c, archived: true } : c)));
                setArchiveColTarget(null);
                toast.success("Column archived.");
              }}
            >
              Archive Column
            </Button>
          </div>
        </div>
      </Drawer>

      <Drawer open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Board Settings" description="Show, hide, or restore board columns.">
        <div className="space-y-4 text-sm">
          <ul className="divide-y divide-border rounded-[8px] border border-border bg-card">
            {columnsConfig.map((c) => (
              <li key={c.key} className="flex items-center justify-between gap-2 px-3 py-2.5">
                <div>
                  <p className="font-medium text-foreground">{c.label}</p>
                  <p className="text-xs text-muted-foreground">
                    Maps to {LIST_META[c.listKey].label} {c.isCore ? "· Core workflow stage" : ""}
                  </p>
                </div>
                {c.archived ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void persistColumns(columnsConfig.map((x) => (x.key === c.key ? { ...x, archived: false } : x)))}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Restore
                  </Button>
                ) : !c.isCore ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void persistColumns(columnsConfig.map((x) => (x.key === c.key ? { ...x, archived: true } : x)))}
                  >
                    Hide
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">Required</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      </Drawer>

      <EventFormDrawer
        open={Boolean(createDefaults)}
        defaults={createDefaults}
        todayIst={todayIst}
        currentUserId={currentUserId}
        employees={employees}
        availableTags={availableTags}
        onClose={() => setCreateDefaults(null)}
        onCreate={async (input) => store.createCard(input)}
      />

      <CardDetailDrawer
        cardId={openCardId}
        initialItem={openItem}
        currentUserId={currentUserId}
        todayIst={todayIst}
        availableTags={availableTags}
        onClose={() => openCard(null)}
        onItemChange={store.applyItem}
        endPositionFor={store.endPositionFor}
      />
    </div>
  );
}

function BoardList({
  col,
  cards,
  totalFiltered,
  totalCount,
  todayIst,
  dragId,
  pending,
  dropIndex,
  readOnly,
  canMoveLeft,
  canMoveRight,
  onDragOver,
  onDrop,
  onDragLeave,
  onCardDragStart,
  onCardDragEnd,
  onCardKeyDown,
  onOpen,
  onCreate,
  onOpenFullCreate,
  onLoadMore,
  onRename,
  onMoveLeft,
  onMoveRight,
  onArchiveColumn
}: {
  col: WorkBoardColumnConfig;
  cards: WorkItem[];
  totalFiltered: number;
  totalCount: number;
  todayIst: string;
  dragId: string | null;
  pending: ReadonlySet<string>;
  dropIndex: number | null;
  readOnly: boolean;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  onDragOver: (e: React.DragEvent<HTMLElement>) => void;
  onDrop: (e: React.DragEvent<HTMLElement>) => void;
  onDragLeave: (e: React.DragEvent<HTMLElement>) => void;
  onCardDragStart: (id: string) => (e: React.DragEvent<HTMLElement>) => void;
  onCardDragEnd: () => void;
  onCardKeyDown: (item: WorkItem) => (e: React.KeyboardEvent<HTMLElement>) => void;
  onOpen: (id: string) => void;
  onCreate: (title: string) => Promise<WorkItem | null>;
  onOpenFullCreate: () => void;
  onLoadMore: () => void;
  onRename: () => void;
  onMoveLeft: () => void;
  onMoveRight: () => void;
  onArchiveColumn: () => void;
}) {
  const meta = LIST_META[col.listKey];
  const headingId = `list-${col.key}-heading`;
  let slot = 0;
  const othersCount = cards.filter((c) => c.id !== dragId).length;

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "flex max-h-[calc(100vh-15rem)] w-[288px] shrink-0 flex-col rounded-[10px] border border-border bg-muted/60",
        col.key === "inbox" && "bg-[var(--brand-bg)]/40"
      )}
    >
      <header className="flex items-center justify-between gap-2 px-3 pb-1.5 pt-2.5">
        <h2 id={headingId} className="flex min-w-0 items-center gap-2 text-[14px] font-semibold text-foreground">
          <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", TONE_DOT[col.tone ?? meta.tone])} aria-hidden="true" />
          <span className="truncate">{col.label}</span>
          <span className="rounded-full bg-card px-1.5 text-xs font-medium tabular-nums text-secondary-foreground">
            {totalFiltered !== totalCount ? `${totalFiltered}/${totalCount}` : totalCount}
          </span>
        </h2>
        {!readOnly && col.key !== "inbox" ? (
          <ListActionsMenu
            col={col}
            totalCount={totalCount}
            canMoveLeft={canMoveLeft}
            canMoveRight={canMoveRight}
            onRename={onRename}
            onMoveLeft={onMoveLeft}
            onMoveRight={onMoveRight}
            onArchiveColumn={onArchiveColumn}
          />
        ) : null}
      </header>

      <ol
        aria-label={`${col.label} cards`}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onDragLeave={onDragLeave}
        className="flex min-h-[64px] flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2 pt-1"
      >
        {cards.map((item) => {
          const isDragged = item.id === dragId;
          const showIndicator = !isDragged && dropIndex === slot;
          if (!isDragged) slot++;
          return (
            <React.Fragment key={item.id}>
              {showIndicator ? <DropIndicator /> : null}
              <li className={cn(pending.has(item.id) && "opacity-70")}>
                <WorkCard
                  item={item}
                  todayIst={todayIst}
                  onOpen={onOpen}
                  dragging={isDragged}
                  draggable={!readOnly && !pending.has(item.id)}
                  onDragStart={onCardDragStart(item.id)}
                  onDragEnd={onCardDragEnd}
                  onKeyDown={onCardKeyDown(item)}
                />
              </li>
            </React.Fragment>
          );
        })}
        {dropIndex !== null && dropIndex >= othersCount ? <DropIndicator /> : null}
        {cards.length === 0 && dropIndex === null ? (
          <li className="rounded-[8px] border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
            {meta.hint}
          </li>
        ) : null}
      </ol>

      {totalFiltered > cards.length ? (
        <div className="px-2 pb-1">
          <Button variant="ghost" size="sm" className="w-full text-xs text-primary" onClick={onLoadMore}>
            Load more ({totalFiltered - cards.length} remaining)
          </Button>
        </div>
      ) : null}

      {!readOnly && col.listKey !== "done" ? (
        <AddCardComposer listLabel={col.label} onCreate={onCreate} onOpenFull={onOpenFullCreate} />
      ) : null}
    </section>
  );
}

const TONE_DOT: Record<string, string> = {
  neutral: "bg-[var(--neutral)]",
  info: "bg-[var(--info)]",
  brand: "bg-primary",
  warning: "bg-[var(--warning)]",
  danger: "bg-[var(--danger)]",
  success: "bg-[var(--success)]"
};

function DropIndicator() {
  return <li aria-hidden="true" className="h-1 rounded-full bg-primary" />;
}

function AddCardComposer({
  listLabel,
  onCreate,
  onOpenFull
}: {
  listLabel: string;
  onCreate: (title: string) => Promise<WorkItem | null>;
  onOpenFull: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  const submit = async () => {
    const trimmed = title.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    const created = await onCreate(trimmed);
    setSaving(false);
    if (created) setTitle("");
  };

  if (!open) {
    return (
      <div className="px-2 pb-2">
        <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => setOpen(true)}>
          <Plus aria-hidden="true" /> Add a card
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-2 px-2 pb-2">
      <Textarea
        autoFocus
        aria-label={`New card title in ${listLabel}`}
        placeholder="Enter a title for this card…"
        value={title}
        maxLength={200}
        className="min-h-[64px] bg-card"
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            void submit();
          } else if (e.key === "Escape") {
            setOpen(false);
            setTitle("");
          }
        }}
      />
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5">
          <Button size="sm" loading={saving} disabled={!title.trim()} onClick={() => void submit()}>
            Add card
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Cancel adding card"
            title="Cancel"
            onClick={() => {
              setOpen(false);
              setTitle("");
            }}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
        <button type="button" onClick={onOpenFull} className="text-xs font-medium text-primary hover:underline">
          More options
        </button>
      </div>
    </div>
  );
}

function ListActionsMenu({
  col,
  totalCount,
  canMoveLeft,
  canMoveRight,
  onRename,
  onMoveLeft,
  onMoveRight,
  onArchiveColumn
}: {
  col: WorkBoardColumnConfig;
  totalCount: number;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  onRename: () => void;
  onMoveLeft: () => void;
  onMoveRight: () => void;
  onArchiveColumn: () => void;
}) {
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [confirmArchiveDone, setConfirmArchiveDone] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  return (
    <div className="relative" ref={ref}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`${col.label} column actions`}
        title="List actions"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((v) => !v)}
      >
        <MoreHorizontal aria-hidden="true" />
      </Button>
      {menuOpen ? (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-52 rounded-[8px] border border-border bg-popover p-1 shadow-lg">
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-foreground hover:bg-[var(--hover-bg)]"
            onClick={() => {
              setMenuOpen(false);
              onRename();
            }}
          >
            <Pencil className="h-4 w-4" aria-hidden="true" /> Rename column
          </button>
          {canMoveLeft ? (
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-foreground hover:bg-[var(--hover-bg)]"
              onClick={() => {
                setMenuOpen(false);
                onMoveLeft();
              }}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Move left
            </button>
          ) : null}
          {canMoveRight ? (
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-foreground hover:bg-[var(--hover-bg)]"
              onClick={() => {
                setMenuOpen(false);
                onMoveRight();
              }}
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" /> Move right
            </button>
          ) : null}
          {col.listKey === "done" && totalCount > 0 ? (
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-foreground hover:bg-[var(--hover-bg)]"
              onClick={() => {
                setMenuOpen(false);
                setConfirmArchiveDone(true);
              }}
            >
              <Archive className="h-4 w-4" aria-hidden="true" /> Archive all completed
            </button>
          ) : null}
          {!col.isCore ? (
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-[var(--danger)] hover:bg-[var(--danger-bg)]"
              onClick={() => {
                setMenuOpen(false);
                onArchiveColumn();
              }}
            >
              <Archive className="h-4 w-4" aria-hidden="true" /> Archive list
            </button>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmArchiveDone}
        onClose={() => setConfirmArchiveDone(false)}
        title={`Archive ${totalCount} completed card${totalCount === 1 ? "" : "s"}?`}
        description="They leave the board and can be restored from Inbox → Archived. Related leads, clients and deals are not affected."
        confirmLabel="Archive all"
        busy={busy}
        onConfirm={async () => {
          setBusy(true);
          try {
            const n = await callAction(archiveCompletedWorkItemsAction());
            toast.success(`Archived ${n} completed card${n === 1 ? "" : "s"}`);
            setConfirmArchiveDone(false);
          } catch (err) {
            toast.error((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}
