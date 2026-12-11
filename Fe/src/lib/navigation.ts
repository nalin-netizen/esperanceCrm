import {
  canAccessPage,
  canPerform,
  findPageDefinition,
  getHomePath,
  ROLE_DASHBOARD_PATHS,
  type ActorContext,
  type PermissionAction
} from "@esperance/ba/shared";

export interface NavLeafItem {
  id: string;
  label: string;
  href: string;
  icon: string;
  order: number;
  requiredAction?: PermissionAction;
  hrefForActor?: (actor: ActorContext) => string;
  activePaths?: string[];
}

export interface NavItem {
  id: string;
  label: string;
  href?: string;
  icon: string;
  order: number;
  requiredAction?: PermissionAction;
  hrefForActor?: (actor: ActorContext) => string;
  activePaths?: string[];
  children?: NavLeafItem[];
}

export interface NavGroup {
  id: string;
  title: string;
  order: number;
  items: NavItem[];
}

export const NAVIGATION_GROUPS: NavGroup[] = [
  {
    id: "workspace",
    title: "Workspace",
    order: 1,
    items: [
      {
        id: "workspace.dashboard",
        label: "Dashboard",
        href: "/dashboard",
        hrefForActor: (actor) => getHomePath(actor, ROLE_DASHBOARD_PATHS),
        icon: "LayoutDashboard",
        order: 1
      },
      { id: "workspace.home", label: "My Workspace", href: "/workspace", icon: "Home", order: 2 },
      { id: "workspace.inbox", label: "Inbox", href: "/inbox", icon: "Inbox", order: 3 },
      { id: "workspace.planner", label: "Planner", href: "/planner", icon: "CalendarDays", order: 4 },
      { id: "workspace.board", label: "My Work", href: "/board", icon: "KanbanSquare", order: 5 },
      { id: "workspace.reviews", label: "Reviews", href: "/reviews", icon: "ClipboardCheck", order: 5.5 },
      { id: "workspace.reminders", label: "Reminders", href: "/reminders", icon: "AlarmClock", order: 5.6 },
      {
        id: "workspace.my-attendance",
        label: "My Attendance",
        href: "/my-attendance",
        icon: "Clock",
        order: 6,
        requiredAction: "attendance:self"
      },
      {
        id: "workspace.my-hr",
        label: "My HR",
        href: "/my-hr",
        icon: "UserCheck",
        order: 7,
        requiredAction: "payslip:read"
      },
      {
        id: "workspace.my-id-card",
        label: "My ID Card",
        href: "/my-id-card",
        icon: "CreditCard",
        order: 8,
        requiredAction: "id_card:generate"
      },
      { id: "workspace.notifications", label: "Notifications", href: "/notifications", icon: "Bell", order: 9 }
    ]
  },
  {
    id: "organization",
    title: "Organization",
    order: 2,
    items: [
      {
        id: "org.employees",
        label: "Employees",
        href: "/employees",
        icon: "Users",
        order: 1,
        requiredAction: "employee:read_directory"
      },
      {
        id: "org.hierarchy",
        label: "Organization Hierarchy",
        href: "/organization/hierarchy",
        icon: "Network",
        order: 2,
        requiredAction: "employee:read_directory"
      },
      {
        id: "org.teams",
        label: "Departments & Teams",
        href: "/teams",
        icon: "Building2",
        order: 3,
        requiredAction: "employee:read_directory"
      }
    ]
  },
  {
    id: "business",
    title: "Business Management",
    order: 3,
    items: [
      {
        id: "biz.crm",
        label: "CRM",
        icon: "Target",
        order: 1,
        children: [
          { id: "biz.crm.leads", label: "Leads", href: "/leads", icon: "Target", order: 1, requiredAction: "lead:read" },
          { id: "biz.crm.clients", label: "Clients", href: "/clients", icon: "Building2", order: 2, requiredAction: "client:read" },
          { id: "biz.crm.transfers", label: "Client Transfers", href: "/transfers", icon: "ArrowLeftRight", order: 3, requiredAction: "transfer:initiate" },
          { id: "biz.crm.activities", label: "Activities", href: "/activities", icon: "PhoneCall", order: 4, requiredAction: "activity:read" },
          { id: "biz.crm.imports", label: "Excel Imports", href: "/uploads", icon: "FileSpreadsheet", order: 5, requiredAction: "lead:import" }
        ]
      },
      {
        id: "biz.sales",
        label: "Sales",
        icon: "Briefcase",
        order: 2,
        children: [
          { id: "biz.sales.deals", label: "Sales Pipeline", href: "/deals", icon: "Briefcase", order: 1, requiredAction: "deal:read" },
          { id: "biz.sales.proposals", label: "Proposals", href: "/proposals", icon: "FileText", order: 2, requiredAction: "proposal:manage" }
        ]
      },
      {
        id: "biz.operations",
        label: "Operations",
        icon: "CheckCircle2",
        order: 3,
        children: [
          { id: "biz.ops.projects", label: "Projects", href: "/projects", icon: "FolderKanban", order: 0, requiredAction: "project:read" },
          { id: "biz.ops.onboarding", label: "Client Onboarding", href: "/onboarding", icon: "CheckCircle2", order: 1, requiredAction: "onboarding:finalize" }
        ]
      }
    ]
  },
  {
    id: "human-resources",
    title: "Human Resources",
    order: 4,
    items: [
      {
        id: "hr.onboarding",
        label: "Employee Onboarding",
        href: "/hr/onboarding",
        icon: "UserPlus",
        order: 1,
        requiredAction: "onboarding:read"
      },
      {
        id: "hr.recruitment",
        label: "Recruitment",
        href: "/hr",
        icon: "UserCheck",
        order: 2,
        requiredAction: "hiring:read",
        activePaths: ["/hr"]
      },
      {
        id: "hr.attendance-leave",
        label: "Attendance & Leave",
        icon: "CalendarCheck2",
        order: 3,
        children: [
          { id: "hr.att.team", label: "Team Attendance", href: "/manager/team-attendance", icon: "Clock", order: 1, requiredAction: "attendance:read_team" },
          { id: "hr.att.ops", label: "Attendance Ops", href: "/admin/attendance", icon: "CalendarCheck2", order: 2, requiredAction: "attendance:read_team" },
          { id: "hr.att.availability", label: "Live Availability", href: "/admin/employee-availability", icon: "Activity", order: 3, requiredAction: "availability:read" },
          { id: "hr.att.leave", label: "Leave & Policies", href: "/hr/leave", icon: "CalendarCheck2", order: 4, requiredAction: "leave_policy:manage" }
        ]
      },
      {
        id: "hr.payroll",
        label: "Payroll",
        href: "/hr/payroll",
        icon: "Wallet",
        order: 4,
        requiredAction: "payroll:read"
      },
      {
        id: "hr.docs-letters",
        label: "Documents & Letters",
        icon: "FileText",
        order: 5,
        children: [
          { id: "hr.docs.vault", label: "Employee Documents", href: "/hr/documents", icon: "FileText", order: 1, requiredAction: "hr_document:manage" },
          { id: "hr.docs.idcards", label: "Employee ID Cards", href: "/hr/id-cards", icon: "CreditCard", order: 2, requiredAction: "id_card:generate" },
          { id: "hr.docs.letters", label: "Letters & Policies", href: "/hr/letters", icon: "FileText", order: 3, requiredAction: "hr_letter:manage" }
        ]
      },
      {
        id: "hr.offboarding",
        label: "Offboarding & Assets",
        href: "/hr/offboarding",
        icon: "Briefcase",
        order: 6,
        requiredAction: "offboarding:manage"
      }
    ]
  },
  {
    id: "performance-reports",
    title: "Reports & Performance",
    order: 5,
    items: [
      {
        id: "perf.daily-updates",
        label: "Daily Updates",
        href: "/daily-updates",
        icon: "ClipboardCheck",
        order: 1,
        requiredAction: "daily_update:submit"
      },
      {
        id: "perf.my-performance",
        label: "My Performance",
        href: "/my-performance",
        icon: "TrendingUp",
        order: 2,
        requiredAction: "kpi:read"
      },
      {
        id: "perf.team-performance",
        label: "KPI & Performance",
        href: "/performance",
        icon: "Gauge",
        order: 3,
        requiredAction: "kpi:read"
      },
      {
        id: "perf.reports",
        label: "Reports & Exports",
        href: "/reports",
        icon: "BarChart3",
        order: 4,
        requiredAction: "report:export"
      }
    ]
  },
  {
    id: "administration",
    title: "Administration",
    order: 6,
    items: [
      {
        id: "admin.audit-logs",
        label: "Audit Logs",
        href: "/audit-logs",
        icon: "ShieldCheck",
        order: 1,
        requiredAction: "audit:read"
      },
      {
        id: "admin.settings",
        label: "Settings",
        href: "/settings",
        icon: "Settings",
        order: 2,
        requiredAction: "settings:manage"
      },
      { id: "admin.services", label: "Service Management", href: "/admin/services", icon: "Briefcase", order: 2.5, requiredAction: "service:manage" },
      { id: "admin.roles", label: "Roles & Permissions", href: "/admin/roles", icon: "ShieldCheck", order: 3, requiredAction: "user:manage_roles" },
      { id: "admin.employee-access", label: "Employee Access", href: "/admin/employee-access", icon: "UserCheck", order: 4, requiredAction: "user:manage_roles" },
      { id: "admin.managers", label: "Managers", href: "/admin/managers", icon: "Users", order: 5, requiredAction: "user:manage_roles" },
      { id: "admin.feature-control", label: "Feature Control", href: "/admin/feature-control", icon: "SlidersHorizontal", order: 6, requiredAction: "settings:manage" }
    ]
  }
];

/**
 * A link is shown when the central page registry lets the actor open it (the
 * same check the page guard runs). Unregistered links fall back to their
 * requiredAction. Grouping parents without an href show when a child does.
 */
function isNavEntryAuthorized(
  actor: ActorContext,
  entry: { href?: string; requiredAction?: PermissionAction; children?: unknown[] },
  resolvedHref?: string
): boolean {
  const href = resolvedHref ?? entry.href;
  if (href && findPageDefinition(href)) {
    return canAccessPage(actor, href);
  }
  if (entry.requiredAction && !canPerform(actor, entry.requiredAction)) {
    return false;
  }
  return true;
}

export function getAuthorizedNavigation(actor: ActorContext): NavGroup[] {
  return NAVIGATION_GROUPS
    .slice()
    .sort((a, b) => a.order - b.order)
    .map((group) => {
      const items: NavItem[] = [];
      for (const rawItem of group.items.slice().sort((a, b) => a.order - b.order)) {
        const resolvedHref = rawItem.hrefForActor ? rawItem.hrefForActor(actor) : rawItem.href;
        if (!isNavEntryAuthorized(actor, rawItem, resolvedHref)) continue;

        if (rawItem.children && rawItem.children.length > 0) {
          const authorizedChildren = rawItem.children
            .slice()
            .sort((a, b) => a.order - b.order)
            .filter((child) => isNavEntryAuthorized(actor, child, child.hrefForActor ? child.hrefForActor(actor) : child.href))
            .map(({ hrefForActor, ...child }) => ({
              ...child,
              href: hrefForActor ? hrefForActor(actor) : child.href
            }));

          if (authorizedChildren.length === 0 && !rawItem.href) continue;

          const { hrefForActor, ...rest } = rawItem;
          items.push({
            ...rest,
            ...(rawItem.href ? { href: hrefForActor ? hrefForActor(actor) : rawItem.href } : {}),
            children: authorizedChildren
          });
        } else {
          const { hrefForActor, ...rest } = rawItem;
          items.push({
            ...rest,
            href: hrefForActor ? hrefForActor(actor) : (rawItem.href ?? "/")
          });
        }
      }
      return {
        id: group.id,
        title: group.title,
        order: group.order,
        items
      };
    })
    .filter((group) => group.items.length > 0);
}

/** Flattened leaf links across all authorized navigation groups (for tests and command search). */
export function flattenAuthorizedNavigationLinks(groups: NavGroup[]): NavLeafItem[] {
  const seen = new Set<string>();
  const out: NavLeafItem[] = [];
  for (const g of groups) {
    for (const item of g.items) {
      if (item.href && !seen.has(item.href)) {
        seen.add(item.href);
        out.push({
          id: item.id,
          label: item.label,
          href: item.href,
          icon: item.icon,
          order: item.order
        });
      }
      if (item.children) {
        for (const child of item.children) {
          if (!seen.has(child.href)) {
            seen.add(child.href);
            out.push(child);
          }
        }
      }
    }
  }
  return out;
}
