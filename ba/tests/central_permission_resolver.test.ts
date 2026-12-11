import { describe, expect, it } from "vitest";
import {
  canAccessPage,
  customRoleScopes,
  findPageDefinition,
  getHomePath,
  listAccessiblePages,
  PAGE_REGISTRY,
  parseCustomRoleRegistry,
  resolveEffectiveAccess,
  type CustomRoleDefinition
} from "@ba/authorization";
import { ROLE_DASHBOARD_PATHS } from "@ba/config";
import { CustomRoleService } from "@ba/services";
import type { ActorContext, AppRole } from "@ba/types";

const QA_DESIGNER: CustomRoleDefinition = {
  id: "9f0b7a8e-1111-4c2d-8e3f-000000000001",
  key: "qa_designer",
  name: "QA Designer",
  description: "Synthetic test role",
  templateRole: "sdr",
  status: "active",
  permissions: [
    { action: "attendance:self", scope: "own" },
    { action: "daily_update:submit", scope: "own" },
    { action: "payslip:read", scope: "own" },
    // Forbidden: must be stripped even if stored.
    { action: "settings:manage", scope: "org" }
  ],
  revision: 1,
  createdAt: "2026-12-10T00:00:00.000Z",
  createdBy: null,
  updatedAt: "2026-12-10T00:00:00.000Z",
  updatedBy: null
};

function actorFor(role: AppRole, opts: { custom?: CustomRoleDefinition; status?: string } = {}): ActorContext {
  const customRole = opts.custom ? { id: opts.custom.id, name: opts.custom.name, scopes: customRoleScopes(opts.custom) } : null;
  const resolved = resolveEffectiveAccess({ role, employmentStatus: opts.status ?? "active", customRole });
  return {
    userId: "22222222-2222-4222-8222-222222222299",
    email: "synthetic@esperance.test",
    fullName: "Synthetic",
    role,
    teamId: null,
    reportingManagerId: null,
    employmentStatus: (opts.status ?? "active") as ActorContext["employmentStatus"],
    mustChangePassword: false,
    effectivePermissions: resolved.scopes,
    customRole: customRole ? { id: customRole.id, name: customRole.name } : null
  };
}

describe("central permission resolver precedence", () => {
  it("1. ineligible accounts get nothing, even Admin", () => {
    const r = resolveEffectiveAccess({ role: "admin", employmentStatus: "exited" });
    expect(r.eligible).toBe(false);
    expect(r.scopes["settings:manage"]).toBe("none");
    expect(r.decisions["lead:read"].source).toBe("eligibility");
    expect(resolveEffectiveAccess({ role: "sales", employmentStatus: "active", accountStatus: "disabled" }).eligible).toBe(false);
  });

  it("2. protected Admin capabilities cannot be denied or downgraded", () => {
    const r = resolveEffectiveAccess({
      role: "admin",
      employmentStatus: "active",
      roleRows: [{ action: "user:manage_roles", scope: "none" }],
      overrides: [{ action: "settings:manage", mode: "deny", scope: null }]
    });
    expect(r.scopes["user:manage_roles"]).toBe("all");
    expect(r.scopes["settings:manage"]).toBe("all");
    expect(r.decisions["settings:manage"].source).toBe("protected_rule");
  });

  it("2. protected capabilities are never granted to non-Admins by override or custom role", () => {
    const r = resolveEffectiveAccess({
      role: "hr",
      employmentStatus: "active",
      overrides: [{ action: "user:manage_roles", mode: "allow", scope: "all" }]
    });
    expect(r.scopes["user:manage_roles"]).toBe("none");
    const qa = actorFor("sdr", { custom: QA_DESIGNER });
    expect(qa.effectivePermissions?.["settings:manage"]).toBe("none");
  });

  it("3-4. deny beats grant, grant beats role, expired overrides are ignored", () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const r = resolveEffectiveAccess({
      role: "sales",
      employmentStatus: "active",
      overrides: [
        { action: "lead:read", mode: "deny", scope: null },
        { action: "payroll:read", mode: "allow", scope: "own" },
        { action: "deal:write", mode: "deny", scope: null, expires_at: past }
      ]
    });
    expect(r.scopes["lead:read"]).toBe("none");
    expect(r.decisions["lead:read"].source).toBe("employee_deny");
    expect(r.scopes["payroll:read"]).toBe("own");
    expect(r.decisions["payroll:read"].source).toBe("employee_grant");
    expect(r.scopes["deal:write"]).toBe("own");
  });

  it("5-6. custom role replaces the template entirely; ungranted actions default-deny", () => {
    const r = resolveEffectiveAccess({
      role: "sales",
      employmentStatus: "active",
      customRole: { id: QA_DESIGNER.id, name: QA_DESIGNER.name, scopes: customRoleScopes(QA_DESIGNER) }
    });
    expect(r.scopes["attendance:self"]).toBe("own");
    expect(r.decisions["attendance:self"].source).toBe("custom_role");
    expect(r.scopes["lead:read"]).toBe("none");
    expect(r.decisions["lead:read"].source).toBe("default_deny");
  });

  it("a custom role is ignored on an Admin profile", () => {
    const r = resolveEffectiveAccess({
      role: "admin",
      employmentStatus: "active",
      customRole: { id: QA_DESIGNER.id, name: QA_DESIGNER.name, scopes: {} }
    });
    expect(r.scopes["lead:read"]).toBe("all");
  });

  it("template role rows override the baseline matrix", () => {
    const r = resolveEffectiveAccess({ role: "sdr", employmentStatus: "active", roleRows: [{ action: "deal:write", scope: "own" }] });
    expect(r.scopes["deal:write"]).toBe("own");
  });
});

describe("custom role registry document", () => {
  it("drops unknown actions/scopes and malformed roles", () => {
    const doc = parseCustomRoleRegistry({
      roles: [{ ...QA_DESIGNER, permissions: [...QA_DESIGNER.permissions, { action: "nope:nope", scope: "own" }, { action: "lead:read", scope: "galaxy" }] }, { bad: true }],
      assignments: { u1: { roleId: QA_DESIGNER.id, assignedAt: "", assignedBy: null, reason: "t" } }
    });
    expect(doc.roles).toHaveLength(1);
    expect(doc.roles[0]!.permissions.map((p) => p.action)).not.toContain("nope:nope");
    expect(doc.roles[0]!.permissions.map((p) => p.action)).not.toContain("lead:read");
  });

  it("archived or removed assigned roles fail closed (no permissions)", () => {
    const doc = parseCustomRoleRegistry({
      roles: [{ ...QA_DESIGNER, status: "archived" }],
      assignments: {
        u1: { roleId: QA_DESIGNER.id, assignedAt: "", assignedBy: null, reason: "t" },
        u2: { roleId: "00000000-0000-4000-8000-000000000000", assignedAt: "", assignedBy: null, reason: "t" }
      }
    });
    expect(CustomRoleService.resolveAssignedRole(doc, "u1")?.scopes).toEqual({});
    expect(CustomRoleService.resolveAssignedRole(doc, "u2")?.scopes).toEqual({});
    expect(CustomRoleService.resolveAssignedRole(doc, "u3")).toBeNull();
  });

  it("department scope is enforced no wider than team", () => {
    const scopes = customRoleScopes({ ...QA_DESIGNER, permissions: [{ action: "kpi:read", scope: "department" }, { action: "lead:read", scope: "org" }] });
    expect(scopes["kpi:read"]).toBe("team");
    expect(scopes["lead:read"]).toBe("all");
  });
});

describe("page registry", () => {
  it("QA Designer reaches only workspace pages: no CRM, payroll or admin", () => {
    const qa = actorFor("sdr", { custom: QA_DESIGNER });
    for (const path of ["/leads", "/clients", "/deals", "/transfers", "/uploads", "/hr/payroll", "/settings", "/admin/roles", "/admin/employee-access", "/audit-logs", "/employees", "/sdr/dashboard"]) {
      expect(canAccessPage(qa, path), path).toBe(false);
    }
    for (const path of ["/workspace", "/my-attendance", "/daily-updates", "/my-hr", "/inbox"]) {
      expect(canAccessPage(qa, path), path).toBe(true);
    }
    expect(getHomePath(qa, ROLE_DASHBOARD_PATHS)).toBe("/workspace");
  });

  it("template roles keep their previous page access", () => {
    const admin = actorFor("admin");
    expect(listAccessiblePages(admin).map((p) => p.path)).toEqual(expect.arrayContaining(["/settings", "/admin/roles", "/hr/payroll", "/leads"]));
    expect(canAccessPage(admin, "/sales/dashboard")).toBe(false);
    const sdr = actorFor("sdr");
    expect(canAccessPage(sdr, "/deals")).toBe(false); // deal:read is "limited" for SDR
    expect(canAccessPage(sdr, "/employees")).toBe(false); // directory scope is own
    expect(canAccessPage(sdr, "/leads")).toBe(true);
    expect(canAccessPage(sdr, "/sdr/dashboard")).toBe(true);
    const hr = actorFor("hr");
    expect(canAccessPage(hr, "/hr/payroll")).toBe(true);
    expect(canAccessPage(hr, "/leads")).toBe(false);
    expect(canAccessPage(hr, "/admin/roles")).toBe(false);
    const ops = actorFor("ops_manager");
    expect(canAccessPage(ops, "/hr/offboarding")).toBe(true);
    expect(canAccessPage(ops, "/hr/payroll")).toBe(false);
    const manager = actorFor("manager");
    expect(canAccessPage(manager, "/admin/attendance")).toBe(false);
    expect(canAccessPage(manager, "/manager/team-attendance")).toBe(true);
    expect(getHomePath(manager, ROLE_DASHBOARD_PATHS)).toBe("/manager/dashboard");
  });

  it("default-denies unknown routes and matches dynamic segments", () => {
    const admin = actorFor("admin");
    expect(canAccessPage(admin, "/not-a-registered-page")).toBe(false);
    expect(findPageDefinition("/leads/abc-123")?.path).toBe("/leads/[id]");
    expect(findPageDefinition("/clients/register")?.path).toBe("/clients/register");
  });

  it("inactive employees reach nothing", () => {
    const exited = actorFor("admin", { status: "exited" });
    expect(listAccessiblePages(exited)).toHaveLength(0);
  });

  it("every registry path is unique", () => {
    const paths = PAGE_REGISTRY.map((p) => p.path);
    expect(new Set(paths).size).toBe(paths.length);
  });
});
