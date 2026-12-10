"use client";

import { toast } from "sonner";

export interface UploadedHrFileResult {
  fileId: string;
  objectKey: string;
  fileName: string;
  sizeBytes: number;
  mimeType: string;
}

/**
 * Performs an authenticated presigned upload directly to Cloudflare R2 via `/api/files/presign`
 * and returns verified file metadata ready to attach to an HR entity.
 */
export async function uploadPrivateHrFile(
  file: File,
  entityType: "employee_document" | "candidate_resume" | "reimbursement_claim" | "employee_avatar",
  entityId?: string | null,
  subCategory?: string | null
): Promise<UploadedHrFileResult | null> {
  if (file.size <= 0 || file.size > 15 * 1024 * 1024) {
    toast.error("File size must be between 1 byte and 15 MB.");
    return null;
  }
  const mimeType = file.type || "application/pdf";
  const presignRes = await fetch("/api/files/presign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      scope: "hr_confidential",
      entityType,
      entityId: entityId ?? null,
      subCategory: subCategory ?? null,
      filename: file.name,
      mimeType,
      sizeBytes: file.size
    })
  });
  const presigned = await presignRes.json();
  if (!presignRes.ok) {
    toast.error(presigned?.error?.message || "Unable to prepare private file upload.");
    return null;
  }

  if (presigned.uploadUrl) {
    const uploadRes = await fetch(presigned.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": mimeType },
      body: file
    });
    if (!uploadRes.ok) {
      toast.error("Failed to upload file bytes to private storage.");
      return null;
    }
  }

  return {
    fileId: String(presigned.file.id),
    objectKey: String(presigned.objectKey),
    fileName: file.name,
    sizeBytes: file.size,
    mimeType
  };
}

export async function getPrivateHrFileUrl(fileId: string, inline = false): Promise<{
  downloadUrl: string | null;
  filename?: string;
  mimeType?: string;
} | null> {
  const res = await fetch(`/api/files/download?fileId=${encodeURIComponent(fileId)}${inline ? "&inline=1" : ""}`);
  const data = await res.json();
  if (!res.ok) {
    toast.error(data?.error?.message || "Unable to access private file.");
    return null;
  }
  return data;
}

export async function openPrivateHrFile(fileId: string, inline = false) {
  const data = await getPrivateHrFileUrl(fileId, inline);
  if (!data) return;
  if (!data.downloadUrl) {
    toast.info(`Private storage key registered (${String(data.filename || "file")}). Configure R2 credentials to stream live bytes.`);
    return;
  }
  window.open(data.downloadUrl, "_blank", "noopener,noreferrer");
}
