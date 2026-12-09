import { NextResponse, type NextRequest } from "next/server";
import { FileService } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

/**
 * Authenticated short-lived redirect to the employee's private Cloudflare R2 photograph.
 * Never exposes public R2 bucket access or long-lived object URLs.
 */
export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext();
  if (errorResponse || !ctx) return errorResponse;

  try {
    const fileId = req.nextUrl.searchParams.get("fileId") || "";
    const result = await FileService.requestDownloadUrl(ctx, fileId);
    if (!result.downloadUrl) {
      return NextResponse.json(
        { error: { code: "NOT_FOUND", message: "Employee photo object is not available." } },
        { status: 404 }
      );
    }
    const res = NextResponse.redirect(result.downloadUrl, 302);
    res.headers.set("Cache-Control", "private, max-age=180");
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
