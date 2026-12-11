import { requirePermission, requireRecordOwnershipOrScope } from "@ba/authorization";
import type { PermissionAction } from "@ba/authorization";
import { AppError } from "@ba/utils";
import type { ReminderEntityType } from "@ba/validation";
import { routes } from "../config/terminology";
import { assertValidUuid, type ServiceContext } from "./base";

type Row = Record<string, unknown>;

/**
 * What the caller may know about a record it has been allowed to open:
 * a display label, the page that shows it, and the people who take part in it
 * (used to decide who is notified and who may be mentioned).
 */
export interface CrmEntitySummary {
  entityType: ReminderEntityType;
  entityId: string;
  label: string;
  path: string;
  teamId: string | null;
  participantIds: string[];
}

async function loadRow(ctx: ServiceContext, table: string, columns: string, id: string, notFound: string): Promise<Row> {
  const res = await ctx.db.from(table).select(columns).eq("id", id).maybeSingle();
  if (res.error) throw new AppError("DATABASE_ERROR", notFound, 500, res.error.message);
  if (!res.data) throw new AppError("NOT_FOUND", notFound, 404);
  return res.data as unknown as Row;
}

function str(v: unknown): string | null {
  return v === null || v === undefined || v === "" ? null : String(v);
}

function uniq(ids: Array<string | null>): string[] {
  return [...new Set(ids.filter((x): x is string => Boolean(x)))];
}

/** Commercial records (deals, proposals) need own/team/all scope: SDR "limited" is not enough. */
function requireCommercialScope(ctx: ServiceContext, action: PermissionAction) {
  const scope = requirePermission(ctx.actor, action);
  if (scope === "limited") {
    throw new AppError("FORBIDDEN", "Commercial records are outside your access scope.", 403);
  }
}

async function projectAccess(ctx: ServiceContext, projectId: string): Promise<CrmEntitySummary> {
  const scope = requirePermission(ctx.actor, "project:read");
  const p = await loadRow(
    ctx,
    "projects",
    "id, project_code, name, manager_id, team_id, created_by, archived_at",
    projectId,
    "Project not found or inaccessible."
  );
  const managerId = str(p.manager_id);
  const teamId = str(p.team_id);
  const me = ctx.actor.userId;
  let allowed = scope === "all" || managerId === me || str(p.created_by) === me;
  if (!allowed && scope === "team" && teamId && teamId === ctx.actor.teamId) allowed = true;
  if (!allowed) {
    const mine = await ctx.db
      .from("work_items")
      .select("id")
      .eq("project_id", projectId)
      .eq("owner_id", me)
      .is("archived_at", null)
      .limit(1);
    allowed = ((mine.data ?? []) as Row[]).length > 0;
  }
  if (!allowed) throw new AppError("FORBIDDEN", "This project is outside your access scope.", 403);
  return {
    entityType: "project",
    entityId: projectId,
    label: `${String(p.project_code ?? "Project")} · ${String(p.name ?? "")}`.trim(),
    path: `/projects/${projectId}`,
    teamId,
    participantIds: uniq([managerId, str(p.created_by)])
  };
}

/**
 * Service-level access check for a CRM or project record. RLS enforces the
 * same rule in the database (can_access_crm_entity, migration 0033); this
 * gives a clear 403/404 and covers the local development store, which has
 * no RLS.
 */
export async function assertCrmEntityAccess(
  ctx: ServiceContext,
  entityType: ReminderEntityType,
  rawId: string
): Promise<CrmEntitySummary> {
  const entityId = assertValidUuid(rawId, entityType);

  switch (entityType) {
    case "lead": {
      requirePermission(ctx.actor, "lead:read");
      const l = await loadRow(
        ctx,
        "leads",
        "id, lead_code, company_name, current_handler_id, original_generator_id, team_id",
        entityId,
        "Lead not found or inaccessible."
      );
      requireRecordOwnershipOrScope(ctx.actor, "lead:read", { ownerId: str(l.current_handler_id), teamId: str(l.team_id) });
      return {
        entityType,
        entityId,
        label: `${String(l.lead_code ?? "Lead")} · ${String(l.company_name ?? "")}`.trim(),
        path: routes.lead({ id: entityId, code: str(l.lead_code) }),
        teamId: str(l.team_id),
        participantIds: uniq([str(l.current_handler_id), str(l.original_generator_id)])
      };
    }
    case "client": {
      const scope = requirePermission(ctx.actor, "client:read");
      const c = await loadRow(
        ctx,
        "clients",
        "id, client_code, company_name, current_handler_id, original_generator_id, team_id",
        entityId,
        "Client not found or inaccessible."
      );
      if (scope === "limited") {
        if (str(c.current_handler_id) !== ctx.actor.userId && str(c.original_generator_id) !== ctx.actor.userId) {
          throw new AppError("FORBIDDEN", "This client is outside your access scope.", 403);
        }
      } else {
        requireRecordOwnershipOrScope(ctx.actor, "client:read", { ownerId: str(c.current_handler_id), teamId: str(c.team_id) });
      }
      return {
        entityType,
        entityId,
        label: `${String(c.client_code ?? "Client")} · ${String(c.company_name ?? "")}`.trim(),
        path: routes.client({ id: entityId, code: str(c.client_code) }),
        teamId: str(c.team_id),
        participantIds: uniq([str(c.current_handler_id), str(c.original_generator_id)])
      };
    }
    case "deal": {
      requireCommercialScope(ctx, "deal:read");
      const d = await loadRow(ctx, "deals", "id, deal_code, title, owner_id, team_id", entityId, "Deal not found or inaccessible.");
      requireRecordOwnershipOrScope(ctx.actor, "deal:read", { ownerId: str(d.owner_id), teamId: str(d.team_id) });
      return {
        entityType,
        entityId,
        label: `${String(d.deal_code ?? "Deal")} · ${String(d.title ?? "")}`.trim(),
        path: `/deals?deal=${entityId}`,
        teamId: str(d.team_id),
        participantIds: uniq([str(d.owner_id)])
      };
    }
    case "proposal": {
      requireCommercialScope(ctx, "deal:read");
      const pr = await loadRow(ctx, "proposals", "id, title, version, deal_id, uploaded_by", entityId, "Proposal not found or inaccessible.");
      const d = await loadRow(ctx, "deals", "id, owner_id, team_id", String(pr.deal_id), "Proposal not found or inaccessible.");
      requireRecordOwnershipOrScope(ctx.actor, "deal:read", { ownerId: str(d.owner_id), teamId: str(d.team_id) });
      return {
        entityType,
        entityId,
        label: `${String(pr.title ?? "Proposal")} (v${String(pr.version ?? 1)})`,
        path: `/proposals?proposal=${entityId}`,
        teamId: str(d.team_id),
        participantIds: uniq([str(d.owner_id), str(pr.uploaded_by)])
      };
    }
    case "meeting": {
      requirePermission(ctx.actor, "meeting:manage");
      const m = await loadRow(ctx, "meetings", "id, title, lead_id, organizer_id", entityId, "Meeting not found or inaccessible.");
      if (str(m.organizer_id) !== ctx.actor.userId) {
        // Otherwise the caller needs access to the meeting's lead.
        await assertCrmEntityAccess(ctx, "lead", String(m.lead_id));
      }
      return {
        entityType,
        entityId,
        label: String(m.title ?? "Meeting"),
        path: `/meetings?meeting=${entityId}`,
        teamId: null,
        participantIds: uniq([str(m.organizer_id)])
      };
    }
    case "project":
      return projectAccess(ctx, entityId);
    default:
      throw new AppError("VALIDATION_ERROR", "Unsupported record type.", 400);
  }
}

/**
 * Whether `userId` already takes part in the record (owner, handler, team,
 * project member) or holds organisation-wide CRM access. Mentions are limited
 * to these people so a mention never exposes a record to someone new.
 */
export async function isRecordParticipant(ctx: ServiceContext, summary: CrmEntitySummary, userId: string): Promise<boolean> {
  if (summary.participantIds.includes(userId)) return true;
  const res = await ctx.db
    .from("profiles")
    .select("id, role, team_id, reporting_manager_id, employment_status")
    .eq("id", userId)
    .maybeSingle();
  const p = res.data as Row | null;
  if (!p) return false;
  if (p.employment_status !== "active" && p.employment_status !== "on_notice") return false;
  if (p.role === "admin" || p.role === "ops_manager") return true;
  if (summary.teamId && str(p.team_id) === summary.teamId && p.role !== "hr") return true;
  // Managers of a participant.
  if (summary.participantIds.length) {
    const reports = await ctx.db
      .from("profiles")
      .select("id")
      .in("id", summary.participantIds)
      .eq("reporting_manager_id", userId)
      .limit(1);
    if (((reports.data ?? []) as Row[]).length > 0) return true;
  }
  if (summary.entityType === "project") {
    const work = await ctx.db
      .from("work_items")
      .select("id")
      .eq("project_id", summary.entityId)
      .eq("owner_id", userId)
      .is("archived_at", null)
      .limit(1);
    if (((work.data ?? []) as Row[]).length > 0) return true;
  }
  return false;
}

export interface ManageableProject {
  id: string;
  projectCode: string;
  name: string;
  managerId: string;
  teamId: string | null;
  clientId: string;
  status: string;
  archivedAt: string | null;
}

/**
 * The actor may run the project: Admin/Ops (project:manage "all"), its
 * project manager, or a Manager whose team owns it. Mirrors projects_update RLS.
 */
export async function assertProjectManageable(ctx: ServiceContext, rawId: string): Promise<ManageableProject> {
  const projectId = assertValidUuid(rawId, "project");
  const p = await loadRow(
    ctx,
    "projects",
    "id, project_code, name, manager_id, team_id, client_id, status, archived_at",
    projectId,
    "Project not found or inaccessible."
  );
  const managerId = String(p.manager_id);
  const teamId = str(p.team_id);
  const isManager = managerId === ctx.actor.userId;
  if (!isManager) {
    const scope = requirePermission(ctx.actor, "project:manage");
    const teamOk = scope === "team" && Boolean(teamId) && teamId === ctx.actor.teamId;
    if (scope !== "all" && !teamOk) {
      throw new AppError("FORBIDDEN", "Only the project manager or an authorized manager can change this project.", 403);
    }
  }
  return {
    id: projectId,
    projectCode: String(p.project_code ?? ""),
    name: String(p.name ?? ""),
    managerId,
    teamId,
    clientId: String(p.client_id),
    status: String(p.status),
    archivedAt: str(p.archived_at)
  };
}
