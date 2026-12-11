import type { ActorContext } from "@ba/types";
import { AppError } from "@ba/utils";
import {
  ALL_PERMISSION_ACTIONS,
  canPerform,
  canPerformAny,
  CORE_ADMIN_PROTECTED_ACTIONS,
  getPermissionScope,
  PERMISSION_CATALOG,
  PERMISSION_MATRIX,
  type AccessScope,
  type PermissionAction,
  type PermissionCatalogItem
} from "./matrix";

export * from "./resolver";
export * from "./custom-roles";
export * from "./page-registry";
export * from "./feature-registry";

export {
  ALL_PERMISSION_ACTIONS,
  canPerform,
  canPerformAny,
  CORE_ADMIN_PROTECTED_ACTIONS,
  getPermissionScope,
  PERMISSION_CATALOG,
  PERMISSION_MATRIX,
  type AccessScope,
  type PermissionAction,
  type PermissionCatalogItem
};

export function assertActiveActor(actor: ActorContext): void {
  if (actor.employmentStatus !== "active" && actor.employmentStatus !== "on_notice") {
    throw new AppError(
      "ACCOUNT_INACTIVE",
      "Your employee account is inactive or exited and cannot perform this action.",
      403
    );
  }
}

/** True unless Admin Feature Control switched this feature (or a parent / dependency) off for the actor. */
export function isFeatureAvailable(actor: ActorContext, featureKey: string): boolean {
  return !(actor.unavailableFeatures ?? []).includes(featureKey);
}

/** Server-side gate for features that have no permission action of their own (comments, reminders, work, search). */
export function assertFeatureAvailable(actor: ActorContext, featureKey: string): void {
  if (!isFeatureAvailable(actor, featureKey)) {
    throw new AppError("FEATURE_DISABLED", "This feature is turned off for your account. Contact your administrator.", 403);
  }
}

export function requirePermission(actor: ActorContext, action: PermissionAction): AccessScope {
  assertActiveActor(actor);
  const scope = getPermissionScope(actor, action);
  if (scope === "none") {
    throw new AppError(
      "FORBIDDEN",
      `Role "${actor.customRole?.name ?? actor.role}" is not authorized to perform "${action}".`,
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
