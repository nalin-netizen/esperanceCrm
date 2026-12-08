import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { AttendanceService } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext();
  if (!ctx) return errorResponse;

  try {
    const yearParam = req.nextUrl.searchParams.get("year");
    const year = yearParam ? Number(yearParam) : undefined;
    const [schedules, holidays] = await Promise.all([
      AttendanceService.listWorkSchedules(ctx),
      AttendanceService.listHolidays(ctx, Number.isFinite(year) ? year : undefined)
    ]);
    return NextResponse.json({ schedules, holidays });
  } catch (err) {
    return handleApiError(err);
  }
}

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
    const kind = String(body.kind ?? "schedule");
    const saved =
      kind === "holiday"
        ? await AttendanceService.upsertHoliday(ctx, body)
        : await AttendanceService.upsertWorkSchedule(ctx, body);

    revalidatePath("/my-attendance");
    revalidatePath("/admin/attendance");
    revalidatePath("/planner");
    return NextResponse.json({ saved });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext();
  if (!ctx) return errorResponse;

  const holidayId = req.nextUrl.searchParams.get("holidayId") ?? "";
  try {
    const deleted = await AttendanceService.deleteHoliday(ctx, holidayId);
    revalidatePath("/my-attendance");
    revalidatePath("/admin/attendance");
    revalidatePath("/planner");
    return NextResponse.json({ deleted });
  } catch (err) {
    return handleApiError(err);
  }
}
