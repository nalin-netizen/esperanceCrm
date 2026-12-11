import { assertActiveActor, requirePermission } from "@ba/authorization";
import { AppError, sanitizePostgrestSearch } from "@ba/utils";
import {
  createProjectSchema,
  projectStatusChangeSchema,
  updateProjectSchema,
  type ProjectStatus
} from "@ba/validation";
import { AuditService } from "./audit.service";
import { assertValidUuid, LIST_LIMIT, parseOrThrow, type ServiceContext } from "./base";
import { assertCrmEntityAccess, assertProjectManageable } from "./crm-access";
import { NotificationService } from "./notification.service";
import { WorkItemService, type WorkItem } from "./work-item.service";

type Row = Record<string, unknown>;

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  planning: "Planning",
  active: "Active",
  in_review: "In Review",
  delivered: "Delivered",
  completed: "Completed",
  on_hold: "On Hold",
  cancelled: "Cancelled"
};

/** Allowed project status moves. Completed and cancelled are final. */
export const PROJECT_STATUS_TRANSITIONS: Record<ProjectStatus, ProjectStatus[]> = {
  planning: ["active", "on_hold", "cancelled"],
  active: ["in_review", "delivered", "on_hold", "cancelled"],
  in_review: ["active", "delivered"],
  delivered: ["completed", "active"],
  on_hold: ["active", "cancelled"],
  completed: [],
  cancelled: []
};

export interface ProjectTaskStats {
  total: number;
  done: number;
  open: number;
  overdue: number;
  awaitingReview: number;
  changesRequested: number;
  /** 0–100: share of tasks done. Null when the project has no tasks yet. */
  progress: number | null;
}

export interface ProjectSummary {
  id: string;
  projectCode: string;
  name: string;
  status: ProjectStatus;
  clientId: string;
  clientName: string;
  dealId: string | null;
  managerId: string;
  managerName: string;
  teamId: string | null;
  startDate: string | null;
  dueDate: string | null;
  completedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  stats: ProjectTaskStats;
  canManage: boolean;
}

export interface ProjectLinkedService {
  id: string;
  projectId: string;
  serviceId: string | null;
  serviceCode: string | null;
  serviceName: string;
  departmentId: string | null;
  managerId: string | null;
  deliverablesSummary: string | null;
}

export interface ProjectDetail extends ProjectSummary {
  scopeSummary: string | null;
  requirementsSummary: string | null;
  deliverablesSummary: string | null;
  deliveryNotes: string | null;
  createdBy: string;
  services: ProjectLinkedService[];
  tasks: WorkItem[];
  /** Display names of task assignees, keyed by employee id. */
  taskOwnerNames: Record<string, string>;
  allowedTransitions: ProjectStatus[];
}

const SELECT =
  "id, project_code, client_id, deal_id, manager_id, team_id, name, scope_summary, requirements_summary, deliverables_summary, status, start_date, due_date, completed_at, delivery_notes, archived_at, created_by, created_at, updated_at";

function todayIst(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

function statsFor(rows: Row[]): ProjectTaskStats {
  const today = todayIst();
  const live = rows.filter((r) => !r.archived_at);
  const done = live.filter((r) => r.list_key === "done").length;
  const open = live.length - done;
  return {
    total: live.length,
    done,
    open,
    overdue: live.filter((r) => r.list_key !== "done" && r.due_date && String(r.due_date) < today).length,
    awaitingReview: live.filter((r) => r.review_status === "submitted").length,
    changesRequested: live.filter((r) => r.review_status === "changes_requested").length,
    progress: live.length ? Math.round((done / live.length) * 100) : null
  };
}

/**
 * Client projects (table projects, migration 0033). Project tasks are ordinary
 * work items with project_id set, so they appear on the assignee's Board,
 * Planner and review queue without duplicate task records.
 */
export class ProjectService {
  private static canManageRow(ctx: ServiceContext, row: Row, scope: string): boolean {
    if (row.manager_id === ctx.actor.userId) return true;
    if (scope === "all") return true;
    return scope === "team" && Boolean(row.team_id) && row.team_id === ctx.actor.teamId;
  }

  private static manageScope(ctx: ServiceContext): string {
    const scope = ctx.actor.effectivePermissions?.["project:manage"];
    if (scope) return scope;
    return ctx.actor.role === "admin" || ctx.actor.role === "ops_manager" ? "all" : ctx.actor.role === "manager" ? "team" : "none";
  }

  private static async summaries(ctx: ServiceContext, rows: Row[]): Promise<ProjectSummary[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => String(r.id));
    const [tasksRes, clientsRes, peopleRes] = await Promise.all([
      ctx.db
        .from("work_items")
        .select("id, project_id, list_key, due_date, review_status, archived_at")
        .in("project_id", ids)
        .is("archived_at", null)
        .limit(5000),
      ctx.db.from("clients").select("id, company_name").in("id", [...new Set(rows.map((r) => String(r.client_id)))]),
      ctx.db.from("profiles").select("id, full_name").in("id", [...new Set(rows.map((r) => String(r.manager_id)))])
    ]);
    const tasksByProject = new Map<string, Row[]>();
    for (const t of (tasksRes.data ?? []) as Row[]) {
      const key = String(t.project_id);
      tasksByProject.set(key, [...(tasksByProject.get(key) ?? []), t]);
    }
    const clients = new Map(((clientsRes.data ?? []) as Row[]).map((c) => [String(c.id), String(c.company_name)]));
    const people = new Map(((peopleRes.data ?? []) as Row[]).map((p) => [String(p.id), String(p.full_name)]));
    const scope = this.manageScope(ctx);
    return rows.map((r) => ({
      id: String(r.id),
      projectCode: String(r.project_code ?? ""),
      name: String(r.name),
      status: r.status as ProjectStatus,
      clientId: String(r.client_id),
      clientName: clients.get(String(r.client_id)) ?? "Client",
      dealId: (r.deal_id as string | null) ?? null,
      managerId: String(r.manager_id),
      managerName: people.get(String(r.manager_id)) ?? "Employee",
      teamId: (r.team_id as string | null) ?? null,
      startDate: (r.start_date as string | null) ?? null,
      dueDate: (r.due_date as string | null) ?? null,
      completedAt: (r.completed_at as string | null) ?? null,
      archivedAt: (r.archived_at as string | null) ?? null,
      createdAt: String(r.created_at ?? ""),
      stats: statsFor(tasksByProject.get(String(r.id)) ?? []),
      canManage: this.canManageRow(ctx, r, scope) && !r.archived_at
    }));
  }

  static async list(
    ctx: ServiceContext,
    filters: { status?: ProjectStatus | "open" | "all"; q?: string; archived?: boolean; clientId?: string } = {}
  ): Promise<ProjectSummary[]> {
    const scope = requirePermission(ctx.actor, "project:read");
    let query = ctx.db.from("projects").select(SELECT).limit(LIST_LIMIT);
    query = filters.archived ? query.not("archived_at", "is", null) : query.is("archived_at", null);
    if (filters.clientId) query = query.eq("client_id", assertValidUuid(filters.clientId, "client"));

    const status = filters.status ?? "all";
    if (status === "open") query = query.in("status", ["planning", "active", "in_review", "delivered", "on_hold"]);
    else if (status !== "all") query = query.eq("status", status);

    const q = filters.q ? sanitizePostgrestSearch(filters.q) : "";
    if (q) query = query.or(`name.ilike.%${q}%,project_code.ilike.%${q}%`);

    if (scope !== "all") {
      const me = ctx.actor.userId;
      const mine = await ctx.db.from("work_items").select("project_id").eq("owner_id", me).is("archived_at", null).limit(LIST_LIMIT);
      const workProjectIds = [...new Set(((mine.data ?? []) as Row[]).map((r) => r.project_id).filter(Boolean).map(String))];
      const ors = [`manager_id.eq.${me}`, `created_by.eq.${me}`];
      if (scope === "team" && ctx.actor.teamId) ors.push(`team_id.eq.${ctx.actor.teamId}`);
      if (workProjectIds.length) ors.push(`id.in.(${workProjectIds.join(",")})`);
      query = query.or(ors.join(","));
    }

    const res = await query.order("created_at", { ascending: false });
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load projects.", 500, res.error.message);
    return this.summaries(ctx, (res.data ?? []) as Row[]);
  }

  static async get(ctx: ServiceContext, projectId: string): Promise<ProjectDetail> {
    await assertCrmEntityAccess(ctx, "project", projectId);
    const res = await ctx.db.from("projects").select(SELECT).eq("id", projectId).maybeSingle();
    const row = res.data as Row | null;
    if (!row) throw new AppError("NOT_FOUND", "Project not found or inaccessible.", 404);
    const [summary] = await this.summaries(ctx, [row]);

    const [tasksRes, psRes, svcRes] = await Promise.all([
      ctx.db
        .from("work_items")
        .select("*")
        .eq("project_id", projectId)
        .is("archived_at", null)
        .order("due_date", { ascending: true })
        .limit(LIST_LIMIT),
      ctx.db.from("project_services").select("*").eq("project_id", projectId).order("created_at", { ascending: true }),
      ctx.db.from("services").select("id, code, name")
    ]);
    if (tasksRes.error) throw new AppError("DATABASE_ERROR", "Unable to load project tasks.", 500, tasksRes.error.message);
    let taskRows = (tasksRes.data ?? []) as Row[];
    if (!summary!.canManage && this.manageScope(ctx) !== "all") {
      const me = ctx.actor.userId;
      taskRows = taskRows.filter((t) => t.owner_id === me || t.created_by === me || t.reviewer_id === me);
    }
    const tasks = await WorkItemService.hydrateRows(ctx, taskRows);
    const ownerIds = [...new Set(tasks.map((t) => t.ownerId))];
    const taskOwnerNames: Record<string, string> = {};
    if (ownerIds.length) {
      const pr = await ctx.db.from("profiles").select("id, full_name").in("id", ownerIds);
      for (const p of (pr.data ?? []) as Row[]) taskOwnerNames[String(p.id)] = String(p.full_name);
    }
    const svcMap = new Map(((svcRes.data ?? []) as Row[]).map((s) => [String(s.id), s]));
    const services: ProjectLinkedService[] = ((psRes.data ?? []) as Row[]).map((ps) => {
      const svc = ps.service_id ? svcMap.get(String(ps.service_id)) : undefined;
      return {
        id: String(ps.id),
        projectId: String(ps.project_id),
        serviceId: ps.service_id ? String(ps.service_id) : null,
        serviceCode: svc ? String(svc.code) : null,
        serviceName: svc ? String(svc.name) : String(ps.other_description ?? "Custom Service"),
        departmentId: ps.department_id ? String(ps.department_id) : null,
        managerId: ps.manager_id ? String(ps.manager_id) : null,
        deliverablesSummary: (ps.deliverables_summary as string | null) ?? null
      };
    });

    return {
      ...summary!,
      scopeSummary: (row.scope_summary as string | null) ?? null,
      requirementsSummary: (row.requirements_summary as string | null) ?? null,
      deliverablesSummary: (row.deliverables_summary as string | null) ?? null,
      deliveryNotes: (row.delivery_notes as string | null) ?? null,
      createdBy: String(row.created_by),
      services,
      tasks,
      taskOwnerNames,
      allowedTransitions: summary!.canManage ? PROJECT_STATUS_TRANSITIONS[summary!.status] : []
    };
  }

  private static async assertManagerEligible(ctx: ServiceContext, managerId: string): Promise<string> {
    const res = await ctx.db.from("profiles").select("id, full_name, employment_status").eq("id", managerId).maybeSingle();
    const row = res.data as Row | null;
    if (!row) throw new AppError("VALIDATION_ERROR", "Choose a project manager.", 400);
    if (row.employment_status !== "active" && row.employment_status !== "on_notice") {
      throw new AppError("VALIDATION_ERROR", "The project manager must be an active employee.", 400);
    }
    return String(row.full_name);
  }

  static async create(ctx: ServiceContext, raw: unknown): Promise<ProjectDetail> {
    assertActiveActor(ctx.actor);
    const scope = requirePermission(ctx.actor, "project:manage");
    const input = parseOrThrow(createProjectSchema.safeParse(raw));
    await assertCrmEntityAccess(ctx, "client", input.clientId);

    if (input.dealId) {
      const deal = await ctx.db.from("deals").select("id, client_id, stage, archived_at").eq("id", input.dealId).maybeSingle();
      const d = deal.data as Row | null;
      if (!d || d.archived_at) throw new AppError("VALIDATION_ERROR", "That deal was not found.", 400);
      if (d.client_id !== input.clientId) throw new AppError("VALIDATION_ERROR", "That deal belongs to a different client.", 400);
      if (d.stage !== "won") throw new AppError("VALIDATION_ERROR", "Projects can only be created from a won deal.", 400);
    }

    const managerId = input.managerId ?? ctx.actor.userId;
    const managerName = await this.assertManagerEligible(ctx, managerId);
    const teamId = input.teamId ?? (scope === "team" ? ctx.actor.teamId : null);
    if (scope === "team" && teamId !== ctx.actor.teamId) {
      throw new AppError("FORBIDDEN", "You can only create projects for your own team.", 403);
    }

    const res = await ctx.db
      .from("projects")
      .insert({
        client_id: input.clientId,
        deal_id: input.dealId ?? null,
        manager_id: managerId,
        team_id: teamId ?? null,
        name: input.name,
        scope_summary: input.scopeSummary ?? null,
        requirements_summary: input.requirementsSummary ?? null,
        deliverables_summary: input.deliverablesSummary ?? null,
        start_date: input.startDate ?? null,
        due_date: input.dueDate ?? null,
        status: "planning",
        created_by: ctx.actor.userId
      })
      .select(SELECT)
      .single();
    if (res.error || !res.data) {
      const code = (res.error as { code?: string } | null)?.code;
      if (code === "23505") throw new AppError("CONFLICT", "A project already exists for this deal.", 409);
      if (code === "42501") throw new AppError("FORBIDDEN", "You can't create projects.", 403);
      throw new AppError("DATABASE_ERROR", "Unable to create the project.", 500, res.error?.message);
    }
    const row = res.data as Row;
    const projectId = String(row.id);

    // Link project_services automatically from explicit serviceIds, deal_service_items, client_services, or client_requirements
    const rawObj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const explicitIds = Array.isArray(rawObj.serviceIds)
      ? rawObj.serviceIds.filter((s): s is string => typeof s === "string")
      : [];
    const linkedSet = new Set<string>(explicitIds);
    if (linkedSet.size === 0 && input.dealId) {
      const [dsi, cs] = await Promise.all([
        ctx.db.from("deal_service_items").select("service_id").eq("deal_id", input.dealId).not("service_id", "is", null),
        ctx.db.from("client_services").select("service_id").eq("deal_id", input.dealId).not("service_id", "is", null)
      ]);
      for (const r of [...((dsi.data ?? []) as Row[]), ...((cs.data ?? []) as Row[])]) {
        if (r.service_id) linkedSet.add(String(r.service_id));
      }
    }
    if (linkedSet.size === 0) {
      const reqRes = await ctx.db
        .from("client_requirements")
        .select("service_ids")
        .eq("client_id", input.clientId)
        .order("captured_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const sids = Array.isArray((reqRes.data as Row | null)?.service_ids)
        ? ((reqRes.data as Row).service_ids as string[])
        : [];
      for (const sid of sids) linkedSet.add(sid);
    }
    if (linkedSet.size > 0) {
      const svcMeta = await ctx.db
        .from("services")
        .select("id, department_id, default_manager_id")
        .in("id", [...linkedSet]);
      const metaMap = new Map(((svcMeta.data ?? []) as Row[]).map((s) => [String(s.id), s]));
      await ctx.db.from("project_services").insert(
        [...linkedSet].map((sid) => {
          const m = metaMap.get(sid);
          return {
            project_id: projectId,
            service_id: sid,
            department_id: (m?.department_id as string | null) ?? null,
            manager_id: (m?.default_manager_id as string | null) ?? managerId
          };
        })
      );
    }

    await AuditService.record(ctx, {
      action: "project.created",
      entityType: "project",
      entityId: projectId,
      afterData: { client_id: input.clientId, deal_id: input.dealId ?? null, manager_id: managerId, team_id: teamId ?? null, name: input.name }
    });
    if (managerId !== ctx.actor.userId) {
      await NotificationService.dispatch(ctx, {
        recipientId: managerId,
        category: "projects",
        eventType: "project_manager_assigned",
        title: "You are managing a new project",
        message: `${ctx.actor.fullName} made you project manager of ${String(row.project_code)} · ${input.name}.`,
        entityType: "project",
        entityId: projectId,
        actionPath: `/projects/${projectId}`
      }).catch(() => false);
    }
    void managerName;
    return this.get(ctx, projectId);
  }

  static async update(ctx: ServiceContext, projectId: string, raw: unknown): Promise<ProjectDetail> {
    assertActiveActor(ctx.actor);
    const project = await assertProjectManageable(ctx, projectId);
    if (project.archivedAt) throw new AppError("VALIDATION_ERROR", "Restore the project before editing it.", 400);
    const input = parseOrThrow(updateProjectSchema.safeParse(raw));
    const before = await ctx.db.from("projects").select(SELECT).eq("id", project.id).single();
    const prev = before.data as Row;

    const patch: Row = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.scopeSummary !== undefined) patch.scope_summary = input.scopeSummary;
    if (input.requirementsSummary !== undefined) patch.requirements_summary = input.requirementsSummary;
    if (input.deliverablesSummary !== undefined) patch.deliverables_summary = input.deliverablesSummary;
    if (input.deliveryNotes !== undefined) patch.delivery_notes = input.deliveryNotes;
    if (input.startDate !== undefined) patch.start_date = input.startDate;
    if (input.dueDate !== undefined) patch.due_date = input.dueDate;
    const start = (patch.start_date ?? prev.start_date) as string | null;
    const due = (patch.due_date ?? prev.due_date) as string | null;
    if (start && due && start > due) throw new AppError("VALIDATION_ERROR", "Due date must be on or after the start date.", 400);

    if (input.teamId !== undefined && input.teamId !== prev.team_id) {
      requirePermission(ctx.actor, "project:manage");
      if (this.manageScope(ctx) !== "all" && input.teamId !== ctx.actor.teamId) {
        throw new AppError("FORBIDDEN", "You can only move projects into your own team.", 403);
      }
      patch.team_id = input.teamId;
    }
    let newManagerName: string | null = null;
    if (input.managerId !== undefined && input.managerId !== prev.manager_id) {
      // Changing the project manager needs project:manage, not just being the current PM.
      const scope = requirePermission(ctx.actor, "project:manage");
      if (!this.canManageRow(ctx, { ...prev, manager_id: null }, scope)) {
        throw new AppError("FORBIDDEN", "Only an authorized manager can change the project manager.", 403);
      }
      newManagerName = await this.assertManagerEligible(ctx, input.managerId);
      patch.manager_id = input.managerId;
    }

    const res = await ctx.db.from("projects").update(patch).eq("id", project.id).select(SELECT).single();
    if (res.error || !res.data) throw new AppError("DATABASE_ERROR", "Unable to update the project.", 500, res.error?.message);

    const changed = Object.keys(patch);
    const beforeData = Object.fromEntries(changed.map((k) => [k, prev[k] ?? null]));
    await AuditService.record(ctx, { action: "project.updated", entityType: "project", entityId: project.id, beforeData, afterData: patch });
    if (patch.manager_id && patch.manager_id !== ctx.actor.userId) {
      await NotificationService.dispatch(ctx, {
        recipientId: String(patch.manager_id),
        category: "projects",
        eventType: "project_manager_assigned",
        title: "You are managing a project",
        message: `${ctx.actor.fullName} made you project manager of ${project.projectCode} · ${String(res.data.name)}.`,
        entityType: "project",
        entityId: project.id,
        actionPath: `/projects/${project.id}`
      }).catch(() => false);
    }
    void newManagerName;
    return this.get(ctx, project.id);
  }

  static async changeStatus(ctx: ServiceContext, projectId: string, raw: unknown): Promise<ProjectDetail> {
    assertActiveActor(ctx.actor);
    const project = await assertProjectManageable(ctx, projectId);
    if (project.archivedAt) throw new AppError("VALIDATION_ERROR", "Restore the project before changing its status.", 400);
    const input = parseOrThrow(projectStatusChangeSchema.safeParse(raw));
    const from = project.status as ProjectStatus;
    if (from === input.status) return this.get(ctx, project.id);
    if (!PROJECT_STATUS_TRANSITIONS[from].includes(input.status)) {
      throw new AppError(
        "INVALID_TRANSITION",
        `A project can't move from ${PROJECT_STATUS_LABELS[from]} to ${PROJECT_STATUS_LABELS[input.status]}.`,
        400
      );
    }

    if (input.status === "completed" || input.status === "delivered") {
      const tasks = await ctx.db
        .from("work_items")
        .select("id, list_key, review_status")
        .eq("project_id", project.id)
        .is("archived_at", null)
        .limit(LIST_LIMIT);
      const rows = (tasks.data ?? []) as Row[];
      const open = rows.filter((t) => t.list_key !== "done").length;
      const unapproved = rows.filter((t) => t.review_status === "submitted" || t.review_status === "changes_requested").length;
      if (open > 0 || unapproved > 0) {
        throw new AppError(
          "VALIDATION_ERROR",
          `Finish or approve all project work first (${open} open, ${unapproved} awaiting review or changes).`,
          400
        );
      }
    }
    if (input.status === "delivered" && !input.note?.trim()) {
      throw new AppError("VALIDATION_ERROR", "Add delivery notes describing what was delivered.", 400);
    }
    if (input.status === "cancelled" && !input.note?.trim()) {
      throw new AppError("VALIDATION_ERROR", "Give a reason for cancelling the project.", 400);
    }

    const patch: Row = { status: input.status };
    if (input.status === "completed") patch.completed_at = new Date().toISOString();
    if (input.status === "active" && from === "delivered") patch.completed_at = null;
    if (input.status === "delivered") patch.delivery_notes = input.note!.trim();

    // Optimistic guard: only move from the status we validated against.
    const res = await ctx.db
      .from("projects")
      .update(patch)
      .eq("id", project.id)
      .eq("status", from)
      .select("id")
      .maybeSingle();
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to change the project status.", 500, res.error.message);
    if (!res.data) throw new AppError("CONFLICT", "The project changed while you were editing. Reload and try again.", 409);

    await AuditService.record(ctx, {
      action: "project.status_changed",
      entityType: "project",
      entityId: project.id,
      reason: input.note ?? null,
      beforeData: { status: from },
      afterData: { status: input.status }
    });
    if (project.managerId !== ctx.actor.userId) {
      await NotificationService.dispatch(ctx, {
        recipientId: project.managerId,
        category: "projects",
        eventType: "project_status_changed",
        title: `Project ${PROJECT_STATUS_LABELS[input.status].toLowerCase()}`,
        message: `${ctx.actor.fullName} moved ${project.projectCode} · ${project.name} to ${PROJECT_STATUS_LABELS[input.status]}.`,
        entityType: "project",
        entityId: project.id,
        actionPath: `/projects/${project.id}`
      }).catch(() => false);
    }
    return this.get(ctx, project.id);
  }

  static async setArchived(ctx: ServiceContext, projectId: string, archived: boolean, reason?: string): Promise<void> {
    assertActiveActor(ctx.actor);
    const scope = requirePermission(ctx.actor, "project:manage");
    const project = await assertProjectManageable(ctx, projectId);
    if (scope !== "all" && project.managerId !== ctx.actor.userId && !(scope === "team" && project.teamId === ctx.actor.teamId)) {
      throw new AppError("FORBIDDEN", "You can't archive this project.", 403);
    }
    if (archived && !reason?.trim()) throw new AppError("VALIDATION_ERROR", "Give a reason for archiving.", 400);
    if (Boolean(project.archivedAt) === archived) return;
    const res = await ctx.db
      .from("projects")
      .update(archived ? { archived_at: new Date().toISOString(), archived_by: ctx.actor.userId } : { archived_at: null, archived_by: null })
      .eq("id", project.id);
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to update the project.", 500, res.error.message);
    await AuditService.record(ctx, {
      action: archived ? "project.archived" : "project.restored",
      entityType: "project",
      entityId: project.id,
      reason: reason ?? null
    });
  }

  /** Adds a task to the project: an ordinary work item linked by project_id. */
  static async addTask(ctx: ServiceContext, projectId: string, raw: unknown): Promise<WorkItem> {
    const id = assertValidUuid(projectId, "project");
    const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    return WorkItemService.create(ctx, { ...input, projectId: id, listKey: input.listKey ?? "todo" });
  }

  static async setProjectServices(ctx: ServiceContext, projectId: string, serviceIds: string[]): Promise<ProjectDetail> {
    assertActiveActor(ctx.actor);
    const project = await assertProjectManageable(ctx, projectId);
    if (project.archivedAt) throw new AppError("VALIDATION_ERROR", "Restore the project before updating services.", 400);
    const cleanIds = [...new Set(serviceIds.map((id) => assertValidUuid(id, "service")))];
    await ctx.db.from("project_services").delete().eq("project_id", project.id);
    if (cleanIds.length > 0) {
      const svcMeta = await ctx.db.from("services").select("id, department_id, default_manager_id").in("id", cleanIds);
      const metaMap = new Map(((svcMeta.data ?? []) as Row[]).map((s) => [String(s.id), s]));
      await ctx.db.from("project_services").insert(
        cleanIds.map((sid) => {
          const m = metaMap.get(sid);
          return {
            project_id: project.id,
            service_id: sid,
            department_id: (m?.department_id as string | null) ?? null,
            manager_id: (m?.default_manager_id as string | null) ?? project.managerId
          };
        })
      );
    }
    await AuditService.record(ctx, {
      action: "project.services_updated",
      entityType: "project",
      entityId: project.id,
      afterData: { service_ids: cleanIds }
    });
    return this.get(ctx, project.id);
  }

  /**
   * Generates project work items from configured Admin `service_workflow_templates`
   * for the project's linked services, skipping already-created duplicate titles.
   */
  static async allocateTasksFromTemplates(
    ctx: ServiceContext,
    projectId: string,
    opts: { serviceId?: string; defaultOwnerId?: string; reviewerId?: string | null } = {}
  ): Promise<{ created: WorkItem[]; skipped: number }> {
    assertActiveActor(ctx.actor);
    const project = await assertProjectManageable(ctx, projectId);
    if (project.archivedAt || project.status === "completed" || project.status === "cancelled") {
      throw new AppError("VALIDATION_ERROR", "Cannot allocate tasks on an archived or closed project.", 400);
    }

    const detail = await this.get(ctx, project.id);
    const targetServiceIds = opts.serviceId
      ? [assertValidUuid(opts.serviceId, "service")]
      : detail.services.map((s) => s.serviceId).filter((s): s is string => Boolean(s));

    if (targetServiceIds.length === 0) {
      throw new AppError("VALIDATION_ERROR", "Link at least one service to this project before generating workflow tasks.", 400);
    }

    const wfRes = await ctx.db
      .from("service_workflow_templates")
      .select("*")
      .in("service_id", targetServiceIds)
      .eq("is_active", true)
      .order("display_order", { ascending: true });
    const templates = (wfRes.data ?? []) as Row[];
    if (templates.length === 0) {
      return { created: [], skipped: 0 };
    }

    const existingKeys = new Set(
      detail.tasks.map((t) => `${t.serviceId ?? ""}::${t.title.trim().toLowerCase()}`)
    );
    const ownerId = opts.defaultOwnerId ? assertValidUuid(opts.defaultOwnerId, "employee") : project.managerId;
    const reviewerId = opts.reviewerId ? assertValidUuid(opts.reviewerId, "reviewer") : project.managerId;
    const baseMs = Date.now() + 5.5 * 3600_000;

    const created: WorkItem[] = [];
    let skipped = 0;

    for (const tpl of templates) {
      const sid = String(tpl.service_id);
      const title = String(tpl.task_title).trim();
      const key = `${sid}::${title.toLowerCase()}`;
      if (existingKeys.has(key)) {
        skipped += 1;
        continue;
      }
      const dueDays = Math.max(0, Number(tpl.relative_due_days ?? 7));
      const dueDate = new Date(baseMs + dueDays * 86_400_000).toISOString().slice(0, 10);
      const reviewRequired = tpl.review_required !== false;

      const item = await WorkItemService.create(ctx, {
        title,
        description: (tpl.description as string | null) ?? null,
        listKey: "todo",
        itemKind: "task",
        priority: "medium",
        dueDate,
        ownerId,
        projectId: project.id,
        serviceId: sid,
        workType: String(tpl.work_type ?? "general"),
        acceptanceCriteria: (tpl.acceptance_criteria as string | null) ?? null,
        estimatedMinutes: tpl.estimated_minutes == null ? null : Number(tpl.estimated_minutes),
        reviewRequired,
        reviewerId: reviewRequired ? reviewerId : null
      });
      existingKeys.add(key);
      created.push(item);
    }

    return { created, skipped };
  }
}
