import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { AttendanceService, LeaveService } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext();
  if (!ctx) return errorResponse;
  try {
    const onlySelf = req.nextUrl.searchParams.get("scope") === "self";
    const [leaves, arrangements, corrections] = await Promise.all([
      LeaveService.listLeaveRequests(ctx, { onlySelf }),
      LeaveService.listWorkArrangements(ctx, { onlySelf }),
      AttendanceService.listCorrections(ctx, { onlySelf })
    ]);
    return NextResponse.json({ leaves, arrangements, corrections });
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
    const kind = String(body.kind ?? "");
    let created: unknown;
    if (kind === "leave") {
      created = await LeaveService.createLeaveRequest(ctx, body);
    } else if (kind === "work_arrangement") {
      created = await LeaveService.createWorkArrangement(ctx, body);
    } else if (kind === "correction") {
      created = await AttendanceService.submitCorrection(ctx, body);
    } else {
      return NextResponse.json({ error: { code: "BAD_REQUEST", message: `Unsupported request kind "${kind}".` } }, { status: 400 });
    }
    revalidatePath("/my-attendance");
    revalidatePath("/admin/attendance");
    revalidatePath("/manager/team-attendance");
    revalidatePath("/planner");
    return NextResponse.json({ created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
