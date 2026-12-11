import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import { APP_TIMEZONE } from "@ba/config";
import { assertActiveActor, canPerform } from "@ba/authorization";
import { AppError, toIstDateString } from "@ba/utils";
import {
  PLANNER_CATEGORIES,
  createWorkItemSchema,
  moveWorkItemSchema,
  submitWorkForReviewSchema,
  updateWorkItemSchema,
  workReviewDecisionSchema,
  updateWorkspacePreferencesSchema,
  workItemCommentSchema,
  type PlannerCategory,
  type PlannerViewMode,
  type WorkBoardColumnConfig,
  type WorkItemKind,
  type WorkItemListKey
} from "@ba/validation/core";
import type { EntityPriority, TagRecord } from "@ba/types";
import { AuditService } from "./audit.service";
import { assertValidUuid, getTeamMemberIds, LIST_LIMIT, type ServiceContext } from "./base";
import { assertProjectManageable } from "./crm-access";
import { NotificationService } from "./notification.service";
import { routes } from "../config/terminology";

export const WORK_ITEM_LIST_LABELS: Record<WorkItemListKey, string> = {
  inbox: "Inbox",
  todo: "To Do",
  in_progress: "In Progress",
  waiting: "Waiting",
  blocked: "Blocked",
  done: "Completed"
};

export const DEFAULT_BOARD_COLUMNS: WorkBoardColumnConfig[] = [
  { key: "todo", label: "To Do", listKey: "todo", tone: "neutral", archived: false, isCore: true },
  { key: "in_progress", label: "In Progress", listKey: "in_progress", tone: "info", archived: false, isCore: true },
  { key: "waiting", label: "Waiting", listKey: "waiting", tone: "warning", archived: false, isCore: true },
  { key: "done", label: "Completed", listKey: "done", tone: "success", archived: false, isCore: true },
  { key: "blocked", label: "Blocked", listKey: "blocked", tone: "danger", archived: true, isCore: false }
];

export interface WorkItemChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface WorkItemTagSummary {
  id: string;
  name: string;
  color: TagRecord["color"];
}

export interface WorkItemAttachmentSummary {
  id: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
}

export interface WorkItem {
  id: string;
  ownerId: string;
  createdBy: string;
  assignedByName: string | null;
  title: string;
  description: string | null;
  listKey: WorkItemListKey;
  customListId: string | null;
  itemKind: WorkItemKind;
  position: number;
  priority: EntityPriority;
  startDate: string | null;
  dueDate: string | null;
  dueTime: string | null;
  endTime: string | null;
  isAllDay: boolean;
  reminderMinutes: number | null;
  isPrivate: boolean;
  checklist: WorkItemChecklistItem[];
  tagIds: string[];
  tags: WorkItemTagSummary[];
  attachmentIds: string[];
  attachments: WorkItemAttachmentSummary[];
  relatedEntityType: "lead" | "client" | "deal" | "meeting" | null;
  relatedEntityId: string | null;
  relatedRecordLabel: string | null;
  projectId: string | null;
  serviceId: string | null;
  completedAt: string | null;
  archivedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  commentCount: number;
  workType: string;
  acceptanceCriteria: string | null;
  estimatedMinutes: number | null;
  reviewRequired: boolean;
  reviewerId: string | null;
  reviewerName: string | null;
  reviewStatus: WorkReviewStatus;
  submissionVersion: number;
  approvedBy: string | null;
  approvedAt: string | null;
}

export type WorkReviewStatus =
  | "not_required"
  | "pending_submission"
  | "submitted"
  | "changes_requested"
  | "approved"
  | "rejected";

export const WORK_REVIEW_STATUS_LABELS: Record<WorkReviewStatus, string> = {
  not_required: "No review",
  pending_submission: "Not submitted",
  submitted: "Pending review",
  changes_requested: "Changes requested",
  approved: "Approved",
  rejected: "Rejected"
};

export interface WorkItemSubmission {
  id: string;
  version: number;
  submittedBy: string;
  submittedByName: string;
  note: string | null;
  attachmentIds: string[];
  submittedAt: string;
  decision: "pending" | "approved" | "changes_requested" | "rejected";
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  feedback: string | null;
  rating: number | null;
  revisionDueDate: string | null;
}

export interface WorkReviewQueueEntry {
  item: WorkItem;
  ownerName: string;
  submittedAt: string | null;
}

export interface WorkItemActivityEntry {
  id: string;
  kind: "comment" | "event";
  body: string;
  authorId: string;
  authorName: string;
  createdAt: string;
  editedAt: string | null;
  canEdit: boolean;
}

export interface PlannerEntry {
  kind: PlannerCategory;
  id: string;
  title: string;
  /** IST end / due / event date, yyyy-MM-dd. */
  date: string;
  /** Optional start date for multi-day entries, yyyy-MM-dd. */
  startDate?: string;
  /** IST local start time, HH:mm, or null for all-day. */
  time: string | null;
  /** IST local end time, HH:mm, or null. */
  endTime?: string | null;
  isAllDay: boolean;
  href: string;
  done: boolean;
  cancelled?: boolean;
  overdue?: boolean;
  priority?: EntityPriority;
  statusLabel?: string;
  subtitle?: string;
  description?: string | null;
  ownerId?: string;
  ownerName?: string | null;
  relatedEntityType?: "lead" | "client" | "deal" | "meeting" | "interview" | null;
  relatedEntityId?: string | null;
  relatedEntityLabel?: string | null;
  reminderMinutes?: number | null;
  canEdit?: boolean;
  canReschedule?: boolean;
  canComplete?: boolean;
  workItemId?: string | null;
  listKey?: WorkItemListKey;
}

export interface WorkspacePreferences {
  plannerDefaultView: PlannerViewMode;
  plannerVisibleCategories: PlannerCategory[];
  boardFavorite: boolean;
  boardColumns: WorkBoardColumnConfig[];
}

export interface CalendarEmployeeOption {
  id: string;
  fullName: string;
  employeeCode: string | null;
  role: string;
}

export interface WorkspaceSummary {
  todayIst: string;
  dueToday: number;
  overdue: number;
  inProgress: number;
  waitingOrBlocked: number;
  completedLast7Days: number;
  incomingAssignments: number;
  inbox: number;
}

const POSITION_STEP = 1024;
const MANAGER_CHAIN_DEPTH = 8;
type Row = Record<string, unknown>;

function mapRow(
  row: Row,
  names: Map<string, string>,
  commentCounts: Map<string, number>,
  tagMap: Map<string, WorkItemTagSummary>,
  attachmentMap: Map<string, WorkItemAttachmentSummary>,
  relatedLabels: Map<string, string>
): WorkItem {
  const createdBy = String(row.created_by);
  const ownerId = String(row.owner_id);
  const startTime = row.due_time ? String(row.due_time).slice(0, 5) : null;
  const endTime = row.end_time ? String(row.end_time).slice(0, 5) : null;
  const tagIds = Array.isArray(row.tag_ids) ? (row.tag_ids as unknown[]).map(String) : [];
  const attachmentIds = Array.isArray(row.attachment_ids) ? (row.attachment_ids as unknown[]).map(String) : [];
  const relType = (row.related_entity_type as WorkItem["relatedEntityType"]) ?? null;
  const relId = (row.related_entity_id as string | null) ?? null;

  return {
    id: String(row.id),
    ownerId,
    createdBy,
    assignedByName: createdBy !== ownerId ? names.get(createdBy) ?? "A colleague" : null,
    title: String(row.title ?? ""),
    description: (row.description as string | null) ?? null,
    listKey: (row.list_key as WorkItemListKey) ?? "inbox",
    customListId: (row.custom_list_id as string | null) ?? null,
    itemKind: ((row.item_kind as WorkItemKind | undefined) ?? "task"),
    position: Number(row.position ?? 0),
    priority: ((row.priority as EntityPriority) ?? "none"),
    startDate: (row.start_date as string | null) ?? null,
    dueDate: (row.due_date as string | null) ?? null,
    dueTime: startTime,
    endTime,
    isAllDay: row.is_all_day === undefined ? !startTime : Boolean(row.is_all_day),
    reminderMinutes: row.reminder_minutes == null ? null : Number(row.reminder_minutes),
    isPrivate: Boolean(row.is_private),
    checklist: Array.isArray(row.checklist) ? (row.checklist as WorkItemChecklistItem[]) : [],
    tagIds,
    tags: tagIds.map((id) => tagMap.get(id)).filter((t): t is WorkItemTagSummary => Boolean(t)),
    attachmentIds,
    attachments: attachmentIds
      .map((id) => attachmentMap.get(id))
      .filter((a): a is WorkItemAttachmentSummary => Boolean(a)),
    relatedEntityType: relType,
    relatedEntityId: relId,
    relatedRecordLabel: relType && relId ? relatedLabels.get(`${relType}:${relId}`) ?? null : null,
    projectId: (row.project_id as string | null) ?? null,
    serviceId: (row.service_id as string | null) ?? null,
    completedAt: (row.completed_at as string | null) ?? null,
    archivedAt: (row.archived_at as string | null) ?? null,
    version: Number(row.version ?? 1),
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
    commentCount: commentCounts.get(String(row.id)) ?? 0,
    workType: String(row.work_type ?? "general"),
    acceptanceCriteria: (row.acceptance_criteria as string | null) ?? null,
    estimatedMinutes: row.estimated_minutes == null ? null : Number(row.estimated_minutes),
    reviewRequired: Boolean(row.review_required),
    reviewerId: (row.reviewer_id as string | null) ?? null,
    reviewerName: row.reviewer_id ? names.get(String(row.reviewer_id)) ?? "Reviewer" : null,
    reviewStatus: ((row.review_status as WorkReviewStatus | undefined) ?? "not_required"),
    submissionVersion: Number(row.submission_version ?? 0),
    approvedBy: (row.approved_by as string | null) ?? null,
    approvedAt: (row.approved_at as string | null) ?? null
  };
}

function byPosition(a: WorkItem, b: WorkItem) {
  return a.position - b.position || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

function istDayStartIso(date: string): string {
  return fromZonedTime(`${date}T00:00:00`, APP_TIMEZONE).toISOString();
}

function istDayEndIso(date: string): string {
  return fromZonedTime(`${date}T23:59:59.999`, APP_TIMEZONE).toISOString();
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function addMinutesToTime(time: string, deltaMinutes: number): string {
  const [hStr, mStr] = time.split(":");
  const start = Number(hStr ?? 0) * 60 + Number(mStr ?? 0);
  const total = Math.min(23 * 60 + 59, Math.max(0, start + deltaMinutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function describeDue(date: string | null, time: string | null): string {
  if (!date) return "no due date";
  return time ? `${date} ${time}` : date;
}

function parseOrThrow<T>(
  result: { success: true; data: T } | { success: false; error: { issues: Array<{ message: string }> } }
): T {
  if (!result.success) {
    throw new AppError("VALIDATION_ERROR", result.error.issues[0]?.message ?? "Invalid input.", 400);
  }
  return result.data;
}

function defaultPreferences(): WorkspacePreferences {
  return {
    plannerDefaultView: "month",
    plannerVisibleCategories: [...PLANNER_CATEGORIES],
    boardFavorite: false,
    boardColumns: DEFAULT_BOARD_COLUMNS.map((c) => ({ ...c }))
  };
}

function normalizeBoardColumns(raw: unknown): WorkBoardColumnConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_BOARD_COLUMNS.map((c) => ({ ...c }));
  }
  const cols: WorkBoardColumnConfig[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const key = typeof rec.key === "string" ? rec.key.trim().slice(0, 64) : "";
    const label = typeof rec.label === "string" ? rec.label.trim().slice(0, 60) : "";
    const listKey = String(rec.listKey ?? "todo") as WorkItemListKey;
    if (!key || !label || seen.has(key)) continue;
    seen.add(key);
    cols.push({
      key,
      label,
      listKey: ["inbox", "todo", "in_progress", "waiting", "blocked", "done"].includes(listKey) ? listKey : "todo",
      tone: (["neutral", "info", "brand", "warning", "danger", "success"].includes(String(rec.tone))
        ? String(rec.tone)
        : "neutral") as WorkBoardColumnConfig["tone"],
      archived: Boolean(rec.archived),
      isCore: Boolean(rec.isCore) || key === "todo" || key === "done"
    });
  }
  return cols.length > 0 ? cols : DEFAULT_BOARD_COLUMNS.map((c) => ({ ...c }));
}

export class WorkItemService {
  // ---------------------------------------------------------------- reads

  private static async hydrate(ctx: ServiceContext, rows: Row[]): Promise<WorkItem[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => String(r.id));
    const creatorIds = [
      ...new Set([
        ...rows.filter((r) => r.created_by !== r.owner_id).map((r) => String(r.created_by)),
        ...rows.filter((r) => r.reviewer_id).map((r) => String(r.reviewer_id))
      ])
    ];
    const allTagIds = [
      ...new Set(rows.flatMap((r) => (Array.isArray(r.tag_ids) ? (r.tag_ids as unknown[]).map(String) : [])))
    ];
    const allAttachmentIds = [
      ...new Set(rows.flatMap((r) => (Array.isArray(r.attachment_ids) ? (r.attachment_ids as unknown[]).map(String) : [])))
    ];
    const leadIds = rows
      .filter((r) => r.related_entity_type === "lead" && r.related_entity_id)
      .map((r) => String(r.related_entity_id));
    const clientIds = rows
      .filter((r) => r.related_entity_type === "client" && r.related_entity_id)
      .map((r) => String(r.related_entity_id));
    const dealIds = rows
      .filter((r) => r.related_entity_type === "deal" && r.related_entity_id)
      .map((r) => String(r.related_entity_id));

    const [commentsRes, namesRes, tagsRes, filesRes, leadsRes, clientsRes, dealsRes] = await Promise.all([
      ctx.db.from("work_item_activity").select("work_item_id").in("work_item_id", ids).eq("kind", "comment"),
      creatorIds.length
        ? ctx.db.from("profiles").select("id, full_name").in("id", creatorIds)
        : Promise.resolve({ data: [] as Row[], error: null }),
      allTagIds.length
        ? ctx.db.from("tags").select("id, name, color").in("id", allTagIds)
        : Promise.resolve({ data: [] as Row[], error: null }),
      allAttachmentIds.length
        ? ctx.db.from("files").select("id, original_filename, mime_type, size_bytes").in("id", allAttachmentIds)
        : Promise.resolve({ data: [] as Row[], error: null }),
      leadIds.length
        ? ctx.db.from("leads").select("id, lead_code, company_name").in("id", leadIds)
        : Promise.resolve({ data: [] as Row[], error: null }),
      clientIds.length
        ? ctx.db.from("clients").select("id, client_code, company_name").in("id", clientIds)
        : Promise.resolve({ data: [] as Row[], error: null }),
      dealIds.length && canPerform(ctx.actor, "deal:read") && ctx.actor.role !== "sdr" && ctx.actor.role !== "hr"
        ? ctx.db.from("deals").select("id, deal_code, title").in("id", dealIds)
        : Promise.resolve({ data: [] as Row[], error: null })
    ]);

    const commentCounts = new Map<string, number>();
    for (const c of (commentsRes.data ?? []) as Row[]) {
      const key = String(c.work_item_id);
      commentCounts.set(key, (commentCounts.get(key) ?? 0) + 1);
    }
    const names = new Map<string, string>();
    for (const p of (namesRes.data ?? []) as Row[]) names.set(String(p.id), String(p.full_name));

    const tagMap = new Map<string, WorkItemTagSummary>();
    for (const t of (tagsRes.data ?? []) as Row[]) {
      tagMap.set(String(t.id), {
        id: String(t.id),
        name: String(t.name ?? ""),
        color: ((t.color as TagRecord["color"]) ?? "neutral")
      });
    }

    const attachmentMap = new Map<string, WorkItemAttachmentSummary>();
    for (const f of (filesRes.data ?? []) as Row[]) {
      attachmentMap.set(String(f.id), {
        id: String(f.id),
        originalFilename: String(f.original_filename ?? "attachment"),
        mimeType: String(f.mime_type ?? "application/octet-stream"),
        sizeBytes: Number(f.size_bytes ?? 0)
      });
    }

    const relatedLabels = new Map<string, string>();
    for (const l of (leadsRes.data ?? []) as Row[]) {
      relatedLabels.set(`lead:${String(l.id)}`, `${String(l.lead_code ?? "")} · ${String(l.company_name ?? "")}`.trim());
    }
    for (const c of (clientsRes.data ?? []) as Row[]) {
      relatedLabels.set(`client:${String(c.id)}`, `${String(c.client_code ?? "")} · ${String(c.company_name ?? "")}`.trim());
    }
    for (const d of (dealsRes.data ?? []) as Row[]) {
      relatedLabels.set(`deal:${String(d.id)}`, `${String(d.deal_code ?? "")} · ${String(d.title ?? "")}`.trim());
    }

    return rows.map((r) => mapRow(r, names, commentCounts, tagMap, attachmentMap, relatedLabels));
  }

  /** All of the signed-in employee's open (non-archived) work items, board order. */
  /** Hydrates raw work_items rows (names, tags, attachments, labels) for other services. */
  static async hydrateRows(ctx: ServiceContext, rows: Row[]): Promise<WorkItem[]> {
    return this.hydrate(ctx, rows);
  }

  static async listMine(ctx: ServiceContext, opts: { q?: string; ownerId?: string; serviceId?: string; projectId?: string } = {}): Promise<WorkItem[]> {
    assertActiveActor(ctx.actor);
    const ownerId = opts.ownerId && opts.ownerId !== ctx.actor.userId
      ? await this.resolveAuthorizedTargetUserId(ctx, opts.ownerId)
      : ctx.actor.userId;

    let query = ctx.db
      .from("work_items")
      .select("*")
      .eq("owner_id", ownerId)
      .is("archived_at", null)
      .order("position", { ascending: true })
      .limit(LIST_LIMIT);

    if (opts.projectId) {
      query = query.eq("project_id", assertValidUuid(opts.projectId, "project"));
    }
    if (opts.serviceId) {
      query = query.eq("service_id", assertValidUuid(opts.serviceId, "service"));
    }

    if (ownerId !== ctx.actor.userId) {
      query = query.eq("is_private", false);
    }

    const res = await query;
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load your work.", 500, res.error.message);
    let items = (await this.hydrate(ctx, (res.data ?? []) as Row[])).sort(byPosition);
    const q = opts.q?.trim().toLowerCase();
    if (q) {
      items = items.filter(
        (i) => i.title.toLowerCase().includes(q) || (i.description ?? "").toLowerCase().includes(q)
      );
    }
    return items;
  }

  /** Archived work items, most recently archived first, database-paged. */
  static async listArchived(ctx: ServiceContext, opts: { page?: number; pageSize?: number } = {}) {
    assertActiveActor(ctx.actor);
    const page = Math.max(1, opts.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, opts.pageSize ?? 25));
    const from = (page - 1) * pageSize;
    const res = await ctx.db
      .from("work_items")
      .select("*", { count: "exact" })
      .eq("owner_id", ctx.actor.userId)
      .not("archived_at", "is", null)
      .order("archived_at", { ascending: false })
      .range(from, from + pageSize - 1);
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load archived work.", 500, res.error.message);
    const items = await this.hydrate(ctx, (res.data ?? []) as Row[]);
    const total = res.count ?? 0;
    return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  static summarize(items: WorkItem[], todayIst: string): WorkspaceSummary {
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const open = items.filter((i) => i.listKey !== "done");
    return {
      todayIst,
      dueToday: open.filter((i) => i.dueDate === todayIst).length,
      overdue: open.filter((i) => i.dueDate !== null && i.dueDate < todayIst).length,
      inProgress: open.filter((i) => i.listKey === "in_progress").length,
      waitingOrBlocked: open.filter((i) => i.listKey === "waiting" || i.listKey === "blocked").length,
      completedLast7Days: items.filter(
        (i) => i.listKey === "done" && i.completedAt !== null && Date.parse(i.completedAt) >= weekAgo
      ).length,
      incomingAssignments: open.filter((i) => i.createdBy !== i.ownerId).length,
      inbox: open.filter((i) => i.listKey === "inbox").length
    };
  }

  /** A work item the actor may view: own, assigned by them, or (non-private) admin / ops. */
  static async getVisible(ctx: ServiceContext, itemId: string): Promise<WorkItem> {
    assertActiveActor(ctx.actor);
    const id = assertValidUuid(itemId, "work item");
    const res = await ctx.db.from("work_items").select("*").eq("id", id).maybeSingle();
    const row = res.data as Row | null;
    const visible =
      row &&
      (row.owner_id === ctx.actor.userId ||
        row.created_by === ctx.actor.userId ||
        row.reviewer_id === ctx.actor.userId ||
        (!row.is_private && (ctx.actor.role === "admin" || ctx.actor.role === "ops_manager")));
    if (res.error || !row || !visible) throw new AppError("NOT_FOUND", "This card no longer exists or you can't open it.", 404);
    const [item] = await this.hydrate(ctx, [row]);
    return item!;
  }

  private static async getEditableRow(ctx: ServiceContext, itemId: string): Promise<Row> {
    assertActiveActor(ctx.actor);
    const id = assertValidUuid(itemId, "work item");
    const res = await ctx.db.from("work_items").select("*").eq("id", id).maybeSingle();
    const row = res.data as Row | null;
    if (res.error || !row) throw new AppError("NOT_FOUND", "This card no longer exists.", 404);
    if (row.owner_id !== ctx.actor.userId && row.created_by !== ctx.actor.userId) {
      throw new AppError("FORBIDDEN", "Only the card's owner or the person who assigned it can change it.", 403);
    }
    return row;
  }

  private static async isReportOfActor(ctx: ServiceContext, candidateUserId: string): Promise<boolean> {
    if (ctx.actor.role === "admin" || ctx.actor.role === "ops_manager") return true;
    if (ctx.actor.role !== "manager") return false;
    const memberIds = await getTeamMemberIds(ctx);
    if (memberIds.includes(candidateUserId)) return true;

    const targetRes = await ctx.db
      .from("profiles")
      .select("reporting_manager_id")
      .eq("id", candidateUserId)
      .maybeSingle();
    let mgrId = (targetRes.data as Row | null)?.reporting_manager_id as string | null | undefined;
    for (let depth = 0; mgrId && depth < MANAGER_CHAIN_DEPTH; depth++) {
      if (mgrId === ctx.actor.userId) return true;
      const up = await ctx.db.from("profiles").select("reporting_manager_id").eq("id", mgrId).maybeSingle();
      mgrId = ((up.data as Row | null)?.reporting_manager_id as string | null) ?? null;
    }
    return false;
  }

  private static async resolveAuthorizedTargetUserId(ctx: ServiceContext, rawTargetId: string): Promise<string> {
    const targetId = assertValidUuid(rawTargetId, "employee");
    if (targetId === ctx.actor.userId) return targetId;
    if (ctx.actor.role !== "admin" && ctx.actor.role !== "ops_manager" && ctx.actor.role !== "manager") {
      throw new AppError("FORBIDDEN", "You can only open your own calendar and board.", 403);
    }
    const ok = await this.isReportOfActor(ctx, targetId);
    if (!ok) {
      throw new AppError("FORBIDDEN", "You can only view calendars for employees in your team scope.", 403);
    }
    return targetId;
  }

  /**
   * Lists employees whose calendar/board the current actor may view/assign.
   */
  static async listAuthorizedCalendarEmployees(ctx: ServiceContext): Promise<CalendarEmployeeOption[]> {
    assertActiveActor(ctx.actor);
    if (ctx.actor.role === "admin" || ctx.actor.role === "ops_manager") {
      const res = await ctx.db
        .from("profiles")
        .select("id, full_name, employee_code, role, employment_status")
        .in("employment_status", ["active", "on_notice"])
        .order("full_name", { ascending: true })
        .limit(200);
      if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load employees.", 500, res.error.message);
      return ((res.data ?? []) as Row[]).map((r) => ({
        id: String(r.id),
        fullName: String(r.full_name ?? ""),
        employeeCode: (r.employee_code as string | null) ?? null,
        role: String(r.role ?? "")
      }));
    }

    if (ctx.actor.role === "manager") {
      const memberIds = await getTeamMemberIds(ctx);
      const res = await ctx.db
        .from("profiles")
        .select("id, full_name, employee_code, role, employment_status, reporting_manager_id")
        .in("employment_status", ["active", "on_notice"])
        .limit(200);
      if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load team employees.", 500, res.error.message);
      return ((res.data ?? []) as Row[])
        .filter(
          (r) =>
            String(r.id) === ctx.actor.userId ||
            memberIds.includes(String(r.id)) ||
            r.reporting_manager_id === ctx.actor.userId
        )
        .map((r) => ({
          id: String(r.id),
          fullName: String(r.full_name ?? ""),
          employeeCode: (r.employee_code as string | null) ?? null,
          role: String(r.role ?? "")
        }))
        .sort((a, b) => a.fullName.localeCompare(b.fullName));
    }

    return [
      {
        id: ctx.actor.userId,
        fullName: ctx.actor.fullName,
        employeeCode: ctx.actor.employeeCode ?? null,
        role: ctx.actor.role
      }
    ];
  }

  /**
   * Role-scoped Planner aggregator. Reuses existing CRM, Onboarding, Deal,
   * Interview, Daily Update, and WorkItem records for ONLY the visible range
   * (zero duplicate record creation).
   */
  static async planner(
    ctx: ServiceContext,
    range: { from: string; to: string },
    /** The actor's open items when viewing self and the caller already loaded them. */
    prefetchedItems?: WorkItem[],
    opts: { targetOwnerId?: string | null } = {}
  ): Promise<{ entries: PlannerEntry[]; overdue: PlannerEntry[]; todayIst: string }> {
    assertActiveActor(ctx.actor);
    const todayIst = toIstDateString();
    const targetOwnerId = opts.targetOwnerId
      ? await this.resolveAuthorizedTargetUserId(ctx, opts.targetOwnerId)
      : ctx.actor.userId;
    const isSelf = targetOwnerId === ctx.actor.userId;

    const fromIso = istDayStartIso(range.from);
    const toIso = istDayEndIso(range.to);
    const toIstDate = (iso: string) => formatInTimeZone(new Date(iso), APP_TIMEZONE, "yyyy-MM-dd");
    const toIstTime = (iso: string) => formatInTimeZone(new Date(iso), APP_TIMEZONE, "HH:mm");

    const canSeeMeetings = canPerform(ctx.actor, "meeting:manage");
    const canSeeLeads = canPerform(ctx.actor, "lead:read");
    const canSeeDeals =
      canPerform(ctx.actor, "deal:read") && ctx.actor.role !== "sdr" && ctx.actor.role !== "hr";
    const canSeeOnboarding =
      (canPerform(ctx.actor, "onboarding:finalize") || canPerform(ctx.actor, "onboarding:handover_ack")) &&
      ctx.actor.role !== "sdr" &&
      ctx.actor.role !== "hr";
    const canSeeInterviews =
      canPerform(ctx.actor, "hiring:read") &&
      (ctx.actor.role === "hr" || ctx.actor.role === "admin" || ctx.actor.role === "manager");
    const canSeeDailyReport = canPerform(ctx.actor, "daily_update:submit");

    const [
      items,
      targetProfileRes,
      meetingsRes,
      followUpsRes,
      dealsRes,
      onboardingRes,
      interviewsRes,
      dailyUpdatesRes,
      leavesRes,
      arrangementsRes,
      holidaysRes
    ] = await Promise.all([
      isSelf && prefetchedItems ? Promise.resolve(prefetchedItems) : this.listMine(ctx, { ownerId: targetOwnerId }),
      ctx.db.from("profiles").select("id, full_name, team_id").eq("id", targetOwnerId).maybeSingle(),
      canSeeMeetings
        ? ctx.db
            .from("meetings")
            .select("id, title, scheduled_at, status, lead_id, client_id, organizer_id, duration_minutes, location_or_link, outcome_notes")
            .eq("organizer_id", targetOwnerId)
            .gte("scheduled_at", fromIso)
            .lte("scheduled_at", toIso)
            .limit(LIST_LIMIT)
        : Promise.resolve({ data: [] as Row[], error: null }),
      canSeeLeads
        ? ctx.db
            .from("leads")
            .select("id, lead_code, company_name, contact_name, status, workflow_status, priority, next_follow_up_at, archived_at")
            .eq("current_handler_id", targetOwnerId)
            .gte("next_follow_up_at", fromIso)
            .lte("next_follow_up_at", toIso)
            .limit(LIST_LIMIT)
        : Promise.resolve({ data: [] as Row[], error: null }),
      canSeeDeals
        ? (() => {
            let q = ctx.db
              .from("deals")
              .select("id, deal_code, title, stage, priority, value_paise, expected_close_date, client_id, owner_id, notes")
              .is("archived_at", null)
              .gte("expected_close_date", range.from)
              .lte("expected_close_date", range.to)
              .limit(LIST_LIMIT);
            if (!isSelf || ctx.actor.role === "bdm" || ctx.actor.role === "sales") {
              q = q.eq("owner_id", targetOwnerId);
            } else if (ctx.actor.role === "manager") {
              if (ctx.actor.teamId) q = q.eq("team_id", ctx.actor.teamId);
              else q = q.eq("owner_id", ctx.actor.userId);
            }
            return q;
          })()
        : Promise.resolve({ data: [] as Row[], error: null }),
      canSeeOnboarding
        ? (() => {
            let q = ctx.db
              .from("clients")
              .select("id, client_code, company_name, onboarding_status, current_handler_id, delivery_contact_id, onboarded_at, updated_at, archived_at")
              .in("onboarding_status", ["in_progress", "awaiting_handover"])
              .is("archived_at", null)
              .limit(100);
            if (ctx.actor.role === "bdm" || ctx.actor.role === "sales" || !isSelf) {
              q = q.or(`current_handler_id.eq.${targetOwnerId},delivery_contact_id.eq.${targetOwnerId}`);
            }
            return q;
          })()
        : Promise.resolve({ data: [] as Row[], error: null }),
      canSeeInterviews
        ? ctx.db
            .from("interviews")
            .select("id, candidate_id, round_name, scheduled_at, status, interviewer_id, feedback_notes")
            .gte("scheduled_at", fromIso)
            .lte("scheduled_at", toIso)
            .limit(LIST_LIMIT)
        : Promise.resolve({ data: [] as Row[], error: null }),
      canSeeDailyReport
        ? ctx.db
            .from("daily_updates")
            .select("id, work_date, status, summary, submitted_at")
            .eq("user_id", targetOwnerId)
            .gte("work_date", range.from)
            .lte("work_date", range.to)
            .limit(60)
        : Promise.resolve({ data: [] as Row[], error: null }),
      ctx.db
        .from("leave_requests")
        .select("id, leave_type, start_date, end_date, is_half_day, half_day_part, reason")
        .eq("user_id", targetOwnerId)
        .eq("status", "approved")
        .lte("start_date", range.to)
        .gte("end_date", range.from)
        .limit(40),
      ctx.db
        .from("work_arrangements")
        .select("id, arrangement_type, start_date, end_date, start_time, end_time, location_label, reason")
        .eq("user_id", targetOwnerId)
        .eq("status", "approved")
        .lte("start_date", range.to)
        .gte("end_date", range.from)
        .limit(40),
      ctx.db
        .from("company_holidays")
        .select("id, holiday_date, name, holiday_type, description")
        .gte("holiday_date", range.from)
        .lte("holiday_date", range.to)
        .limit(40)
    ]);

    const targetOwnerName = String((targetProfileRes.data as Row | null)?.full_name ?? ctx.actor.fullName);

    const taskOrEventEntry = (i: WorkItem): PlannerEntry => {
      const dueDate = i.dueDate ?? i.startDate!;
      const startDate = i.startDate ?? dueDate;
      const done = i.listKey === "done";
      const overdue = !done && dueDate < todayIst;
      return {
        kind: i.itemKind === "event" ? "event" : "task",
        id: i.id,
        workItemId: i.id,
        title: i.title,
        date: dueDate,
        startDate,
        time: i.dueTime,
        endTime: i.endTime ?? (i.dueTime ? addMinutesToTime(i.dueTime, 60) : null),
        isAllDay: i.isAllDay || !i.dueTime,
        href: `/board?card=${i.id}`,
        done,
        overdue,
        priority: i.priority,
        statusLabel: WORK_ITEM_LIST_LABELS[i.listKey],
        subtitle: i.relatedRecordLabel ?? WORK_ITEM_LIST_LABELS[i.listKey],
        description: i.description,
        ownerId: i.ownerId,
        ownerName: targetOwnerName,
        relatedEntityType: i.relatedEntityType,
        relatedEntityId: i.relatedEntityId,
        relatedEntityLabel: i.relatedRecordLabel,
        reminderMinutes: i.reminderMinutes,
        canEdit: isSelf || i.createdBy === ctx.actor.userId,
        canReschedule: isSelf || i.createdBy === ctx.actor.userId,
        canComplete: isSelf || i.createdBy === ctx.actor.userId,
        listKey: i.listKey
      };
    };

    const entries: PlannerEntry[] = [];
    for (const i of items) {
      const end = i.dueDate ?? i.startDate;
      if (!end) continue;
      const start = i.startDate ?? end;
      if (start <= range.to && end >= range.from) {
        entries.push(taskOrEventEntry(i));
      }
    }

    // Meetings -> Blue
    for (const m of (meetingsRes.data ?? []) as Row[]) {
      const at = String(m.scheduled_at);
      const startTime = toIstTime(at);
      const duration = Number(m.duration_minutes ?? 30);
      const status = String(m.status ?? "scheduled");
      const done = status === "completed";
      const cancelled = status === "cancelled" || status === "no_show";
      const dateStr = toIstDate(at);
      entries.push({
        kind: "meeting",
        id: String(m.id),
        title: String(m.title ?? "Meeting"),
        date: dateStr,
        startDate: dateStr,
        time: startTime,
        endTime: addMinutesToTime(startTime, duration),
        isAllDay: false,
        href: m.lead_id ? routes.lead(String(m.lead_id)) : routes.meetings,
        done,
        cancelled,
        overdue: !done && !cancelled && dateStr < todayIst,
        statusLabel: status.replace(/_/g, " "),
        subtitle: cancelled
          ? status === "no_show"
            ? "No show"
            : "Cancelled"
          : `${duration} min${m.location_or_link ? ` · ${String(m.location_or_link)}` : ""}`,
        description: (m.outcome_notes as string | null) ?? null,
        ownerId: String(m.organizer_id ?? targetOwnerId),
        ownerName: targetOwnerName,
        relatedEntityType: m.lead_id ? "lead" : "meeting",
        relatedEntityId: m.lead_id ? String(m.lead_id) : String(m.id),
        canEdit: isSelf || ctx.actor.role === "admin" || ctx.actor.role === "ops_manager",
        canReschedule: !done && !cancelled && (isSelf || ctx.actor.role === "admin" || ctx.actor.role === "ops_manager"),
        canComplete: !done && !cancelled && (isSelf || ctx.actor.role === "admin" || ctx.actor.role === "ops_manager")
      });
    }

    // Lead Follow-ups -> Amber
    for (const l of (followUpsRes.data ?? []) as Row[]) {
      if (l.archived_at || !l.next_follow_up_at) continue;
      const at = String(l.next_follow_up_at);
      const dateStr = toIstDate(at);
      const startTime = toIstTime(at);
      const done = String(l.workflow_status ?? "") === "converted";
      entries.push({
        kind: "follow_up",
        id: String(l.id),
        title: `Follow up: ${String(l.company_name ?? "Lead")}`,
        date: dateStr,
        startDate: dateStr,
        time: startTime,
        endTime: addMinutesToTime(startTime, 30),
        isAllDay: false,
        href: routes.lead({ id: String(l.id), code: l.lead_code ? String(l.lead_code) : null }),
        done,
        overdue: !done && dateStr < todayIst,
        priority: ((l.priority as EntityPriority | undefined) ?? "medium"),
        statusLabel: String(l.status ?? "warm"),
        subtitle: l.contact_name ? String(l.contact_name) : "Lead follow-up",
        ownerId: targetOwnerId,
        ownerName: targetOwnerName,
        relatedEntityType: "lead",
        relatedEntityId: String(l.id),
        relatedEntityLabel: `${String(l.lead_code ?? "")} · ${String(l.company_name ?? "")}`,
        canEdit: true,
        canReschedule: !done,
        canComplete: false
      });
    }

    // Commercial Deals Expected Closures -> Indigo (never exposed to SDR or HR)
    for (const d of (dealsRes.data ?? []) as Row[]) {
      if (!d.expected_close_date) continue;
      const dateStr = String(d.expected_close_date).slice(0, 10);
      const stage = String(d.stage ?? "meeting_completed");
      const done = stage === "won";
      const cancelled = stage === "lost";
      entries.push({
        kind: "commercial",
        id: String(d.id),
        title: `Deal close: ${String(d.title ?? "Deal")}`,
        date: dateStr,
        startDate: dateStr,
        time: null,
        endTime: null,
        isAllDay: true,
        href: routes.deals,
        done,
        cancelled,
        overdue: !done && !cancelled && dateStr < todayIst,
        priority: ((d.priority as EntityPriority | undefined) ?? "medium"),
        statusLabel: stage.replace(/_/g, " "),
        subtitle: String(d.deal_code ?? "Commercial pipeline"),
        description: (d.notes as string | null) ?? null,
        ownerId: String(d.owner_id ?? targetOwnerId),
        ownerName: targetOwnerName,
        relatedEntityType: "deal",
        relatedEntityId: String(d.id),
        relatedEntityLabel: `${String(d.deal_code ?? "")} · ${String(d.title ?? "")}`,
        canEdit: true,
        canReschedule: !done && !cancelled,
        canComplete: false
      });
    }

    // Client Onboarding & Handovers -> Teal (never exposed to SDR or HR)
    for (const c of (onboardingRes.data ?? []) as Row[]) {
      const status = String(c.onboarding_status ?? "in_progress");
      const anchor =
        status === "awaiting_handover"
          ? c.onboarded_at
            ? toIstDate(String(c.onboarded_at))
            : todayIst
          : todayIst;
      if (anchor < range.from || anchor > range.to) continue;
      entries.push({
        kind: "onboarding",
        id: String(c.id),
        title:
          status === "awaiting_handover"
            ? `Delivery handover: ${String(c.company_name ?? "Client")}`
            : `Onboarding: ${String(c.company_name ?? "Client")}`,
        date: anchor,
        startDate: anchor,
        time: null,
        endTime: null,
        isAllDay: true,
        href: routes.onboarding,
        done: false,
        statusLabel: status === "awaiting_handover" ? "Awaiting Handover" : "Activation Pending",
        subtitle: String(c.client_code ?? "Client onboarding"),
        ownerId: String(c.delivery_contact_id ?? c.current_handler_id ?? targetOwnerId),
        ownerName: targetOwnerName,
        relatedEntityType: "client",
        relatedEntityId: String(c.id),
        relatedEntityLabel: `${String(c.client_code ?? "")} · ${String(c.company_name ?? "")}`,
        canEdit: false,
        canReschedule: false,
        canComplete: false
      });
    }

    // Recruitment Interviews -> Purple/Violet (HR / Admin / Hiring Manager only)
    const interviewRows = (interviewsRes.data ?? []) as Row[];
    if (interviewRows.length > 0) {
      const candIds = [...new Set(interviewRows.map((iv) => String(iv.candidate_id)))];
      const [candRes, openingRes] = await Promise.all([
        ctx.db.from("candidates").select("id, full_name, job_opening_id").in("id", candIds),
        ctx.actor.role === "manager"
          ? ctx.db.from("job_openings").select("id, hiring_manager_id, team_id")
          : Promise.resolve({ data: [] as Row[], error: null })
      ]);
      const candNames = new Map<string, string>();
      const candOpenings = new Map<string, string>();
      for (const cr of (candRes.data ?? []) as Row[]) {
        candNames.set(String(cr.id), String(cr.full_name));
        if (cr.job_opening_id) candOpenings.set(String(cr.id), String(cr.job_opening_id));
      }
      const allowedOpenings = new Set(
        ((openingRes.data ?? []) as Row[])
          .filter((o) => o.hiring_manager_id === ctx.actor.userId || (ctx.actor.teamId && o.team_id === ctx.actor.teamId))
          .map((o) => String(o.id))
      );

      for (const iv of interviewRows) {
        const openingId = candOpenings.get(String(iv.candidate_id)) ?? "";
        if (
          ctx.actor.role === "manager" &&
          iv.interviewer_id !== ctx.actor.userId &&
          !allowedOpenings.has(openingId)
        ) {
          continue;
        }
        if (!isSelf && iv.interviewer_id !== targetOwnerId) continue;
        const at = String(iv.scheduled_at);
        const dateStr = toIstDate(at);
        const startTime = toIstTime(at);
        const status = String(iv.status ?? "scheduled");
        const done = status === "completed";
        const cancelled = status === "cancelled" || status === "no_show";
        entries.push({
          kind: "interview",
          id: String(iv.id),
          title: `Interview: ${candNames.get(String(iv.candidate_id)) ?? "Candidate"}`,
          date: dateStr,
          startDate: dateStr,
          time: startTime,
          endTime: addMinutesToTime(startTime, 45),
          isAllDay: false,
          href: routes.recruitment,
          done,
          cancelled,
          overdue: !done && !cancelled && dateStr < todayIst,
          statusLabel: status.replace(/_/g, " "),
          subtitle: String(iv.round_name ?? "Interview round"),
          description: (iv.feedback_notes as string | null) ?? null,
          ownerId: String(iv.interviewer_id ?? targetOwnerId),
          relatedEntityType: "interview",
          relatedEntityId: String(iv.id),
          canEdit: ctx.actor.role === "hr" || ctx.actor.role === "admin",
          canReschedule: !done && !cancelled && (ctx.actor.role === "hr" || ctx.actor.role === "admin"),
          canComplete: false
        });
      }
    }

    // Daily Update Deadline (7:00 PM IST) -> Purple
    const dailyRows = (dailyUpdatesRes.data ?? []) as Row[];
    const dailyByDate = new Map<string, Row>();
    for (const du of dailyRows) dailyByDate.set(String(du.work_date), du);
    for (const du of dailyRows) {
      const workDate = String(du.work_date);
      const status = String(du.status ?? "not_submitted");
      const done = status !== "not_submitted";
      entries.push({
        kind: "daily_report",
        id: `daily-${workDate}`,
        title: done ? "Daily Work Report Submitted" : "Daily Report Due (7:00 PM IST)",
        date: workDate,
        startDate: workDate,
        time: "19:00",
        endTime: "19:15",
        isAllDay: false,
        href: routes.dailyReports,
        done,
        overdue: !done && workDate < todayIst,
        statusLabel: status.replace(/_/g, " "),
        subtitle: du.summary ? String(du.summary).slice(0, 80) : "7:00 PM IST cutoff",
        description: (du.summary as string | null) ?? null,
        ownerId: targetOwnerId,
        ownerName: targetOwnerName,
        canEdit: false,
        canReschedule: false,
        canComplete: false
      });
    }
    if (canSeeDailyReport && todayIst >= range.from && todayIst <= range.to && !dailyByDate.has(todayIst)) {
      entries.push({
        kind: "daily_report",
        id: `daily-reminder-${todayIst}`,
        title: "Daily Work Update Due",
        date: todayIst,
        startDate: todayIst,
        time: "19:00",
        endTime: "19:15",
        isAllDay: false,
        href: routes.dailyReports,
        done: false,
        overdue: false,
        statusLabel: "Due 7:00 PM IST",
        subtitle: "Submit before 7:00 PM IST",
        ownerId: targetOwnerId,
        ownerName: targetOwnerName,
        canEdit: false,
        canReschedule: false,
        canComplete: false
      });
    }

    for (const lv of (leavesRes.data ?? []) as Array<Row>) {
      const s = String(lv.start_date);
      const e = String(lv.end_date);
      entries.push({
        kind: "leave",
        id: String(lv.id),
        title: `${lv.is_half_day ? "Half-Day " : ""}${String(lv.leave_type).replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())} Leave`,
        date: e > range.to ? range.to : e,
        startDate: s < range.from ? range.from : s,
        time: null,
        endTime: null,
        isAllDay: true,
        href: routes.myAttendance,
        done: e < todayIst,
        overdue: false,
        statusLabel: "Approved Leave",
        subtitle: lv.reason ? String(lv.reason).slice(0, 70) : "Approved leave",
        description: (lv.reason as string | null) ?? null,
        ownerId: targetOwnerId,
        ownerName: targetOwnerName,
        canEdit: false,
        canReschedule: false,
        canComplete: false
      });
    }

    for (const arr of (arrangementsRes.data ?? []) as Array<Row>) {
      const s = String(arr.start_date);
      const e = String(arr.end_date);
      const arrType = String(arr.arrangement_type);
      const isWfh = arrType === "work_from_home";
      entries.push({
        kind: isWfh ? "wfh" : "out_of_office",
        id: String(arr.id),
        title: isWfh ? "Work From Home" : arrType === "out_of_office" ? "Out of Office" : "Client Location Visit",
        date: e > range.to ? range.to : e,
        startDate: s < range.from ? range.from : s,
        time: (arr.start_time as string | null) ?? null,
        endTime: (arr.end_time as string | null) ?? null,
        isAllDay: !arr.start_time,
        href: routes.myAttendance,
        done: e < todayIst,
        overdue: false,
        statusLabel: isWfh ? "Approved WFH" : "Approved OOO",
        subtitle: (arr.location_label as string | null) || (arr.reason ? String(arr.reason).slice(0, 70) : undefined),
        description: (arr.reason as string | null) ?? null,
        ownerId: targetOwnerId,
        ownerName: targetOwnerName,
        canEdit: false,
        canReschedule: false,
        canComplete: false
      });
    }

    for (const h of (holidaysRes.data ?? []) as Array<Row>) {
      const hd = String(h.holiday_date);
      entries.push({
        kind: "holiday",
        id: String(h.id),
        title: `Holiday: ${String(h.name)}`,
        date: hd,
        startDate: hd,
        time: null,
        endTime: null,
        isAllDay: true,
        href: routes.myAttendance,
        done: hd < todayIst,
        overdue: false,
        statusLabel: String(h.holiday_type ?? "Public").replace(/\b\w/g, (c) => c.toUpperCase()),
        subtitle: (h.description as string | null) ?? "Company Holiday",
        description: (h.description as string | null) ?? null,
        ownerId: targetOwnerId,
        ownerName: "Organization Holiday",
        canEdit: false,
        canReschedule: false,
        canComplete: false
      });
    }

    entries.sort(
      (a, b) =>
        (a.startDate ?? a.date).localeCompare(b.startDate ?? b.date) ||
        a.date.localeCompare(b.date) ||
        (a.time ?? "00:00").localeCompare(b.time ?? "00:00") ||
        a.title.localeCompare(b.title)
    );

    const overdue = items
      .filter((i) => i.listKey !== "done" && i.dueDate !== null && i.dueDate < todayIst)
      .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))
      .map(taskOrEventEntry);

    return { entries, overdue, todayIst };
  }

  /**
   * Reschedules a scheduled calendar entry safely in its canonical table
   * (zero duplicate record creation, strict ownership & workflow guards).
   */
  static async reschedulePlannerEntry(
    ctx: ServiceContext,
    input: {
      kind: "task" | "event" | "meeting" | "follow_up" | "commercial" | "interview";
      id: string;
      date: string;
      time?: string | null;
      endTime?: string | null;
    }
  ) {
    assertActiveActor(ctx.actor);
    const id = assertValidUuid(input.id, "calendar entry");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
      throw new AppError("VALIDATION_ERROR", "Please select a valid date (YYYY-MM-DD).", 400);
    }

    if (input.kind === "task" || input.kind === "event") {
      const existing = await this.getVisible(ctx, id);
      const daySpan =
        existing.startDate && existing.dueDate
          ? Math.round((Date.parse(`${existing.dueDate}T00:00:00Z`) - Date.parse(`${existing.startDate}T00:00:00Z`)) / 86_400_000)
          : 0;
      const nextDueDate = existing.startDate && daySpan > 0 ? addDays(input.date, daySpan) : input.date;
      const nextStartDate = existing.startDate ? input.date : null;
      return this.update(ctx, id, {
        expectedVersion: existing.version,
        startDate: nextStartDate,
        dueDate: nextDueDate,
        dueTime: input.time !== undefined ? input.time : existing.dueTime,
        endTime: input.endTime !== undefined ? input.endTime : existing.endTime,
        isAllDay: input.time !== undefined ? !input.time : existing.isAllDay
      });
    }

    const timePart = input.time && /^([01]\d|2[0-3]):[0-5]\d$/.test(input.time) ? input.time : "10:00";
    const istIso = fromZonedTime(`${input.date}T${timePart}:00`, APP_TIMEZONE).toISOString();

    if (input.kind === "meeting") {
      const { MeetingService } = await import("./activity.service");
      return MeetingService.updateMeetingStatus(ctx, id, { status: "rescheduled", scheduledAt: istIso });
    }

    if (input.kind === "follow_up") {
      const { LeadService } = await import("./lead.service");
      return LeadService.rescheduleFollowUp(ctx, id, istIso);
    }

    if (input.kind === "commercial") {
      const { DealService } = await import("./deal.service");
      return DealService.updateDeal(ctx, id, { expectedCloseDate: input.date });
    }

    if (input.kind === "interview") {
      const { HRService } = await import("./hr.service");
      return HRService.updateInterview(ctx, id, { scheduledAt: istIso });
    }

    throw new AppError("VALIDATION_ERROR", "This entry type cannot be rescheduled here.", 400);
  }

  /** Reads per-user workspace preferences (saved calendar view, visible layers, board favorite & lists). */
  static async getPreferences(ctx: ServiceContext): Promise<WorkspacePreferences> {
    assertActiveActor(ctx.actor);
    const res = await ctx.db
      .from("user_workspace_preferences")
      .select("*")
      .eq("user_id", ctx.actor.userId)
      .maybeSingle();
    if (res.error) return defaultPreferences();
    const row = res.data as Row | null;
    if (!row) return defaultPreferences();
    const validView = (["month", "week", "day", "agenda"] as const).includes(row.planner_default_view as PlannerViewMode)
      ? (row.planner_default_view as PlannerViewMode)
      : "month";
    const visibleCategories = Array.isArray(row.planner_visible_categories)
      ? (row.planner_visible_categories as string[]).filter((c): c is PlannerCategory =>
          (PLANNER_CATEGORIES as readonly string[]).includes(c)
        )
      : [...PLANNER_CATEGORIES];
    return {
      plannerDefaultView: validView,
      plannerVisibleCategories: visibleCategories.length ? visibleCategories : [...PLANNER_CATEGORIES],
      boardFavorite: Boolean(row.board_favorite),
      boardColumns: normalizeBoardColumns(row.board_columns)
    };
  }

  static async updatePreferences(ctx: ServiceContext, raw: unknown): Promise<WorkspacePreferences> {
    assertActiveActor(ctx.actor);
    const input = parseOrThrow(updateWorkspacePreferencesSchema.safeParse(raw));
    const current = await this.getPreferences(ctx);
    const next: WorkspacePreferences = {
      plannerDefaultView: input.plannerDefaultView ?? current.plannerDefaultView,
      plannerVisibleCategories: input.plannerVisibleCategories ?? current.plannerVisibleCategories,
      boardFavorite: input.boardFavorite ?? current.boardFavorite,
      boardColumns: input.boardColumns ?? current.boardColumns
    };

    const res = await ctx.db
      .from("user_workspace_preferences")
      .upsert(
        {
          user_id: ctx.actor.userId,
          planner_default_view: next.plannerDefaultView,
          planner_visible_categories: next.plannerVisibleCategories,
          board_favorite: next.boardFavorite,
          board_columns: next.boardColumns
        },
        { onConflict: "user_id" }
      )
      .select("*")
      .single();

    if (res.error) {
      throw new AppError("DATABASE_ERROR", "Unable to save workspace preferences.", 500, res.error.message);
    }
    return next;
  }

  static async listActivity(ctx: ServiceContext, itemId: string): Promise<WorkItemActivityEntry[]> {
    const item = await this.getVisible(ctx, itemId);
    const res = await ctx.db
      .from("work_item_activity")
      .select("*")
      .eq("work_item_id", item.id)
      .order("created_at", { ascending: false })
      .limit(200);
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load card activity.", 500, res.error.message);
    const rows = ((res.data ?? []) as Row[]).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const authorIds = [...new Set(rows.map((r) => String(r.author_id)))];
    const names = new Map<string, string>();
    if (authorIds.length) {
      const pr = await ctx.db.from("profiles").select("id, full_name").in("id", authorIds);
      for (const p of (pr.data ?? []) as Row[]) names.set(String(p.id), String(p.full_name));
    }
    return rows.map((r) => ({
      id: String(r.id),
      kind: r.kind === "comment" ? "comment" : "event",
      body: String(r.body),
      authorId: String(r.author_id),
      authorName: names.get(String(r.author_id)) ?? "Employee",
      createdAt: String(r.created_at),
      editedAt: (r.edited_at as string | null) ?? null,
      canEdit: r.kind === "comment" && r.author_id === ctx.actor.userId
    }));
  }

  // -------------------------------------------------------------- writes

  private static async recordEvent(ctx: ServiceContext, itemId: string, body: string) {
    const { error } = await ctx.db.from("work_item_activity").insert({
      work_item_id: itemId,
      author_id: ctx.actor.userId,
      kind: "event",
      body,
      edited_at: null
    });
    if (error) throw new AppError("DATABASE_ERROR", "Unable to record card history.", 500, error.message);
  }

  /** Admin / ops: any active employee. Others: someone in their reporting line. */
  private static async assertCanAssignTo(ctx: ServiceContext, ownerId: string): Promise<{ fullName: string; email: string }> {
    const target = await ctx.db
      .from("profiles")
      .select("id, full_name, email, employment_status, reporting_manager_id")
      .eq("id", ownerId)
      .maybeSingle();
    const row = target.data as Row | null;
    if (!row) throw new AppError("VALIDATION_ERROR", "Choose an employee to assign this card to.", 400);
    if (row.employment_status !== "active" && row.employment_status !== "on_notice") {
      throw new AppError("VALIDATION_ERROR", "You can only assign work to active employees.", 400);
    }
    const result = { fullName: String(row.full_name), email: String(row.email) };
    if (ctx.actor.role === "admin" || ctx.actor.role === "ops_manager") return result;

    let managerId = (row.reporting_manager_id as string | null) ?? null;
    for (let depth = 0; managerId && depth < MANAGER_CHAIN_DEPTH; depth++) {
      if (managerId === ctx.actor.userId) return result;
      const up = await ctx.db.from("profiles").select("reporting_manager_id").eq("id", managerId).maybeSingle();
      managerId = ((up.data as Row | null)?.reporting_manager_id as string | null) ?? null;
    }
    throw new AppError("FORBIDDEN", "You can only assign work to employees who report to you.", 403);
  }

  private static async assertActiveAssignee(ctx: ServiceContext, ownerId: string): Promise<{ fullName: string; email: string }> {
    const target = await ctx.db
      .from("profiles")
      .select("id, full_name, email, employment_status")
      .eq("id", ownerId)
      .maybeSingle();
    const row = target.data as Row | null;
    if (!row) throw new AppError("VALIDATION_ERROR", "Choose an employee to assign this work to.", 400);
    if (row.employment_status !== "active" && row.employment_status !== "on_notice") {
      throw new AppError("VALIDATION_ERROR", "You can only assign work to active employees.", 400);
    }
    return { fullName: String(row.full_name), email: String(row.email) };
  }

  private static async nextPosition(ctx: ServiceContext, ownerId: string, listKey: WorkItemListKey): Promise<number> {
    const res = await ctx.db
      .from("work_items")
      .select("position")
      .eq("owner_id", ownerId)
      .eq("list_key", listKey)
      .is("archived_at", null)
      .limit(LIST_LIMIT);
    const max = ((res.data ?? []) as Row[]).reduce((m, r) => Math.max(m, Number(r.position ?? 0)), 0);
    return max + POSITION_STEP;
  }

  static async create(ctx: ServiceContext, raw: unknown): Promise<WorkItem> {
    assertActiveActor(ctx.actor);
    const input = parseOrThrow(createWorkItemSchema.safeParse(raw));
    const ownerId = input.ownerId ?? ctx.actor.userId;
    const assigning = ownerId !== ctx.actor.userId;
    // Project work: whoever runs the project may assign it to any active
    // employee (project teams cross reporting lines); otherwise only reports.
    const project = input.projectId ? await assertProjectManageable(ctx, input.projectId) : null;
    if (project && (project.archivedAt || project.status === "completed" || project.status === "cancelled")) {
      throw new AppError("VALIDATION_ERROR", "This project is closed. Reopen it before adding work.", 400);
    }
    const assignee = assigning
      ? project
        ? await this.assertActiveAssignee(ctx, ownerId)
        : await this.assertCanAssignTo(ctx, ownerId)
      : null;
    const position = await this.nextPosition(ctx, ownerId, input.listKey);
    const reviewer = input.reviewRequired && input.reviewerId
      ? await this.assertValidReviewer(ctx, input.reviewerId, ownerId)
      : null;

    const effectiveDueDate = input.dueDate ?? input.startDate ?? null;
    const effectiveStartDate = input.startDate ?? null;
    const isAllDay = input.isAllDay !== undefined ? input.isAllDay : !input.dueTime;

    const res = await ctx.db
      .from("work_items")
      .insert({
        owner_id: ownerId,
        created_by: ctx.actor.userId,
        title: input.title,
        description: input.description?.trim() ? input.description.trim() : null,
        list_key: input.listKey,
        custom_list_id: input.customListId ?? null,
        item_kind: input.itemKind,
        position,
        priority: input.priority,
        start_date: effectiveStartDate,
        due_date: effectiveDueDate,
        due_time: isAllDay ? null : (input.dueTime ?? null),
        end_time: isAllDay ? null : (input.endTime ?? null),
        is_all_day: isAllDay,
        reminder_minutes: input.reminderMinutes ?? null,
        tag_ids: input.tagIds ?? [],
        attachment_ids: input.attachmentIds ?? [],
        is_private: assigning ? false : input.isPrivate,
        checklist: [],
        related_entity_type: input.relatedEntityType ?? null,
        related_entity_id: input.relatedEntityId ?? null,
        project_id: project ? project.id : null,
        service_id: input.serviceId ?? null,
        work_type: input.workType ?? "general",
        acceptance_criteria: input.acceptanceCriteria?.trim() ? input.acceptanceCriteria.trim() : null,
        estimated_minutes: input.estimatedMinutes ?? null,
        review_required: Boolean(reviewer),
        reviewer_id: reviewer ? reviewer.id : null,
        completed_at: input.listKey === "done" ? new Date().toISOString() : null,
        archived_at: null,
        version: 1
      })
      .select("*")
      .single();
    if (res.error || !res.data) {
      throw new AppError("DATABASE_ERROR", "Unable to create the card.", 500, res.error?.message);
    }
    const row = res.data as Row;
    const itemId = String(row.id);

    if (assigning && assignee) {
      await this.recordEvent(ctx, itemId, `${ctx.actor.fullName} assigned this card to ${assignee.fullName}.`);
      await AuditService.record(ctx, {
        action: "work_item.assigned",
        entityType: "work_item",
        entityId: itemId,
        afterData: {
          owner_id: ownerId,
          title: input.title,
          work_type: input.workType ?? "general",
          reviewer_id: reviewer?.id ?? null
        }
      });
      await NotificationService.dispatch(ctx, {
        recipientId: ownerId,
        category: "tasks",
        eventType: "work_item_assigned",
        title: "New work assigned to you",
        message: effectiveDueDate
          ? `${ctx.actor.fullName} assigned "${input.title}" (due ${describeDue(effectiveDueDate, input.dueTime ?? null)}).`
          : `${ctx.actor.fullName} assigned "${input.title}".`,
        entityType: "work_item",
        entityId: itemId,
        actionPath: input.itemKind === "event" ? `/planner?card=${itemId}` : `/board?card=${itemId}`
      }).catch(() => undefined);
    }
    if (reviewer) {
      await this.recordEvent(ctx, itemId, `Review required: ${reviewer.fullName} will review this work.`);
    }
    if (!assigning) {
      await this.recordEvent(
        ctx,
        itemId,
        input.itemKind === "event"
          ? "Created event on Planner."
          : `Created in ${WORK_ITEM_LIST_LABELS[input.listKey]}.`
      );
    }

    if (input.reminderMinutes !== undefined && input.reminderMinutes !== null && effectiveDueDate) {
      await NotificationService.dispatch(ctx, {
        recipientId: ownerId,
        category: "tasks",
        eventType: "work_item_reminder",
        title: `Reminder set: ${input.title}`,
        message: `Scheduled for ${describeDue(effectiveDueDate, input.dueTime ?? null)} (${input.reminderMinutes}m prior reminder).`,
        entityType: "work_item",
        entityId: itemId,
        actionPath: input.itemKind === "event" ? `/planner?date=${effectiveDueDate}&card=${itemId}` : `/board?card=${itemId}`,
        idempotencyKey: `work_reminder:${itemId}:${effectiveDueDate}:${input.reminderMinutes}`
      }).catch(() => undefined);
    }

    const [item] = await this.hydrate(ctx, [row]);
    return item!;
  }

  /** Version-checked update: refuses to overwrite a newer change made elsewhere. */
  private static async writeVersioned(ctx: ServiceContext, row: Row, expectedVersion: number, patch: Row): Promise<Row> {
    const current = Number(row.version ?? 1);
    if (current !== expectedVersion) {
      throw new AppError("CONFLICT", "This card was changed in another window. Reload to see the latest version.", 409);
    }
    const res = await ctx.db
      .from("work_items")
      .update({ ...patch, version: current + 1 })
      .eq("id", String(row.id))
      .eq("version", current)
      .select("*")
      .maybeSingle();
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to save the card.", 500, res.error.message);
    if (!res.data) {
      throw new AppError("CONFLICT", "This card was changed in another window. Reload to see the latest version.", 409);
    }
    return res.data as Row;
  }

  static async update(ctx: ServiceContext, itemId: string, raw: unknown): Promise<WorkItem> {
    const input = parseOrThrow(updateWorkItemSchema.safeParse(raw));
    const row = await this.getEditableRow(ctx, itemId);
    if (row.archived_at) throw new AppError("VALIDATION_ERROR", "Restore this card before editing it.", 400);

    const patch: Row = {};
    const events: string[] = [];
    if (input.title !== undefined && input.title !== row.title) {
      patch.title = input.title;
      events.push(`Renamed to "${input.title}".`);
    }
    if (input.description !== undefined) {
      patch.description = input.description?.trim() ? input.description.trim() : null;
    }
    if (input.itemKind !== undefined && input.itemKind !== row.item_kind) {
      patch.item_kind = input.itemKind;
    }
    if (input.priority !== undefined && input.priority !== row.priority) {
      patch.priority = input.priority;
      events.push(`Priority set to ${input.priority === "none" ? "none" : input.priority}.`);
    }

    const nextStartDate = input.startDate !== undefined ? input.startDate : ((row.start_date as string | null) ?? null);
    const nextDate = input.dueDate !== undefined ? input.dueDate : ((row.due_date as string | null) ?? null);
    let nextTime = input.dueTime !== undefined ? input.dueTime : (row.due_time ? String(row.due_time).slice(0, 5) : null);
    let nextEndTime = input.endTime !== undefined ? input.endTime : (row.end_time ? String(row.end_time).slice(0, 5) : null);
    const nextAllDay = input.isAllDay !== undefined ? input.isAllDay : (!nextTime && (row.is_all_day ?? true));
    if (!nextDate || nextAllDay) {
      nextTime = null;
      nextEndTime = null;
    }
    const prevTime = row.due_time ? String(row.due_time).slice(0, 5) : null;
    const prevEndTime = row.end_time ? String(row.end_time).slice(0, 5) : null;
    if (
      nextStartDate !== (row.start_date ?? null) ||
      nextDate !== (row.due_date ?? null) ||
      nextTime !== prevTime ||
      nextEndTime !== prevEndTime ||
      nextAllDay !== Boolean(row.is_all_day ?? !prevTime)
    ) {
      patch.start_date = nextStartDate;
      patch.due_date = nextDate;
      patch.due_time = nextTime;
      patch.end_time = nextEndTime;
      patch.is_all_day = nextAllDay;
      events.push(nextDate ? `Schedule updated to ${describeDue(nextDate, nextTime)}.` : "Due date removed.");
    }

    if (input.reminderMinutes !== undefined && input.reminderMinutes !== row.reminder_minutes) {
      patch.reminder_minutes = input.reminderMinutes;
    }
    if (input.customListId !== undefined && input.customListId !== row.custom_list_id) {
      patch.custom_list_id = input.customListId;
    }
    if (input.tagIds !== undefined) {
      patch.tag_ids = input.tagIds;
      events.push("Tags updated.");
    }
    if (input.attachmentIds !== undefined) {
      patch.attachment_ids = input.attachmentIds;
      events.push("Attachments updated.");
    }
    if (input.isPrivate !== undefined && input.isPrivate !== Boolean(row.is_private)) {
      if (input.isPrivate && row.owner_id !== row.created_by) {
        throw new AppError("VALIDATION_ERROR", "Assigned work can't be made private.", 400);
      }
      patch.is_private = input.isPrivate;
    }
    if (input.checklist !== undefined) {
      const ids = new Set<string>();
      for (const c of input.checklist) {
        if (ids.has(c.id)) throw new AppError("VALIDATION_ERROR", "Checklist items must be unique.", 400);
        ids.add(c.id);
      }
      patch.checklist = input.checklist;
      events.push("Checklist updated.");
    }

    if (input.workType !== undefined && input.workType !== row.work_type) {
      patch.work_type = input.workType;
      events.push(`Work type set to ${input.workType.replace(/_/g, " ")}.`);
    }
    if (input.acceptanceCriteria !== undefined) {
      const next = input.acceptanceCriteria?.trim() ? input.acceptanceCriteria.trim() : null;
      if (next !== (row.acceptance_criteria ?? null)) {
        patch.acceptance_criteria = next;
        events.push("Acceptance criteria updated.");
      }
    }
    if (input.estimatedMinutes !== undefined && input.estimatedMinutes !== (row.estimated_minutes ?? null)) {
      patch.estimated_minutes = input.estimatedMinutes;
    }
    if (input.reviewRequired !== undefined || input.reviewerId !== undefined) {
      const wantRequired = input.reviewRequired ?? Boolean(row.review_required);
      const wantReviewer = input.reviewerId !== undefined ? input.reviewerId : ((row.reviewer_id as string | null) ?? null);
      const reviewChanged =
        wantRequired !== Boolean(row.review_required) || (wantRequired && wantReviewer !== (row.reviewer_id ?? null));
      if (reviewChanged) {
        // Review settings belong to whoever assigned the work (or Admin), not the assignee.
        const isAssigner = row.created_by === ctx.actor.userId && row.created_by !== row.owner_id;
        const isSelfManaged = row.created_by === row.owner_id && row.owner_id === ctx.actor.userId;
        // Admins reach this only on cards they own or assigned (getEditableRow); the 0032 guard also allows Admin.
        if (!isAssigner && !isSelfManaged && ctx.actor.role !== "admin") {
          throw new AppError("FORBIDDEN", "Only the person who assigned this work can change its review settings.", 403);
        }
        if (Number(row.submission_version ?? 0) > 0 && wantRequired !== Boolean(row.review_required)) {
          throw new AppError("VALIDATION_ERROR", "Review can't be turned on or off after work was submitted.", 400);
        }
        if (row.review_status === "submitted" && wantReviewer !== row.reviewer_id) {
          throw new AppError("VALIDATION_ERROR", "Wait for the current review to finish before changing the reviewer.", 400);
        }
        if (wantRequired) {
          if (!wantReviewer) throw new AppError("VALIDATION_ERROR", "Choose who will review this work.", 400);
          const reviewer = await this.assertValidReviewer(ctx, wantReviewer, String(row.owner_id));
          patch.review_required = true;
          patch.reviewer_id = reviewer.id;
          events.push(`Reviewer set to ${reviewer.fullName}.`);
        } else {
          patch.review_required = false;
          patch.reviewer_id = null;
          events.push("Review no longer required.");
        }
      }
    }

    if (Object.keys(patch).length === 0) {
      const [same] = await this.hydrate(ctx, [row]);
      return same!;
    }
    // The reviewer decides on exactly what was submitted (also enforced by the 0032 guard).
    if (row.review_required && row.review_status === "submitted") {
      const frozen = ["title", "description", "checklist", "attachment_ids", "acceptance_criteria"];
      if (frozen.some((k) => k in patch)) {
        throw new AppError(
          "VALIDATION_ERROR",
          "This work is waiting for review and can't be changed until the reviewer decides.",
          400
        );
      }
    }
    const saved = await this.writeVersioned(ctx, row, input.expectedVersion, patch);
    for (const e of events) await this.recordEvent(ctx, String(row.id), e);
    const [item] = await this.hydrate(ctx, [saved]);
    return item!;
  }

  static async move(ctx: ServiceContext, itemId: string, raw: unknown): Promise<WorkItem> {
    const input = parseOrThrow(moveWorkItemSchema.safeParse(raw));
    const row = await this.getEditableRow(ctx, itemId);
    if (row.archived_at) throw new AppError("VALIDATION_ERROR", "Restore this card before moving it.", 400);
    const fromList = row.list_key as WorkItemListKey;
    if (row.review_required && input.listKey === "done" && row.review_status !== "approved") {
      throw new AppError(
        "VALIDATION_ERROR",
        row.review_status === "submitted"
          ? "This work is waiting for review. It moves to Completed when the reviewer approves it."
          : "This work needs review. Submit it for review instead of marking it complete.",
        400
      );
    }
    if (row.review_required && row.review_status === "submitted" && input.listKey !== fromList) {
      throw new AppError("VALIDATION_ERROR", "This work is waiting for review and can't be moved until it is reviewed.", 400);
    }
    const patch: Row = {
      list_key: input.listKey,
      position: input.position,
      custom_list_id: input.customListId !== undefined ? input.customListId : (fromList === input.listKey ? row.custom_list_id : null)
    };
    if (input.listKey === "done" && fromList !== "done") patch.completed_at = new Date().toISOString();
    if (input.listKey !== "done" && fromList === "done") patch.completed_at = null;
    const saved = await this.writeVersioned(ctx, row, input.expectedVersion, patch);

    if (fromList !== input.listKey) {
      await this.recordEvent(
        ctx,
        String(row.id),
        `Moved from ${WORK_ITEM_LIST_LABELS[fromList]} to ${WORK_ITEM_LIST_LABELS[input.listKey]}.`
      );
      if (input.listKey === "done" && row.created_by !== row.owner_id && ctx.actor.userId === row.owner_id) {
        await NotificationService.dispatch(ctx, {
          recipientId: String(row.created_by),
          category: "tasks",
          eventType: "work_item_completed",
          title: "Assigned work completed",
          message: `${ctx.actor.fullName} completed "${String(row.title)}".`,
          entityType: "work_item",
          entityId: String(row.id),
          actionPath: `/board?card=${String(row.id)}`
        }).catch(() => undefined);
      }
    }
    const [item] = await this.hydrate(ctx, [saved]);
    return item!;
  }

  static async setArchived(ctx: ServiceContext, itemId: string, archived: boolean): Promise<WorkItem> {
    const row = await this.getEditableRow(ctx, itemId);
    if (Boolean(row.archived_at) === archived) {
      const [same] = await this.hydrate(ctx, [row]);
      return same!;
    }
    if (archived && row.review_required && row.review_status === "submitted") {
      throw new AppError("VALIDATION_ERROR", "This work is waiting for review and can't be archived until the reviewer decides.", 400);
    }
    const patch: Row = { archived_at: archived ? new Date().toISOString() : null };
    if (!archived) patch.position = await this.nextPosition(ctx, String(row.owner_id), row.list_key as WorkItemListKey);
    const saved = await this.writeVersioned(ctx, row, Number(row.version ?? 1), patch);
    await this.recordEvent(ctx, String(row.id), archived ? "Archived." : "Restored from archive.");
    const [item] = await this.hydrate(ctx, [saved]);
    return item!;
  }

  /** Archives every card in the actor's Completed list. Returns how many. */
  static async archiveCompleted(ctx: ServiceContext): Promise<number> {
    assertActiveActor(ctx.actor);
    const res = await ctx.db
      .from("work_items")
      .select("*")
      .eq("owner_id", ctx.actor.userId)
      .eq("list_key", "done")
      .is("archived_at", null)
      .limit(LIST_LIMIT);
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load completed cards.", 500, res.error.message);
    let count = 0;
    for (const row of (res.data ?? []) as Row[]) {
      await this.writeVersioned(ctx, row, Number(row.version ?? 1), { archived_at: new Date().toISOString() });
      await this.recordEvent(ctx, String(row.id), "Archived.");
      count++;
    }
    return count;
  }

  /** Moves every open card in a custom column to another list before archiving that column. */
  static async migrateCustomColumn(
    ctx: ServiceContext,
    fromCustomListId: string,
    targetListKey: WorkItemListKey,
    targetCustomListId?: string | null
  ): Promise<number> {
    assertActiveActor(ctx.actor);
    const items = await this.listMine(ctx);
    const affected = items.filter((i) => i.customListId === fromCustomListId);
    let nextPos = await this.nextPosition(ctx, ctx.actor.userId, targetListKey);
    let moved = 0;
    for (const item of affected) {
      await this.move(ctx, item.id, {
        expectedVersion: item.version,
        listKey: targetListKey,
        position: nextPos,
        customListId: targetCustomListId ?? null
      });
      nextPos += POSITION_STEP;
      moved++;
    }
    return moved;
  }

  static async addComment(ctx: ServiceContext, itemId: string, raw: unknown): Promise<WorkItemActivityEntry> {
    const { body } = parseOrThrow(workItemCommentSchema.safeParse(raw));
    const item = await this.getVisible(ctx, itemId);
    const res = await ctx.db
      .from("work_item_activity")
      .insert({ work_item_id: item.id, author_id: ctx.actor.userId, kind: "comment", body, edited_at: null })
      .select("*")
      .single();
    if (res.error || !res.data) throw new AppError("DATABASE_ERROR", "Unable to add the comment.", 500, res.error?.message);
    const r = res.data as Row;
    return {
      id: String(r.id),
      kind: "comment",
      body,
      authorId: ctx.actor.userId,
      authorName: ctx.actor.fullName,
      createdAt: String(r.created_at),
      editedAt: null,
      canEdit: true
    };
  }

  private static async getOwnComment(ctx: ServiceContext, commentId: string): Promise<Row> {
    assertActiveActor(ctx.actor);
    const id = assertValidUuid(commentId, "comment");
    const res = await ctx.db.from("work_item_activity").select("*").eq("id", id).maybeSingle();
    const row = res.data as Row | null;
    if (!row || row.kind !== "comment") throw new AppError("NOT_FOUND", "Comment not found.", 404);
    if (row.author_id !== ctx.actor.userId) throw new AppError("FORBIDDEN", "You can only change your own comments.", 403);
    return row;
  }

  static async editComment(ctx: ServiceContext, commentId: string, raw: unknown): Promise<void> {
    const { body } = parseOrThrow(workItemCommentSchema.safeParse(raw));
    const row = await this.getOwnComment(ctx, commentId);
    const res = await ctx.db
      .from("work_item_activity")
      .update({ body, edited_at: new Date().toISOString() })
      .eq("id", String(row.id))
      .eq("author_id", ctx.actor.userId)
      .select("id")
      .maybeSingle();
    if (res.error || !res.data) throw new AppError("DATABASE_ERROR", "Unable to edit the comment.", 500, res.error?.message);
  }

  static async deleteComment(ctx: ServiceContext, commentId: string): Promise<void> {
    const row = await this.getOwnComment(ctx, commentId);
    const res = await ctx.db.from("work_item_activity").delete().eq("id", String(row.id)).eq("author_id", ctx.actor.userId);
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to delete the comment.", 500, res.error.message);
  }

  // -------------------------------------------------------------- review flow

  /** A reviewer must be an active employee other than the person doing the work. */
  private static async assertValidReviewer(
    ctx: ServiceContext,
    rawReviewerId: string,
    ownerId: string
  ): Promise<{ id: string; fullName: string }> {
    const reviewerId = assertValidUuid(rawReviewerId, "reviewer");
    if (reviewerId === ownerId) {
      throw new AppError("VALIDATION_ERROR", "The reviewer can't be the person doing the work.", 400);
    }
    const res = await ctx.db
      .from("profiles")
      .select("id, full_name, employment_status, account_status")
      .eq("id", reviewerId)
      .maybeSingle();
    const row = res.data as Row | null;
    if (!row) throw new AppError("VALIDATION_ERROR", "Choose a valid reviewer.", 400);
    if (row.employment_status !== "active" && row.employment_status !== "on_notice") {
      throw new AppError("VALIDATION_ERROR", "The reviewer must be an active employee.", 400);
    }
    return { id: reviewerId, fullName: String(row.full_name) };
  }

  /** Maps errors raised by the review RPCs (migration 0031) to app errors with their message. */
  private static rpcError(error: { message: string; code?: string }, fallback: string): AppError {
    const message = error.message || fallback;
    switch (error.code) {
      case "42501":
        return new AppError("FORBIDDEN", message, 403);
      case "40001":
        return new AppError("CONFLICT", message, 409);
      case "P0002":
        return new AppError("NOT_FOUND", message, 404);
      case "23514":
      case "22023":
        return new AppError("VALIDATION_ERROR", message, 400);
      default:
        return new AppError("DATABASE_ERROR", fallback, 500, message);
    }
  }

  /** The assigned employee submits the current work for review (new version each time). */
  static async submitForReview(ctx: ServiceContext, itemId: string, raw: unknown): Promise<WorkItem> {
    assertActiveActor(ctx.actor);
    const input = parseOrThrow(submitWorkForReviewSchema.safeParse(raw));
    const id = assertValidUuid(itemId, "work item");
    const res = await ctx.db.rpc("work_item_submit_for_review", {
      p_work_item_id: id,
      p_expected_version: input.expectedSubmissionVersion,
      p_note: input.note ?? null,
      p_attachment_ids: input.attachmentIds ?? []
    });
    if (res.error) throw this.rpcError(res.error, "Unable to submit this work for review.");
    return this.getVisible(ctx, id);
  }

  /** The assigned reviewer (or an Admin) approves, requests changes or rejects one submitted version. */
  static async decideReview(ctx: ServiceContext, itemId: string, raw: unknown): Promise<WorkItem> {
    assertActiveActor(ctx.actor);
    const input = parseOrThrow(workReviewDecisionSchema.safeParse(raw));
    const id = assertValidUuid(itemId, "work item");
    const res = await ctx.db.rpc("work_item_review_decide", {
      p_work_item_id: id,
      p_version: input.version,
      p_decision: input.decision,
      p_feedback: input.feedback ?? null,
      p_rating: input.rating ?? null,
      p_revision_due_date: input.decision === "changes_requested" ? input.revisionDueDate ?? null : null
    });
    if (res.error) throw this.rpcError(res.error, "Unable to record the review.");
    return this.getVisible(ctx, id);
  }

  /** Every submitted version of a work item, newest first. Same visibility as the item. */
  static async listSubmissions(ctx: ServiceContext, itemId: string): Promise<WorkItemSubmission[]> {
    const item = await this.getVisible(ctx, itemId);
    if (!item.reviewRequired && item.submissionVersion === 0) return [];
    const res = await ctx.db
      .from("work_item_submissions")
      .select("*")
      .eq("work_item_id", item.id)
      .order("version", { ascending: false })
      .limit(100);
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load submissions.", 500, res.error.message);
    const rows = (res.data ?? []) as Row[];
    const people = [...new Set(rows.flatMap((r) => [r.submitted_by, r.decided_by]).filter(Boolean).map(String))];
    const names = new Map<string, string>();
    if (people.length) {
      const pr = await ctx.db.from("profiles").select("id, full_name").in("id", people);
      for (const p of (pr.data ?? []) as Row[]) names.set(String(p.id), String(p.full_name));
    }
    return rows.map((r) => ({
      id: String(r.id),
      version: Number(r.version),
      submittedBy: String(r.submitted_by),
      submittedByName: names.get(String(r.submitted_by)) ?? "Employee",
      note: (r.note as string | null) ?? null,
      attachmentIds: Array.isArray(r.attachment_ids) ? (r.attachment_ids as unknown[]).map(String) : [],
      submittedAt: String(r.submitted_at),
      decision: (r.decision as WorkItemSubmission["decision"]) ?? "pending",
      decidedBy: (r.decided_by as string | null) ?? null,
      decidedByName: r.decided_by ? names.get(String(r.decided_by)) ?? "Reviewer" : null,
      decidedAt: (r.decided_at as string | null) ?? null,
      feedback: (r.feedback as string | null) ?? null,
      rating: r.rating == null ? null : Number(r.rating),
      revisionDueDate: (r.revision_due_date as string | null) ?? null
    }));
  }

  /**
   * Work waiting on the signed-in employee's review. Admin also sees every
   * submission in the organisation (`scope: "all"`).
   */
  static async listReviewQueue(
    ctx: ServiceContext,
    opts: { scope?: "mine" | "all"; status?: "submitted" | "changes_requested" | "approved" | "rejected" } = {}
  ): Promise<WorkReviewQueueEntry[]> {
    assertActiveActor(ctx.actor);
    const status = opts.status ?? "submitted";
    let query = ctx.db
      .from("work_items")
      .select("*")
      .eq("review_required", true)
      .eq("review_status", status)
      .is("archived_at", null)
      .order("updated_at", { ascending: true })
      .limit(LIST_LIMIT);
    if (opts.scope !== "all" || ctx.actor.role !== "admin") query = query.eq("reviewer_id", ctx.actor.userId);
    const res = await query;
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load the review queue.", 500, res.error.message);
    const rows = (res.data ?? []) as Row[];
    const items = await this.hydrate(ctx, rows);
    const ownerIds = [...new Set(items.map((i) => i.ownerId))];
    const ids = items.map((i) => i.id);
    const [ownersRes, subsRes] = await Promise.all([
      ownerIds.length
        ? ctx.db.from("profiles").select("id, full_name").in("id", ownerIds)
        : Promise.resolve({ data: [] as Row[], error: null }),
      ids.length
        ? ctx.db.from("work_item_submissions").select("work_item_id, version, submitted_at").in("work_item_id", ids)
        : Promise.resolve({ data: [] as Row[], error: null })
    ]);
    const owners = new Map<string, string>();
    for (const p of (ownersRes.data ?? []) as Row[]) owners.set(String(p.id), String(p.full_name));
    const submittedAt = new Map<string, string>();
    for (const r of (subsRes.data ?? []) as Row[]) {
      const item = items.find((i) => i.id === String(r.work_item_id));
      if (item && Number(r.version) === item.submissionVersion) submittedAt.set(item.id, String(r.submitted_at));
    }
    return items.map((item) => ({
      item,
      ownerName: owners.get(item.ownerId) ?? "Employee",
      submittedAt: submittedAt.get(item.id) ?? null
    }));
  }

  /** Planner helper: the Monday-start week containing `date` (IST calendar). */
  static weekRange(date: string): { from: string; to: string } {
    const d = new Date(`${date}T00:00:00Z`);
    const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
    const from = addDays(date, -dow);
    return { from, to: addDays(from, 6) };
  }

  /**
   * Planner helper: the Monday-start 5- or 6-week calendar grid containing the
   * entire month of `anchorDate` (handles leap years and month/year boundaries).
   */
  static monthGridRange(anchorDate: string): { from: string; to: string; monthStart: string; monthEnd: string } {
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

  static addDays = addDays;
}
