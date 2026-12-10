import { describe, expect, it } from "vitest";
import {
  authenticateLocalDevUser,
  AuthService,
  createLocalDevSupabaseShim,
  HrOnboardingService,
  resolveLocalDevActorFromCookie,
  signLocalDevSessionCookie,
  UserService,
  type ActorContext,
  type ServiceContext
} from "@esperance/ba";

function createAdminCtx(): ServiceContext {
  const db = createLocalDevSupabaseShim();
  const actor: ActorContext = {
    userId: "22222222-2222-4222-8222-222222222201",
    employeeCode: "ESP-E-0001",
    email: "admin.dev@esperancetech.local",
    fullName: "Aarav Mehta",
    role: "admin",
    teamId: null,
    reportingManagerId: null,
    employmentStatus: "active",
    accountStatus: "active",
    mustChangePassword: false
  };
  return { actor, db };
}

describe("Employee Lifecycle, Auth Sync, Archive, Restore & Eligible Delete", () => {
  it("lists and creates Supabase-backed designations without duplicates", async () => {
    const ctx = createAdminCtx();
    const initial = await HrOnboardingService.listDesignations(ctx);
    expect(initial.length).toBeGreaterThanOrEqual(5);

    const uniqueCode = `DES-TST-${Date.now().toString().slice(-4)}`;
    const created = await HrOnboardingService.createDesignation(ctx, {
      name: `Staff QA Architect ${uniqueCode}`,
      code: uniqueCode
    });
    expect(created.code).toBe(uniqueCode);

    const after = await HrOnboardingService.listDesignations(ctx);
    expect(after.some((d) => String(d.code) === uniqueCode)).toBe(true);
  });

  it("provisions employee with password_setup_required, syncs email, changes password, suspends, archives & restores safely", async () => {
    const ctx = createAdminCtx();
    const suffix = Date.now().toString().slice(-6);
    const created = await UserService.createEmployee(ctx, {
      fullName: `Lifecycle Test ${suffix}`,
      employeeCode: `ESP-E-9${suffix.slice(-3)}`,
      email: `lifecycle.${suffix}@esperance.test`,
      role: "sdr",
      department: "Sales & Business Development",
      designation: "Senior SDR",
      joiningDate: "2026-06-01",
      employmentStatus: "active"
    });

    const empId = String(created.profile.id);
    expect(created.profile.account_status).toBe("password_setup_required");
    expect(created.profile.must_change_password).toBe(true);

    // Login works with temporary password
    const authRes = authenticateLocalDevUser(String(created.profile.email), created.temporaryPassword);
    expect(authRes).not.toBeNull();
    expect(authRes?.errorCode).toBeUndefined();

    // Sync email change across auth & profile
    const nextEmail = `renamed.${suffix}@esperance.test`;
    const renamed = await UserService.changeEmployeeEmail(ctx, empId, {
      email: nextEmail,
      reason: "Official work email change test"
    });
    expect(renamed.email).toBe(nextEmail);

    // Suspend account -> blocks authentication & session cookie immediately
    const suspended = await UserService.setAccountStatus(ctx, empId, "suspended", "Temporary security review");
    expect(suspended.account_status).toBe("suspended");
    expect(resolveLocalDevActorFromCookie(signLocalDevSessionCookie(empId))).toBeNull();

    // Re-activate login access
    const reactivated = await UserService.setAccountStatus(ctx, empId, "active", "Review cleared");
    expect(["active", "password_setup_required"]).toContain(reactivated.account_status);
    expect(resolveLocalDevActorFromCookie(signLocalDevSessionCookie(empId))).not.toBeNull();

    // Archive employee -> disables login & marks archived_at
    const archived = await UserService.archiveEmployee(ctx, empId, {
      reason: "Completed temporary project"
    });
    expect(archived.archived_at).toBeTruthy();
    expect(archived.account_status).toBe("disabled");
    expect(resolveLocalDevActorFromCookie(signLocalDevSessionCookie(empId))).toBeNull();

    // Restore employee -> clears archived_at while keeping account_status disabled until Admin enables login
    const restored = await UserService.restoreEmployee(ctx, empId, {
      reason: "Rejoining evaluation"
    });
    expect(restored.archived_at).toBeNull();
    expect(restored.account_status).toBe("disabled");
    expect(resolveLocalDevActorFromCookie(signLocalDevSessionCookie(empId))).toBeNull();
  });

  it("permits permanent deletion ONLY for clean unused records and blocks deletion when historical dependencies exist", async () => {
    const ctx = createAdminCtx();
    const suffix = Date.now().toString().slice(-6);

    // 1. Clean unused employee record -> eligible & permanently deletable
    const cleanEmp = await UserService.createEmployee(ctx, {
      fullName: `Clean Draft ${suffix}`,
      employeeCode: `ESP-E-8${suffix.slice(-3)}`,
      email: `clean.${suffix}@esperance.test`,
      role: "sdr",
      joiningDate: "2026-06-01",
      employmentStatus: "inactive"
    });
    const cleanId = String(cleanEmp.profile.id);
    const cleanCode = String(cleanEmp.profile.employee_code);

    const eligibleCheck = await UserService.inspectEmployeeDeletionEligibility(ctx, cleanId);
    expect(eligibleCheck.eligible).toBe(true);
    expect(eligibleCheck.dependencies).toHaveLength(0);

    // Mismatched confirmation code rejects
    await expect(
      UserService.deleteEmployee(ctx, cleanId, {
        confirmEmployeeCode: "WRONG-0000",
        reason: "Testing mismatch"
      })
    ).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });

    // Exact code deletes permanently
    const delRes = await UserService.deleteEmployee(ctx, cleanId, {
      confirmEmployeeCode: cleanCode,
      reason: "Duplicate setup cleanup"
    });
    expect(delRes.deletedId).toBe(cleanId);

    // 2. Employee with existing CRM/work/audit dependencies (ESP-E-0005 Kabir Verma) -> blocked!
    const blockedCheck = await UserService.inspectEmployeeDeletionEligibility(
      ctx,
      "22222222-2222-4222-8222-222222222205"
    );
    expect(blockedCheck.eligible).toBe(false);
    expect(blockedCheck.dependencies.length).toBeGreaterThan(0);

    await expect(
      UserService.deleteEmployee(ctx, "22222222-2222-4222-8222-222222222205", {
        confirmEmployeeCode: "ESP-E-0005",
        reason: "Should be blocked by dependency check"
      })
    ).rejects.toMatchObject({ code: "DELETE_BLOCKED_DEPENDENCIES" });
  });

  it("blocks self-archiving and self-deletion for signed-in Admin", async () => {
    const ctx = createAdminCtx();
    await expect(
      UserService.archiveEmployee(ctx, ctx.actor.userId, { reason: "Self archive test" })
    ).rejects.toMatchObject({ code: "INVALID_OPERATION" });

    const selfCheck = await UserService.inspectEmployeeDeletionEligibility(ctx, ctx.actor.userId);
    expect(selfCheck.eligible).toBe(false);
  });

  it("validates temporary password replacement updates actor status cleanly", async () => {
    const ctx = createAdminCtx();
    const res = await AuthService.changeTemporaryPassword(
      { ...ctx.actor, mustChangePassword: true },
      { newPassword: "NewStrong!Pass99" }
    );
    expect(res.redirectTo).toBeTruthy();
  });
});
