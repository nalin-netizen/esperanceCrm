import { NextResponse, type NextRequest } from "next/server";
import { WorkItemService, isValidIsoCalendarDate } from "@esperance/ba";
import { AppError } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext({ feature: "work" });
  if (!ctx) return errorResponse;
  try {
    const { searchParams } = new URL(req.url);
    const from = searchParams.get("from")?.trim() ?? "";
    const to = searchParams.get("to")?.trim() ?? "";
    const ownerId = searchParams.get("ownerId")?.trim() || null;

    if (!isValidIsoCalendarDate(from) || !isValidIsoCalendarDate(to) || from > to) {
      throw new AppError("VALIDATION_ERROR", "Provide valid from and to calendar dates (YYYY-MM-DD).", 400);
    }
    const maxSpanDays = 62;
    const spanDays = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
    if (spanDays > maxSpanDays) {
      throw new AppError("VALIDATION_ERROR", "Requested calendar range is too wide.", 400);
    }

    const [items, planner] = await Promise.all([
      WorkItemService.listMine(ctx, { ownerId: ownerId ?? undefined }),
      WorkItemService.planner(ctx, { from, to }, undefined, { targetOwnerId: ownerId })
    ]);

    return NextResponse.json({
      range: { from, to },
      todayIst: planner.todayIst,
      entries: planner.entries,
      overdue: planner.overdue,
      items
    });
  } catch (err) {
    return handleApiError(err);
  }
}
