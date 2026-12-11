import { afterEach, describe, expect, it } from "vitest";
import {
  AppError,
  canAccessPage,
  createLocalDevSupabaseShim,
  EntityCommentService,
  FEATURE_REGISTRY,
  FeatureControlService,
  featuresForPage,
  getPermissionScope,
  LeadService,
  PAGE_REGISTRY,
  PermissionService,
  ReminderService,
  resolveEffectiveAccess,
  resolveFeatureAvailability,
  summarizeUnavailable,
  type ActorContext,
  type FeatureConfigRow
} from "@esperance/ba";

const POD_A = "11111111-1111-4111-8111-111111111101";

function actor(userId: string, role: ActorContext["role"], teamId: string | null): ActorContext {
  return { userId, email: `${role}@esperancetech.local`, fullName: role, role, teamId, reportingManagerId: null, employmentStatus: "active", mustChangePassword: false };
}
const ADMIN = actor("22222222-2222-4222-8222-222222222201", "admin", null);
const SDR_ID = "22222222-2222-4222-8222-222222222205";
const LEAD_B = "33333333-3333-4333-8333-333333333302";

const ctxFor = (a: ActorContext) => ({ actor: a, db: createLocalDevSupabaseShim(a.userId) });

/** Builds the SDR actor exactly as AuthService does: resolver + feature availability. */
async function resolvedSdr(): Promise<ActorContext> {
  const db = createLocalDevSupabaseShim(SDR_ID);
  const access = await PermissionService.resolveActorAccess(db, { id: SDR_ID, role: "sdr", employment_status: "active", team_id: POD_A });
  return { ...actor(SDR_ID, "sdr", POD_A), effectivePermissions: access.effectivePermissions, unavailableFeatures: access.unavailableFeatures };
}

async function expectAppError(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toBeInstanceOf(AppError);
  await expect(p).rejects.toMatchObject({ code });
}

const set = (featureKey: string, scopeType: string, scopeRef: string | null, mode: string, extra: Record<string, unknown> = {}) =>
  FeatureControlService.apply(ctxFor(ADMIN), { featureKey, scopeType, scopeRef, mode, reason: "test change", ...extra });

describe("feature registry", () => {
  it("has unique keys, known parents, acyclic dependencies and only registered pages", () => {
    const keys = FEATURE_REGISTRY.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    const pagePaths = new Set(PAGE_REGISTRY.map((p) => p.path));
    for (const f of FEATURE_REGISTRY) {
      if (f.parent) expect(keys).toContain(f.parent);
      for (const d of f.dependsOn) expect(keys).toContain(d);
      for (const p of f.pages) expect(pagePaths.has(p), `${f.key} -> ${p}`).toBe(true);
    }
    // Resolution terminates and protected features stay on even when "disabled" at org level.
    const rows: FeatureConfigRow[] = FEATURE_REGISTRY.map((f) => ({ feature_key: f.key, scope_type: "org", scope_ref: "", mode: "disabled" }));
    const status = resolveFeatureAvailability(rows, { role: "sdr" });
    expect(status.get("administration")?.available).toBe(true);
    expect(status.get("core")?.available).toBe(true);
    expect(status.get("crm")?.available).toBe(false);
  });

  it("every routed page belongs to exactly one module", () => {
    for (const p of PAGE_REGISTRY) {
      const modules = featuresForPage(p.path).filter((k) => !k.includes("."));
      expect(modules.length, p.path).toBe(1);
    }
  });
});

describe("feature precedence", () => {
  const subject = { userId: "u1", role: "sdr", teamId: "t1", departmentId: "d1" };
  const row = (feature_key: string, scope_type: FeatureConfigRow["scope_type"], scope_ref: string, mode: FeatureConfigRow["mode"], extra: Partial<FeatureConfigRow> = {}): FeatureConfigRow => ({
    feature_key,
    scope_type,
    scope_ref,
    mode,
    ...extra
  });

  it("org disable is absolute; otherwise the most specific scope wins", () => {
    expect(resolveFeatureAvailability([row("crm", "org", "", "disabled"), row("crm", "employee", "u1", "enabled")], subject).get("crm")?.available).toBe(false);
    expect(resolveFeatureAvailability([row("crm", "role", "sdr", "disabled"), row("crm", "employee", "u1", "enabled")], subject).get("crm")?.available).toBe(true);
    expect(resolveFeatureAvailability([row("crm", "team", "t1", "disabled"), row("crm", "role", "sdr", "enabled")], subject).get("crm")?.available).toBe(false);
    expect(resolveFeatureAvailability([row("crm", "role", "bdm", "disabled")], subject).get("crm")?.available).toBe(true);
  });

  it("children and dependants follow their parent and dependencies", () => {
    const s = resolveFeatureAvailability([row("crm", "org", "", "disabled")], subject);
    expect(s.get("crm.leads")).toMatchObject({ available: false, source: "parent", blockedBy: "crm" });
    expect(s.get("sales")).toMatchObject({ available: false, source: "dependency", blockedBy: "crm" });
    expect(s.get("operations")?.available).toBe(false);
    expect(s.get("payroll")?.available).toBe(true);
  });

  it("honours start and expiry dates", () => {
    const now = Date.parse("2026-12-11T12:00:00Z");
    const future = row("crm", "role", "sdr", "disabled", { effective_from: "2026-12-12T00:00:00Z" });
    const expired = row("crm", "role", "sdr", "disabled", { expires_at: "2026-12-11T11:00:00Z" });
    expect(resolveFeatureAvailability([future], subject, now).get("crm")?.available).toBe(true);
    expect(resolveFeatureAvailability([expired], subject, now).get("crm")?.available).toBe(true);
  });

  it("availability only removes access: it never grants a permission the role lacks", () => {
    const enabled = resolveFeatureAvailability([row("payroll", "role", "sdr", "enabled")], subject);
    const access = resolveEffectiveAccess({ role: "sdr", employmentStatus: "active", blockedActions: summarizeUnavailable(enabled).blockedActions });
    expect(access.scopes["payroll:manage"]).toBe("none");
    const disabled = resolveFeatureAvailability([row("crm.lead.create", "role", "sdr", "disabled")], subject);
    const after = resolveEffectiveAccess({ role: "sdr", employmentStatus: "active", blockedActions: summarizeUnavailable(disabled).blockedActions });
    expect(after.decisions["lead:create"]).toMatchObject({ scope: "none", source: "feature_disabled" });
    expect(after.scopes["lead:read"]).toBe("own");
  });
});

describe("FeatureControlService end to end (local store)", () => {
  afterEach(async () => {
    for (const [k, t, r] of [
      ["crm.lead.create", "role", "sdr"],
      ["imports", "org", null],
      ["system.comments", "employee", SDR_ID],
      ["reminders", "role", "sdr"],
      ["crm.leads", "employee", SDR_ID]
    ] as const) {
      await set(k, t, r, "inherit");
    }
  });

  it("disables Add Lead for SDR in service and page checks, keeps viewing, and re-enables", async () => {
    await set("crm.lead.create", "role", "sdr", "disabled");
    let sdr = await resolvedSdr();
    expect(getPermissionScope(sdr, "lead:create")).toBe("none");
    expect(getPermissionScope(sdr, "lead:read")).toBe("own");
    expect(canAccessPage(sdr, "/leads")).toBe(true);
    await expectAppError(LeadService.createLead(ctxFor(sdr), {}), "FORBIDDEN");

    await set("crm.lead.create", "role", "sdr", "inherit");
    sdr = await resolvedSdr();
    expect(getPermissionScope(sdr, "lead:create")).toBe("own");
    // Permission passes again; the empty payload now fails validation instead.
    await expectAppError(LeadService.createLead(ctxFor(sdr), {}), "VALIDATION_ERROR");
  });

  it("disables Excel Imports globally, including for Admin, and keeps history", async () => {
    await set("imports", "org", null, "disabled");
    const sdr = await resolvedSdr();
    expect(canAccessPage(sdr, "/uploads")).toBe(false);
    expect(getPermissionScope(sdr, "lead:import")).toBe("none");
    const adminDb = createLocalDevSupabaseShim(ADMIN.userId);
    const adminAccess = await PermissionService.resolveActorAccess(adminDb, { id: ADMIN.userId, role: "admin", employment_status: "active" });
    expect(adminAccess.effectivePermissions["lead:import"]).toBe("none");
    expect(adminAccess.unavailableFeatures).toContain("imports");
  });

  it("gates features without permission actions (comments, reminders) server-side", async () => {
    await set("system.comments", "employee", SDR_ID, "disabled");
    await set("reminders", "role", "sdr", "disabled");
    const sdr = await resolvedSdr();
    await expectAppError(EntityCommentService.list(ctxFor(sdr), { entityType: "lead", entityId: LEAD_B }), "FEATURE_DISABLED");
    await expectAppError(ReminderService.list(ctxFor(sdr), {}), "FEATURE_DISABLED");
    expect(canAccessPage(sdr, "/reminders")).toBe(false);
  });

  it("temporary disable expires on its own", async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const start = new Date(Date.now() - 120_000).toISOString();
    await set("crm.leads", "employee", SDR_ID, "disabled", { effectiveFrom: start, expiresAt: past });
    const sdr = await resolvedSdr();
    expect(canAccessPage(sdr, "/leads")).toBe(true);
  });

  it("refuses protected features, unknown keys, bad scopes and non-admins", async () => {
    await expectAppError(set("administration", "org", null, "disabled"), "PROTECTED_FEATURE");
    await expectAppError(set("crm.leads.nope", "org", null, "disabled"), "VALIDATION_ERROR");
    await expectAppError(set("crm", "role", "designer", "disabled"), "VALIDATION_ERROR");
    await expectAppError(set("crm", "org", null, "disabled", { reason: "x" }), "VALIDATION_ERROR");
    const sdr = await resolvedSdr();
    await expectAppError(
      FeatureControlService.apply(ctxFor(sdr), { featureKey: "crm", scopeType: "org", mode: "disabled", reason: "try it" }),
      "FORBIDDEN"
    );
  });

  it("previews impact without saving, records history and restores through a new revision", async () => {
    const before = await FeatureControlService.history(ctxFor(ADMIN));
    const impact = await FeatureControlService.preview(ctxFor(ADMIN), { featureKey: "crm", scopeType: "role", scopeRef: "sdr", mode: "disabled", reason: "preview only" });
    expect(impact.newlyBlockedFeatures).toEqual(expect.arrayContaining(["crm", "crm.leads", "sales"]));
    expect(impact.blockedPermissionActions).toContain("lead:create");
    expect((await FeatureControlService.history(ctxFor(ADMIN))).length).toBe(before.length);

    const { historyId } = await set("crm.lead.create", "role", "sdr", "disabled");
    const restored = await FeatureControlService.restore(ctxFor(ADMIN), historyId, "undo test change");
    const after = await FeatureControlService.history(ctxFor(ADMIN));
    expect(after.find((h) => h.id === historyId)).toBeTruthy();
    expect(after.find((h) => h.id === restored.historyId)).toMatchObject({ restoredFrom: historyId, newMode: null });
    const sdr = await resolvedSdr();
    expect(getPermissionScope(sdr, "lead:create")).toBe("own");
  });
});
