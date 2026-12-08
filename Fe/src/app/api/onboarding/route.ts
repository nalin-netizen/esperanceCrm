import { NextResponse, type NextRequest } from "next/server";
import { OnboardingService } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext();
  if (errorResponse || !ctx) return errorResponse;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { error: { code: "BAD_REQUEST", message: "Invalid JSON request body." } },
        { status: 400 }
      );
    }
    const payload = body as Record<string, unknown>;
    if (payload.action === "acknowledge_delivery") {
      if (
        payload.deliveryNotes !== undefined &&
        payload.deliveryNotes !== null &&
        typeof payload.deliveryNotes !== "string"
      ) {
        return NextResponse.json(
          { error: { code: "VALIDATION_ERROR", message: "Delivery notes must be a text string." } },
          { status: 400 }
        );
      }
      const result = await OnboardingService.acknowledgeDeliveryHandover(
        ctx,
        typeof payload.clientId === "string" ? payload.clientId : "",
        typeof payload.deliveryNotes === "string" ? payload.deliveryNotes : undefined
      );
      return NextResponse.json(result);
    }

    const result = await OnboardingService.finalizeAndActivate(ctx, body);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
