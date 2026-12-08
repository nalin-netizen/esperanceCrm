import { NextResponse, type NextRequest } from "next/server";
import { appRoleSchema, PerformanceService, type TeamPerformanceFilters } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Performance CSV: same scope and values as the on-screen dashboards. */
export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext();
  if (errorResponse || !ctx) return errorResponse;

  try {
    const sp = req.nextUrl.searchParams;
    const employeeId = sp.get("employee");
    const role = appRoleSchema.safeParse(sp.get("role"));
    const teamId = sp.get("team");
    const filters: TeamPerformanceFilters = {
      role: role.success ? role.data : undefined,
      teamId: teamId && UUID_RE.test(teamId) ? teamId : undefined
    };
    const result = await PerformanceService.exportCsv(ctx, {
      period: { periodType: sp.get("period") ?? undefined, anchor: sp.get("anchor") ?? undefined },
      filters,
      employeeId: employeeId && UUID_RE.test(employeeId) ? employeeId : undefined
    });
    return new NextResponse(result.csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${result.filename}"`,
        "Cache-Control": "no-store"
      }
    });
  } catch (err) {
    return handleApiError(err);
  }
}
