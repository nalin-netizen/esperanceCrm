import { assertActiveActor, assertFeatureAvailable, resolveFeatureAvailability } from "@ba/authorization";
import { AppError } from "@ba/utils";
import {
  createReminderSchema,
  snoozeReminderSchema,
  updateReminderSchema,
  type ReminderEntityType,
  type ReminderStatus
} from "@ba/validation";
import { AuditService } from "./audit.service";
import { assertValidUuid, LIST_LIMIT, parseOrThrow, type ServiceContext } from "./base";
import { assertCrmEntityAccess, isRecordParticipant } from "./crm-access";
import { NotificationService } from "./notification.service";
import { PermissionService } from "./permission.service";

type Row = Record<string, unknown>;

const MANAGER_CHAIN_DEPTH = 8;

export interface Reminder {
  id: string;
  title: string;
  notes: string | null;
  remindAt: string;
  /** When it is next due: snoozed_until while snoozed, else remind_at. */
  dueAt: string;
  status: ReminderStatus;
  snoozedUntil: string | null;
  completedAt: string | null;
  ownerId: string;
  ownerName: string;
  createdBy: string;
  createdByName: string;
  relatedEntityType: ReminderEntityType;
  relatedEntityId: string;
  overdue: boolean;
  canManage: boolean;
}

export interface ReminderListFilters {
  /** mine = reminders I own; team = reminders owned by people I manage (Admin/Ops: everyone). */
  view?: "mine" | "team";
  status?: ReminderStatus | "open" | "all";
  entityType?: ReminderEntityType;
  entityId?: string;
}

const SELECT =
  "id, owner_id, created_by, related_entity_type, related_entity_id, title, notes, remind_at, status, snoozed_until, completed_at, notified_at, archived_at, created_at, updated_at";

function isOrgWide(ctx: ServiceContext) {
  return ctx.actor.role === "admin" || ctx.actor.role === "ops_manager";
}

/**
 * Follow-ups and reminders on CRM records and projects (table reminders,
 * migration 0033). Owners, creators, the owner's managers and Admin/Ops can
 * manage a reminder; due reminders are notified by the scheduled job
 * `reminders_due_dispatch`, not by the browser.
 */
export class ReminderService {
  /** Everyone below the actor in the reporting line (direct and indirect reports). */
  static async reportIds(ctx: ServiceContext): Promise<string[]> {
    const found = new Set<string>();
    let frontier = [ctx.actor.userId];
    for (let depth = 0; frontier.length && depth < MANAGER_CHAIN_DEPTH; depth++) {
      const res = await ctx.db.from("profiles").select("id").in("reporting_manager_id", frontier).is("archived_at", null);
      if (res.error) throw new AppError("DATABASE_ERROR", "Unable to resolve your reports.", 500, res.error.message);
      frontier = ((res.data ?? []) as Row[]).map((r) => String(r.id)).filter((id) => !found.has(id) && id !== ctx.actor.userId);
      frontier.forEach((id) => found.add(id));
    }
    return [...found];
  }

  private static async isManagerOf(ctx: ServiceContext, userId: string): Promise<boolean> {
    let current: string | null = userId;
    for (let depth = 0; current && depth < MANAGER_CHAIN_DEPTH; depth++) {
      const res: { data: unknown } = await ctx.db.from("profiles").select("reporting_manager_id").eq("id", current).maybeSingle();
      const next: string | null = ((res.data as Row | null)?.reporting_manager_id as string | null) ?? null;
      if (next === ctx.actor.userId) return true;
      current = next;
    }
    return false;
  }

  private static async canManage(ctx: ServiceContext, row: Row): Promise<boolean> {
    const me = ctx.actor.userId;
    if (row.owner_id === me || row.created_by === me || isOrgWide(ctx)) return true;
    return this.isManagerOf(ctx, String(row.owner_id));
  }

  private static async toReminders(ctx: ServiceContext, rows: Row[], reports?: Set<string>): Promise<Reminder[]> {
    const ids = [...new Set(rows.flatMap((r) => [String(r.owner_id), String(r.created_by)]))];
    const names = new Map<string, string>();
    if (ids.length) {
      const pr = await ctx.db.from("profiles").select("id, full_name").in("id", ids);
      for (const p of (pr.data ?? []) as Row[]) names.set(String(p.id), String(p.full_name));
    }
    const now = Date.now();
    const me = ctx.actor.userId;
    return rows.map((r) => {
      const status = r.status as ReminderStatus;
      const dueAt = String(status === "snoozed" && r.snoozed_until ? r.snoozed_until : r.remind_at);
      const open = status === "pending" || status === "snoozed";
      return {
        id: String(r.id),
        title: String(r.title),
        notes: (r.notes as string | null) ?? null,
        remindAt: String(r.remind_at),
        dueAt,
        status,
        snoozedUntil: (r.snoozed_until as string | null) ?? null,
        completedAt: (r.completed_at as string | null) ?? null,
        ownerId: String(r.owner_id),
        ownerName: names.get(String(r.owner_id)) ?? "Employee",
        createdBy: String(r.created_by),
        createdByName: names.get(String(r.created_by)) ?? "Employee",
        relatedEntityType: r.related_entity_type as ReminderEntityType,
        relatedEntityId: String(r.related_entity_id),
        overdue: open && new Date(dueAt).getTime() < now,
        canManage:
          r.owner_id === me || r.created_by === me || isOrgWide(ctx) || Boolean(reports?.has(String(r.owner_id)))
      };
    });
  }

  static async list(ctx: ServiceContext, filters: ReminderListFilters = {}): Promise<Reminder[]> {
    assertFeatureAvailable(ctx.actor, "reminders");
    assertActiveActor(ctx.actor);
    let query = ctx.db.from("reminders").select(SELECT).is("archived_at", null).limit(LIST_LIMIT);
    const reports = new Set(isOrgWide(ctx) ? [] : await this.reportIds(ctx));

    if (filters.entityType && filters.entityId) {
      await assertCrmEntityAccess(ctx, filters.entityType, filters.entityId);
      query = query.eq("related_entity_type", filters.entityType).eq("related_entity_id", filters.entityId);
      if (!isOrgWide(ctx)) query = query.in("owner_id", [ctx.actor.userId, ...reports]);
    } else if (filters.view === "team") {
      if (isOrgWide(ctx)) {
        query = query.neq("owner_id", ctx.actor.userId);
      } else {
        if (!reports.size) return [];
        query = query.in("owner_id", [...reports]);
      }
    } else {
      query = query.eq("owner_id", ctx.actor.userId);
    }

    const status = filters.status ?? "open";
    if (status === "open") query = query.in("status", ["pending", "snoozed"]);
    else if (status !== "all") query = query.eq("status", status);

    const res = await query.order("remind_at", { ascending: true });
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load reminders.", 500, res.error.message);
    const reminders = await this.toReminders(ctx, (res.data ?? []) as Row[], reports);
    return reminders.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  }

  private static async getRow(ctx: ServiceContext, rawId: string): Promise<Row> {
    const id = assertValidUuid(rawId, "reminder");
    const res = await ctx.db.from("reminders").select(SELECT).eq("id", id).maybeSingle();
    const row = res.data as Row | null;
    if (!row || row.archived_at) throw new AppError("NOT_FOUND", "Reminder not found.", 404);
    if (!(await this.canManage(ctx, row))) {
      throw new AppError("FORBIDDEN", "You can't change this reminder.", 403);
    }
    return row;
  }

  private static async assertOwnerAllowed(ctx: ServiceContext, ownerId: string, entityType: ReminderEntityType, entityId: string) {
    if (ownerId === ctx.actor.userId) return;
    const target = await ctx.db.from("profiles").select("id, employment_status").eq("id", ownerId).maybeSingle();
    const row = target.data as Row | null;
    if (!row) throw new AppError("VALIDATION_ERROR", "Choose who the reminder is for.", 400);
    if (row.employment_status !== "active" && row.employment_status !== "on_notice") {
      throw new AppError("VALIDATION_ERROR", "Reminders can only be assigned to active employees.", 400);
    }
    if (!isOrgWide(ctx) && !(await this.isManagerOf(ctx, ownerId))) {
      throw new AppError("FORBIDDEN", "You can only set reminders for yourself or people who report to you.", 403);
    }
    const summary = await assertCrmEntityAccess(ctx, entityType, entityId);
    if (!(await isRecordParticipant(ctx, summary, ownerId))) {
      throw new AppError("VALIDATION_ERROR", "That employee doesn't work on this record, so they can't get a reminder for it.", 400);
    }
  }

  private static async update(ctx: ServiceContext, row: Row, patch: Row): Promise<Reminder> {
    const res = await ctx.db.from("reminders").update(patch).eq("id", row.id).select(SELECT).single();
    if (res.error || !res.data) throw new AppError("DATABASE_ERROR", "Unable to update the reminder.", 500, res.error?.message);
    // getRow already verified the actor may manage it.
    const [reminder] = await this.toReminders(ctx, [res.data as Row], new Set([String((res.data as Row).owner_id)]));
    return reminder!;
  }

  static async create(ctx: ServiceContext, raw: unknown): Promise<Reminder> {
    assertFeatureAvailable(ctx.actor, "reminders");
    assertActiveActor(ctx.actor);
    const input = parseOrThrow(createReminderSchema.safeParse(raw));
    const summary = await assertCrmEntityAccess(ctx, input.relatedEntityType, input.relatedEntityId);
    const ownerId = input.ownerId ?? ctx.actor.userId;
    await this.assertOwnerAllowed(ctx, ownerId, input.relatedEntityType, input.relatedEntityId);

    const res = await ctx.db
      .from("reminders")
      .insert({
        owner_id: ownerId,
        created_by: ctx.actor.userId,
        related_entity_type: input.relatedEntityType,
        related_entity_id: input.relatedEntityId,
        title: input.title,
        notes: input.notes?.trim() ? input.notes.trim() : null,
        remind_at: new Date(input.remindAt).toISOString(),
        status: "pending"
      })
      .select(SELECT)
      .single();
    if (res.error || !res.data) {
      if ((res.error as { code?: string } | null)?.code === "42501") {
        throw new AppError("FORBIDDEN", "You can't set a reminder for that employee.", 403);
      }
      throw new AppError("DATABASE_ERROR", "Unable to create the reminder.", 500, res.error?.message);
    }
    const row = res.data as Row;
    if (ownerId !== ctx.actor.userId) {
      await NotificationService.dispatch(ctx, {
        recipientId: ownerId,
        category: "reminders",
        eventType: "reminder_assigned",
        title: "New reminder for you",
        message: `${ctx.actor.fullName} set a reminder "${input.title}" on ${summary.label}.`,
        entityType: input.relatedEntityType,
        entityId: input.relatedEntityId,
        actionPath: "/reminders"
      }).catch(() => false);
    }
    const [reminder] = await this.toReminders(ctx, [row]);
    return reminder!;
  }

  /** Edit title/notes, reschedule (resets snooze and notification) or reassign. */
  static async edit(ctx: ServiceContext, reminderId: string, raw: unknown): Promise<Reminder> {
    assertFeatureAvailable(ctx.actor, "reminders");
    assertActiveActor(ctx.actor);
    const input = parseOrThrow(updateReminderSchema.safeParse(raw));
    const row = await this.getRow(ctx, reminderId);
    const patch: Row = {};
    if (input.title !== undefined) patch.title = input.title;
    if (input.notes !== undefined) patch.notes = input.notes?.trim() ? input.notes.trim() : null;
    if (input.remindAt !== undefined) {
      if (row.status === "completed" || row.status === "cancelled") {
        throw new AppError("VALIDATION_ERROR", "Reopen the reminder before rescheduling it.", 400);
      }
      patch.remind_at = new Date(input.remindAt).toISOString();
      patch.status = "pending";
      patch.snoozed_until = null;
      patch.notified_at = null;
    }
    if (input.ownerId !== undefined && input.ownerId !== row.owner_id) {
      await this.assertOwnerAllowed(ctx, input.ownerId, row.related_entity_type as ReminderEntityType, String(row.related_entity_id));
      patch.owner_id = input.ownerId;
    }
    const updated = await this.update(ctx, row, patch);
    if (patch.owner_id) {
      await AuditService.record(ctx, {
        action: "reminder.reassigned",
        entityType: "reminder",
        entityId: String(row.id),
        beforeData: { owner_id: row.owner_id },
        afterData: { owner_id: patch.owner_id }
      });
      if (patch.owner_id !== ctx.actor.userId) {
        await NotificationService.dispatch(ctx, {
          recipientId: String(patch.owner_id),
          category: "reminders",
          eventType: "reminder_assigned",
          title: "Reminder reassigned to you",
          message: `${ctx.actor.fullName} reassigned the reminder "${updated.title}" to you.`,
          entityType: String(row.related_entity_type),
          entityId: String(row.related_entity_id),
          actionPath: "/reminders"
        }).catch(() => false);
      }
    }
    return updated;
  }

  static async snooze(ctx: ServiceContext, reminderId: string, raw: unknown): Promise<Reminder> {
    assertFeatureAvailable(ctx.actor, "reminders");
    assertActiveActor(ctx.actor);
    const input = parseOrThrow(snoozeReminderSchema.safeParse(raw));
    const row = await this.getRow(ctx, reminderId);
    if (row.status !== "pending" && row.status !== "snoozed") {
      throw new AppError("VALIDATION_ERROR", "Only open reminders can be snoozed.", 400);
    }
    const until = new Date(Date.now() + input.minutes * 60_000).toISOString();
    return this.update(ctx, row, { status: "snoozed", snoozed_until: until, notified_at: null });
  }

  static async complete(ctx: ServiceContext, reminderId: string): Promise<Reminder> {
    assertFeatureAvailable(ctx.actor, "reminders");
    assertActiveActor(ctx.actor);
    const row = await this.getRow(ctx, reminderId);
    if (row.status === "completed") throw new AppError("CONFLICT", "This reminder is already completed.", 409);
    if (row.status === "cancelled") throw new AppError("VALIDATION_ERROR", "Cancelled reminders can't be completed.", 400);
    return this.update(ctx, row, { status: "completed", completed_at: new Date().toISOString(), snoozed_until: null });
  }

  static async cancel(ctx: ServiceContext, reminderId: string): Promise<Reminder> {
    assertFeatureAvailable(ctx.actor, "reminders");
    assertActiveActor(ctx.actor);
    const row = await this.getRow(ctx, reminderId);
    if (row.status === "completed" || row.status === "cancelled") {
      throw new AppError("VALIDATION_ERROR", "Only open reminders can be cancelled.", 400);
    }
    return this.update(ctx, row, { status: "cancelled", snoozed_until: null });
  }

  static async reopen(ctx: ServiceContext, reminderId: string): Promise<Reminder> {
    assertFeatureAvailable(ctx.actor, "reminders");
    assertActiveActor(ctx.actor);
    const row = await this.getRow(ctx, reminderId);
    if (row.status === "pending" || row.status === "snoozed") return (await this.toReminders(ctx, [row]))[0]!;
    return this.update(ctx, row, { status: "pending", completed_at: null, snoozed_until: null, notified_at: null });
  }

  /** Permanently deletes a reminder. Only its owner, creator or Admin may do so. */
  static async remove(ctx: ServiceContext, reminderId: string): Promise<void> {
    assertFeatureAvailable(ctx.actor, "reminders");
    assertActiveActor(ctx.actor);
    const row = await this.getRow(ctx, reminderId);
    const me = ctx.actor.userId;
    if (row.owner_id !== me && row.created_by !== me && ctx.actor.role !== "admin") {
      throw new AppError("FORBIDDEN", "Only the owner or creator can delete this reminder. Cancel it instead.", 403);
    }
    const res = await ctx.db.from("reminders").delete().eq("id", row.id);
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to delete the reminder.", 500, res.error.message);
    await AuditService.record(ctx, {
      action: "reminder.deleted",
      entityType: "reminder",
      entityId: String(row.id),
      beforeData: { owner_id: row.owner_id, title: row.title, remind_at: row.remind_at, status: row.status }
    });
  }

  /**
   * Scheduled job body (service-role context): notifies owners of reminders
   * that are now due. Idempotent: each reminder is notified once per due time
   * (dedupe key + notified_at), so overlapping or retried runs send nothing twice,
   * and a missed run is caught up by the next one.
   */
  static async dispatchDue(ctx: ServiceContext, now: Date = new Date()): Promise<number> {
    const nowIso = now.toISOString();
    const res = await ctx.db
      .from("reminders")
      .select(SELECT)
      .is("archived_at", null)
      .is("notified_at", null)
      .in("status", ["pending", "snoozed"])
      .order("remind_at", { ascending: true })
      .limit(LIST_LIMIT);
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load due reminders.", 500, res.error.message);

    // Feature Control: skip owners for whom Reminders is switched off (org,
    // role, department, team or employee). Their reminders stay due and are
    // sent if the feature is switched back on.
    const dueRows = ((res.data ?? []) as Row[]).filter(
      (row) => String(row.status === "snoozed" && row.snoozed_until ? row.snoozed_until : row.remind_at) <= nowIso
    );
    const featureRows = dueRows.length ? await PermissionService.loadFeatureRows(ctx.db) : [];
    const ownerAllowed = new Map<string, boolean>();
    if (featureRows.length) {
      const ownerIds = [...new Set(dueRows.map((r) => String(r.owner_id)))];
      const pr = await ctx.db.from("profiles").select("id, role, team_id, department_id").in("id", ownerIds);
      for (const p of (pr.data ?? []) as Row[]) {
        const status = resolveFeatureAvailability(featureRows, {
          userId: String(p.id),
          role: String(p.role),
          teamId: p.team_id ? String(p.team_id) : null,
          departmentId: p.department_id ? String(p.department_id) : null
        });
        ownerAllowed.set(String(p.id), status.get("reminders")?.available !== false);
      }
    }

    let sent = 0;
    for (const row of dueRows) {
      const dueAt = String(row.status === "snoozed" && row.snoozed_until ? row.snoozed_until : row.remind_at);
      if (ownerAllowed.get(String(row.owner_id)) === false) continue;
      const created = await NotificationService.dispatch(ctx, {
        recipientId: String(row.owner_id),
        category: "reminders",
        eventType: "reminder_due",
        title: `Reminder: ${String(row.title)}`,
        message: "A reminder you set is due now.",
        entityType: String(row.related_entity_type),
        entityId: String(row.related_entity_id),
        actionPath: "/reminders",
        dedupeKey: `reminder_due:${String(row.id)}:${dueAt}`
      });
      await ctx.db.from("reminders").update({ notified_at: nowIso }).eq("id", row.id).is("notified_at", null);
      if (created) sent += 1;
    }
    return sent;
  }
}
