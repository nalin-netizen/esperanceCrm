import { describe, expect, it } from "vitest";
import { ROLE_DASHBOARD_PATHS, type ActorContext, type AppRole } from "@esperance/ba";
import { getAuthorizedNavigation } from "@/lib/navigation";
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
  return getAuthorizedNavigation(actor(role)).flatMap((g) => g.items.map((i) => i.href));
}

describe("Role-Based Navigation Shell & Dedicated Dashboards (EOS V1.1)", () => {
  it("hides sales/commercial routes from HR and shows HR routes + /hr/dashboard", () => {
    const hrefs = flatHrefs("hr");
    expect(hrefs).toContain("/hr/dashboard");
    expect(hrefs).toContain("/hr");
    expect(hrefs).toContain("/employees");
    expect(hrefs).toContain("/teams");
    expect(hrefs).not.toContain("/leads");
    expect(hrefs).not.toContain("/deals");
    expect(hrefs).not.toContain("/proposals");
    expect(hrefs).not.toContain("/transfers");
    expect(hrefs).not.toContain("/settings");
  });

  it("hides deals, final onboarding, directory, and admin settings from SDR", () => {
    const hrefs = flatHrefs("sdr");
    expect(hrefs).toContain("/sdr/dashboard");
    expect(hrefs).toContain("/leads");
    expect(hrefs).toContain("/clients/register");
    expect(hrefs).toContain("/transfers");
    expect(hrefs).not.toContain("/deals");
    expect(hrefs).not.toContain("/proposals");
    expect(hrefs).not.toContain("/onboarding");
    expect(hrefs).not.toContain("/employees");
    expect(hrefs).not.toContain("/teams");
    expect(hrefs).not.toContain("/hr");
    expect(hrefs).not.toContain("/audit-logs");
    expect(hrefs).not.toContain("/settings");
  });

  it("exposes commercial pipeline and final onboarding to BDM and Sales while hiding org directory", () => {
    for (const r of ["bdm", "sales"] as const) {
      const hrefs = flatHrefs(r);
      expect(hrefs).toContain(ROLE_DASHBOARD_PATHS[r]);
      expect(hrefs).toContain("/deals");
      expect(hrefs).toContain("/proposals");
      expect(hrefs).toContain("/onboarding");
      expect(hrefs).not.toContain("/employees");
      expect(hrefs).not.toContain("/teams");
      expect(hrefs).not.toContain("/hr");
      expect(hrefs).not.toContain("/settings");
    }
  });

  it("gives every role personal workspace routes and their dedicated role dashboard", () => {
    for (const r of ["admin", "ops_manager", "manager", "hr", "sdr", "bdm", "sales"] as const) {
      const groups = getAuthorizedNavigation(actor(r));
      for (const g of groups) {
        for (const item of g.items) {
          expect(typeof item.href).toBe("string");
          expect("hrefForActor" in item).toBe(false);
        }
      }
      const hrefs = flatHrefs(r);
      for (const href of ["/workspace", "/inbox", "/planner", "/board", ROLE_DASHBOARD_PATHS[r]]) {
        expect(hrefs).toContain(href);
      }
      expect(buildBreadcrumbs(ROLE_DASHBOARD_PATHS[r], null).map((c) => c.label)).toHaveLength(2);
    }
  });

  it("exposes administration and audit routes according to role", () => {
    expect(flatHrefs("admin")).toContain("/settings");
    expect(flatHrefs("admin")).toContain("/audit-logs");
    expect(flatHrefs("admin")).toContain("/hr");
    expect(flatHrefs("ops_manager")).toContain("/operations/dashboard");
    expect(flatHrefs("ops_manager")).not.toContain("/settings");
    expect(flatHrefs("ops_manager")).not.toContain("/hr");
    expect(flatHrefs("manager")).toContain("/manager/dashboard");
    expect(flatHrefs("manager")).not.toContain("/settings");
    expect(flatHrefs("manager")).not.toContain("/audit-logs");
    expect(flatHrefs("manager")).not.toContain("/hr");
  });
});
