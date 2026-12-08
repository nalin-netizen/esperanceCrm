import { NextResponse, type NextRequest } from "next/server";
import { transferActionSchema, TransferService } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireApiContext();
  if (errorResponse || !ctx) return errorResponse;

  try {
    const { id } = await context.params;
    const rawBody = await req.json().catch(() => null);
    if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
      return NextResponse.json(
        { error: { code: "BAD_REQUEST", message: "Invalid JSON request body." } },
        { status: 400 }
      );
    }
    const parsed = transferActionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message || "Invalid transfer action payload."
          }
        },
        { status: 400 }
      );
    }

    const payload = parsed.data;
    if (payload.action === "approve") {
      return NextResponse.json(await TransferService.approveTransfer(ctx, id));
    }
    if (payload.action === "accept") {
      return NextResponse.json(await TransferService.acceptTransfer(ctx, id));
    }
    if (payload.action === "reject") {
      return NextResponse.json(await TransferService.rejectTransfer(ctx, id, payload.reason));
    }
    return NextResponse.json(await TransferService.cancelTransfer(ctx, id, payload.reason));
  } catch (err) {
    return handleApiError(err);
  }
}
