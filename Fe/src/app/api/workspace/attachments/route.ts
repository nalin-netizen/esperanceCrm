import { NextResponse, type NextRequest } from "next/server";
import { AppError, FileService, WorkItemService, validateUploadMagicBytes } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

const MAX_BYTES = 15 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext({ feature: "work" });
  if (errorResponse || !ctx) return errorResponse;

  try {
    const formData = await req.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json(
        { error: { code: "BAD_REQUEST", message: "Expected multipart form data." } },
        { status: 400 }
      );
    }
    const rawFile = formData.get("file");
    const workItemId = String(formData.get("workItemId") ?? "").trim();
    if (!(rawFile instanceof File)) {
      throw new AppError("VALIDATION_ERROR", "Select a file to attach.", 400);
    }
    if (rawFile.size <= 0 || rawFile.size > MAX_BYTES) {
      throw new AppError("FILE_TOO_LARGE", "Attachment must be between 1 byte and 15 MB.", 400);
    }

    const existing = await WorkItemService.getVisible(ctx, workItemId);
    if (existing.ownerId !== ctx.actor.userId && existing.createdBy !== ctx.actor.userId) {
      throw new AppError("FORBIDDEN", "Only the owner or assigner can attach files to this card.", 403);
    }

    const buffer = Buffer.from(await rawFile.arrayBuffer());
    validateUploadMagicBytes(buffer, rawFile.name);

    const registered = await FileService.requestUploadUrl(ctx, {
      scope: "private",
      entityType: "work_item",
      entityId: existing.id,
      filename: rawFile.name,
      mimeType: rawFile.type || "application/octet-stream",
      sizeBytes: rawFile.size
    });

    if (registered.uploadUrl) {
      const putRes = await fetch(registered.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": rawFile.type || "application/octet-stream" },
        body: buffer
      });
      if (!putRes.ok) {
        throw new AppError("UPLOAD_FAILED", "Unable to store attachment in private storage.", 502);
      }
      await FileService.verifyUpload(ctx, String((registered.file as { id: string }).id));
    }

    const fileId = String((registered.file as { id: string }).id);
    const updatedItem = await WorkItemService.update(ctx, existing.id, {
      expectedVersion: existing.version,
      attachmentIds: [...existing.attachmentIds, fileId]
    });

    return NextResponse.json({ item: updatedItem, file: registered.file });
  } catch (err) {
    return handleApiError(err);
  }
}
