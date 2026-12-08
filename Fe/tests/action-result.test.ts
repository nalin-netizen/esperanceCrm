import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionError, callAction } from "../src/lib/action-result";

describe("callAction", () => {
  afterEach(() => vi.useRealTimers());

  it("returns data from a successful action", async () => {
    await expect(callAction(Promise.resolve({ ok: true as const, data: { id: "d1" } }))).resolves.toEqual({ id: "d1" });
  });

  it("surfaces the service's own message for expected failures", async () => {
    const err = await callAction(
      Promise.resolve({ ok: false as const, error: { code: "VALIDATION_ERROR", message: "Deal title is required." } })
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ActionError);
    expect((err as ActionError).message).toBe("Deal title is required.");
    expect((err as ActionError).code).toBe("VALIDATION_ERROR");
  });

  it("maps fetch failures to a connection message", async () => {
    const err = await callAction(Promise.reject(new TypeError("Failed to fetch"))).catch((e: unknown) => e);
    expect((err as ActionError).code).toBe("NETWORK");
    expect((err as ActionError).message).toMatch(/connection/i);
  });

  it("stops waiting after the timeout", async () => {
    vi.useFakeTimers();
    const pending = callAction(new Promise<never>(() => {}), { timeoutMs: 1000 }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(1000);
    const err = await pending;
    expect((err as ActionError).code).toBe("TIMEOUT");
    expect((err as ActionError).message).toMatch(/refresh the page/i);
  });
});
