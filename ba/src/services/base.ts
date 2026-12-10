import type { SupabaseClient } from "@supabase/supabase-js";
import type { ActorContext } from "@ba/types";
import { AppError } from "@ba/utils";
import { uuidSchema } from "@ba/validation";

export interface ServiceContext {
  actor: ActorContext;
  db: SupabaseClient;
  ipAddress?: string;
  userAgent?: string;
}

/**
 * Upper bound for list screens that are not paginated yet (kanban, HR, onboarding).
 * Explicit and below PostgREST's 1,000-row max so truncation is deliberate.
 */
export const LIST_LIMIT = 500;

export function assertValidUuid(value: string, label = "record"): string {
  const parsed = uuidSchema.safeParse(value);
  if (!parsed.success) {
    throw new AppError("VALIDATION_ERROR", `Invalid ${label} identifier.`, 400);
  }
  return parsed.data;
}

export function assertValidOptionalUuid(value: string | null | undefined, label = "record"): string | undefined {
  if (!value) return undefined;
  return assertValidUuid(value, label);
}

/** Validates a Zod SafeParse return value or throws an AppError("VALIDATION_ERROR", 400). */
export function parseOrThrow<T>(
  result: { success: true; data: T } | { success: false; error: { issues: Array<{ message: string }> } }
): T {
  if (!result.success) {
    throw new AppError("VALIDATION_ERROR", result.error.issues[0]?.message ?? "Invalid input.", 400);
  }
  return result.data;
}

export function assertValidIsoTimestamp(value: string | null | undefined, label = "timestamp"): Date | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError("VALIDATION_ERROR", `Invalid ${label}.`, 400);
  }
  return parsed;
}

/**
 * Resolves all profile IDs belonging to the actor's commercial team (always including the actor).
 * Matches team_id RLS scoping so cross-team commercial data never leaks.
 */
export async function getTeamMemberIds(ctx: ServiceContext): Promise<string[]> {
  if (!ctx.actor.teamId) return [ctx.actor.userId];
  const res = await ctx.db.from("profiles").select("id").eq("team_id", ctx.actor.teamId);
  if (res.error) {
    throw new AppError("DATABASE_ERROR", "Unable to resolve team members.", 500, res.error.message);
  }
  const ids = new Set<string>((res.data ?? []).map((p) => String((p as { id: unknown }).id)));
  ids.add(ctx.actor.userId);
  return Array.from(ids);
}

/**
 * Resolves all non-archived employee IDs supervised by the actor via team membership
 * OR direct reporting hierarchy (`reporting_manager_id`), always including the actor.
 * Used for Manager execution views, work items, and daily updates across any department/role.
 */
export async function getManagedEmployeeIds(ctx: ServiceContext): Promise<string[]> {
  const [teamRes, reportRes] = await Promise.all([
    ctx.actor.teamId
      ? ctx.db.from("profiles").select("id").eq("team_id", ctx.actor.teamId).is("archived_at", null)
      : Promise.resolve({ data: [] as Array<{ id: unknown }>, error: null }),
    ctx.db.from("profiles").select("id").eq("reporting_manager_id", ctx.actor.userId).is("archived_at", null)
  ]);
  if (teamRes.error || reportRes.error) {
    throw new AppError(
      "DATABASE_ERROR",
      "Unable to resolve managed employees.",
      500,
      teamRes.error?.message || reportRes.error?.message
    );
  }
  const ids = new Set<string>([ctx.actor.userId]);
  for (const p of [...(teamRes.data ?? []), ...(reportRes.data ?? [])]) {
    ids.add(String((p as { id: unknown }).id));
  }
  return Array.from(ids);
}

export function unwrapSupabaseError<T>(
  result: { data: T | null; error: { message: string; code?: string } | null },
  fallbackMessage: string
): T {
  if (result.error) {
    if (result.error.code === "23505") {
      throw new AppError("CONFLICT", "A conflicting record already exists.", 409);
    }
    if (result.error.code === "42501") {
      throw new AppError("FORBIDDEN", "Database access policy denied this operation.", 403);
    }
    // PGRST116: `.single()` matched zero rows, i.e. the record does not exist or RLS hides it.
    // That is a 404 for the caller, not a server fault.
    if (result.error.code === "PGRST116") {
      throw new AppError("NOT_FOUND", fallbackMessage, 404);
    }
    if (result.error.code === "23514" && /active Admin/i.test(result.error.message)) {
      throw new AppError("LAST_ADMIN", "At least one active Admin account must remain.", 409);
    }
    throw new AppError("DATABASE_ERROR", fallbackMessage, 500, result.error.message);
  }
  if (result.data === null) {
    throw new AppError("NOT_FOUND", fallbackMessage, 404);
  }
  return result.data;
}
