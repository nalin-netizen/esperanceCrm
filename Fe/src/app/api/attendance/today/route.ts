import { NextResponse } from "next/server";
import { AttendanceService } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET() {
  const { ctx, errorResponse } = await requireApiContext();
  if (!ctx) return errorResponse;
  try {
    const summary = await AttendanceService.getMyTodaySummary(ctx);
    return NextResponse.json(summary);
  } catch (err) {
    return handleApiError(err);
  }
}
