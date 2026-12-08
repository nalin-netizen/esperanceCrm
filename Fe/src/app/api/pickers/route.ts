import { NextResponse, type NextRequest } from "next/server";
import { AppError, isPickerKind, PickerService, withTiming } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

/**
 * GET /api/pickers?kind=client|deal|candidate|job_opening|lead&q=...
 * Type-to-search options for create forms. Permission and scope checks run
 * inside PickerService (same list queries as the owning screens).
 */
export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext();
  if (errorResponse || !ctx) return errorResponse;

  try {
    const kind = req.nextUrl.searchParams.get("kind") || "";
    if (!isPickerKind(kind)) throw new AppError("VALIDATION_ERROR", "Unknown picker.", 400);
    const q = (req.nextUrl.searchParams.get("q") || "").slice(0, 100);
    const { result: options, durationMs } = await withTiming(`api.pickers.${kind}`, () =>
      PickerService.search(ctx, kind, q)
    );
    return NextResponse.json(
      { options },
      { headers: { "Cache-Control": "private, no-store", "X-Response-Time": `${durationMs}ms` } }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
