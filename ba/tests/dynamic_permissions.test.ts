import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { canPerform, getPermissionScope, requirePermission } from "@ba/authorization";
import { createLocalDevSupabaseShim } from "@ba/integrations";
import { PermissionService } from "@ba/services";
import type { ActorContext } from "@ba/types";

function makeActor(role: ActorContext["role"], overrides?: Record<string, "all" | "team" | "own" | "limited" | "none">): ActorContext {
  return {
    userId: "22222222-2222-4222-8222-222222222201",
    email: `${role}@esperance.local`,
    fullName: `Test ${role}`,
    role,
    teamId: null,
    reportingManagerId: null,
    employmentStatus: "active",
    mustChangePassword: false,
    effectivePermissions: overrides
  };
}

describe("Dynamic Role Permissions & Employee Overrides", () => {
  it("resolves dynamic effectivePermissions over static PERMISSION_MATRIX defaults", () => {
    const baseSdr = makeActor("sdr");
    expect(canPerform(baseSdr, "deal:write")).toBe(false);
    expect(getPermissionScope(baseSdr, "client:read")).toBe("limited");

    const elevatedSdr = makeActor("sdr", {
      "deal:write": "own",
      "client:read": "own",
      "lead:create": "none"
    });
    expect(canPerform(elevatedSdr, "deal:write")).toBe(true);
    expect(getPermissionScope(elevatedSdr, "deal:write")).toBe("own");
    expect(getPermissionScope(elevatedSdr, "client:read")).toBe("own");
    expect(canPerform(elevatedSdr, "lead:create")).toBe(false);
    expect(() => requirePermission(elevatedSdr, "lead:create")).toThrow(/not authorized/i);
  });

  it("merges role_permissions and skips expired temporary overrides in resolveEffectivePermissions", async () => {
    const pastIso = new Date(Date.now() - 3600_000).toISOString();
    const futureIso = new Date(Date.now() + 3600_000).toISOString();

    const mockDb = {
      from(table: string) {
        return {
          select() {
            return this;
          },
          eq() {
            if (table === "role_permissions") {
              return Promise.resolve({
                data: [{ action: "client:read_commercial", scope: "own" }],
                error: null
              });
            }
            return Promise.resolve({
              data: [
                {
                  action: "deal:write",
                  mode: "allow",
                  scope: "own",
                  effective_from: pastIso,
                  expires_at: futureIso
                },
                {
                  action: "proposal:manage",
                  mode: "allow",
                  scope: "own",
                  effective_from: pastIso,
                  expires_at: pastIso
                },
                {
                  action: "lead:import",
                  mode: "deny",
                  scope: null,
                  effective_from: pastIso,
                  expires_at: null
                }
              ],
              error: null
            });
          }
        };
      }
    } as unknown as SupabaseClient;

    const resolved = await PermissionService.resolveEffectivePermissions(mockDb, "u-1", "sdr");
    expect(resolved["client:read_commercial"]).toBe("own");
    expect(resolved["deal:write"]).toBe("own");
    expect(resolved["proposal:manage"]).toBe("none"); // expired temporary override ignored
    expect(resolved["lead:import"]).toBe("none"); // denied by active override
  });

  it("protects core Admin security permissions and blocks non-Admin callers", async () => {
    const db = createLocalDevSupabaseShim();
    const opsActor = makeActor("ops_manager");
    const adminActor = makeActor("admin");

    await expect(
      PermissionService.updateRolePermission({ actor: opsActor, db }, {
        role: "sdr",
        action: "deal:write",
        scope: "own",
        reason: "Unauthorized attempt"
      })
    ).rejects.toThrow(/not authorized/i);

    await expect(
      PermissionService.updateRolePermission({ actor: adminActor, db }, {
        role: "admin",
        action: "settings:manage",
        scope: "none",
        reason: "Should fail core lock"
      })
    ).rejects.toThrow(/Protected Admin/i);

    await expect(
      PermissionService.upsertEmployeeOverride({ actor: adminActor, db }, "22222222-2222-4222-8222-222222222201", {
        action: "user:manage_roles",
        mode: "deny",
        reason: "Should fail core lock"
      })
    ).rejects.toThrow(/Protected Admin/i);
  });
});
