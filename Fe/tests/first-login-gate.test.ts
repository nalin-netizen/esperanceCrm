import { beforeEach, describe, expect, it, vi } from "vitest";

// Audit P1-006: an account that must replace its temporary password may only
// reach the change-password API, never other routes or server actions.

const state: { ctx: unknown } = { ctx: null };

vi.mock("@/lib/supabase/server", () => ({
  getOptionalServiceContext: vi.fn(async () => state.ctx)
}));

const { requireApiContext } = await import("@/lib/api-helpers");

function ctxWith(mustChangePassword: boolean) {
  return { actor: { userId: "u1", role: "sdr", mustChangePassword }, db: {} };
}

describe("first-login password gate on API routes", () => {
  beforeEach(() => {
    state.ctx = null;
  });

  it("returns 401 without a session", async () => {
    const res = await requireApiContext();
    expect(res.ctx).toBeNull();
    expect(res.errorResponse?.status).toBe(401);
  });

  it("blocks an account that still has a temporary password", async () => {
    state.ctx = ctxWith(true);
    const res = await requireApiContext();
    expect(res.ctx).toBeNull();
    expect(res.errorResponse?.status).toBe(403);
    const body = await res.errorResponse!.json();
    expect(body.error.code).toBe("PASSWORD_CHANGE_REQUIRED");
  });

  it("lets that account reach the change-password route", async () => {
    state.ctx = ctxWith(true);
    const res = await requireApiContext({ allowPendingPasswordChange: true });
    expect(res.errorResponse).toBeNull();
    expect(res.ctx).toBe(state.ctx);
  });

  it("passes a normal session through", async () => {
    state.ctx = ctxWith(false);
    const res = await requireApiContext();
    expect(res.errorResponse).toBeNull();
    expect(res.ctx).toBe(state.ctx);
  });
});
