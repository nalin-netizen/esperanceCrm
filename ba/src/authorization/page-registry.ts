/**
 * Central page registry: the single source of truth for which permission a
 * route needs. Page guards (`requirePageAccess`), the sidebar, the dashboard
 * entry redirect and the admin access preview all read it, so a custom role
 * sees exactly the pages its effective permissions allow.
 *
 * A requirement passes when the actor holds the action with any non-"none"
 * scope, or (when `scopes` is given) with one of those scopes. A page passes
 * when ANY requirement passes. `templateRoles` marks the per-role dashboards,
 * which only render for that template role without a custom role.
 */
import type { AccessScope, ActorContext, AppRole } from "../types";
import { getPermissionScope, type PermissionAction } from "./matrix";
import { featuresForPage } from "./feature-registry";

export interface PageRequirement {
  action: PermissionAction;
  scopes?: AccessScope[];
}

export type PageModule = "workspace" | "crm" | "sales" | "hr" | "people" | "performance" | "admin" | "dashboards";

export interface PageDefinition {
  path: string;
  label: string;
  module: PageModule;
  /** Empty = any active signed-in employee. */
  anyOf: PageRequirement[];
  templateRoles?: AppRole[];
}

const r = (action: PermissionAction, scopes?: AccessScope[]): PageRequirement => (scopes ? { action, scopes } : { action });

export const PAGE_REGISTRY: PageDefinition[] = [
  // Workspace (every active employee)
  { path: "/dashboard", label: "Dashboard", module: "workspace", anyOf: [] },
  { path: "/workspace", label: "My Workspace", module: "workspace", anyOf: [] },
  { path: "/inbox", label: "Inbox", module: "workspace", anyOf: [] },
  { path: "/planner", label: "Planner", module: "workspace", anyOf: [] },
  { path: "/board", label: "My Work", module: "workspace", anyOf: [] },
  { path: "/reviews", label: "Reviews", module: "workspace", anyOf: [] },
  { path: "/notifications", label: "Notifications", module: "workspace", anyOf: [] },
  { path: "/reminders", label: "Reminders", module: "workspace", anyOf: [] },
  { path: "/my-attendance", label: "My Attendance", module: "workspace", anyOf: [r("attendance:self")] },
  { path: "/my-hr", label: "My HR", module: "workspace", anyOf: [r("payslip:read")] },
  { path: "/my-id-card", label: "My ID Card", module: "workspace", anyOf: [r("id_card:generate")] },
  { path: "/my-performance", label: "My Performance", module: "performance", anyOf: [r("kpi:read")] },
  { path: "/daily-updates", label: "Daily Updates", module: "performance", anyOf: [r("daily_update:submit")] },

  // Role template dashboards
  { path: "/admin/dashboard", label: "Admin Dashboard", module: "dashboards", anyOf: [r("settings:manage")], templateRoles: ["admin"] },
  { path: "/operations/dashboard", label: "Operations Dashboard", module: "dashboards", anyOf: [], templateRoles: ["ops_manager"] },
  { path: "/manager/dashboard", label: "Manager Dashboard", module: "dashboards", anyOf: [], templateRoles: ["manager"] },
  { path: "/hr/dashboard", label: "HR Dashboard", module: "dashboards", anyOf: [], templateRoles: ["hr"] },
  { path: "/sdr/dashboard", label: "SDR Dashboard", module: "dashboards", anyOf: [], templateRoles: ["sdr"] },
  { path: "/bdm/dashboard", label: "BDM Dashboard", module: "dashboards", anyOf: [], templateRoles: ["bdm"] },
  { path: "/sales/dashboard", label: "Sales Dashboard", module: "dashboards", anyOf: [], templateRoles: ["sales"] },

  // People
  { path: "/employees/new", label: "New Employee", module: "people", anyOf: [r("user:create"), r("onboarding:manage")] },
  { path: "/employees/[id]", label: "Employee Profile", module: "people", anyOf: [r("employee:read_directory")] },
  { path: "/employees", label: "Employees", module: "people", anyOf: [r("employee:read_directory", ["limited", "team", "all"])] },
  { path: "/organization/hierarchy", label: "Org Hierarchy", module: "people", anyOf: [r("employee:read_directory", ["limited", "team", "all"])] },
  { path: "/organization/departments", label: "Departments", module: "people", anyOf: [r("employee:read_directory", ["limited", "team", "all"])] },
  { path: "/organization/teams", label: "Org Teams", module: "people", anyOf: [r("employee:read_directory", ["limited", "team", "all"])] },
  { path: "/teams", label: "Teams", module: "people", anyOf: [r("employee:read_directory", ["limited", "team", "all"])] },

  // CRM
  { path: "/projects/[id]", label: "Project", module: "sales", anyOf: [r("project:read")] },
  { path: "/projects", label: "Projects", module: "sales", anyOf: [r("project:read")] },
  { path: "/leads/[id]", label: "Lead", module: "crm", anyOf: [r("lead:read")] },
  { path: "/leads", label: "Leads", module: "crm", anyOf: [r("lead:read")] },
  { path: "/clients/register", label: "Register Prospect", module: "crm", anyOf: [r("client:register_prospect")] },
  { path: "/clients/[id]", label: "Client", module: "crm", anyOf: [r("client:read")] },
  { path: "/clients", label: "Clients", module: "crm", anyOf: [r("client:read")] },
  { path: "/transfers", label: "Client Transfers", module: "crm", anyOf: [r("transfer:initiate")] },
  { path: "/activities", label: "Activities", module: "crm", anyOf: [r("activity:read")] },
  { path: "/meetings", label: "Meetings", module: "crm", anyOf: [r("meeting:manage")] },
  { path: "/uploads", label: "Excel Imports", module: "crm", anyOf: [r("lead:import"), r("work:import")] },

  // Sales
  { path: "/deals/[id]", label: "Deal Details", module: "sales", anyOf: [r("deal:read", ["own", "team", "all"])] },
  { path: "/deals", label: "Sales Pipeline", module: "sales", anyOf: [r("deal:read", ["own", "team", "all"])] },
  { path: "/proposals", label: "Proposals", module: "sales", anyOf: [r("proposal:manage")] },
  { path: "/onboarding", label: "Client Onboarding", module: "sales", anyOf: [r("onboarding:finalize")] },

  // HR
  { path: "/hr/onboarding", label: "Employee Onboarding", module: "hr", anyOf: [r("onboarding:read")] },
  { path: "/hr/leave", label: "Leave & Policies", module: "hr", anyOf: [r("leave_policy:manage")] },
  { path: "/hr/payroll", label: "Payroll", module: "hr", anyOf: [r("payroll:read")] },
  { path: "/hr/documents", label: "Employee Documents", module: "hr", anyOf: [r("hr_document:manage", ["all", "team"])] },
  { path: "/hr/id-cards", label: "Employee ID Cards", module: "hr", anyOf: [r("id_card:revoke"), r("id_card:manage_templates")] },
  { path: "/hr/letters", label: "Letters & Policies", module: "hr", anyOf: [r("hr_letter:manage")] },
  { path: "/hr/offboarding", label: "Offboarding", module: "hr", anyOf: [r("offboarding:manage"), r("asset:manage")] },
  { path: "/hr", label: "Recruitment", module: "hr", anyOf: [r("hiring:manage")] },
  { path: "/manager/team-attendance", label: "Team Attendance", module: "hr", anyOf: [r("attendance:read_team")] },
  { path: "/admin/attendance", label: "Attendance Ops", module: "hr", anyOf: [r("attendance:read_team", ["all"])] },
  { path: "/admin/employee-availability", label: "Live Availability", module: "hr", anyOf: [r("attendance:read_team")] },

  // Performance & reports
  { path: "/performance/[employeeId]", label: "Employee Performance", module: "performance", anyOf: [r("kpi:read")] },
  { path: "/performance", label: "Team Performance", module: "performance", anyOf: [r("kpi:read", ["team", "all"])] },
  { path: "/reports", label: "Reports", module: "performance", anyOf: [r("report:export")] },

  // Administration (protected Admin capabilities)
  { path: "/audit-logs", label: "Audit Logs", module: "admin", anyOf: [r("audit:read")] },
  { path: "/settings", label: "Settings", module: "admin", anyOf: [r("settings:manage")] },
  { path: "/admin/feature-control", label: "Feature Control", module: "admin", anyOf: [r("settings:manage")] },
  { path: "/admin/services", label: "Service Management", module: "admin", anyOf: [r("service:manage")] },
  { path: "/admin/roles/new", label: "New Role", module: "admin", anyOf: [r("user:manage_roles")] },
  { path: "/admin/roles", label: "Roles & Permissions", module: "admin", anyOf: [r("user:manage_roles")] },
  { path: "/admin/employee-access", label: "Employee Access", module: "admin", anyOf: [r("user:manage_roles")] },
  { path: "/admin/managers/new", label: "Assign Manager", module: "admin", anyOf: [r("user:manage_roles")] },
  { path: "/admin/managers", label: "Managers", module: "admin", anyOf: [r("user:manage_roles")] }
];

function segmentsMatch(pattern: string, pathname: string): boolean {
  const p = pattern.split("/").filter(Boolean);
  const a = pathname.split("?")[0]!.split("/").filter(Boolean);
  if (p.length !== a.length) return false;
  return p.every((seg, i) => (seg.startsWith("[") && seg.endsWith("]")) || seg === a[i]);
}

/** Exact (dynamic-segment aware) match; unknown routes return undefined. */
export function findPageDefinition(pathname: string): PageDefinition | undefined {
  return PAGE_REGISTRY.find((page) => segmentsMatch(page.path, pathname));
}

export function requirementSatisfied(actor: ActorContext, req: PageRequirement): boolean {
  const scope = getPermissionScope(actor, req.action);
  if (scope === "none") return false;
  return req.scopes ? req.scopes.includes(scope) : true;
}

export function canAccessPageDefinition(actor: ActorContext, page: PageDefinition): boolean {
  if (actor.employmentStatus !== "active" && actor.employmentStatus !== "on_notice") return false;
  // Feature availability (Admin Feature Control): a disabled module or page group
  // refuses the route before any permission check.
  if (actor.unavailableFeatures?.length) {
    const blocked = new Set(actor.unavailableFeatures);
    if (featuresForPage(page.path).some((k) => blocked.has(k))) return false;
  }
  if (page.templateRoles) {
    if (actor.customRole) return false;
    if (!page.templateRoles.includes(actor.role)) return false;
  }
  if (page.anyOf.length === 0) return true;
  return page.anyOf.some((req) => requirementSatisfied(actor, req));
}

/**
 * Default deny: a route missing from the registry is refused, so a new page
 * must be registered before anyone can open it.
 */
export function canAccessPage(actor: ActorContext, pathname: string): boolean {
  const page = findPageDefinition(pathname);
  if (!page) return false;
  return canAccessPageDefinition(actor, page);
}

export function listAccessiblePages(actor: ActorContext): PageDefinition[] {
  return PAGE_REGISTRY.filter((page) => !page.path.includes("[") && canAccessPageDefinition(actor, page));
}

/** Landing page after sign-in: template dashboard, or My Workspace for custom roles. */
export function getHomePath(actor: ActorContext, templateDashboards: Record<AppRole, string>): string {
  if (actor.customRole) return "/workspace";
  const path = templateDashboards[actor.role];
  return path && canAccessPage(actor, path) ? path : "/workspace";
}
