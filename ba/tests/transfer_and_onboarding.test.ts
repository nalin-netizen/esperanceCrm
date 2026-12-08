import { describe, expect, it, vi } from "vitest";
import { DealService, TransferService } from "@ba/services";
import type { ActorContext } from "@ba/types";

function makeActor(role: ActorContext["role"], userId = "user-1"): ActorContext {
  return {
    userId,
    email: `${role}@esperancetech.local`,
    fullName: `User ${role}`,
    role,
    teamId: "team-1",
    reportingManagerId: "mgr-1",
    employmentStatus: "active",
    mustChangePassword: false
  };
}

describe("Transfer & Deal Business Guards", () => {
  it("rejects transfer to an inactive recipient or HR role", async () => {
    const sdr = makeActor("sdr", "sdr-1");
    const mockDb = {
      from: vi.fn((table: string) => {
        if (table === "leads") {
          return {
            select: () => ({
              eq: () => ({
                single: async () => ({
                  data: { id: "11111111-1111-4111-8111-111111111111", current_handler_id: "sdr-1", team_id: "team-1", company_name: "Acme", lead_code: "ESP-L-000001" },
                  error: null
                })
              })
            })
          };
        }
        if (table === "profiles") {
          return {
            select: () => ({
              eq: () => ({
                single: async () => ({
                  data: { id: "22222222-2222-4222-8222-222222222222", full_name: "HR User", email: "hr@example.com", role: "hr", team_id: null, employment_status: "active" },
                  error: null
                })
              })
            })
          };
        }
        return {};
      })
    } as never;

    await expect(
      TransferService.initiateTransfer(
        { actor: sdr, db: mockDb },
        {
          leadId: "11111111-1111-4111-8111-111111111111",
          toHandlerId: "22222222-2222-4222-8222-222222222222",
          reason: "Handover qualified prospect"
        }
      )
    ).rejects.toThrow(/cannot receive client transfers/i);
  });

  it("requires a lost reason when closing a deal as Lost", async () => {
    const bdm = makeActor("bdm", "bdm-1");
    const mockDb = {} as never;

    await expect(
      DealService.updateStage({ actor: bdm, db: mockDb }, "deal-1", {
        stage: "lost",
        lostReason: "   "
      })
    ).rejects.toThrow(/lost reason is mandatory/i);
  });
});
