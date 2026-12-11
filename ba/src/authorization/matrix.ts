import type { AccessScope, ActorContext, AppRole } from "../types";

export type PermissionAction =
  | "lead:read"
  | "lead:create"
  | "lead:update"
  | "lead:import"
  | "work:import"
  | "client:register_prospect"
  | "client:read"
  | "client:read_commercial"
  | "transfer:initiate"
  | "transfer:approve"
  | "transfer:accept"
  | "transfer:override"
  | "activity:create"
  | "activity:read"
  | "activity:correct"
  | "meeting:manage"
  | "deal:read"
  | "deal:write"
  | "proposal:manage"
  | "project:read"
  | "project:manage"
  | "onboarding:finalize"
  | "onboarding:handover_ack"
  | "daily_update:submit"
  | "daily_update:review"
  | "kpi:read"
  | "kpi:configure"
  | "performance:coach"
  | "performance:target_manage"
  | "employee:read_directory"
  | "employee:read_private"
  | "employee:manage_hr"
  | "hr_document:read"
  | "hr_document:manage"
  | "hiring:read"
  | "hiring:manage"
  | "user:create"
  | "user:manage_roles"
  | "user:reset_password"
  | "team:manage"
  | "settings:manage"
  | "audit:read"
  | "report:export"
  | "attendance:self"
  | "attendance:read_team"
  | "attendance:manage"
  | "attendance:approve_requests"
  | "availability:read"
  | "schedule:manage"
  | "onboarding:read"
  | "onboarding:manage"
  | "employee:activate"
  | "leave_policy:manage"
  | "leave_balance:adjust"
  | "salary:read"
  | "salary:manage"
  | "payroll:read"
  | "payroll:manage"
  | "payroll:approve"
  | "payroll:publish"
  | "payslip:read"
  | "reimbursement:manage"
  | "hr_letter:read"
  | "hr_letter:manage"
  | "policy:manage"
  | "asset:manage"
  | "offboarding:manage"
  | "appraisal:manage"
  | "hr_report:export"
  | "id_card:generate"
  | "id_card:revoke"
  | "id_card:manage_templates"
  | "template:manage"
  | "bank:read"
  | "bank:read_full"
  | "bank:manage"
  | "bank:verify"
  | "service:read"
  | "service:manage"
  | "service:configure_pricing"
  | "service:view_reports";

export type { AccessScope };

export const PERMISSION_MATRIX: Record<PermissionAction, Record<AppRole, AccessScope>> = {
  "lead:read": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "own", bdm: "own", sales: "own" },
  "lead:create": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "own", bdm: "none", sales: "own" },
  "lead:update": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "own", bdm: "own", sales: "own" },
  "lead:import": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "own", bdm: "none", sales: "own" },
  "work:import": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "own", bdm: "none", sales: "own" },
  "client:register_prospect": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "own", bdm: "own", sales: "own" },
  "client:read": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "limited", bdm: "own", sales: "own" },
  "client:read_commercial": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "none", bdm: "own", sales: "own" },
  "transfer:initiate": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "own", bdm: "own", sales: "own" },
  "transfer:approve": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  "transfer:accept": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "none", bdm: "own", sales: "own" },
  "transfer:override": { admin: "all", ops_manager: "all", manager: "none", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  "activity:create": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "own", bdm: "own", sales: "own" },
  "activity:read": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "own", bdm: "own", sales: "own" },
  "activity:correct": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  "meeting:manage": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "own", bdm: "own", sales: "own" },
  "deal:read": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "limited", bdm: "own", sales: "own" },
  "deal:write": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "none", bdm: "own", sales: "own" },
  "proposal:manage": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "none", bdm: "own", sales: "own" },
  // Projects: own = projects the employee manages or has work on (RLS enforces the same rule).
  "project:read": { admin: "all", ops_manager: "all", manager: "team", hr: "own", sdr: "own", bdm: "own", sales: "own" },
  "project:manage": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  "onboarding:finalize": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "none", bdm: "own", sales: "own" },
  "onboarding:handover_ack": { admin: "all", ops_manager: "all", manager: "none", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  "daily_update:submit": { admin: "own", ops_manager: "own", manager: "own", hr: "own", sdr: "own", bdm: "own", sales: "own" },
  "daily_update:review": { admin: "all", ops_manager: "all", manager: "team", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "kpi:read": { admin: "all", ops_manager: "all", manager: "team", hr: "all", sdr: "own", bdm: "own", sales: "own" },
  "kpi:configure": { admin: "all", ops_manager: "none", manager: "none", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  // Coaching: feedback, improvement plans and actions for people in scope.
  "performance:coach": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  // Targets: Admin manages role-wide and employee targets; Managers set employee-specific targets for their reports.
  "performance:target_manage": { admin: "all", ops_manager: "none", manager: "team", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  "employee:read_directory": { admin: "all", ops_manager: "limited", manager: "team", hr: "all", sdr: "own", bdm: "own", sales: "own" },
  "employee:read_private": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "employee:manage_hr": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "hr_document:read": { admin: "all", ops_manager: "own", manager: "own", hr: "all", sdr: "own", bdm: "own", sales: "own" },
  "hr_document:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "own", bdm: "own", sales: "own" },
  "hiring:read": { admin: "all", ops_manager: "all", manager: "team", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "hiring:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "user:create": { admin: "all", ops_manager: "none", manager: "none", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  "user:manage_roles": { admin: "all", ops_manager: "none", manager: "none", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  "user:reset_password": { admin: "all", ops_manager: "none", manager: "none", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  "team:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  "settings:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  "audit:read": { admin: "all", ops_manager: "limited", manager: "none", hr: "limited", sdr: "none", bdm: "none", sales: "none" },
  "report:export": { admin: "all", ops_manager: "all", manager: "team", hr: "limited", sdr: "own", bdm: "own", sales: "own" },
  "attendance:self": { admin: "own", ops_manager: "own", manager: "own", hr: "own", sdr: "own", bdm: "own", sales: "own" },
  "attendance:read_team": { admin: "all", ops_manager: "all", manager: "team", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "attendance:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "attendance:approve_requests": { admin: "all", ops_manager: "all", manager: "team", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "availability:read": { admin: "all", ops_manager: "all", manager: "team", hr: "all", sdr: "team", bdm: "team", sales: "team" },
  "schedule:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "onboarding:read": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "onboarding:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "employee:activate": { admin: "all", ops_manager: "none", manager: "none", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  "leave_policy:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "leave_balance:adjust": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "salary:read": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "salary:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "payroll:read": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "payroll:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "payroll:approve": { admin: "all", ops_manager: "none", manager: "none", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  "payroll:publish": { admin: "all", ops_manager: "none", manager: "none", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  "payslip:read": { admin: "all", ops_manager: "own", manager: "own", hr: "all", sdr: "own", bdm: "own", sales: "own" },
  "reimbursement:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "hr_letter:read": { admin: "all", ops_manager: "own", manager: "own", hr: "all", sdr: "own", bdm: "own", sales: "own" },
  "hr_letter:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "policy:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "asset:manage": { admin: "all", ops_manager: "all", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "offboarding:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "appraisal:manage": { admin: "all", ops_manager: "team", manager: "team", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "hr_report:export": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "id_card:generate": { admin: "all", ops_manager: "own", manager: "own", hr: "all", sdr: "own", bdm: "own", sales: "own" },
  "id_card:revoke": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "id_card:manage_templates": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "template:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "bank:read": { admin: "all", ops_manager: "own", manager: "own", hr: "all", sdr: "own", bdm: "own", sales: "own" },
  "bank:read_full": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "bank:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  "bank:verify": { admin: "all", ops_manager: "none", manager: "none", hr: "all", sdr: "none", bdm: "none", sales: "none" },
  // Service catalogue: everyone can pick active services; only Admin changes the catalogue or its prices.
  "service:read": { admin: "all", ops_manager: "all", manager: "all", hr: "all", sdr: "all", bdm: "all", sales: "all" },
  "service:manage": { admin: "all", ops_manager: "none", manager: "none", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  "service:configure_pricing": { admin: "all", ops_manager: "none", manager: "none", hr: "none", sdr: "none", bdm: "none", sales: "none" },
  "service:view_reports": { admin: "all", ops_manager: "all", manager: "team", hr: "none", sdr: "none", bdm: "own", sales: "own" }
};

export const CORE_ADMIN_PROTECTED_ACTIONS = new Set<PermissionAction>([
  "settings:manage",
  "user:manage_roles",
  "user:create",
  "audit:read"
]);

export interface PermissionCatalogItem {
  action: PermissionAction;
  module: string;
  label: string;
  coreAdminProtected: boolean;
}

export const ALL_PERMISSION_ACTIONS = Object.keys(PERMISSION_MATRIX) as PermissionAction[];

const PERMISSION_MODULES: Record<string, string> = {
  service: "Services",
  lead: "Leads & Imports",
  work: "Leads & Imports",
  client: "Clients & Transfers",
  transfer: "Clients & Transfers",
  activity: "Activities & Meetings",
  meeting: "Activities & Meetings",
  deal: "Sales & Onboarding",
  proposal: "Sales & Onboarding",
  onboarding: "Sales & Onboarding",
  project: "Projects & Delivery",
  daily_update: "Performance & Daily Reports",
  kpi: "Performance & Daily Reports",
  performance: "Performance & Daily Reports",
  employee: "Employees & HR",
  hr_document: "Employees & HR",
  hiring: "Employees & HR",
  user: "Administration",
  team: "Administration",
  settings: "Administration",
  audit: "Administration",
  report: "Reports & Analytics",
  attendance: "Attendance & Availability",
  availability: "Attendance & Availability",
  schedule: "Attendance & Availability",
  leave_policy: "Leave & Policies",
  leave_balance: "Leave & Policies",
  policy: "Leave & Policies",
  salary: "Payroll & Compensation",
  bank: "Payroll & Compensation",
  payroll: "Payroll & Compensation",
  payslip: "Payroll & Compensation",
  reimbursement: "Payroll & Compensation",
  hr_letter: "HR Lifecycle & Assets",
  id_card: "HR Lifecycle & Assets",
  template: "HR Lifecycle & Assets",
  asset: "HR Lifecycle & Assets",
  offboarding: "HR Lifecycle & Assets",
  appraisal: "HR Lifecycle & Assets",
  hr_report: "Reports & Analytics"
};

export const PERMISSION_CATALOG: PermissionCatalogItem[] = ALL_PERMISSION_ACTIONS.map((action) => {
  const [prefix = "other", verb = action] = action.split(":");
  return {
    action,
    module: PERMISSION_MODULES[prefix] ?? "Platform",
    label: `${prefix.replace(/_/g, " ")}: ${verb.replace(/_/g, " ")}`.replace(/\b\w/g, (c) => c.toUpperCase()),
    coreAdminProtected: CORE_ADMIN_PROTECTED_ACTIONS.has(action)
  };
});

export function getPermissionScope(roleOrActor: AppRole | ActorContext, action: PermissionAction): AccessScope {
  if (typeof roleOrActor === "string") {
    return PERMISSION_MATRIX[action][roleOrActor];
  }
  const override = roleOrActor.effectivePermissions?.[action];
  if (override) {
    return override;
  }
  return PERMISSION_MATRIX[action][roleOrActor.role];
}

export function canPerform(actor: ActorContext, action: PermissionAction): boolean {
  if (actor.employmentStatus !== "active" && actor.employmentStatus !== "on_notice") {
    return false;
  }
  return getPermissionScope(actor, action) !== "none";
}

export function canPerformAny(actor: ActorContext, actions: PermissionAction[]): boolean {
  return actions.some((action) => canPerform(actor, action));
}
