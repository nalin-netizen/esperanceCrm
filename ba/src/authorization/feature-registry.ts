/**
 * Feature registry: the stable catalogue behind Admin Feature Control.
 *
 * A feature is a module, a page group inside a module, or a single permission
 * action. Keys are stable identifiers (never display labels):
 *   module          "crm"
 *   page group      "crm.leads"
 *   action          "crm.lead.create"   (derived from permission action "lead:create")
 *
 * Availability is separate from authorization. When a feature is unavailable
 * for an actor, every permission action it covers resolves to "none" and every
 * page it covers is refused. Making a feature available never grants anything:
 * the role / custom role / override still decides.
 *
 * A feature is available only when it, all of its ancestors and everything it
 * depends on are available ("dependency blocked" otherwise). Protected
 * features (administration, sign-in, home) can never be disabled.
 */
import { ALL_PERMISSION_ACTIONS, type PermissionAction } from "./matrix";

export type FeatureKind = "module" | "page" | "action" | "system";

export interface FeatureDefinition {
  key: string;
  kind: FeatureKind;
  label: string;
  description: string;
  /** Parent feature key (module for page groups and actions). */
  parent?: string;
  /** Permission actions forced to "none" while this feature is unavailable. */
  actions: PermissionAction[];
  /** Page routes (page-registry paths) refused while this feature is unavailable. */
  pages: string[];
  /** Other features that must be available for this one to work. */
  dependsOn: string[];
  /** Cannot be disabled at any scope. */
  protected?: boolean;
}

interface ModuleSpec {
  key: string;
  label: string;
  description: string;
  dependsOn?: string[];
  protected?: boolean;
  /** Pages owned by the module itself (not by a page group). */
  pages?: string[];
  /** Permission-action prefixes or exact actions owned by this module. */
  actionMatch: Array<string>;
  groups?: Array<{ key: string; label: string; description: string; pages: string[]; actions?: PermissionAction[] }>;
}

const MODULES: ModuleSpec[] = [
  {
    key: "crm",
    label: "CRM",
    description: "Leads, clients, prospect registration, transfers, activities and meetings.",
    actionMatch: ["lead:read", "lead:create", "lead:update", "client:register_prospect", "client:read", "transfer:", "activity:", "meeting:"],
    groups: [
      {
        key: "crm.leads",
        label: "Leads",
        description: "Lead list and lead records.",
        pages: ["/leads", "/leads/[id]"],
        actions: ["lead:read", "lead:create", "lead:update"]
      },
      {
        key: "crm.clients",
        label: "Clients",
        description: "Client list and client profiles.",
        pages: ["/clients", "/clients/[id]"],
        actions: ["client:read"]
      },
      {
        key: "crm.register_prospect",
        label: "Register Prospect",
        description: "Convert a qualified lead into a client prospect.",
        pages: ["/clients/register"],
        actions: ["client:register_prospect"]
      },
      {
        key: "crm.transfers",
        label: "Client Transfers",
        description: "Request, approve and accept client hand-overs.",
        pages: ["/transfers"],
        actions: ["transfer:initiate", "transfer:approve", "transfer:accept", "transfer:override"]
      },
      {
        key: "crm.activities",
        label: "Activities",
        description: "Calls, emails and other logged activities.",
        pages: ["/activities"],
        actions: ["activity:create", "activity:read", "activity:correct"]
      },
      { key: "crm.meetings", label: "Meetings", description: "Client meetings.", pages: ["/meetings"], actions: ["meeting:manage"] }
    ]
  },
  {
    key: "imports",
    label: "Excel Imports",
    description: "Spreadsheet imports of leads and work. Existing import history is kept when disabled.",
    pages: ["/uploads"],
    actionMatch: ["lead:import", "work:import"]
  },
  {
    key: "sales",
    label: "Sales",
    description: "Sales pipeline, deals, proposals and commercial details.",
    dependsOn: ["crm"],
    actionMatch: ["deal:", "client:read_commercial"],
    groups: [
      { key: "sales.pipeline", label: "Sales Pipeline", description: "Deals and stages.", pages: ["/deals", "/deals/[id]"], actions: ["deal:read", "deal:write"] },
      { key: "sales.proposals", label: "Proposals", description: "Proposal drafting and approval.", pages: ["/proposals"], actions: ["proposal:manage"] }
    ]
  },
  {
    key: "operations",
    label: "Client Onboarding",
    description: "Turn won deals into onboarded clients and hand-overs.",
    dependsOn: ["sales"],
    pages: ["/onboarding"],
    actionMatch: ["onboarding:finalize", "onboarding:handover_ack"]
  },
  {
    key: "projects",
    label: "Projects",
    description: "Client delivery projects and their tasks.",
    dependsOn: ["crm", "work"],
    pages: ["/projects", "/projects/[id]"],
    actionMatch: ["project:"]
  },
  {
    key: "work",
    label: "Work Management",
    description: "Board, Planner, Inbox and work reviews.",
    actionMatch: [],
    groups: [
      { key: "work.board", label: "Board (My Work)", description: "Kanban board of assigned work.", pages: ["/board"] },
      { key: "work.planner", label: "Planner", description: "Calendar view of work.", pages: ["/planner"] },
      { key: "work.inbox", label: "Inbox", description: "Incoming assignments.", pages: ["/inbox"] },
      { key: "work.reviews", label: "Reviews", description: "Submit, review and approve work.", pages: ["/reviews"] }
    ]
  },
  {
    key: "services",
    label: "Service Management",
    description: "Service catalogue, categories, deliverables, pricing and service requirements on leads.",
    pages: ["/admin/services"],
    actionMatch: ["service:"]
  },
  {
    key: "reminders",
    label: "Reminders",
    description: "Follow-up reminders on leads, clients and projects, and the Reminder Center.",
    pages: ["/reminders"],
    actionMatch: []
  },
  {
    key: "daily_reports",
    label: "Daily Reports",
    description: "Daily update submission and review.",
    pages: ["/daily-updates"],
    actionMatch: ["daily_update:"]
  },
  {
    key: "performance",
    label: "Performance & KPIs",
    description: "KPIs, targets, coaching and appraisals. Historical records are kept when disabled.",
    pages: ["/performance", "/performance/[employeeId]", "/my-performance"],
    actionMatch: ["kpi:", "performance:", "appraisal:"]
  },
  {
    key: "reports",
    label: "Reports & Exports",
    description: "Report screens and CSV / Excel exports.",
    pages: ["/reports"],
    actionMatch: ["report:", "hr_report:"]
  },
  {
    key: "people",
    label: "Employee Management",
    description: "Employee directory, profiles, teams and organisation chart.",
    pages: ["/employees", "/employees/[id]", "/organization/hierarchy", "/organization/departments", "/organization/teams", "/teams"],
    actionMatch: ["employee:read_directory", "employee:read_private", "employee:manage_hr"]
  },
  {
    key: "hr_onboarding",
    label: "Employee Onboarding",
    description: "New-employee onboarding and activation.",
    dependsOn: ["people"],
    pages: ["/hr/onboarding", "/employees/new"],
    actionMatch: ["onboarding:read", "onboarding:manage", "employee:activate"]
  },
  {
    key: "recruitment",
    label: "Recruitment",
    description: "Job openings, candidates and interviews.",
    pages: ["/hr"],
    actionMatch: ["hiring:"]
  },
  {
    key: "documents",
    label: "Employee Documents",
    description: "Employee document upload, verification and download.",
    dependsOn: ["people"],
    pages: ["/hr/documents"],
    actionMatch: ["hr_document:"]
  },
  {
    key: "attendance",
    label: "Attendance",
    description: "Check-in/out, team attendance, schedules and live availability.",
    pages: ["/my-attendance", "/manager/team-attendance", "/admin/attendance", "/admin/employee-availability"],
    actionMatch: ["attendance:", "availability:", "schedule:"]
  },
  {
    key: "leave",
    label: "Leave Management",
    description: "Leave policies, balances and company policies.",
    pages: ["/hr/leave"],
    actionMatch: ["leave_policy:", "leave_balance:", "policy:"]
  },
  {
    key: "payroll",
    label: "Payroll",
    description: "Salary, bank details, payroll runs, payslips and reimbursements.",
    dependsOn: ["people"],
    pages: ["/hr/payroll", "/my-hr"],
    actionMatch: ["salary:", "bank:", "payroll:", "payslip:", "reimbursement:"]
  },
  {
    key: "hr_lifecycle",
    label: "HR Letters, ID Cards & Offboarding",
    description: "HR letters, ID cards, templates, assets and offboarding.",
    dependsOn: ["people"],
    pages: ["/hr/letters", "/hr/id-cards", "/my-id-card", "/hr/offboarding"],
    actionMatch: ["hr_letter:", "id_card:", "template:", "asset:", "offboarding:"]
  },
  {
    key: "administration",
    label: "Administration",
    description: "Roles, permissions, settings, audit log and feature control. Always on.",
    protected: true,
    pages: [
      "/admin/dashboard",
      "/audit-logs",
      "/settings",
      "/admin/roles",
      "/admin/roles/new",
      "/admin/employee-access",
      "/admin/managers",
      "/admin/managers/new",
      "/admin/feature-control"
    ],
    actionMatch: ["user:", "team:", "settings:", "audit:"]
  },
  {
    key: "core",
    label: "Home & Notifications",
    description: "Sign-in landing pages, dashboards and notifications. Always on.",
    protected: true,
    pages: [
      "/dashboard",
      "/workspace",
      "/notifications",
      "/operations/dashboard",
      "/manager/dashboard",
      "/hr/dashboard",
      "/sdr/dashboard",
      "/bdm/dashboard",
      "/sales/dashboard"
    ],
    actionMatch: []
  }
];

/** Optional capabilities that exist in the application today. */
const SYSTEM_FEATURES: Array<Omit<FeatureDefinition, "kind" | "actions" | "pages" | "dependsOn"> & { dependsOn?: string[] }> = [
  {
    key: "system.comments",
    label: "Record comments",
    description: "Comment threads on leads, clients, deals, proposals and projects. Existing comments are kept and hidden while off."
  },
  {
    key: "system.global_search",
    label: "Global search",
    description: "Header search across leads, clients, deals and employees."
  }
];

function matchesAction(action: string, match: string[]): boolean {
  return match.some((m) => (m.endsWith(":") ? action.startsWith(m) : action === m));
}

function actionFeatureKey(moduleKey: string, action: string): string {
  const [prefix, verb] = action.split(":");
  return `${moduleKey}.${prefix}.${verb}`;
}

function buildRegistry(): FeatureDefinition[] {
  const out: FeatureDefinition[] = [];
  const claimed = new Map<string, string>();
  for (const mod of MODULES) {
    const moduleActions = (ALL_PERMISSION_ACTIONS as readonly string[]).filter((a) => matchesAction(a, mod.actionMatch)) as PermissionAction[];
    for (const a of moduleActions) {
      if (claimed.has(a)) throw new Error(`Permission action ${a} claimed by ${claimed.get(a)} and ${mod.key}`);
      claimed.set(a, mod.key);
    }
    out.push({
      key: mod.key,
      kind: "module",
      label: mod.label,
      description: mod.description,
      actions: moduleActions,
      pages: [...(mod.pages ?? []), ...(mod.groups ?? []).flatMap((g) => g.pages)],
      dependsOn: mod.dependsOn ?? [],
      protected: mod.protected
    });
    for (const g of mod.groups ?? []) {
      out.push({
        key: g.key,
        kind: "page",
        label: g.label,
        description: g.description,
        parent: mod.key,
        actions: g.actions ?? [],
        pages: g.pages,
        dependsOn: [],
        protected: mod.protected
      });
    }
    for (const a of moduleActions) {
      const group = (mod.groups ?? []).find((g) => g.actions?.includes(a));
      out.push({
        key: actionFeatureKey(mod.key, a),
        kind: "action",
        label: a.replace(":", ": ").replace(/_/g, " "),
        description: `Permission action ${a}.`,
        parent: group?.key ?? mod.key,
        actions: [a],
        pages: [],
        dependsOn: [],
        protected: mod.protected
      });
    }
  }
  for (const s of SYSTEM_FEATURES) {
    out.push({ ...s, kind: "system", actions: [], pages: [], dependsOn: s.dependsOn ?? [] });
  }
  return out;
}

export const FEATURE_REGISTRY: readonly FeatureDefinition[] = buildRegistry();

const BY_KEY = new Map(FEATURE_REGISTRY.map((f) => [f.key, f]));

export function getFeature(key: string): FeatureDefinition | undefined {
  return BY_KEY.get(key);
}

export function isFeatureKey(key: string): boolean {
  return BY_KEY.has(key);
}

/** Ancestors from the parent up to the module (nearest first). */
export function featureAncestors(key: string): string[] {
  const out: string[] = [];
  let cur = BY_KEY.get(key)?.parent;
  while (cur) {
    out.push(cur);
    cur = BY_KEY.get(cur)?.parent;
  }
  return out;
}

/** Features whose availability depends on `key` (descendants and dependants, transitively). */
export function featureDependents(key: string): string[] {
  const seen = new Set<string>();
  const stack = [key];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const f of FEATURE_REGISTRY) {
      if (seen.has(f.key) || f.key === key) continue;
      if (f.parent === cur || f.dependsOn.includes(cur)) {
        seen.add(f.key);
        stack.push(f.key);
      }
    }
  }
  return [...seen];
}

/** Feature keys that gate a page path (the module and any page group listing it). */
export function featuresForPage(path: string): string[] {
  return FEATURE_REGISTRY.filter((f) => f.pages.includes(path) && (f.kind === "module" || f.kind === "page")).map((f) => f.key);
}

// ------------------------------------------------------------------ resolution

export const FEATURE_SCOPE_TYPES = ["org", "role", "custom_role", "department", "team", "employee"] as const;
export type FeatureScopeType = (typeof FEATURE_SCOPE_TYPES)[number];
export type FeatureMode = "enabled" | "disabled";

/** Most specific wins among these; an org-level disable is absolute. */
const SCOPE_PRECEDENCE: Record<FeatureScopeType, number> = {
  org: 0,
  role: 1,
  custom_role: 2,
  department: 3,
  team: 4,
  employee: 5
};

export interface FeatureConfigRow {
  feature_key: string;
  scope_type: FeatureScopeType;
  scope_ref: string;
  mode: FeatureMode;
  effective_from?: string | null;
  expires_at?: string | null;
}

export interface FeatureSubject {
  userId?: string | null;
  role: string;
  customRoleId?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
}

export type FeatureStatusSource = "default" | FeatureScopeType | "parent" | "dependency" | "protected";

export interface FeatureStatus {
  available: boolean;
  /** The feature's own setting, before parents and dependencies. */
  ownMode: FeatureMode;
  source: FeatureStatusSource;
  /** Key that caused unavailability when source is parent / dependency. */
  blockedBy?: string;
}

function rowLive(row: FeatureConfigRow, nowMs: number): boolean {
  if (row.effective_from) {
    const s = Date.parse(row.effective_from);
    if (Number.isFinite(s) && s > nowMs) return false;
  }
  if (row.expires_at) {
    const e = Date.parse(row.expires_at);
    if (Number.isFinite(e) && e <= nowMs) return false;
  }
  return true;
}

function rowApplies(row: FeatureConfigRow, s: FeatureSubject): boolean {
  switch (row.scope_type) {
    case "org":
      return true;
    case "role":
      return row.scope_ref === s.role;
    case "custom_role":
      return Boolean(s.customRoleId) && row.scope_ref === s.customRoleId;
    case "department":
      return Boolean(s.departmentId) && row.scope_ref === s.departmentId;
    case "team":
      return Boolean(s.teamId) && row.scope_ref === s.teamId;
    case "employee":
      return Boolean(s.userId) && row.scope_ref === s.userId;
    default:
      return false;
  }
}

/**
 * Deterministic feature availability for one subject.
 * 1. Protected features are always available.
 * 2. Own setting: an org-level "disabled" is absolute; otherwise the most
 *    specific live row wins (employee > team > department > custom role > role > org).
 *    No row = enabled.
 * 3. Unavailable when any ancestor or dependency is unavailable.
 */
export function resolveFeatureAvailability(
  rows: FeatureConfigRow[],
  subject: FeatureSubject,
  now = Date.now()
): Map<string, FeatureStatus> {
  const own = new Map<string, { mode: FeatureMode; source: FeatureStatusSource }>();
  const byKey = new Map<string, FeatureConfigRow[]>();
  for (const row of rows) {
    if (!BY_KEY.has(row.feature_key) || !rowLive(row, now) || !rowApplies(row, subject)) continue;
    const list = byKey.get(row.feature_key) ?? [];
    list.push(row);
    byKey.set(row.feature_key, list);
  }
  for (const f of FEATURE_REGISTRY) {
    if (f.protected) {
      own.set(f.key, { mode: "enabled", source: "protected" });
      continue;
    }
    const list = byKey.get(f.key) ?? [];
    const orgDisable = list.find((r) => r.scope_type === "org" && r.mode === "disabled");
    if (orgDisable) {
      own.set(f.key, { mode: "disabled", source: "org" });
      continue;
    }
    const best = [...list].sort((a, b) => SCOPE_PRECEDENCE[b.scope_type] - SCOPE_PRECEDENCE[a.scope_type])[0];
    own.set(f.key, best ? { mode: best.mode, source: best.scope_type } : { mode: "enabled", source: "default" });
  }

  const result = new Map<string, FeatureStatus>();
  const visiting = new Set<string>();
  const resolve = (key: string): FeatureStatus => {
    const done = result.get(key);
    if (done) return done;
    const o = own.get(key) ?? { mode: "enabled" as FeatureMode, source: "default" as FeatureStatusSource };
    if (visiting.has(key)) return { available: o.mode === "enabled", ownMode: o.mode, source: o.source };
    visiting.add(key);
    let status: FeatureStatus;
    if (o.source === "protected") {
      status = { available: true, ownMode: "enabled", source: "protected" };
    } else if (o.mode === "disabled") {
      status = { available: false, ownMode: "disabled", source: o.source };
    } else {
      const f = BY_KEY.get(key)!;
      const parentBlock = f.parent && !resolve(f.parent).available ? f.parent : undefined;
      const depBlock = parentBlock ? undefined : f.dependsOn.find((d) => !resolve(d).available);
      status = parentBlock
        ? { available: false, ownMode: "enabled", source: "parent", blockedBy: parentBlock }
        : depBlock
          ? { available: false, ownMode: "enabled", source: "dependency", blockedBy: depBlock }
          : { available: true, ownMode: "enabled", source: o.source };
    }
    visiting.delete(key);
    result.set(key, status);
    return status;
  };
  for (const f of FEATURE_REGISTRY) resolve(f.key);
  return result;
}

/** Keys that are unavailable, plus the permission actions they switch off. */
export function summarizeUnavailable(status: Map<string, FeatureStatus>): {
  unavailableFeatures: string[];
  blockedActions: Set<PermissionAction>;
} {
  const unavailableFeatures: string[] = [];
  const blockedActions = new Set<PermissionAction>();
  for (const [key, st] of status) {
    if (st.available) continue;
    unavailableFeatures.push(key);
    for (const a of BY_KEY.get(key)?.actions ?? []) blockedActions.add(a);
  }
  return { unavailableFeatures, blockedActions };
}
