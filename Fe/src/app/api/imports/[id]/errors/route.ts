import { NextResponse, type NextRequest } from "next/server";
import { ImportService, type ImportMode } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireApiContext();
  if (errorResponse || !ctx) return errorResponse;

  try {
    const { id } = await context.params;
    const rawMode = req.nextUrl.searchParams.get("mode") || "lead_import";
    if (rawMode !== "lead_import" && rawMode !== "activity_import") {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: `Unsupported import mode "${rawMode}".` } },
        { status: 400 }
      );
    }
    const mode = rawMode as ImportMode;
    const csv = await ImportService.generateErrorReportCsv(ctx, mode, id);

    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="eos-import-errors-${id}.csv"`
      }
    });
  } catch (err) {
    return handleApiError(err);
  }
}
