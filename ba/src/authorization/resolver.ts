/**
 * Central effective-permission resolver (pure, no I/O).
 *
 * Precedence, evaluated per action:
 *   1. Account / employment eligibility   (inactive, exited, disabled -> none)
 *   1b. Feature availability              (Admin Feature Control switched the
 *                                          feature off for this employee -> none;
 *                                          availability never grants)
 *   2. Protected system rules             (Admin core actions are locked to "all";
 *                                          protected actions are never granted to
 *                                          non-Admin profiles by a custom role or override)
 *   3. Explicit employee deny override    (-> none)
 *   4. Employee allow override            (-> override scope)
 *   5. Role permissions                   (custom role if assigned, else the template
 *                                          role's database row, else the baseline matrix)
 *   6. Default deny                       (-> none)
 *
 * Callers load the inputs (profile, role rows, overrides, custom role) and pass
 * them in; every page guard, nav filter, service check and the admin access
 * preview reads the same result.
 */
import type { AccessScope, AppRole, EmployeeAccountStatus, EmploymentStatus } from "../types";
import {
  ALL_PERMISSION_ACTIONS,
  CORE_ADMIN_PROTECTED_ACTIONS,
  PERMISSION_MATRIX,
  type PermissionAction
} from "./matrix";

export type PermissionSource =
  | "eligibility"
  | "feature_disabled"
  | "protected_rule"
  | "employee_deny"
  | "employee_grant"
  | "custom_role"
  | "role_template"
  | "default_deny";

export interface PermissionDecision {
  scope: AccessScope;
  source: PermissionSource;
  detail?: string;
}

export interface ResolverOverride {
  action: string;
  mode: "inherit" | "allow" | "deny";
  scope: AccessScope | null;
  effective_from?: string | null;
  expires_at?: string | null;
}

export interface ResolverInput {
  role: AppRole;
  employmentStatus: EmploymentStatus | string;
  accountStatus?: EmployeeAccountStatus | string | null;
  archived?: boolean;
  /** Rows from `role_permissions` for the template role (may be partial). */
  roleRows?: Array<{ action: string; scope: AccessScope }>;
  /** When set, replaces template role permissions entirely (missing actions are denied). */
  customRole?: { id: string; name: string; scopes: Partial<Record<string, AccessScope>> } | null;
  overrides?: ResolverOverride[];
  now?: number;
  /** Permission actions switched off by Admin Feature Control for this employee. */
  blockedActions?: Iterable<string>;
  /** Skip step 1 (used only by the admin preview's "if active" column). */
  ignoreEligibility?: boolean;
}

export interface ResolvedAccess {
  eligible: boolean;
  scopes: Record<PermissionAction, AccessScope>;
  decisions: Record<PermissionAction, PermissionDecision>;
}

const ELIGIBLE_EMPLOYMENT = new Set(["active", "on_notice"]);
const INELIGIBLE_ACCOUNT = new Set(["disabled", "suspended", "revoked", "not_created"]);

export function isEligibleForAccess(input: Pick<ResolverInput, "employmentStatus" | "accountStatus" | "archived">): boolean {
  if (!ELIGIBLE_EMPLOYMENT.has(String(input.employmentStatus))) return false;
  if (input.accountStatus && INELIGIBLE_ACCOUNT.has(String(input.accountStatus))) return false;
  if (input.archived) return false;
  return true;
}

function overrideIsLive(ovr: ResolverOverride, nowMs: number): boolean {
  if (ovr.effective_from) {
    const start = Date.parse(ovr.effective_from);
    if (Number.isFinite(start) && start > nowMs) return false;
  }
  if (ovr.expires_at) {
    const end = Date.parse(ovr.expires_at);
    if (Number.isFinite(end) && end <= nowMs) return false;
  }
  return true;
}

export function resolveEffectiveAccess(input: ResolverInput): ResolvedAccess {
  const nowMs = input.now ?? Date.now();
  const eligible = isEligibleForAccess(input);
  const isAdmin = input.role === "admin";
  const known = new Set<string>(ALL_PERMISSION_ACTIONS);

  const roleRowMap = new Map<string, AccessScope>();
  for (const row of input.roleRows ?? []) {
    if (known.has(row.action) && row.scope) roleRowMap.set(row.action, row.scope);
  }
  const overrideMap = new Map<string, ResolverOverride>();
  for (const ovr of input.overrides ?? []) {
    if (known.has(ovr.action) && overrideIsLive(ovr, nowMs)) overrideMap.set(ovr.action, ovr);
  }
  // A custom role never applies to an Admin profile: the Admin role is protected.
  const customRole = isAdmin ? null : input.customRole ?? null;

  const blocked = new Set<string>(input.blockedActions ?? []);
  const scopes = {} as Record<PermissionAction, AccessScope>;
  const decisions = {} as Record<PermissionAction, PermissionDecision>;
  const set = (action: PermissionAction, d: PermissionDecision) => {
    scopes[action] = d.scope;
    decisions[action] = d;
  };

  for (const action of ALL_PERMISSION_ACTIONS) {
    // 1. Eligibility
    if (!eligible && !input.ignoreEligibility) {
      set(action, { scope: "none", source: "eligibility", detail: "Account or employment is not active." });
      continue;
    }

    // 1b. Feature availability
    if (blocked.has(action)) {
      set(action, { scope: "none", source: "feature_disabled", detail: "Feature is switched off in Feature Control." });
      continue;
    }

    const protectedAction = CORE_ADMIN_PROTECTED_ACTIONS.has(action);
    // 2. Protected system rules
    if (protectedAction && isAdmin) {
      set(action, { scope: "all", source: "protected_rule", detail: "Protected Admin capability is locked to org scope." });
      continue;
    }

    const ovr = overrideMap.get(action);
    // 3. Explicit deny
    if (ovr?.mode === "deny") {
      set(action, { scope: "none", source: "employee_deny", detail: "Explicit employee deny override." });
      continue;
    }
    // 4. Employee grant
    if (ovr?.mode === "allow" && ovr.scope && ovr.scope !== "none") {
      if (protectedAction && !isAdmin) {
        set(action, { scope: "none", source: "protected_rule", detail: "Only the protected Admin role may hold this capability." });
        continue;
      }
      set(action, { scope: ovr.scope, source: "employee_grant", detail: "Employee grant override." });
      continue;
    }

    // 5. Role permissions
    if (customRole) {
      const scope = customRole.scopes[action];
      if (scope && scope !== "none") {
        if (protectedAction) {
          set(action, { scope: "none", source: "protected_rule", detail: "Custom roles cannot hold protected Admin capabilities." });
          continue;
        }
        set(action, { scope, source: "custom_role", detail: customRole.name });
        continue;
      }
      // 6. Default deny (custom role does not grant it)
      set(action, { scope: "none", source: "default_deny", detail: `Not granted by ${customRole.name}.` });
      continue;
    }

    const templateScope = roleRowMap.get(action) ?? PERMISSION_MATRIX[action][input.role];
    if (templateScope && templateScope !== "none") {
      set(action, { scope: templateScope, source: "role_template", detail: input.role });
      continue;
    }
    // 6. Default deny
    set(action, { scope: "none", source: "default_deny" });
  }

  return { eligible, scopes, decisions };
}
