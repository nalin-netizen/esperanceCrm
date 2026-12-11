import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// "Forgot password" email reset: request route and reset-link landing route.

const auth = {
  resetPasswordForEmail: vi.fn(),
  exchangeCodeForSession: vi.fn(),
  verifyOtp: vi.fn()
};

vi.mock("@/lib/supabase/server", () => ({
  createServerAuthSupabaseClient: vi.fn(async () => ({ auth }))
}));

vi.mock("@esperance/ba", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@esperance/ba")>();
  return { ...actual, isSupabaseConfigured: () => true };
});

const { POST } = await import("@/app/api/auth/forgot-password/route");
const { GET } = await import("@/app/auth/confirm/route");

let ipCounter = 0;
function resetRequest(body: unknown, ip = `10.0.0.${++ipCounter}`) {
  return new NextRequest("http://localhost:3000/api/auth/forgot-password", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body)
  });
}

function confirmRequest(query: string) {
  return new NextRequest(`http://localhost:3000/auth/confirm${query}`);
}

describe("POST /api/auth/forgot-password", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
  });

  it("rejects an invalid email without contacting Supabase", async () => {
    const res = await POST(resetRequest({ email: "not-an-email" }));
    expect(res.status).toBe(400);
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it("asks Supabase for a reset email that lands on /auth/confirm", async () => {
    const res = await POST(resetRequest({ email: "  QA.Reset@Example.test " }));
    expect(res.status).toBe(200);
    expect(auth.resetPasswordForEmail).toHaveBeenCalledTimes(1);
    const [email, opts] = auth.resetPasswordForEmail.mock.calls[0]!;
    expect(email).toBe("qa.reset@example.test");
    expect(String(opts.redirectTo)).toMatch(/\/auth\/confirm$/);
  });

  it("gives the same reply whether or not the account exists", async () => {
    const ok = await (await POST(resetRequest({ email: "qa.one@example.test" }))).json();
    auth.resetPasswordForEmail.mockResolvedValueOnce({ data: null, error: { status: 400, code: "user_not_found" } });
    const missing = await (await POST(resetRequest({ email: "qa.two@example.test" }))).json();
    expect(missing).toEqual(ok);
  });

  it("never accepts or forwards a password field", async () => {
    await POST(resetRequest({ email: "qa.three@example.test", password: "Ignored1" }));
    const [, opts] = auth.resetPasswordForEmail.mock.calls[0]!;
    expect(JSON.stringify(opts)).not.toContain("Ignored1");
  });

  it("rate-limits repeated requests from one address", async () => {
    const ip = "10.9.9.9";
    const statuses: number[] = [];
    for (let i = 0; i < 9; i++) {
      statuses.push((await POST(resetRequest({ email: "qa.limit@example.test" }, ip))).status);
    }
    expect(statuses.slice(0, 8).every((s) => s === 200)).toBe(true);
    expect(statuses[8]).toBe(429);
    expect(auth.resetPasswordForEmail).toHaveBeenCalledTimes(8);
  });
});

describe("GET /auth/confirm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.exchangeCodeForSession.mockResolvedValue({ data: {}, error: null });
    auth.verifyOtp.mockResolvedValue({ data: {}, error: null });
  });

  it("swaps a PKCE code for a session and opens the new-password page", async () => {
    const res = await GET(confirmRequest("?code=abc"));
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith("abc");
    expect(res.headers.get("location")).toBe("http://localhost:3000/change-password?reason=reset");
  });

  it("accepts a recovery token hash", async () => {
    const res = await GET(confirmRequest("?token_hash=th&type=recovery"));
    expect(auth.verifyOtp).toHaveBeenCalledWith({ type: "recovery", token_hash: "th" });
    expect(res.headers.get("location")).toContain("/change-password?reason=reset");
  });

  it("refuses other token types", async () => {
    const res = await GET(confirmRequest("?token_hash=th&type=magiclink"));
    expect(auth.verifyOtp).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toContain("/forgot-password?status=invalid");
  });

  it("sends expired links back to request a new one", async () => {
    const res = await GET(confirmRequest("?error=access_denied&error_code=otp_expired"));
    expect(res.headers.get("location")).toContain("/forgot-password?status=expired");
  });

  it("reports a code that cannot be exchanged", async () => {
    auth.exchangeCodeForSession.mockResolvedValueOnce({ data: null, error: { code: "bad_code_verifier" } });
    const res = await GET(confirmRequest("?code=abc"));
    expect(res.headers.get("location")).toContain("/forgot-password?status=invalid");
  });

  it("ignores a next= parameter, so it cannot redirect elsewhere", async () => {
    const res = await GET(confirmRequest("?code=abc&next=https://evil.example"));
    expect(res.headers.get("location")).toBe("http://localhost:3000/change-password?reason=reset");
  });
});
