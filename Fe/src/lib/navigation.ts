import {
  canPerform,
  ROLE_DASHBOARD_PATHS,
  type ActorContext,
  type AppRole,
  type PermissionAction
} from "@esperance/ba";

export interface NavItem {
  label: string;
  href: string;
  icon: string;
  requiredAction?: PermissionAction;
  allowedRoles?: AppRole[];
  hrefForActor?: (actor: ActorContext) => string;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

export const NAVIGATION_GROUPS: NavGroup[] = [
  {
    // Personal work: every role, every employee sees only their own items.
    title: "My Work",
    items: [
      { label: "My Workspace", href: "/workspace", icon: "Home" },
      { label: "Inbox", href: "/inbox", icon: "Inbox" },
      { label: "Planner", href: "/planner", icon: "CalendarDays" },
      { label: "My Board", href: "/board", icon: "KanbanSquare" },
      { label: "My Attendance", href: "/my-attendance", icon: "Clock", requiredAction: "attendance:self" },
      { label: "My HR", href: "/my-hr", icon: "UserCheck", requiredAction: "payslip:read" },
      { label: "My ID Card", href: "/my-id-card", icon: "CreditCard", requiredAction: "id_card:generate" },
      {
        label: "Dashboard",
        href: "/dashboard",
        hrefForActor: (actor) => ROLE_DASHBOARD_PATHS[actor.role] ?? "/dashboard",
        icon: "LayoutDashboard"
      },
      { label: "Notifications", href: "/notifications", icon: "Bell" }
    ]
  },
  {
    title: "Sales & CRM",
    items: [
      { label: "Leads", href: "/leads", icon: "Target", requiredAction: "lead:read" },
      { label: "Clients", href: "/clients", icon: "Building2", requiredAction: "client:read" },
      { label: "Register Client", href: "/clients/register", icon: "UserPlus", requiredAction: "client:register_prospect" },
      { label: "Client Transfers", href: "/transfers", icon: "ArrowLeftRight", requiredAction: "transfer:initiate" },
      { label: "Activities", href: "/activities", icon: "PhoneCall", requiredAction: "activity:read" },
      { label: "Meetings", href: "/meetings", icon: "Calendar", requiredAction: "meeting:manage" },
      { label: "Deals & Pipeline", href: "/deals", icon: "Briefcase", allowedRoles: ["admin", "ops_manager", "manager", "bdm", "sales"] },
      { label: "Proposals", href: "/proposals", icon: "FileText", requiredAction: "proposal:manage" },
      { label: "Client Onboarding", href: "/onboarding", icon: "CheckCircle2", requiredAction: "onboarding:finalize" },
      { label: "Excel Imports", href: "/uploads", icon: "FileSpreadsheet", requiredAction: "lead:import" }
    ]
  },
  {
    title: "Performance",
    items: [
      { label: "Daily Updates", href: "/daily-updates", icon: "ClipboardCheck", requiredAction: "daily_update:submit" },
      // Personal results: every employee with role KPIs (Admin manages the system and has none).
      {
        label: "My Performance",
        href: "/my-performance",
        icon: "TrendingUp",
        requiredAction: "kpi:read",
        allowedRoles: ["ops_manager", "manager", "hr", "sdr", "bdm", "sales"]
      },
      {
        label: "Team Performance",
        href: "/performance",
        icon: "Gauge",
        requiredAction: "kpi:read",
        allowedRoles: ["admin", "ops_manager", "manager", "hr"]
      },
      { label: "Reports", href: "/reports", icon: "BarChart3", requiredAction: "report:export" }
    ]
  },
  {
    title: "People & HR",
    items: [
      {
        label: "Employees",
        href: "/employees",
        icon: "Users",
        requiredAction: "employee:read_directory",
        allowedRoles: ["admin", "ops_manager", "manager", "hr"]
      },
      {
        label: "Team Attendance",
        href: "/manager/team-attendance",
        icon: "Clock",
        requiredAction: "attendance:read_team",
        allowedRoles: ["manager"]
      },
      {
        label: "Attendance Ops",
        href: "/admin/attendance",
        icon: "CalendarCheck2",
        requiredAction: "attendance:read_team",
        allowedRoles: ["admin", "hr", "ops_manager"]
      },
      {
        label: "Live Availability",
        href: "/admin/employee-availability",
        icon: "Activity",
        requiredAction: "availability:read",
        allowedRoles: ["admin", "hr", "ops_manager", "manager"]
      },
      {
        label: "Recruitment",
        href: "/hr",
        icon: "UserCheck",
        requiredAction: "hiring:read",
        allowedRoles: ["admin", "hr"]
      },
      {
        label: "HR Onboarding",
        href: "/hr/onboarding",
        icon: "CheckCircle2",
        requiredAction: "onboarding:read",
        allowedRoles: ["admin", "hr"]
      },
      {
        label: "Document Vault",
        href: "/hr/documents",
        icon: "FileText",
        requiredAction: "hr_document:manage",
        allowedRoles: ["admin", "hr"]
      },
      {
        label: "Leave & Policies",
        href: "/hr/leave",
        icon: "CalendarCheck2",
        requiredAction: "leave_policy:manage",
        allowedRoles: ["admin", "hr"]
      },
      {
        label: "Payroll",
        href: "/hr/payroll",
        icon: "Wallet",
        requiredAction: "payroll:read",
        allowedRoles: ["admin", "hr"]
      },
      {
        label: "Letters & Policies",
        href: "/hr/letters",
        icon: "FileText",
        requiredAction: "hr_letter:manage",
        allowedRoles: ["admin", "hr"]
      },
      {
        label: "Employee ID Cards",
        href: "/hr/id-cards",
        icon: "CreditCard",
        requiredAction: "id_card:generate",
        allowedRoles: ["admin", "hr"]
      },
      {
        label: "Assets & Exit",
        href: "/hr/offboarding",
        icon: "Briefcase",
        requiredAction: "offboarding:manage",
        allowedRoles: ["admin", "hr", "ops_manager"]
      },
      {
        label: "Teams",
        href: "/teams",
        icon: "Network",
        requiredAction: "employee:read_directory",
        allowedRoles: ["admin", "ops_manager", "manager", "hr"]
      }
    ]
  },
  {
    title: "Administration",
    items: [
      { label: "Audit Logs", href: "/audit-logs", icon: "ShieldCheck", requiredAction: "audit:read" },
      { label: "Settings", href: "/settings", icon: "Settings", requiredAction: "settings:manage" }
    ]
  }
];

export function getAuthorizedNavigation(actor: ActorContext): NavGroup[] {
  return NAVIGATION_GROUPS.map((group) => ({
    title: group.title,
    items: group.items
      .filter((item) => {
        if (item.allowedRoles && !item.allowedRoles.includes(actor.role)) {
          return false;
        }
        if (item.requiredAction && !canPerform(actor, item.requiredAction)) {
          return false;
        }
        return true;
      })
      .map(({ hrefForActor, ...item }) => ({
        ...item,
        href: hrefForActor ? hrefForActor(actor) : item.href
      }))
  })).filter((group) => group.items.length > 0);
}
