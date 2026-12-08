import type { PlannerCategory, WorkItem } from "@esperance/ba";
import { canPerform, type ActorContext } from "@esperance/ba/shared-core";
import type { BadgeTone } from "@/components/ui/primitives";
import { addDays } from "./shared";

export interface CategoryMeta {
  key: PlannerCategory;
  label: string;
  shortLabel: string;
  tone: BadgeTone;
  chipClass: string;
  dotClass: string;
}

export const PLANNER_CATEGORY_META: Record<PlannerCategory, CategoryMeta> = {
  meeting: {
    key: "meeting",
    label: "Meetings",
    shortLabel: "Meeting",
    tone: "info",
    chipClass: "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info)]",
    dotClass: "bg-[var(--info)]"
  },
  task: {
    key: "task",
    label: "Personal Tasks",
    shortLabel: "Task",
    tone: "brand",
    chipClass: "border-[var(--brand-border)] bg-[var(--brand-surface)] text-[var(--primary)]",
    dotClass: "bg-[var(--primary)]"
  },
  event: {
    key: "event",
    label: "Scheduled Events",
    shortLabel: "Event",
    tone: "emerald",
    chipClass: "border-[var(--emerald-border)] bg-[var(--emerald-bg)] text-[var(--emerald)]",
    dotClass: "bg-[var(--emerald)]"
  },
  follow_up: {
    key: "follow_up",
    label: "CRM Follow-ups",
    shortLabel: "Follow-up",
    tone: "warning",
    chipClass: "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning)]",
    dotClass: "bg-[var(--warning)]"
  },
  daily_report: {
    key: "daily_report",
    label: "Daily Reports",
    shortLabel: "Daily Report",
    tone: "purple",
    chipClass: "border-[var(--purple-border)] bg-[var(--purple-bg)] text-[var(--purple)]",
    dotClass: "bg-[var(--purple)]"
  },
  onboarding: {
    key: "onboarding",
    label: "Client Onboarding",
    shortLabel: "Onboarding",
    tone: "teal",
    chipClass: "border-[var(--teal-border)] bg-[var(--teal-bg)] text-[var(--teal)]",
    dotClass: "bg-[var(--teal)]"
  },
  commercial: {
    key: "commercial",
    label: "Commercial Deadlines",
    shortLabel: "Deal",
    tone: "indigo",
    chipClass: "border-[var(--indigo-border)] bg-[var(--indigo-bg)] text-[var(--indigo)]",
    dotClass: "bg-[var(--indigo)]"
  },
  interview: {
    key: "interview",
    label: "Interviews",
    shortLabel: "Interview",
    tone: "violet",
    chipClass: "border-[var(--violet-border)] bg-[var(--violet-bg)] text-[var(--violet)]",
    dotClass: "bg-[var(--violet)]"
  },
  leave: {
    key: "leave",
    label: "Leave",
    shortLabel: "Leave",
    tone: "rose",
    chipClass: "border-[var(--rose-border)] bg-[var(--rose-bg)] text-[var(--rose)]",
    dotClass: "bg-[var(--rose)]"
  },
  wfh: {
    key: "wfh",
    label: "Work From Home",
    shortLabel: "WFH",
    tone: "cyan",
    chipClass: "border-[var(--cyan-border)] bg-[var(--cyan-bg)] text-[var(--cyan)]",
    dotClass: "bg-[var(--cyan)]"
  },
  out_of_office: {
    key: "out_of_office",
    label: "Out of Office / Onsite",
    shortLabel: "OOO",
    tone: "orange",
    chipClass: "border-[var(--orange-border)] bg-[var(--orange-bg)] text-[var(--orange)]",
    dotClass: "bg-[var(--orange)]"
  },
  holiday: {
    key: "holiday",
    label: "Company Holidays",
    shortLabel: "Holiday",
    tone: "success",
    chipClass: "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success)]",
    dotClass: "bg-[var(--success)]"
  }
};

export function getAuthorizedPlannerCategories(actor: ActorContext): PlannerCategory[] {
  const cats: PlannerCategory[] = ["task", "event"];
  if (canPerform(actor, "meeting:manage")) cats.push("meeting");
  if (canPerform(actor, "lead:read")) cats.push("follow_up");
  if (canPerform(actor, "daily_update:submit")) cats.push("daily_report");
  if (
    (canPerform(actor, "onboarding:finalize") || canPerform(actor, "onboarding:handover_ack")) &&
    actor.role !== "sdr" &&
    actor.role !== "hr"
  ) {
    cats.push("onboarding");
  }
  if (canPerform(actor, "deal:read") && actor.role !== "sdr" && actor.role !== "hr") {
    cats.push("commercial");
  }
  if (canPerform(actor, "hiring:read") && (actor.role === "hr" || actor.role === "admin" || actor.role === "manager")) {
    cats.push("interview");
  }
  cats.push("leave", "wfh", "out_of_office", "holiday");
  return cats;
}

export function getMonthGridBounds(anchorDate: string): { from: string; to: string; monthStart: string; monthEnd: string } {
  const [yStr, mStr] = anchorDate.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  const monthStart = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthEnd = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  const firstDow = (new Date(`${monthStart}T00:00:00Z`).getUTCDay() + 6) % 7;
  const from = addDays(monthStart, -firstDow);
  const lastDow = (new Date(`${monthEnd}T00:00:00Z`).getUTCDay() + 6) % 7;
  const to = addDays(monthEnd, 6 - lastDow);
  return { from, to, monthStart, monthEnd };
}

export function getWeekGridBounds(anchorDate: string): { from: string; to: string } {
  const d = new Date(`${anchorDate}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  const from = addDays(anchorDate, -dow);
  return { from, to: addDays(from, 6) };
}

export function buildDateList(from: string, to: string): string[] {
  const list: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) list.push(d);
  return list;
}

export function shiftMonthAnchor(anchorDate: string, deltaMonths: number): string {
  const [yStr, mStr, dStr] = anchorDate.split("-");
  const year = Number(yStr);
  const month = Number(mStr) - 1;
  const day = Number(dStr);
  const target = new Date(Date.UTC(year, month + deltaMonths, 1));
  const maxDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const clamped = Math.min(day, maxDay);
  return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, "0")}-${String(clamped).padStart(2, "0")}`;
}

export function formatCalendarDate(date: string, opts: Intl.DateTimeFormatOptions): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { ...opts, timeZone: "UTC" });
}

export function entryOccursOnDate(entry: { date: string; startDate?: string }, day: string): boolean {
  const start = entry.startDate ?? entry.date;
  return start <= day && day <= entry.date;
}

export function workItemToPriorityTone(priority: WorkItem["priority"]): BadgeTone {
  switch (priority) {
    case "critical":
      return "danger";
    case "high":
      return "orange";
    case "medium":
      return "warning";
    case "low":
      return "info";
    default:
      return "neutral";
  }
}

export const PLANNER_HOURS = Array.from({ length: 15 }, (_, idx) => idx + 7); // 07:00 -> 21:00 IST
