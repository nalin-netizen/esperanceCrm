"use client";

import * as React from "react";
import { canPerform, canPerformAny, type ActorContext, type AppRole, type PermissionAction } from "@esperance/ba/shared-core";

const ActorContextReact = React.createContext<ActorContext | null>(null);

export function ActorProvider({ actor, children }: { actor: ActorContext; children: React.ReactNode }) {
  return <ActorContextReact.Provider value={actor}>{children}</ActorContextReact.Provider>;
}

export function useActor(): ActorContext | null {
  return React.useContext(ActorContextReact);
}

/**
 * Reusable client-side UI visibility gate.
 * Note: UI hiding improves UX only; route guards, server actions, APIs, and
 * PostgreSQL RLS remain the authoritative security boundaries.
 */
export function PermissionGuard({
  allowed,
  requiredAction,
  requiredAnyAction,
  allowedRoles,
  fallback = null,
  children
}: {
  allowed?: boolean;
  requiredAction?: PermissionAction;
  requiredAnyAction?: PermissionAction[];
  allowedRoles?: readonly AppRole[];
  fallback?: React.ReactNode;
  children: React.ReactNode;
}) {
  const actor = useActor();

  if (allowed === false) return <>{fallback}</>;
  if (!actor) return allowed ? <>{children}</> : <>{fallback}</>;

  if (allowedRoles && !allowedRoles.includes(actor.role)) {
    return <>{fallback}</>;
  }
  if (requiredAction && !canPerform(actor, requiredAction)) {
    return <>{fallback}</>;
  }
  if (requiredAnyAction && requiredAnyAction.length > 0 && !canPerformAny(actor, requiredAnyAction)) {
    return <>{fallback}</>;
  }

  return <>{children}</>;
}

export { PermissionGuard as CanAccess, PermissionGuard as AuthorizedAction };
