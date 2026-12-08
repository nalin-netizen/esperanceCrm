import type { ServiceContext } from "./base";
import { requirePermission } from "@ba/authorization";
import { assertValidOptionalUuid, unwrapSupabaseError } from "./base";

export interface AuditEntryInput {
  action: string;
  entityType: string;
  entityId?: string | null;
  reason?: string | null;
  beforeData?: Record<string, unknown> | null;
  afterData?: Record<string, unknown> | null;
}

export class AuditService {
  static async record(ctx: ServiceContext, entry: AuditEntryInput): Promise<void> {
    const { error } = await ctx.db.from("audit_log").insert({
      actor_id: ctx.actor.userId,
      actor_role: ctx.actor.role,
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: entry.entityId ?? null,
      reason: entry.reason ?? null,
      before_data: entry.beforeData ?? null,
      after_data: entry.afterData ?? null,
      ip_address: ctx.ipAddress ?? null,
      user_agent: ctx.userAgent ?? null
    });
    if (error) {
      // Never swallow audit failures silently for compliance-critical mutations
      throw new Error(`Audit log insert failed: ${error.message}`);
    }
  }

  static async list(
    ctx: ServiceContext,
    filters: { entityType?: string; actorId?: string; page?: number; pageSize?: number }
  ) {
    requirePermission(ctx.actor, "audit:read");
    assertValidOptionalUuid(filters.actorId, "actor");
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    let query = ctx.db
      .from("audit_log")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to);

    if (ctx.actor.role === "ops_manager") {
      query = query.not("entity_type", "in", "(employee_private,employee_document)");
    } else if (ctx.actor.role === "hr") {
      query = query.in("entity_type", [
        "profile",
        "employee_document",
        "employee_private",
        "candidate",
        "job_opening",
        "interview"
      ]);
    }

    if (filters.entityType) query = query.eq("entity_type", filters.entityType);
    if (filters.actorId) query = query.eq("actor_id", filters.actorId);

    const res = await query;
    return {
      items: unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load audit logs"),
      total: res.count ?? 0,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil((res.count ?? 0) / pageSize))
    };
  }
}
