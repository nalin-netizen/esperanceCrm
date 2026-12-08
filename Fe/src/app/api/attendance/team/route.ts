import { NextResponse, type NextRequest } from "next/server";
import {
  AttendanceService,
  PresenceService,
  type AttendanceStatus,
  type AvailabilityStatus,
  type PresenceStatus,
  type WorkLocationStatus
} from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext();
  if (!ctx) return errorResponse;

  const sp = req.nextUrl.searchParams;
  const mode = sp.get("mode") ?? "attendance";

  try {
    if (mode === "availability") {
      const data = await PresenceService.getAvailabilityDirectory(ctx, {
        teamId: sp.get("teamId") || undefined,
        role: sp.get("role") || undefined,
        presence: (sp.get("presence") as PresenceStatus | null) || undefined,
        workLocation: (sp.get("workLocation") as WorkLocationStatus | null) || undefined,
        availability: (sp.get("availability") as AvailabilityStatus | null) || undefined,
        search: sp.get("q") || undefined
      });
      return NextResponse.json(data);
    }
    if (mode === "monthly") {
      const data = await AttendanceService.getMonthlyRegister(ctx, {
        yearMonth: sp.get("month") || undefined,
        teamId: sp.get("teamId") || undefined,
        onlySelf: sp.get("scope") === "self"
      });
      return NextResponse.json(data);
    }
    if (mode === "sessions") {
      const data = await AttendanceService.listSessions(ctx, {
        userId: sp.get("userId") || undefined,
        page: sp.get("page") ? Number(sp.get("page")) : 1,
        pageSize: sp.get("psize") ? Number(sp.get("psize")) : 25
      });
      return NextResponse.json(data);
    }

    const data = await AttendanceService.listTeamAttendance(ctx, {
      date: sp.get("date") || undefined,
      teamId: sp.get("teamId") || undefined,
      status: (sp.get("status") as AttendanceStatus | null) || undefined,
      workLocation: (sp.get("workLocation") as WorkLocationStatus | null) || undefined,
      search: sp.get("q") || undefined
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
