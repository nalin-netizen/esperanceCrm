import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { AttendanceService, LeaveService } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireApiContext();
  if (!ctx) return errorResponse;

  const { id } = await context.params;
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: { code: "BAD_REQUEST", message: "Invalid JSON payload." } }, { status: 400 });
  }

  try {
    const kind = String(body.kind ?? "");
    let updated: unknown;
    if (kind === "leave") {
      updated = await LeaveService.reviewLeaveRequest(ctx, id, body);
    } else if (kind === "work_arrangement") {
      updated = await LeaveService.reviewWorkArrangement(ctx, id, body);
    } else if (kind === "correction") {
      updated = await AttendanceService.reviewCorrection(ctx, id, body);
    } else {
      return NextResponse.json({ error: { code: "BAD_REQUEST", message: `Unsupported request kind "${kind}".` } }, { status: 400 });
    }
    revalidatePath("/my-attendance");
    revalidatePath("/admin/attendance");
    revalidatePath("/admin/employee-availability");
    revalidatePath("/manager/team-attendance");
    revalidatePath("/planner");
    return NextResponse.json({ updated });
  } catch (err) {
    return handleApiError(err);
  }
}
