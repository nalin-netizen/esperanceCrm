import { NextResponse, type NextRequest } from "next/server";
import { FileService } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext();
  if (errorResponse || !ctx) return errorResponse;

  try {
    const fileId = req.nextUrl.searchParams.get("fileId") || "";
    const result = await FileService.requestDownloadUrl(ctx, fileId);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
