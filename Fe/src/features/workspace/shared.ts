import type { WorkItem } from "@esperance/ba";
import type { BadgeTone } from "@/components/ui/primitives";

export type ListKey = WorkItem["listKey"];

export const BOARD_LISTS: ListKey[] = ["todo", "in_progress", "waiting", "blocked", "done"];
export const DEFAULT_PERSONAL_LISTS: ListKey[] = ["todo", "in_progress", "waiting", "done"];
export const ALL_LISTS: ListKey[] = ["inbox", ...BOARD_LISTS];

export const LIST_META: Record<ListKey, { label: string; tone: BadgeTone; hint: string }> = {
  inbox: { label: "Inbox", tone: "neutral", hint: "Captured, not yet planned" },
  todo: { label: "To Do", tone: "info", hint: "Planned work" },
  in_progress: { label: "In Progress", tone: "brand", hint: "Being worked on" },
  waiting: { label: "Waiting", tone: "warning", hint: "Waiting on someone else" },
  blocked: { label: "Blocked", tone: "danger", hint: "Can't move forward" },
  done: { label: "Completed", tone: "success", hint: "Finished work" }
};

export const PRIORITY_OPTIONS: Array<{ value: WorkItem["priority"]; label: string }> = [
  { value: "none", label: "No priority" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "critical", label: "Critical" }
];

export type DueState = "none" | "overdue" | "today" | "soon" | "later" | "done";

/** Dates are IST calendar strings (yyyy-MM-dd), compared as strings. */
export function dueState(item: Pick<WorkItem, "dueDate" | "listKey">, todayIst: string): DueState {
  if (!item.dueDate) return "none";
  if (item.listKey === "done") return "done";
  if (item.dueDate < todayIst) return "overdue";
  if (item.dueDate === todayIst) return "today";
  if (item.dueDate <= addDays(todayIst, 7)) return "soon";
  return "later";
}

export const DUE_TONE: Record<DueState, BadgeTone> = {
  none: "neutral",
  overdue: "danger",
  today: "warning",
  soon: "info",
  later: "neutral",
  done: "success"
};

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function formatDue(date: string | null, time: string | null, todayIst: string): string {
  if (!date) return "No date";
  let label: string;
  if (date === todayIst) label = "Today";
  else if (date === addDays(todayIst, 1)) label = "Tomorrow";
  else if (date === addDays(todayIst, -1)) label = "Yesterday";
  else {
    const d = new Date(`${date}T00:00:00Z`);
    label = d.toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      ...(date.slice(0, 4) !== todayIst.slice(0, 4) ? { year: "numeric" } : {}),
      timeZone: "UTC"
    });
  }
  return time ? `${label}, ${formatTime(time)}` : label;
}

export function formatTime(time: string): string {
  const [h, m] = time.split(":").map(Number);
  const hour = h ?? 0;
  const suffix = hour >= 12 ? "pm" : "am";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${String(m ?? 0).padStart(2, "0")} ${suffix}`;
}

/** Position between two neighbours (fractional ordering; no renumbering). */
export function positionBetween(before: number | undefined, after: number | undefined): number {
  if (before !== undefined && after !== undefined) return (before + after) / 2;
  if (before !== undefined) return before + 1024;
  if (after !== undefined) return after - 1024;
  return 1024;
}

export function sortByPosition(a: WorkItem, b: WorkItem) {
  return a.position - b.position || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

export function newChecklistId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Replace the card query param without a server round trip. */
export function setCardParam(cardId: string | null) {
  const url = new URL(window.location.href);
  if (cardId) url.searchParams.set("card", cardId);
  else url.searchParams.delete("card");
  window.history.replaceState(window.history.state, "", url.toString());
}
