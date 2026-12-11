import type { ActorContext, AppRole, ProfileRecord } from "@ba/types";
import { assertActiveActor } from "@ba/authorization";
import {
  createLocalDevSupabaseShim,
  createServiceRoleSupabaseClient,
  createUserScopedSupabaseClient,
  isSupabaseConfigured,
  setLocalDevUserPassword
} from "@ba/integrations";
import { changePasswordSchema } from "@ba/validation";

import { AppError } from "@ba/utils";
import { PermissionService } from "./permission.service";
import { ROLE_DASHBOARD_PATHS } from "../config/terminology";

export function getDefaultDashboardPath(role: AppRole, mustChangePassword = false): string {
  if (mustChangePassword) return "/change-password";
  return ROLE_DASHBOARD_PATHS[role] ?? "/workspace";
}

/**
 * Reads the `sub` claim from a JWT WITHOUT verifying it. Only used as a lookup
 * hint so the profile query can run concurrently with `auth.getUser()`; the
 * verified user id from `getUser()` is always compared against it afterwards.
 */
function readUnverifiedJwtSubject(accessToken: string): string | null {
  try {
    const payload = accessToken.split(".")[1];
    if (!payload) return null;
    const json = Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const sub = (JSON.parse(json) as { sub?: unknown }).sub;
    return typeof sub === "string" && sub.length > 0 ? sub : null;
  } catch {
    return null;
  }
}

/**
 * True for Supabase Auth errors that say nothing about the token's validity:
 * fetch failures (AuthRetryableFetchError, status 0) and 5xx responses.
 */
export function isTransientAuthError(err: { name?: string; status?: number }): boolean {
  if (err.name === "AuthRetryableFetchError") return true;
  const status = err.status;
  return status === 0 || (typeof status === "number" && status >= 500);
}

const PROFILE_ACTOR_COLUMNS =
  "id, employee_code, email, full_name, role, team_id, reporting_manager_id, employment_status, account_status, archived_at, must_change_password, permission_revision, department_id";

export class AuthService {
  static async resolveActorFromToken(accessToken: string): Promise<ActorContext> {
    const db = createUserScopedSupabaseClient(accessToken);
    const hintedUserId = readUnverifiedJwtSubject(accessToken);

    // Token verification (network call to Supabase Auth) and the RLS-scoped
    // profile lookup run concurrently instead of as two sequential round trips.
    // The profile is only trusted if its id equals the VERIFIED user id.
    const profileQuery = (userId: string) =>
      db
        .from("profiles")
        .select(PROFILE_ACTOR_COLUMNS)
        .eq("id", userId)
        .single<Pick<
          ProfileRecord,
          | "id"
          | "employee_code"
          | "email"
          | "full_name"
          | "role"
          | "team_id"
          | "reporting_manager_id"
          | "employment_status"
          | "account_status"
          | "archived_at"
          | "must_change_password"
          | "permission_revision"
        >>();

    const [userResult, hintedProfileResult] = await Promise.all([
      db.auth.getUser(),
      hintedUserId ? profileQuery(hintedUserId) : Promise.resolve(null)
    ]);
    const { data: userData, error: userErr } = userResult;
    if (userErr && isTransientAuthError(userErr)) {
      // Network failure or Supabase Auth outage: the session may be perfectly
      // valid, so do not treat it as expired. Access is still denied.
      throw new AppError("AUTH_UNAVAILABLE", "Authentication service is temporarily unavailable.", 503);
    }
    if (userErr || !userData.user) {
      throw new AppError("UNAUTHORIZED", "Authentication session is missing or expired.", 401);
    }

    const { data: profile, error: profErr } =
      hintedProfileResult && hintedUserId === userData.user.id
        ? hintedProfileResult
        : await profileQuery(userData.user.id);

    // PGRST116 = no row visible (missing profile or hidden by RLS). Any other
    // error is a database/network failure, not proof the profile is absent.
    if (profErr && profErr.code !== "PGRST116") {
      throw new AppError("AUTH_UNAVAILABLE", "Unable to load your profile right now.", 503);
    }
    if (profErr || !profile) {
      throw new AppError("PROFILE_NOT_FOUND", "Employee profile does not exist for this account.", 403);
    }

    if (
      profile.employment_status === "exited" ||
      profile.employment_status === "inactive" ||
      profile.employment_status === "invited" ||
      Boolean(profile.archived_at) ||
      profile.account_status === "disabled" ||
      profile.account_status === "suspended" ||
      profile.account_status === "revoked" ||
      profile.account_status === "not_created"
    ) {
      throw new AppError(
        "ACCOUNT_DISABLED",
        "Your employee account has been deactivated. Contact your administrator.",
        403
      );
    }

    const { effectivePermissions, customRole, unavailableFeatures } = await PermissionService.resolveActorAccess(db, profile);

    return {
      userId: profile.id,
      employeeCode: profile.employee_code ?? null,
      email: profile.email,
      fullName: profile.full_name,
      role: profile.role,
      teamId: profile.team_id,
      reportingManagerId: profile.reporting_manager_id,
      employmentStatus: profile.employment_status,
      accountStatus: profile.account_status ?? "active",
      mustChangePassword: Boolean(profile.must_change_password),
      permissionRevision: Number(profile.permission_revision ?? 1),
      effectivePermissions,
      customRole
    };
  }

  /**
   * Allows an authenticated active employee to replace their temporary password
   * on first login (or update password) without exposing plaintext credentials.
   */
  static async changeTemporaryPassword(
    actor: ActorContext,
    rawInput: unknown
  ): Promise<{ redirectTo: string }> {
    assertActiveActor(actor);
    const parsed = changePasswordSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError(
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message || "Password does not meet security requirements.",
        400,
        parsed.error.flatten()
      );
    }

    if (!isSupabaseConfigured()) {
      if (process.env.NODE_ENV === "production") {
        throw new AppError("AUTH_UNAVAILABLE", "Authentication service is not configured.", 503);
      }
      setLocalDevUserPassword(actor.userId, parsed.data.newPassword, false);
      const devDb = createLocalDevSupabaseShim();
      const nowIso = new Date().toISOString();
      await devDb.from("audit_log").insert({
        actor_id: actor.userId,
        actor_role: actor.role,
        action: "auth.password_changed",
        entity_type: "profile",
        entity_id: actor.userId,
        after_data: { must_change_password: false, password_changed_at: nowIso }
      });
      return { redirectTo: getDefaultDashboardPath(actor.role, false) };
    }

    const adminDb = createServiceRoleSupabaseClient();
    const { error: authErr } = await adminDb.auth.admin.updateUserById(actor.userId, {
      password: parsed.data.newPassword
    });
    if (authErr) {
      throw new AppError("PASSWORD_UPDATE_FAILED", "Unable to update account password.", 400);
    }

    const nowIso = new Date().toISOString();
    const { error: profErr } = await adminDb
      .from("profiles")
      .update({
        must_change_password: false,
        account_status: "active",
        password_changed_at: nowIso
      })
      .eq("id", actor.userId);

    if (profErr) {
      throw new AppError("PROFILE_UPDATE_FAILED", "Unable to complete password update.", 500);
    }

    await adminDb.from("audit_log").insert({
      actor_id: actor.userId,
      actor_role: actor.role,
      action: "auth.password_changed",
      entity_type: "profile",
      entity_id: actor.userId,
      after_data: { must_change_password: false, password_changed_at: nowIso }
    });

    return { redirectTo: getDefaultDashboardPath(actor.role, false) };
  }
}
