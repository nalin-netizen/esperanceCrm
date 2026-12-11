import { NextResponse, type NextRequest } from "next/server";
import { SearchService, withTiming } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext({ feature: "system.global_search" });
  if (errorResponse || !ctx) return errorResponse;

  try {
    const q = req.nextUrl.searchParams.get("q") || "";
    const { result, durationMs } = await withTiming("api.search", () => SearchService.globalSearch(ctx, q));
    return NextResponse.json(result, {
      headers: {
        "Cache-Control": "private, no-store",
        "X-Response-Time": `${durationMs}ms`
      }
    });
  } catch (err) {
    return handleApiError(err);
  }
}
