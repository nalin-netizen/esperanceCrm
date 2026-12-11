import { describe, expect, it } from "vitest";
import { ALL_PERMISSION_ACTIONS, ROLE_DASHBOARD_PATHS, type ActorContext, type AppRole } from "@esperance/ba";
import { flattenAuthorizedNavigationLinks, getAuthorizedNavigation } from "@/lib/navigation";
import { buildBreadcrumbs } from "@/lib/breadcrumbs";

function actor(role: AppRole): ActorContext {
  return {
    userId: `u-${role}`,
    email: `${role}@esperancetech.local`,
    fullName: role,
    role,
    teamId: "t-1",
    reportingManagerId: null,
    employmentStatus: "active",
    mustChangePassword: false
  };
}

function flatHrefs(role: AppRole): string[] {
  return flattenAuthorizedNavigationLinks(getAuthorizedNavigation(actor(role))).map((i) => i.href);
}

describe("Centralized Two-Level Navigation & Seven Role Workspaces", () => {
  it("hides sales/commercial routes, settings, and audit logs from HR while exposing grouped HR modules", () => {
    const hrefs = flatHrefs("hr");
    expect(hrefs).toContain("/hr/dashboard");
    expect(hrefs).toContain("/hr");
    expect(hrefs).toContain("/hr/onboarding");
    expect(hrefs).toContain("/hr/payroll");
    expect(hrefs).toContain("/hr/documents");
    expect(hrefs).toContain("/hr/id-cards");
    expect(hrefs).toContain("/hr/leave");
    expect(hrefs).toContain("/employees");
    expect(hrefs).toContain("/organization/hierarchy");
    expect(hrefs).toContain("/teams");
    expect(hrefs).not.toContain("/leads");
    expect(hrefs).not.toContain("/deals");
    expect(hrefs).not.toContain("/proposals");
    expect(hrefs).not.toContain("/transfers");
    expect(hrefs).not.toContain("/settings");
    // HR holds audit:read "limited" (AuditService filters to HR entities); the
    // sidebar now follows the page guard instead of a separate role list.
    expect(hrefs).toContain("/audit-logs");
    expect(hrefs).not.toContain("/admin/roles");
  });

  it("hides deals, final onboarding, directory, and admin settings from SDR", () => {
    const hrefs = flatHrefs("sdr");
    expect(hrefs).toContain("/sdr/dashboard");
    expect(hrefs).toContain("/leads");
    expect(hrefs).not.toContain("/clients/register");
    expect(hrefs).not.toContain("/meetings");
    expect(hrefs).toContain("/transfers");
    expect(hrefs).not.toContain("/deals");
    expect(hrefs).not.toContain("/proposals");
    expect(hrefs).not.toContain("/onboarding");
    expect(hrefs).not.toContain("/employees");
    expect(hrefs).not.toContain("/organization/hierarchy");
    expect(hrefs).not.toContain("/teams");
    expect(hrefs).not.toContain("/hr");
    expect(hrefs).not.toContain("/audit-logs");
    expect(hrefs).not.toContain("/settings");
  });

  it("exposes commercial pipeline and client onboarding to BDM and Sales while hiding org directory", () => {
    for (const r of ["bdm", "sales"] as const) {
      const hrefs = flatHrefs(r);
      expect(hrefs).toContain(ROLE_DASHBOARD_PATHS[r]);
      expect(hrefs).toContain("/deals");
      expect(hrefs).toContain("/proposals");
      expect(hrefs).toContain("/onboarding");
      expect(hrefs).not.toContain("/employees");
      expect(hrefs).not.toContain("/organization/hierarchy");
      expect(hrefs).not.toContain("/teams");
      expect(hrefs).not.toContain("/hr");
      expect(hrefs).not.toContain("/settings");
    }
  });

  it("gives every role personal workspace routes, unique hrefs, and two-level clean hierarchy", () => {
    for (const r of ["admin", "ops_manager", "manager", "hr", "sdr", "bdm", "sales"] as const) {
      const groups = getAuthorizedNavigation(actor(r));
      const seenHrefs = new Set<string>();
      for (const g of groups) {
        expect(g.items.length).toBeGreaterThan(0);
        for (const item of g.items) {
          expect("hrefForActor" in item).toBe(false);
          if (item.href) {
            expect(seenHrefs.has(item.href)).toBe(false);
            seenHrefs.add(item.href);
          }
          if (item.children) {
            expect(item.children.length).toBeGreaterThan(0);
            for (const c of item.children) {
              expect(seenHrefs.has(c.href)).toBe(false);
              seenHrefs.add(c.href);
            }
          }
        }
      }
      const hrefs = flatHrefs(r);
      for (const href of ["/workspace", "/inbox", "/planner", "/board", ROLE_DASHBOARD_PATHS[r]]) {
        expect(hrefs).toContain(href);
      }
      expect(buildBreadcrumbs(ROLE_DASHBOARD_PATHS[r], null).map((c) => c.label)).toHaveLength(2);
    }
  });

  it("renders human-readable breadcrumbs without raw UUIDs across nested organization & employee routes", () => {
    const orgCrumbs = buildBreadcrumbs("/organization/hierarchy", null).map((c) => c.label);
    expect(orgCrumbs).toEqual(["Organization", "Organization Hierarchy"]);

    const uuidCrumbs = buildBreadcrumbs("/employees/11111111-2222-4333-8444-555555555555", "Aarav Sharma").map((c) => c.label);
    expect(uuidCrumbs).toEqual(["Organization", "Employees", "Aarav Sharma"]);
  });

  it("exposes administration and audit routes strictly according to role", () => {
    expect(flatHrefs("admin")).toContain("/settings");
    expect(flatHrefs("admin")).toContain("/audit-logs");
    expect(flatHrefs("admin")).toContain("/organization/hierarchy");
    expect(flatHrefs("admin")).toContain("/hr");
    expect(flatHrefs("ops_manager")).toContain("/operations/dashboard");
    expect(flatHrefs("ops_manager")).toContain("/organization/hierarchy");
    expect(flatHrefs("ops_manager")).not.toContain("/settings");
    expect(flatHrefs("ops_manager")).not.toContain("/hr");
    expect(flatHrefs("manager")).toContain("/manager/dashboard");
    expect(flatHrefs("manager")).toContain("/organization/hierarchy");
    expect(flatHrefs("manager")).not.toContain("/settings");
    expect(flatHrefs("manager")).not.toContain("/audit-logs");
    expect(flatHrefs("manager")).not.toContain("/hr");
  });

  it("builds the sidebar for a custom role from its effective permissions only", () => {
    const qa: ActorContext = {
      ...actor("sdr"),
      customRole: { id: "r1", name: "QA Designer" },
      effectivePermissions: Object.fromEntries(
        ALL_PERMISSION_ACTIONS.map((a) => [a, ["attendance:self", "daily_update:submit"].includes(a) ? "own" : "none"])
      )
    };
    const hrefs = flattenAuthorizedNavigationLinks(getAuthorizedNavigation(qa)).map((i) => i.href);
    expect(hrefs).toContain("/workspace");
    expect(hrefs).toContain("/my-attendance");
    expect(hrefs).toContain("/daily-updates");
    for (const denied of ["/leads", "/clients", "/deals", "/hr/payroll", "/settings", "/admin/roles", "/audit-logs", "/sdr/dashboard", "/employees"]) {
      expect(hrefs).not.toContain(denied);
    }
  });

  it("shows the access administration pages only to Admin", () => {
    expect(flatHrefs("admin")).toEqual(expect.arrayContaining(["/admin/roles", "/admin/employee-access", "/admin/managers"]));
    for (const role of ["ops_manager", "manager", "hr", "sdr", "bdm", "sales"] as AppRole[]) {
      expect(flatHrefs(role)).not.toContain("/admin/roles");
    }
  });
});
