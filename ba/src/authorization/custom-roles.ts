/**
 * Custom (dynamic) role model.
 *
 * Custom roles are created by Admin at runtime. Each one grants a set of
 * permission actions with a record scope, and is assigned to employees. The
 * employee's `profiles.role` stays as their template role (used by database
 * RLS as a defence-in-depth floor); the custom role replaces the template's
 * application permissions entirely, so anything it does not grant is denied.
 */
import type { AccessScope, AppRole } from "../types";
import { ALL_PERMISSION_ACTIONS, CORE_ADMIN_PROTECTED_ACTIONS, PERMISSION_CATALOG, type PermissionAction } from "./matrix";

/** Business-level record scopes offered when configuring a role. */
export const RECORD_SCOPES = ["own", "assigned", "direct_reports", "team", "department", "selected", "org"] as const;
export type RecordScope = (typeof RECORD_SCOPES)[number];

export const RECORD_SCOPE_LABELS: Record<RecordScope, string> = {
  own: "Own records",
  assigned: "Assigned to them",
  direct_reports: "Direct reports",
  team: "Team",
  department: "Department",
  selected: "Selected records only",
  org: "Whole organisation"
};

/**
 * Enforcement mapping onto the scopes the services and RLS understand today.
 * Every mapping is equal or NARROWER than the business scope (fail closed):
 * "department" is enforced as team until department-level filters exist.
 */
export const RECORD_SCOPE_ENFORCEMENT: Record<RecordScope, AccessScope> = {
  own: "own",
  assigned: "own",
  direct_reports: "team",
  team: "team",
  department: "team",
  selected: "limited",
  org: "all"
};

export function recordScopeToAccessScope(scope: RecordScope): AccessScope {
  return RECORD_SCOPE_ENFORCEMENT[scope];
}

/** Sensitive fields are gated by dedicated actions; listed separately in the role editor. */
export const SENSITIVE_FIELD_PERMISSIONS: Array<{ field: string; label: string; action: PermissionAction }> = [
  { field: "salary", label: "Salary & compensation", action: "salary:read" },
  { field: "bank_full", label: "Full bank account number", action: "bank:read_full" },
  { field: "private_profile", label: "Private profile (PAN, Aadhaar, DOB, address)", action: "employee:read_private" },
  { field: "payroll", label: "Payroll runs", action: "payroll:read" },
  { field: "client_commercial", label: "Client commercial terms", action: "client:read_commercial" }
];

/** Actions a custom role may never grant (reserved to the protected Admin role). */
export const CUSTOM_ROLE_FORBIDDEN_ACTIONS: ReadonlySet<PermissionAction> = CORE_ADMIN_PROTECTED_ACTIONS;

export interface CustomRolePermission {
  action: PermissionAction;
  scope: RecordScope;
}

export interface CustomRoleDefinition {
  id: string;
  key: string;
  name: string;
  description: string;
  /** Template role an assignee keeps in `profiles.role` (RLS floor). */
  templateRole: AppRole;
  status: "active" | "archived";
  permissions: CustomRolePermission[];
  revision: number;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

export interface CustomRoleAssignment {
  roleId: string;
  assignedAt: string;
  assignedBy: string | null;
  reason: string;
}

export interface CustomRoleRegistryDocument {
  version: 1;
  roles: CustomRoleDefinition[];
  assignments: Record<string, CustomRoleAssignment>;
}

export const EMPTY_CUSTOM_ROLE_REGISTRY: CustomRoleRegistryDocument = { version: 1, roles: [], assignments: {} };

export function parseCustomRoleRegistry(value: unknown): CustomRoleRegistryDocument {
  if (!value || typeof value !== "object") return { ...EMPTY_CUSTOM_ROLE_REGISTRY, roles: [], assignments: {} };
  const v = value as Partial<CustomRoleRegistryDocument>;
  const known = new Set<string>(ALL_PERMISSION_ACTIONS);
  const roles = Array.isArray(v.roles)
    ? v.roles
        .filter((r): r is CustomRoleDefinition => Boolean(r && typeof r.id === "string" && typeof r.name === "string"))
        .map((r) => ({
          ...r,
          permissions: (Array.isArray(r.permissions) ? r.permissions : []).filter(
            (p) => known.has(p.action) && (RECORD_SCOPES as readonly string[]).includes(p.scope)
          )
        }))
    : [];
  const assignments = v.assignments && typeof v.assignments === "object" ? v.assignments : {};
  return { version: 1, roles, assignments };
}

/** Access scopes a custom role grants, with protected actions stripped (fail closed). */
export function customRoleScopes(role: CustomRoleDefinition): Partial<Record<PermissionAction, AccessScope>> {
  const scopes: Partial<Record<PermissionAction, AccessScope>> = {};
  for (const p of role.permissions) {
    if (CUSTOM_ROLE_FORBIDDEN_ACTIONS.has(p.action)) continue;
    scopes[p.action] = recordScopeToAccessScope(p.scope);
  }
  return scopes;
}

export function slugifyRoleKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
}

/** Catalog grouped by module, with forbidden (Admin-only) actions flagged. */
export function customRolePermissionCatalog() {
  return PERMISSION_CATALOG.map((item) => ({
    ...item,
    assignable: !CUSTOM_ROLE_FORBIDDEN_ACTIONS.has(item.action)
  }));
}
