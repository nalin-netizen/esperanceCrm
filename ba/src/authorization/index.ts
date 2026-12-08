import type { ActorContext } from "@ba/types";
import { AppError } from "@ba/utils";
import {
  canPerform,
  canPerformAny,
  getPermissionScope,
  PERMISSION_MATRIX,
  type AccessScope,
  type PermissionAction
} from "./matrix";

export { canPerform, canPerformAny, getPermissionScope, PERMISSION_MATRIX, type AccessScope, type PermissionAction };

export function assertActiveActor(actor: ActorContext): void {
  if (actor.employmentStatus !== "active" && actor.employmentStatus !== "on_notice") {
    throw new AppError(
      "ACCOUNT_INACTIVE",
      "Your employee account is inactive or exited and cannot perform this action.",
      403
    );
  }
}

export function requirePermission(actor: ActorContext, action: PermissionAction): AccessScope {
  assertActiveActor(actor);
  const scope = getPermissionScope(actor.role, action);
  if (scope === "none") {
    throw new AppError(
      "FORBIDDEN",
      `Role "${actor.role}" is not authorized to perform "${action}".`,
      403
    );
  }
  return scope;
}

export function requireRecordOwnershipOrScope(
  actor: ActorContext,
  action: PermissionAction,
  record: { ownerId?: string | null; teamId?: string | null }
): void {
  const scope = requirePermission(actor, action);
  if (scope === "all") return;
  if (scope === "team") {
    if (record.teamId && actor.teamId && record.teamId === actor.teamId) return;
    if (record.ownerId && record.ownerId === actor.userId) return;
    throw new AppError("FORBIDDEN", "Record is outside your authorized team scope.", 403);
  }
  if (scope === "own") {
    if (record.ownerId && record.ownerId === actor.userId) return;
    throw new AppError("FORBIDDEN", "You can only access records assigned to or owned by you.", 403);
  }
  throw new AppError("FORBIDDEN", "Insufficient record access permissions.", 403);
}
