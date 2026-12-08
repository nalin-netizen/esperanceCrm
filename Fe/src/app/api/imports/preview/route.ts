import { NextResponse, type NextRequest } from "next/server";
import { ImportService, type ImportMode } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext();
  if (errorResponse || !ctx) return errorResponse;

  try {
    const formData = await req.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json(
        { error: { code: "BAD_REQUEST", message: "Expected multipart/form-data upload payload." } },
        { status: 400 }
      );
    }
    const file = formData.get("file");
    const rawMode = String(formData.get("mode") || "lead_import");
    if (rawMode !== "lead_import" && rawMode !== "activity_import") {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: `Unsupported import mode "${rawMode}".` } },
        { status: 400 }
      );
    }
    const mode = rawMode as ImportMode;
    const mappingRaw = String(formData.get("columnMapping") || "{}");
    const r2FileKey = String(formData.get("r2FileKey") || `local-upload/${Date.now()}`);
    const idempotencyKey = String(formData.get("idempotencyKey") || `${ctx.actor.userId}:${Date.now()}`);

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: { code: "MISSING_FILE", message: "Spreadsheet file is required." } },
        { status: 400 }
      );
    }
    if (file.size <= 0 || file.size > 15 * 1024 * 1024) {
      return NextResponse.json(
        { error: { code: "FILE_TOO_LARGE", message: "Spreadsheet must be between 1 byte and 15 MB." } },
        { status: 400 }
      );
    }

    let columnMapping: Record<string, string>;
    try {
      const parsedMap = JSON.parse(mappingRaw);
      if (!parsedMap || typeof parsedMap !== "object" || Array.isArray(parsedMap)) {
        throw new Error("Invalid columnMapping");
      }
      columnMapping = {};
      for (const [k, v] of Object.entries(parsedMap as Record<string, unknown>)) {
        if (typeof v !== "string") throw new Error("Invalid columnMapping entry");
        columnMapping[k] = v;
      }
    } catch {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid column mapping JSON payload." } },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    const result = await ImportService.previewSpreadsheet(ctx, {
      mode,
      filename: file.name,
      fileSizeBytes: file.size,
      mimeType: file.type || "text/csv",
      r2FileKey,
      idempotencyKey,
      buffer,
      columnMapping
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
