import { describe, expect, it } from "vitest";
import {
  ALL_ROLES,
  adminCreateEmployeeSchema,
  adminEditEmployeeSchema,
  authenticateLocalDevUser,
  changePasswordSchema,
  checkLoginRateLimit,
  clearLoginRateLimit,
  generateTemporaryPassword,
  getDefaultDashboardPath,
  loginSchema,
  recordFailedLoginAttempt,
  resolveLocalDevActorFromCookie,
  ROLE_DASHBOARD_PATHS,
  signLocalDevSessionCookie,
  UserService
} from "@esperance/ba";
import type { ActorContext, AppRole } from "@esperance/ba";

function actor(role: AppRole): ActorContext {
  return {
    userId: `u-${role}`,
    email: `${role}@esperancetech.local`,
    fullName: role,
    role,
    teamId: null,
    reportingManagerId: null,
    employmentStatus: "active",
    mustChangePassword: false
  };
}

describe("Simplified Admin-Controlled Authentication (EOS V1.1)", () => {
  it("rate-limits repeated failed logins and clears on success", () => {
    const key = `127.0.0.1:test-${Date.now()}@esperancetech.local`;
    for (let i = 0; i < 7; i++) {
      expect(checkLoginRateLimit(key).allowed).toBe(true);
      recordFailedLoginAttempt(key);
    }
    recordFailedLoginAttempt(key);
    const blocked = checkLoginRateLimit(key);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    clearLoginRateLimit(key);
    expect(checkLoginRateLimit(key).allowed).toBe(true);
  });

  it("generates strong temporary passwords meeting changePasswordSchema", () => {
    const temp = generateTemporaryPassword(14);
    expect(temp.length).toBe(14);
    expect(changePasswordSchema.safeParse({ newPassword: temp }).success).toBe(true);
  });

  it("forces first-login password change before dashboard redirect across all 7 roles", () => {
    for (const role of ALL_ROLES) {
      expect(getDefaultDashboardPath(role, true)).toBe("/change-password");
      expect(getDefaultDashboardPath(role, false)).toBe(ROLE_DASHBOARD_PATHS[role]);
    }
  });

  it("blocks non-Admin roles from creating employees or resetting passwords", async () => {
    const mockDb = {} as never;
    for (const role of ["hr", "ops_manager", "manager", "sdr", "bdm", "sales"] as const) {
      await expect(
        UserService.createEmployee(
          { actor: actor(role), db: mockDb },
          { fullName: "Test User", email: "test@esperancetech.local", role: "sdr" }
        )
      ).rejects.toThrow(/not authorized/i);

      await expect(
        UserService.resetEmployeePassword({ actor: actor(role), db: mockDb }, "user-1", "Reset")
      ).rejects.toThrow(/not authorized/i);

      await expect(
        UserService.revokeEmployeeSessions({ actor: actor(role), db: mockDb }, "user-1", "Revoke")
      ).rejects.toThrow(/not authorized/i);

      await expect(
        UserService.editEmployeeDetails({ actor: actor(role), db: mockDb }, "user-1", {
          fullName: "Edited Name",
          reason: "Correction"
        })
      ).rejects.toThrow(/not authorized/i);
    }
  });

  it("validates login and admin employee creation/edit payloads", () => {
    expect(loginSchema.safeParse({ email: "bad", password: "123" }).success).toBe(false);
    expect(
      adminCreateEmployeeSchema.safeParse({
        fullName: "Neha Singh",
        employeeCode: "ESP-E-0010",
        email: "neha@esperancetech.local",
        phone: "+919800000010",
        department: "Sales",
        role: "bdm",
        employmentStatus: "active"
      }).success
    ).toBe(true);
    expect(
      adminEditEmployeeSchema.safeParse({
        fullName: "Neha Singh",
        department: "Enterprise Sales",
        reason: "Department transfer"
      }).success
    ).toBe(true);
  });

  it("authenticates dev-only local preview accounts with signed session cookies", () => {
    const ok = authenticateLocalDevUser("admin.dev@esperancetech.local", "Admin123@");
    expect(ok?.actor.role).toBe("admin");
    expect(authenticateLocalDevUser("admin.dev@esperancetech.local", "WrongPass")).toBeNull();

    const cookie = signLocalDevSessionCookie(ok!.actor.userId);
    const resolved = resolveLocalDevActorFromCookie(cookie);
    expect(resolved?.email).toBe("admin.dev@esperancetech.local");
    expect(resolveLocalDevActorFromCookie(`${cookie}tampered`)).toBeNull();
  });
});

describe("password minimum length (6, changed 2026-12-11)", () => {
  const ok = (newPassword: string, confirmPassword?: string) =>
    changePasswordSchema.safeParse({ newPassword, confirmPassword }).success;
  it("rejects 5 characters and empty, accepts 6 and longer", () => {
    expect(ok("Ab1cd")).toBe(false);
    expect(ok("")).toBe(false);
    expect(ok("Ab1cde")).toBe(true);
    expect(ok("Ab1cdefghijklmnopqrstuvwxyz-long-passphrase")).toBe(true);
  });
  it("keeps the composition rules and rejects a mismatched confirmation", () => {
    expect(ok("abcdef")).toBe(false);
    expect(ok("Ab1cde", "Ab1cdX")).toBe(false);
    expect(ok("Ab1cde", "Ab1cde")).toBe(true);
  });
  it("Admin-chosen temporary passwords follow the same rule", () => {
    const base = { fullName: "Synthetic Person", email: "synthetic@example.test", role: "sales" };
    const r5 = adminCreateEmployeeSchema.safeParse({ ...base, temporaryPassword: "Ab1cd" });
    const r6 = adminCreateEmployeeSchema.safeParse({ ...base, temporaryPassword: "Ab1cde" });
    expect(r5.success ? [] : r5.error.issues.map((i) => i.path.join("."))).toContain("temporaryPassword");
    expect(r6.success ? [] : r6.error.issues.map((i) => i.path.join("."))).not.toContain("temporaryPassword");
  });
});
