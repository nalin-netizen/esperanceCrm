import { describe, expect, it } from "vitest";
import { canPerform, requirePermission } from "@ba/authorization";
import { createLocalDevSupabaseShim } from "@ba/integrations";
import {
  AuditService,
  getDefaultDashboardPath,
  KPIService,
  ReportService,
  SearchService
} from "@ba/services";
import type { ActorContext, AppRole } from "@ba/types";

function makeActor(
  role: AppRole,
  employmentStatus: ActorContext["employmentStatus"] = "active",
  userId?: string,
  teamId: string | null = "11111111-1111-4111-8111-111111111101"
): ActorContext {
  return {
    userId: userId ?? `user-${role}`,
    email: `${role}@esperancetech.local`,
    fullName: `Test ${role}`,
    role,
    teamId,
    reportingManagerId: null,
    employmentStatus,
    mustChangePassword: false
  };
}

describe("Role-Based Authorization Matrix & Data Isolation (EOS V1.1)", () => {
  it("resolves dedicated role dashboard paths directly and forces password change when flagged", () => {
    expect(getDefaultDashboardPath("admin")).toBe("/admin/dashboard");
    expect(getDefaultDashboardPath("ops_manager")).toBe("/operations/dashboard");
    expect(getDefaultDashboardPath("manager")).toBe("/manager/dashboard");
    expect(getDefaultDashboardPath("sdr")).toBe("/sdr/dashboard");
    expect(getDefaultDashboardPath("bdm")).toBe("/bdm/dashboard");
    expect(getDefaultDashboardPath("sales")).toBe("/sales/dashboard");
    expect(getDefaultDashboardPath("hr")).toBe("/hr/dashboard");
    expect(getDefaultDashboardPath("sdr", true)).toBe("/change-password");
  });

  it("isolates confidential HR private records to HR and Admin only", () => {
    expect(canPerform(makeActor("hr"), "employee:read_private")).toBe(true);
    expect(canPerform(makeActor("admin"), "employee:read_private")).toBe(true);
    expect(canPerform(makeActor("ops_manager"), "employee:read_private")).toBe(false);
    expect(canPerform(makeActor("manager"), "employee:read_private")).toBe(false);
    expect(canPerform(makeActor("sdr"), "employee:read_private")).toBe(false);
    expect(canPerform(makeActor("bdm"), "employee:read_private")).toBe(false);
    expect(canPerform(makeActor("sales"), "employee:read_private")).toBe(false);
  });

  it("blocks HR from accessing leads, transfers, deals, and final onboarding", () => {
    const hr = makeActor("hr");
    expect(canPerform(hr, "lead:read")).toBe(false);
    expect(canPerform(hr, "deal:read")).toBe(false);
    expect(canPerform(hr, "deal:write")).toBe(false);
    expect(canPerform(hr, "transfer:initiate")).toBe(false);
    expect(canPerform(hr, "onboarding:finalize")).toBe(false);
  });

  it("allows SDR to register prospects and initiate transfers, but blocks deal writes and final onboarding", () => {
    const sdr = makeActor("sdr");
    expect(canPerform(sdr, "lead:create")).toBe(true);
    expect(canPerform(sdr, "client:register_prospect")).toBe(true);
    expect(canPerform(sdr, "transfer:initiate")).toBe(true);
    expect(canPerform(sdr, "transfer:approve")).toBe(false);
    expect(canPerform(sdr, "deal:write")).toBe(false);
    expect(canPerform(sdr, "onboarding:finalize")).toBe(false);
  });

  it("blocks exited or inactive employees from all actions", () => {
    const exitedSdr = makeActor("sdr", "exited");
    const inactiveAdmin = makeActor("admin", "inactive");
    expect(canPerform(exitedSdr, "lead:read")).toBe(false);
    expect(() => requirePermission(inactiveAdmin, "user:manage_roles")).toThrow(/inactive or exited/i);
  });

  it("restricts employee account creation, role management, and password resets strictly to Admin", () => {
    expect(canPerform(makeActor("admin"), "user:create")).toBe(true);
    expect(canPerform(makeActor("admin"), "user:manage_roles")).toBe(true);
    expect(canPerform(makeActor("admin"), "user:reset_password")).toBe(true);
    expect(canPerform(makeActor("hr"), "user:create")).toBe(false);
    expect(canPerform(makeActor("hr"), "user:manage_roles")).toBe(false);
    expect(canPerform(makeActor("hr"), "user:reset_password")).toBe(false);
    expect(canPerform(makeActor("ops_manager"), "user:create")).toBe(false);
  });

  it("redacts commercial pipeline values from SDR and HR KPI stats & blocks HR from sales_stats CSV export", async () => {
    const db = createLocalDevSupabaseShim();
    const sdr = makeActor("sdr", "active", "22222222-2222-4222-8222-222222222205");
    const hr = makeActor("hr", "active", "22222222-2222-4222-8222-222222222204", null);

    const sdrStats = await KPIService.getSalesWorkStats({ actor: sdr, db });
    expect(sdrStats.dealsWon).toBe(0);
    expect(sdrStats.wonDealValuePaise).toBe(0);
    expect(sdrStats.proposalsSent).toBe(0);
    expect(sdrStats.dealStages).toEqual([]);

    const sdrCsv = await ReportService.exportReportCsv({ actor: sdr, db }, "sales_stats");
    expect(sdrCsv.csv).not.toContain("Won Deal Value");
    expect(sdrCsv.csv).not.toContain("Proposals Sent");

    await expect(ReportService.exportReportCsv({ actor: hr, db }, "sales_stats")).rejects.toThrow(/HR role/i);
    await expect(ReportService.exportReportCsv({ actor: sdr, db }, "pipeline")).rejects.toThrow();
    await expect(ReportService.exportReportCsv({ actor: sdr, db }, "hr_headcount")).rejects.toThrow();
  });

  it("enforces role-scoped audit log filtering and global search boundaries", async () => {
    const db = createLocalDevSupabaseShim();
    const admin = makeActor("admin", "active", "22222222-2222-4222-8222-222222222201", null);
    const ops = makeActor("ops_manager", "active", "22222222-2222-4222-8222-222222222202", null);
    const hr = makeActor("hr", "active", "22222222-2222-4222-8222-222222222204", null);
    const sdr = makeActor("sdr", "active", "22222222-2222-4222-8222-222222222205");

    await AuditService.record({ actor: admin, db }, { action: "hr.private_viewed", entityType: "employee_private", entityId: "e1" });
    await AuditService.record({ actor: admin, db }, { action: "deal.updated", entityType: "deal", entityId: "d1" });

    const opsLogs = await AuditService.list({ actor: ops, db }, {});
    expect(opsLogs.items.some((l) => l.entity_type === "employee_private")).toBe(false);
    expect(opsLogs.items.some((l) => l.entity_type === "deal")).toBe(true);

    const hrLogs = await AuditService.list({ actor: hr, db }, {});
    expect(hrLogs.items.some((l) => l.entity_type === "deal")).toBe(false);
    expect(hrLogs.items.some((l) => l.entity_type === "employee_private")).toBe(true);

    const sdrSearch = await SearchService.globalSearch({ actor: sdr, db }, "Aarav");
    expect(sdrSearch.employees).toEqual([]);
    expect(sdrSearch.deals).toEqual([]);

    const hrSearch = await SearchService.globalSearch({ actor: hr, db }, "Kin");
    expect(hrSearch.leads).toEqual([]);
    expect(hrSearch.clients).toEqual([]);
    expect(hrSearch.deals).toEqual([]);
  });
});
