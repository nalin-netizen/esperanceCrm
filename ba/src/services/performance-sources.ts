/**
 * Batched, period-bounded loaders for KPI source records.
 *
 * One query per source table for ALL employees in scope (never one per employee),
 * selecting only the columns needed, paginated past PostgREST's 1,000-row cap.
 * Every count is over distinct source-record ids, so a record can only earn
 * credit once (see kpi-catalog.ts attribution rules).
 */
import type { MetricSourceKey, WorkCalendar } from "@ba/config";
import type { AppRole } from "@ba/types";
import { toIstDateString } from "@ba/utils";
import type { ServiceContext } from "./base";

type Row = Record<string, unknown>;

export interface SourceValue {
  value: number | null;
  sample?: number | null;
}

export interface PendingWork {
  overdueFollowUps: number;
  overdueTasks: number;
  missingDailyReports: number;
  pendingApprovals: number;
}

const PAGE = 1000;
const MAX_ROWS = 20_000;

/** IST date bounds → UTC ISO instants (correct in Postgres and in the local dev store). */
export function istRangeToUtc(from: string, to: string): { fromIso: string; toIso: string } {
  return {
    fromIso: new Date(`${from}T00:00:00+05:30`).toISOString(),
    toIso: new Date(`${to}T23:59:59.999+05:30`).toISOString()
  };
}

function istDateOf(ts: unknown): string | null {
  if (typeof ts !== "string" || !ts) return null;
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? null : toIstDateString(d);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type QueryFactory = () => any;

/** Fetches every row of a query in 1,000-row pages, ordered by id for stability. */
async function fetchAll(factory: QueryFactory, label: string): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const res = await factory().order("id", { ascending: true }).range(from, from + PAGE - 1);
    if (res.error) {
      throw new Error(`[performance] ${label} query failed: ${res.error.message}`);
    }
    const rows = (res.data ?? []) as Row[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

function chunk<T>(items: T[], size = 150): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Runs an `.in(col, ids)` query in id chunks (URL-length safe) and concatenates. */
async function fetchForIds(ids: string[], label: string, build: (idChunk: string[]) => QueryFactory): Promise<Row[]> {
  if (ids.length === 0) return [];
  const parts = await Promise.all(chunk(ids).map((c) => fetchAll(build(c), label)));
  return parts.flat();
}

function countBy(rows: Row[], key: string): Map<string, number> {
  const m = new Map<string, number>();
  const seen = new Set<string>();
  for (const r of rows) {
    const id = String(r.id ?? "");
    if (id && seen.has(id)) continue; // distinct source records only
    if (id) seen.add(id);
    const k = String(r[key] ?? "");
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

function avgHoursBy(rows: Row[], key: string, startCol: string, endCol: string): Map<string, { avg: number; n: number }> {
  const acc = new Map<string, { sum: number; n: number }>();
  for (const r of rows) {
    const s = Date.parse(String(r[startCol] ?? ""));
    const e = Date.parse(String(r[endCol] ?? ""));
    if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) continue;
    const k = String(r[key] ?? "");
    const a = acc.get(k) ?? { sum: 0, n: 0 };
    a.sum += (e - s) / 3_600_000;
    a.n += 1;
    acc.set(k, a);
  }
  const out = new Map<string, { avg: number; n: number }>();
  for (const [k, a] of acc) out.set(k, { avg: a.n > 0 ? a.sum / a.n : 0, n: a.n });
  return out;
}

const QUALIFIED_WORKFLOW = new Set(["qualified", "converted"]);
const SUBMITTED_REPORT = new Set(["submitted_on_time", "submitted_late", "reviewed"]);

export interface SourceLoadInput {
  employeeIds: string[];
  from: string;
  to: string;
  today: string;
  needed: Set<MetricSourceKey>;
  calendarFor: (userId: string) => WorkCalendar | undefined;
  /** Direct + indirect reports per manager (for team metrics). */
  reportsByManager: Map<string, string[]>;
  /** The range includes today, so point-in-time metrics are meaningful. */
  includesToday: boolean;
  roleOf: (userId: string) => AppRole | undefined;
}

export async function loadSourceValues(
  ctx: ServiceContext,
  input: SourceLoadInput
): Promise<Map<string, Map<MetricSourceKey, SourceValue>>> {
  const { employeeIds: ids, needed } = input;
  const { fromIso, toIso } = istRangeToUtc(input.from, input.to);
  const result = new Map<string, Map<MetricSourceKey, SourceValue>>();
  for (const id of ids) result.set(id, new Map());
  const set = (userId: string, key: MetricSourceKey, v: SourceValue) => {
    result.get(userId)?.set(key, v);
  };
  const need = (...keys: MetricSourceKey[]) => keys.some((k) => needed.has(k));
  const tasks: Array<Promise<void>> = [];

  if (need("calls", "follow_ups_completed")) {
    tasks.push(
      (async () => {
        const rows = await fetchForIds(ids, "activities", (c) => () =>
          ctx.db
            .from("activities")
            .select("id, performer_id, activity_type")
            .in("performer_id", c)
            .in("activity_type", ["call", "follow_up"])
            .gte("work_at", fromIso)
            .lte("work_at", toIso)
        );
        const calls = countBy(rows.filter((r) => r.activity_type === "call"), "performer_id");
        const fus = countBy(rows.filter((r) => r.activity_type === "follow_up"), "performer_id");
        for (const id of ids) {
          set(id, "calls", { value: calls.get(id) ?? 0 });
          set(id, "follow_ups_completed", { value: fus.get(id) ?? 0 });
        }
      })()
    );
  }

  if (need("leads_generated", "qualified_leads", "lead_qualification_rate")) {
    tasks.push(
      (async () => {
        const rows = await fetchForIds(ids, "leads", (c) => () =>
          ctx.db
            .from("leads")
            .select("id, original_generator_id, status, temperature, workflow_status")
            .in("original_generator_id", c)
            .is("archived_at", null)
            .gte("created_at", fromIso)
            .lte("created_at", toIso)
        );
        const generated = countBy(rows, "original_generator_id");
        const qualified = countBy(
          rows.filter(
            (r) => r.status === "hot" || r.temperature === "hot" || QUALIFIED_WORKFLOW.has(String(r.workflow_status ?? ""))
          ),
          "original_generator_id"
        );
        for (const id of ids) {
          const g = generated.get(id) ?? 0;
          const q = qualified.get(id) ?? 0;
          set(id, "leads_generated", { value: g });
          set(id, "qualified_leads", { value: q });
          set(id, "lead_qualification_rate", { value: g > 0 ? (q / g) * 100 : null, sample: g });
        }
      })()
    );
  }

  if (need("meetings_booked", "meetings_completed")) {
    tasks.push(
      (async () => {
        const rows = await fetchForIds(ids, "meetings", (c) => () =>
          ctx.db
            .from("meetings")
            .select("id, organizer_id, status")
            .in("organizer_id", c)
            .gte("scheduled_at", fromIso)
            .lte("scheduled_at", toIso)
        );
        const booked = countBy(rows.filter((r) => r.status !== "cancelled"), "organizer_id");
        const done = countBy(rows.filter((r) => r.status === "completed"), "organizer_id");
        for (const id of ids) {
          set(id, "meetings_booked", { value: booked.get(id) ?? 0 });
          set(id, "meetings_completed", { value: done.get(id) ?? 0 });
        }
      })()
    );
  }

  if (need("accepted_transfers")) {
    tasks.push(
      (async () => {
        const rows = await fetchForIds(ids, "client_transfers", (c) => () =>
          ctx.db
            .from("client_transfers")
            .select("id, initiated_by")
            .in("initiated_by", c)
            .eq("status", "accepted")
            .gte("accepted_at", fromIso)
            .lte("accepted_at", toIso)
        );
        const m = countBy(rows, "initiated_by");
        for (const id of ids) set(id, "accepted_transfers", { value: m.get(id) ?? 0 });
      })()
    );
  }

  if (need("transfer_approvals", "approval_turnaround_hours")) {
    tasks.push(
      (async () => {
        const rows = await fetchForIds(ids, "client_transfers", (c) => () =>
          ctx.db
            .from("client_transfers")
            .select("id, approved_by, requested_at, approved_at")
            .in("approved_by", c)
            .gte("approved_at", fromIso)
            .lte("approved_at", toIso)
        );
        const count = countBy(rows, "approved_by");
        const turnaround = avgHoursBy(rows, "approved_by", "requested_at", "approved_at");
        for (const id of ids) {
          set(id, "transfer_approvals", { value: count.get(id) ?? 0 });
          const t = turnaround.get(id);
          set(id, "approval_turnaround_hours", { value: t ? t.avg : null, sample: t?.n ?? 0 });
        }
      })()
    );
  }

  if (need("overdue_approvals")) {
    tasks.push(
      (async () => {
        if (!input.includesToday) {
          for (const id of ids) set(id, "overdue_approvals", { value: null });
          return;
        }
        const cutoff = new Date(Date.now() - 24 * 3_600_000).toISOString();
        const rows = await fetchAll(
          () =>
            ctx.db
              .from("client_transfers")
              .select("id, from_handler_id")
              .eq("status", "pending_approval")
              .lt("requested_at", cutoff),
          "client_transfers(pending)"
        );
        for (const id of ids) {
          // Ops Managers approve organization-wide; Managers only for their reports.
          if (input.roleOf(id) === "ops_manager") {
            set(id, "overdue_approvals", { value: new Set(rows.map((r) => String(r.id))).size });
            continue;
          }
          const reports = new Set(input.reportsByManager.get(id) ?? []);
          const mine = rows.filter((r) => reports.has(String(r.from_handler_id)));
          set(id, "overdue_approvals", { value: reports.size > 0 ? mine.length : null });
        }
      })()
    );
  }

  if (need("prospect_registrations")) {
    tasks.push(
      (async () => {
        const rows = await fetchForIds(ids, "clients", (c) => () =>
          ctx.db
            .from("clients")
            .select("id, original_generator_id")
            .in("original_generator_id", c)
            .is("archived_at", null)
            .gte("created_at", fromIso)
            .lte("created_at", toIso)
        );
        const m = countBy(rows, "original_generator_id");
        for (const id of ids) set(id, "prospect_registrations", { value: m.get(id) ?? 0 });
      })()
    );
  }

  if (need("handovers_completed")) {
    tasks.push(
      (async () => {
        const rows = await fetchForIds(ids, "clients(handover)", (c) => () =>
          ctx.db
            .from("clients")
            .select("id, delivery_acknowledged_by")
            .in("delivery_acknowledged_by", c)
            .gte("delivery_acknowledged_at", fromIso)
            .lte("delivery_acknowledged_at", toIso)
        );
        const m = countBy(rows, "delivery_acknowledged_by");
        for (const id of ids) set(id, "handovers_completed", { value: m.get(id) ?? 0 });
      })()
    );
  }

  if (need("proposals_sent")) {
    tasks.push(
      (async () => {
        const rows = await fetchForIds(ids, "proposals", (c) => () =>
          ctx.db
            .from("proposals")
            .select("id, uploaded_by")
            .in("uploaded_by", c)
            .is("archived_at", null)
            .gte("sent_at", fromIso)
            .lte("sent_at", toIso)
        );
        const m = countBy(rows, "uploaded_by");
        for (const id of ids) set(id, "proposals_sent", { value: m.get(id) ?? 0 });
      })()
    );
  }

  if (need("deals_won", "won_value", "deal_conversion_rate")) {
    tasks.push(
      (async () => {
        const [won, lost] = await Promise.all([
          fetchForIds(ids, "deals(won)", (c) => () =>
            ctx.db
              .from("deals")
              .select("id, owner_id, value_paise")
              .in("owner_id", c)
              .eq("stage", "won")
              .is("archived_at", null)
              .gte("won_at", fromIso)
              .lte("won_at", toIso)
          ),
          need("deal_conversion_rate")
            ? fetchForIds(ids, "deals(lost)", (c) => () =>
                ctx.db
                  .from("deals")
                  .select("id, owner_id")
                  .in("owner_id", c)
                  .eq("stage", "lost")
                  .is("archived_at", null)
                  .gte("lost_at", fromIso)
                  .lte("lost_at", toIso)
              )
            : Promise.resolve([] as Row[])
        ]);
        const wonCount = countBy(won, "owner_id");
        const lostCount = countBy(lost, "owner_id");
        const value = new Map<string, number>();
        const seen = new Set<string>();
        for (const d of won) {
          const id = String(d.id);
          if (seen.has(id)) continue;
          seen.add(id);
          const k = String(d.owner_id);
          value.set(k, (value.get(k) ?? 0) + Number(d.value_paise ?? 0));
        }
        for (const id of ids) {
          const w = wonCount.get(id) ?? 0;
          const l = lostCount.get(id) ?? 0;
          set(id, "deals_won", { value: w });
          set(id, "won_value", { value: value.get(id) ?? 0 });
          set(id, "deal_conversion_rate", { value: w + l > 0 ? (w / (w + l)) * 100 : null, sample: w + l });
        }
      })()
    );
  }

  const elapsedEnd = input.today <= input.to ? addDaysLocal(input.today, -1) : input.to;

  if (need("daily_report_compliance", "team_reporting_compliance")) {
    tasks.push(
      (async () => {
        const reportIds = new Set<string>(ids);
        if (needed.has("team_reporting_compliance")) {
          for (const id of ids) for (const r of input.reportsByManager.get(id) ?? []) reportIds.add(r);
        }
        const rows =
          elapsedEnd >= input.from
            ? await fetchForIds([...reportIds], "daily_updates", (c) => () =>
                ctx.db
                  .from("daily_updates")
                  .select("id, user_id, work_date, status")
                  .in("user_id", c)
                  .gte("work_date", input.from)
                  .lte("work_date", elapsedEnd)
              )
            : [];
        const submitted = new Map<string, Set<string>>();
        for (const r of rows) {
          if (!SUBMITTED_REPORT.has(String(r.status))) continue;
          const k = String(r.user_id);
          if (!submitted.has(k)) submitted.set(k, new Set());
          submitted.get(k)!.add(String(r.work_date));
        }
        const complianceOf = (userId: string): { done: number; expected: number } => {
          const cal = input.calendarFor(userId);
          if (!cal) return { done: 0, expected: 0 };
          const expectedDays = cal.days.filter((d) => d.isElapsed && d.availability > 0).map((d) => d.date);
          const got = submitted.get(userId) ?? new Set();
          return { done: expectedDays.filter((d) => got.has(d)).length, expected: expectedDays.length };
        };
        for (const id of ids) {
          const own = complianceOf(id);
          set(id, "daily_report_compliance", {
            value: own.expected > 0 ? (own.done / own.expected) * 100 : null,
            sample: own.expected
          });
          if (needed.has("team_reporting_compliance")) {
            let done = 0;
            let expected = 0;
            for (const r of input.reportsByManager.get(id) ?? []) {
              const c = complianceOf(r);
              done += c.done;
              expected += c.expected;
            }
            set(id, "team_reporting_compliance", { value: expected > 0 ? (done / expected) * 100 : null, sample: expected });
          }
        }
      })()
    );
  }

  if (need("tasks_on_time_rate", "overdue_tasks")) {
    tasks.push(
      (async () => {
        const rows =
          elapsedEnd >= input.from
            ? await fetchForIds(ids, "work_items", (c) => () =>
                ctx.db
                  .from("work_items")
                  .select("id, owner_id, due_date, completed_at, item_kind")
                  .in("owner_id", c)
                  .is("archived_at", null)
                  .gte("due_date", input.from)
                  .lte("due_date", elapsedEnd)
              )
            : [];
        const tasksOnly = rows.filter((r) => (r.item_kind ?? "task") === "task");
        const due = countBy(tasksOnly, "owner_id");
        const onTime = countBy(
          tasksOnly.filter((r) => {
            const done = istDateOf(r.completed_at);
            return done != null && done <= String(r.due_date);
          }),
          "owner_id"
        );
        let overdueRows: Row[] = [];
        if (needed.has("overdue_tasks") && input.includesToday) {
          overdueRows = await fetchForIds(ids, "work_items(overdue)", (c) => () =>
            ctx.db
              .from("work_items")
              .select("id, owner_id, item_kind")
              .in("owner_id", c)
              .is("archived_at", null)
              .is("completed_at", null)
              .lt("due_date", input.today)
          );
        }
        const overdue = countBy(overdueRows.filter((r) => (r.item_kind ?? "task") === "task"), "owner_id");
        for (const id of ids) {
          const d = due.get(id) ?? 0;
          set(id, "tasks_on_time_rate", { value: d > 0 ? ((onTime.get(id) ?? 0) / d) * 100 : null, sample: d });
          set(id, "overdue_tasks", { value: input.includesToday ? (overdue.get(id) ?? 0) : null });
        }
      })()
    );
  }

  if (need("interviews_completed")) {
    tasks.push(
      (async () => {
        const rows = await fetchForIds(ids, "interviews", (c) => () =>
          ctx.db
            .from("interviews")
            .select("id, created_by")
            .in("created_by", c)
            .eq("status", "completed")
            .gte("completed_at", fromIso)
            .lte("completed_at", toIso)
        );
        const m = countBy(rows, "created_by");
        for (const id of ids) set(id, "interviews_completed", { value: m.get(id) ?? 0 });
      })()
    );
  }

  if (need("documents_verified")) {
    tasks.push(
      (async () => {
        const rows = await fetchForIds(ids, "employee_documents", (c) => () =>
          ctx.db
            .from("employee_documents")
            .select("id, verified_by")
            .in("verified_by", c)
            .eq("verification_status", "verified")
            .gte("verified_at", fromIso)
            .lte("verified_at", toIso)
        );
        const m = countBy(rows, "verified_by");
        for (const id of ids) set(id, "documents_verified", { value: m.get(id) ?? 0 });
      })()
    );
  }

  if (need("positions_filled")) {
    tasks.push(
      (async () => {
        const rows = await fetchForIds(ids, "candidates", (c) => () =>
          ctx.db
            .from("candidates")
            .select("id, created_by")
            .in("created_by", c)
            .eq("stage", "joined")
            .is("archived_at", null)
            .gte("updated_at", fromIso)
            .lte("updated_at", toIso)
        );
        const m = countBy(rows, "created_by");
        for (const id of ids) set(id, "positions_filled", { value: m.get(id) ?? 0 });
      })()
    );
  }

  if (need("leave_turnaround_hours")) {
    tasks.push(
      (async () => {
        const rows = await fetchForIds(ids, "leave_requests", (c) => () =>
          ctx.db
            .from("leave_requests")
            .select("id, reviewed_by, created_at, reviewed_at")
            .in("reviewed_by", c)
            .gte("reviewed_at", fromIso)
            .lte("reviewed_at", toIso)
        );
        const t = avgHoursBy(rows, "reviewed_by", "created_at", "reviewed_at");
        for (const id of ids) set(id, "leave_turnaround_hours", { value: t.get(id)?.avg ?? null, sample: t.get(id)?.n ?? 0 });
      })()
    );
  }

  if (need("correction_turnaround_hours")) {
    tasks.push(
      (async () => {
        const rows = await fetchForIds(ids, "attendance_corrections", (c) => () =>
          ctx.db
            .from("attendance_corrections")
            .select("id, reviewed_by, created_at, reviewed_at")
            .in("reviewed_by", c)
            .gte("reviewed_at", fromIso)
            .lte("reviewed_at", toIso)
        );
        const t = avgHoursBy(rows, "reviewed_by", "created_at", "reviewed_at");
        for (const id of ids) set(id, "correction_turnaround_hours", { value: t.get(id)?.avg ?? null, sample: t.get(id)?.n ?? 0 });
      })()
    );
  }

  await Promise.all(tasks);
  return result;
}

function addDaysLocal(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Verified pending work for ONE employee (used for improvement guidance). */
export async function loadPendingWork(
  ctx: ServiceContext,
  userId: string,
  opts: { today: string; calendar: WorkCalendar; reportIds: string[]; periodStart: string }
): Promise<PendingWork> {
  const nowIso = new Date().toISOString();
  const elapsedEnd = addDaysLocal(opts.today, -1);
  const cutoff = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const [fu, tasks, reports, approvals] = await Promise.all([
    ctx.db
      .from("leads")
      .select("id", { count: "exact", head: true })
      .eq("current_handler_id", userId)
      .is("archived_at", null)
      .lt("next_follow_up_at", nowIso),
    ctx.db
      .from("work_items")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", userId)
      .is("archived_at", null)
      .is("completed_at", null)
      .lt("due_date", opts.today),
    elapsedEnd >= opts.periodStart
      ? ctx.db
          .from("daily_updates")
          .select("work_date, status")
          .eq("user_id", userId)
          .gte("work_date", opts.periodStart)
          .lte("work_date", elapsedEnd)
      : Promise.resolve({ data: [] as Row[], error: null }),
    opts.reportIds.length > 0
      ? ctx.db
          .from("client_transfers")
          .select("id", { count: "exact", head: true })
          .eq("status", "pending_approval")
          .in("from_handler_id", opts.reportIds.slice(0, 150))
          .lt("requested_at", cutoff)
      : Promise.resolve({ count: 0, error: null })
  ]);
  const submitted = new Set(
    ((reports.data ?? []) as Row[]).filter((r) => SUBMITTED_REPORT.has(String(r.status))).map((r) => String(r.work_date))
  );
  const missing = opts.calendar.days.filter((d) => d.isElapsed && d.availability > 0 && !submitted.has(d.date)).length;
  return {
    overdueFollowUps: Number((fu as { count?: number | null }).count ?? 0),
    overdueTasks: Number((tasks as { count?: number | null }).count ?? 0),
    missingDailyReports: missing,
    pendingApprovals: Number((approvals as { count?: number | null }).count ?? 0)
  };
}
