import { NextResponse, type NextRequest } from "next/server";
import { ImportService, type ImportMode } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext();
  if (errorResponse || !ctx) return errorResponse;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { error: { code: "BAD_REQUEST", message: "Invalid JSON request body." } },
        { status: 400 }
      );
    }
    const payload = body as Record<string, unknown>;
    const rawMode = payload.mode === undefined ? "lead_import" : payload.mode;
    if (rawMode !== "lead_import" && rawMode !== "activity_import") {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: `Unsupported import mode "${String(rawMode)}".` } },
        { status: 400 }
      );
    }
    const result = await ImportService.commitBatch(
      ctx,
      rawMode as ImportMode,
      typeof payload.uploadId === "string" ? payload.uploadId : ""
    );
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
