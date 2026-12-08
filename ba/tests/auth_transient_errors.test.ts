import { describe, expect, it } from "vitest";
import { isTransientAuthError } from "@esperance/ba";

describe("isTransientAuthError", () => {
  it("treats network failures and Auth 5xx as transient", () => {
    expect(isTransientAuthError({ name: "AuthRetryableFetchError", status: 0 })).toBe(true);
    expect(isTransientAuthError({ name: "AuthApiError", status: 0 })).toBe(true);
    expect(isTransientAuthError({ name: "AuthApiError", status: 502 })).toBe(true);
    expect(isTransientAuthError({ name: "AuthApiError", status: 503 })).toBe(true);
  });

  it("treats rejected or expired tokens as real auth failures", () => {
    expect(isTransientAuthError({ name: "AuthApiError", status: 401 })).toBe(false);
    expect(isTransientAuthError({ name: "AuthApiError", status: 403 })).toBe(false);
    expect(isTransientAuthError({ name: "AuthSessionMissingError", status: 400 })).toBe(false);
    expect(isTransientAuthError({ name: "AuthInvalidJwtError" })).toBe(false);
  });
});
