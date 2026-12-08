"use client";

import * as React from "react";
import Link from "next/link";
import { Archive, CalendarDays, Circle, CircleCheck, Inbox, Lock, RotateCcw, SearchX, UserRound } from "lucide-react";
import { toast } from "sonner";
import type { WorkItem } from "@esperance/ba";
import { Badge, Button, Card, EmptyState, Input, SelectNative, tabButtonClass } from "@/components/ui/primitives";
import { PriorityBadge } from "@/components/shared/semantic-badges";
import { SearchInput } from "@/components/forms/search-input";
import { Pagination } from "@/components/tables/pagination-bar";
import { callAction } from "@/lib/action-result";
import { cn } from "@/lib/utils";
import { setWorkItemArchivedAction } from "./actions";
import { CardDetailDrawer } from "./card-detail-drawer";
import { BOARD_LISTS, DUE_TONE, LIST_META, dueState, formatDue, setCardParam, sortByPosition, type ListKey } from "./shared";
import { useWorkItems } from "./use-work-items";

type InboxFilter = "all" | "assigned" | "notes" | "dated";

const FILTERS: Array<{ value: InboxFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "assigned", label: "Assigned to me" },
  { value: "notes", label: "Private notes" },
  { value: "dated", label: "Has due date" }
];

export function InboxView({
  initialItems,
  todayIst,
  currentUserId,
  initialCardId,
  archived
}: {
  initialItems: WorkItem[];
  todayIst: string;
  currentUserId: string;
  initialCardId: string | null;
  /** Present when the Archived tab is selected (server-paged). */
  archived: { items: WorkItem[]; total: number; page: number; pageSize: number } | null;
}) {
  const store = useWorkItems(initialItems);
  const { items, inList, moveCard, createCard, endPositionFor, applyItem, announcement } = store;
  const [openCardId, setOpenCardId] = React.useState<string | null>(initialCardId);
  const [query, setQuery] = React.useState("");
  const [filter, setFilter] = React.useState<InboxFilter>("all");

  const openCard = (id: string | null) => {
    setOpenCardId(id);
    setCardParam(id);
  };

  const q = query.toLowerCase();
  const matchesQuery = (i: WorkItem) => !q || i.title.toLowerCase().includes(q) || (i.description ?? "").toLowerCase().includes(q);
  const inbox = inList("inbox")
    .filter(matchesQuery)
    .filter((i) =>
      filter === "assigned" ? Boolean(i.assignedByName) : filter === "notes" ? i.isPrivate : filter === "dated" ? Boolean(i.dueDate) : true
    );
  const assignedElsewhere = items
    .filter((i) => i.assignedByName && i.listKey !== "inbox" && i.listKey !== "done")
    .filter(matchesQuery)
    .sort(sortByPosition);

  const archive = async (item: WorkItem) => {
    try {
      await callAction(setWorkItemArchivedAction(item.id, true));
      store.setItems((cur) => cur.filter((i) => i.id !== item.id));
      toast.success(`Archived "${item.title}"`, {
        action: {
          label: "Undo",
          onClick: () => {
            callAction(setWorkItemArchivedAction(item.id, false))
              .then((restored) => applyItem(restored))
              .catch((err: Error) => toast.error(err.message));
          }
        }
      });
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const openItem = items.find((i) => i.id === openCardId) ?? archived?.items.find((i) => i.id === openCardId) ?? null;
  const showingArchived = archived !== null;

  return (
    <div className="space-y-4">
      <nav aria-label="Inbox view" className="flex gap-1 border-b border-border pb-2">
        <Link href="/inbox" className={tabButtonClass(!showingArchived)} aria-current={!showingArchived ? "page" : undefined}>
          Open <span className="tabular-nums text-muted-foreground">{inList("inbox").length}</span>
        </Link>
        <Link href="/inbox?view=archived" className={tabButtonClass(showingArchived)} aria-current={showingArchived ? "page" : undefined}>
          Archived
        </Link>
      </nav>
      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>

      {showingArchived ? (
        <ArchivedList
          archived={archived}
          todayIst={todayIst}
          onOpen={openCard}
          onRestored={() => {}}
        />
      ) : (
        <>
          <QuickCapture onCreate={(input) => createCard({ ...input, listKey: "inbox" })} />

          <div className="flex flex-wrap items-center gap-2">
            <SearchInput value={query} onSearch={setQuery} debounceMs={150} placeholder="Search inbox" ariaLabel="Search inbox" className="sm:w-64" />
            <div role="group" aria-label="Filter inbox" className="flex flex-wrap gap-1">
              {FILTERS.map((f) => (
                <button key={f.value} type="button" className={tabButtonClass(filter === f.value)} aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}>
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {inbox.length === 0 ? (
            inList("inbox").length === 0 ? (
              <EmptyState
                icon={Inbox}
                compact
                title="Inbox zero"
                description="Capture anything you need to do above. Plan it onto your board when you're ready."
              />
            ) : (
              <EmptyState icon={SearchX} compact title="Nothing matches" description="Try a different search or filter." />
            )
          ) : (
            <Card>
              <ul className="divide-y divide-border">
                {inbox.map((item) => (
                  <InboxRow
                    key={item.id}
                    item={item}
                    todayIst={todayIst}
                    pending={store.pending.has(item.id)}
                    onOpen={openCard}
                    onComplete={() => void moveCard(item.id, "done", Number.MAX_SAFE_INTEGER)}
                    onPlan={(listKey) => void moveCard(item.id, listKey, Number.MAX_SAFE_INTEGER)}
                    onArchive={() => void archive(item)}
                  />
                ))}
              </ul>
            </Card>
          )}

          {assignedElsewhere.length > 0 ? (
            <section aria-labelledby="assigned-heading" className="space-y-2">
              <h2 id="assigned-heading" className="text-[15px] font-semibold text-foreground">
                Assigned to you, already planned
              </h2>
              <Card>
                <ul className="divide-y divide-border">
                  {assignedElsewhere.map((item) => (
                    <InboxRow
                      key={item.id}
                      item={item}
                      todayIst={todayIst}
                      pending={store.pending.has(item.id)}
                      onOpen={openCard}
                      onComplete={() => void moveCard(item.id, "done", Number.MAX_SAFE_INTEGER)}
                      onArchive={() => void archive(item)}
                      showList
                    />
                  ))}
                </ul>
              </Card>
            </section>
          ) : null}
        </>
      )}

      <CardDetailDrawer
        cardId={openCardId}
        initialItem={openItem}
        currentUserId={currentUserId}
        todayIst={todayIst}
        onClose={() => openCard(null)}
        onItemChange={(saved) => applyItem(saved)}
        endPositionFor={endPositionFor}
      />
    </div>
  );
}

function QuickCapture({
  onCreate
}: {
  onCreate: (input: { title: string; dueDate: string | null; isPrivate: boolean }) => Promise<WorkItem | null>;
}) {
  const [title, setTitle] = React.useState("");
  const [dueDate, setDueDate] = React.useState("");
  const [isPrivate, setIsPrivate] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);
    const created = await onCreate({ title: title.trim(), dueDate: dueDate || null, isPrivate });
    setSaving(false);
    if (created) {
      setTitle("");
      setDueDate("");
      setIsPrivate(false);
      inputRef.current?.focus();
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-[8px] border border-border bg-card p-3 sm:flex-row sm:items-center">
      <Input
        ref={inputRef}
        aria-label="Capture a task or note"
        placeholder="Capture a task or note, then press Enter"
        value={title}
        maxLength={200}
        onChange={(e) => setTitle(e.target.value)}
        className="h-10 flex-1"
      />
      <div className="flex items-center gap-2">
        <Input type="date" aria-label="Due date (optional)" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="h-10 w-40" />
        <label className="flex items-center gap-1.5 whitespace-nowrap text-[13px] text-secondary-foreground">
          <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} />
          Private
        </label>
        <Button type="submit" loading={saving} disabled={!title.trim()}>
          Add
        </Button>
      </div>
    </form>
  );
}

function InboxRow({
  item,
  todayIst,
  pending,
  onOpen,
  onComplete,
  onPlan,
  onArchive,
  showList = false
}: {
  item: WorkItem;
  todayIst: string;
  pending: boolean;
  onOpen: (id: string) => void;
  onComplete: () => void;
  onPlan?: (listKey: ListKey) => void;
  onArchive: () => void;
  showList?: boolean;
}) {
  const done = item.listKey === "done";
  return (
    <li className={cn("flex flex-wrap items-center gap-3 px-4 py-3", pending && "opacity-70")}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Complete "${item.title}"`}
        title="Mark complete"
        disabled={pending || done}
        onClick={onComplete}
        className="text-muted-foreground hover:text-[var(--success)]"
      >
        {done ? <CircleCheck aria-hidden="true" /> : <Circle aria-hidden="true" />}
      </Button>
      <div className="min-w-0 flex-1">
        <button type="button" onClick={() => onOpen(item.id)} className="text-left text-[14px] font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {item.title}
        </button>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {showList ? <Badge tone={LIST_META[item.listKey].tone}>{LIST_META[item.listKey].label}</Badge> : null}
          {item.dueDate ? (
            <Badge tone={DUE_TONE[dueState(item, todayIst)]}>
              <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" /> {formatDue(item.dueDate, item.dueTime, todayIst)}
            </Badge>
          ) : null}
          {item.priority !== "none" ? <PriorityBadge priority={item.priority} /> : null}
          {item.assignedByName ? (
            <span className="inline-flex items-center gap-1 text-xs text-secondary-foreground">
              <UserRound className="h-3.5 w-3.5" aria-hidden="true" /> From {item.assignedByName}
            </span>
          ) : null}
          {item.isPrivate ? (
            <span className="inline-flex items-center gap-1 text-xs text-secondary-foreground">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" /> Private
            </span>
          ) : null}
        </div>
      </div>
      <div className="flex items-center gap-1">
        {onPlan ? (
          <SelectNative
            aria-label={`Plan "${item.title}" onto the board`}
            value=""
            disabled={pending}
            onChange={(e) => e.target.value && onPlan(e.target.value as ListKey)}
            className="h-9 w-44"
          >
            <option value="">Move to board…</option>
            {BOARD_LISTS.filter((k) => k !== "done").map((k) => (
              <option key={k} value={k}>
                {LIST_META[k].label}
              </option>
            ))}
          </SelectNative>
        ) : null}
        {item.createdBy === item.ownerId ? (
          <Button variant="ghost" size="icon" aria-label={`Archive "${item.title}"`} title="Archive" disabled={pending} onClick={onArchive}>
            <Archive aria-hidden="true" />
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function ArchivedList({
  archived,
  todayIst,
  onOpen,
  onRestored
}: {
  archived: { items: WorkItem[]; total: number; page: number; pageSize: number };
  todayIst: string;
  onOpen: (id: string) => void;
  onRestored: () => void;
}) {
  const [busyId, setBusyId] = React.useState<string | null>(null);
  if (archived.items.length === 0) {
    return (
      <EmptyState
        icon={Archive}
        compact
        title={archived.page > 1 ? "No archived cards on this page" : "No archived cards"}
        description={archived.page > 1 ? "Go back to an earlier page." : "Cards you archive from the board or Inbox appear here and can be restored."}
      />
    );
  }
  return (
    <>
      <Card>
        <ul className="divide-y divide-border">
          {archived.items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <button type="button" onClick={() => onOpen(item.id)} className="text-left text-[14px] font-medium text-foreground hover:underline">
                  {item.title}
                </button>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-secondary-foreground">
                  <Badge tone={LIST_META[item.listKey].tone}>{LIST_META[item.listKey].label}</Badge>
                  {item.dueDate ? <span>Due {formatDue(item.dueDate, item.dueTime, todayIst)}</span> : null}
                  {item.archivedAt ? (
                    <span>
                      Archived {new Date(item.archivedAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" })}
                    </span>
                  ) : null}
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                loading={busyId === item.id}
                disabled={busyId !== null}
                onClick={async () => {
                  if (busyId !== null) return;
                  setBusyId(item.id);
                  try {
                    await callAction(setWorkItemArchivedAction(item.id, false));
                    toast.success(`Restored "${item.title}" to ${LIST_META[item.listKey].label}`);
                    onRestored();
                  } catch (err) {
                    toast.error((err as Error).message);
                  } finally {
                    setBusyId(null);
                  }
                }}
              >
                <RotateCcw aria-hidden="true" /> Restore
              </Button>
            </li>
          ))}
        </ul>
      </Card>
      <Pagination page={archived.page} pageSize={archived.pageSize} total={archived.total} />
    </>
  );
}
