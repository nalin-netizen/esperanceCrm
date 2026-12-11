import { NextResponse } from "next/server";
import { AppError, isFeatureAvailable } from "@esperance/ba";
import { getOptionalServiceContext } from "@/lib/supabase/server";

/**
 * Session check for API routes. An account that still has to replace its
 * temporary password gets 403 PASSWORD_CHANGE_REQUIRED everywhere except the
 * routes that complete that step (`allowPendingPasswordChange`).
 */
export async function requireApiContext(options?: { allowPendingPasswordChange?: boolean; feature?: string }) {
  try {
    const ctx = await getOptionalServiceContext();
    if (!ctx) {
      return {
        ctx: null,
        errorResponse: NextResponse.json(
          { error: { code: "UNAUTHORIZED", message: "Authentication required." } },
          { status: 401 }
        )
      };
    }
    if (ctx.actor.mustChangePassword && !options?.allowPendingPasswordChange) {
      return {
        ctx: null,
        errorResponse: NextResponse.json(
          { error: { code: "PASSWORD_CHANGE_REQUIRED", message: "Set a new password before continuing." } },
          { status: 403 }
        )
      };
    }
    if (options?.feature && !isFeatureAvailable(ctx.actor, options.feature)) {
      return {
        ctx: null,
        errorResponse: NextResponse.json(
          { error: { code: "FEATURE_DISABLED", message: "This feature is turned off for your account." } },
          { status: 403 }
        )
      };
    }
    return { ctx, errorResponse: null };
  } catch (err) {
    return { ctx: null, errorResponse: handleApiError(err) };
  }
}

export function handleApiError(err: unknown) {
  if (err instanceof AppError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message, details: err.details } },
      { status: err.statusCode }
    );
  }
  const message =
    process.env.NODE_ENV === "production"
      ? "An unexpected internal error occurred."
      : err instanceof Error
        ? err.message
        : "An unexpected error occurred.";
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message } },
    { status: 500 }
  );
}
