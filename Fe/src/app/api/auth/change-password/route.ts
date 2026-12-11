import { NextResponse, type NextRequest } from "next/server";
import { AuthService } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext({ allowPendingPasswordChange: true });
  if (errorResponse || !ctx) return errorResponse;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { error: { code: "BAD_REQUEST", message: "Invalid JSON request body." } },
        { status: 400 }
      );
    }
    const result = await AuthService.changeTemporaryPassword(ctx.actor, body);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
