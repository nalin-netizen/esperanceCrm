import { NextResponse, type NextRequest } from "next/server";
import { exportReportTypeSchema, ReportService } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext();
  if (errorResponse || !ctx) return errorResponse;

  try {
    const rawType = req.nextUrl.searchParams.get("type") || "leads";
    const parsedType = exportReportTypeSchema.safeParse(rawType);
    if (!parsedType.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: `Unsupported report type "${rawType}".` } },
        { status: 400 }
      );
    }

    const result = await ReportService.exportReportCsv(ctx, parsedType.data);
    return new NextResponse(result.csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${result.filename}"`
      }
    });
  } catch (err) {
    return handleApiError(err);
  }
}
