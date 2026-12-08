import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { AttendanceService } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext();
  if (!ctx) return errorResponse;

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: { code: "BAD_REQUEST", message: "Invalid JSON payload." } }, { status: 400 });
  }

  try {
    const action = String(body.action ?? "");
    let result: unknown;
    if (action === "check_in") {
      result = await AttendanceService.checkIn(ctx, { workLocation: body.workLocation, notes: body.notes });
    } else if (action === "check_out") {
      result = await AttendanceService.checkOut(ctx, { notes: body.notes });
    } else if (action === "start_break") {
      result = await AttendanceService.startBreak(ctx, { breakType: body.breakType, notes: body.notes });
    } else if (action === "end_break") {
      result = await AttendanceService.endBreak(ctx);
    } else {
      return NextResponse.json({ error: { code: "BAD_REQUEST", message: `Unsupported attendance action "${action}".` } }, { status: 400 });
    }

    const summary = await AttendanceService.getMyTodaySummary(ctx);
    revalidatePath("/my-attendance");
    revalidatePath("/admin/attendance");
    revalidatePath("/admin/employee-availability");
    revalidatePath("/manager/team-attendance");
    return NextResponse.json({ result, summary });
  } catch (err) {
    return handleApiError(err);
  }
}
