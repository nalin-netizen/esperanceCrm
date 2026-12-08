import { NextResponse, type NextRequest } from "next/server";
import { PresenceService } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext();
  if (!ctx) return errorResponse;

  let body: { isIdle?: boolean } = {};
  try {
    body = (await req.json()) as { isIdle?: boolean };
  } catch {
    body = {};
  }

  try {
    const snapshot = await PresenceService.recordHeartbeat(ctx, { isIdle: Boolean(body.isIdle) });
    return NextResponse.json({ statusState: snapshot });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext();
  if (!ctx) return errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: { code: "BAD_REQUEST", message: "Invalid JSON payload." } }, { status: 400 });
  }

  try {
    const snapshot = await PresenceService.updateMyStatus(ctx, body);
    return NextResponse.json({ statusState: snapshot });
  } catch (err) {
    return handleApiError(err);
  }
}
