import { NextResponse } from "next/server";
import { AppError } from "@esperance/ba";
import { getOptionalServiceContext } from "@/lib/supabase/server";

export async function requireApiContext() {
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
