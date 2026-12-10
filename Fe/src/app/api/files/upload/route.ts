import { NextResponse, type NextRequest } from "next/server";
import { FileService } from "@esperance/ba";
import { handleApiError, requireApiContext } from "@/lib/api-helpers";

const MAX_BODY_BYTES = 20 * 1024 * 1024;
const ENTITY_TYPES = new Set(["employee_document", "employee_avatar", "candidate_resume", "reimbursement_claim"]);

/**
 * Authenticated server-proxied upload for HR files. The server checks permission, entity scope,
 * category size limit and the real file signature before writing to private R2.
 */
export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireApiContext();
  if (errorResponse || !ctx) return errorResponse;

  try {
    const declared = Number(req.headers.get("content-length") ?? 0);
    if (declared > MAX_BODY_BYTES + 64 * 1024) {
      return NextResponse.json({ error: { code: "FILE_TOO_LARGE", message: "Files must be 20 MB or smaller." } }, { status: 413 });
    }
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!form || !(file instanceof File)) {
      return NextResponse.json({ error: { code: "BAD_REQUEST", message: "Attach one file." } }, { status: 400 });
    }
    const entityType = String(form.get("entityType") ?? "");
    if (!ENTITY_TYPES.has(entityType)) {
      return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: "Invalid upload target." } }, { status: 400 });
    }
    const entityId = form.get("entityId");
    const subCategory = form.get("subCategory");
    const mimeType = String(form.get("mimeType") ?? file.type ?? "");
    const bytes = Buffer.from(await file.arrayBuffer());
    const result = await FileService.uploadDirect(ctx, {
      scope: "hr_confidential",
      entityType,
      entityId: typeof entityId === "string" && entityId ? entityId : null,
      subCategory: typeof subCategory === "string" && subCategory ? subCategory.trim() : null,
      filename: file.name,
      mimeType,
      bytes
    });
    return NextResponse.json({ file: { id: result.file.id }, objectKey: result.objectKey });
  } catch (err) {
    return handleApiError(err);
  }
}
