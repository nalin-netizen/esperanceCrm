import { NextResponse, type NextRequest } from "next/server";
import { FileService } from "@esperance/ba";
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
    const rawScope = payload.scope;
    if (rawScope !== undefined && rawScope !== "private" && rawScope !== "hr_confidential") {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid file storage scope." } },
        { status: 400 }
      );
    }
    if (payload.entityId !== undefined && payload.entityId !== null && typeof payload.entityId !== "string") {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid entity identifier." } },
        { status: 400 }
      );
    }
    const result = await FileService.requestUploadUrl(ctx, {
      scope: rawScope === "hr_confidential" ? "hr_confidential" : "private",
      entityType: typeof payload.entityType === "string" && payload.entityType.trim() ? payload.entityType.trim() : "general",
      entityId: (payload.entityId as string | null | undefined) ?? null,
      subCategory: typeof payload.subCategory === "string" ? payload.subCategory.trim() : null,
      filename: typeof payload.filename === "string" ? payload.filename : "",
      mimeType: typeof payload.mimeType === "string" ? payload.mimeType : "",
      sizeBytes: typeof payload.sizeBytes === "number" ? payload.sizeBytes : Number(payload.sizeBytes ?? 0)
    });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
