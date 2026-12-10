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
 * Authenticated upload through `/api/files/upload`: the server validates the file and writes it
 * to private Cloudflare R2, returning verified file metadata ready to attach to an HR entity.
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
  const body = new FormData();
  body.append("file", file);
  body.append("entityType", entityType);
  if (entityId) body.append("entityId", entityId);
  if (subCategory) body.append("subCategory", subCategory);
  body.append("mimeType", mimeType);
  const res = await fetch("/api/files/upload", { method: "POST", body });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    toast.error(data?.error?.message || "Unable to upload the file to private storage.");
    return null;
  }
  return {
    fileId: String(data.file.id),
    objectKey: String(data.objectKey),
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

const LARGE_DOC_CATEGORIES = new Set(["employment_contract", "signed_offer_letter", "signed_appointment_letter", "other"]);

/** Mirrors the server's approved limits (photograph 5 MB, standard 10 MB, large approved documents 20 MB). */
export function clientUploadLimitBytes(category: string | null | undefined): number {
  if (category === "photograph") return 5 * 1024 * 1024;
  if (category && LARGE_DOC_CATEGORIES.has(category)) return 20 * 1024 * 1024;
  return 10 * 1024 * 1024;
}

const EXT_MIME: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

export class UploadCancelledError extends Error {
  constructor() {
    super("Upload cancelled.");
    this.name = "UploadCancelledError";
  }
}

/**
 * Upload with byte-level progress and cancellation. The app server validates signature,
 * size and category limit, then writes to private R2 with a SHA-256 checksum.
 */
export async function uploadPrivateHrFileWithProgress(
  file: File,
  opts: {
    entityId: string;
    category: string;
    imagesOnly?: boolean;
    onProgress?: (percent: number) => void;
    signal?: AbortSignal;
  }
): Promise<UploadedHrFileResult> {
  const ext = (/\.([a-z0-9]+)$/i.exec(file.name)?.[1] ?? "").toLowerCase();
  const mimeType = EXT_MIME[ext];
  if (!mimeType) throw new Error("Use a PDF, PNG, JPG or WEBP file.");
  if (file.type && file.type !== mimeType && !(ext === "jpg" && file.type === "image/jpeg")) {
    throw new Error("The file's type does not match its extension.");
  }
  if (opts.imagesOnly && !mimeType.startsWith("image/")) throw new Error("Choose a JPG, PNG or WEBP image.");
  const limit = clientUploadLimitBytes(opts.category);
  if (file.size <= 0) throw new Error("The file is empty.");
  if (file.size > limit) throw new Error(`This document accepts files up to ${limit / (1024 * 1024)} MB.`);

  const body = new FormData();
  body.append("file", file);
  body.append("entityType", "employee_document");
  body.append("entityId", opts.entityId);
  body.append("subCategory", opts.category);
  body.append("mimeType", mimeType);
  // Same-origin upload through the app server: it validates the bytes before writing to R2.
  const data = await new Promise<{ file: { id: string }; objectKey: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/files/upload");
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) opts.onProgress?.(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onload = () => {
      const payload = xhr.response as { file?: { id: string }; objectKey?: string; error?: { message?: string } } | null;
      if (xhr.status >= 200 && xhr.status < 300 && payload?.file?.id) resolve(payload as { file: { id: string }; objectKey: string });
      else reject(new Error(payload?.error?.message || "The upload was rejected."));
    };
    xhr.onerror = () => reject(new Error("Network error while uploading. Retry the upload."));
    xhr.onabort = () => reject(new UploadCancelledError());
    if (opts.signal) {
      if (opts.signal.aborted) {
        reject(new UploadCancelledError());
        return;
      }
      opts.signal.addEventListener("abort", () => xhr.abort(), { once: true });
    }
    xhr.send(body);
  });
  opts.onProgress?.(100);
  return {
    fileId: String(data.file.id),
    objectKey: String(data.objectKey),
    fileName: file.name,
    sizeBytes: file.size,
    mimeType
  };
}

/** Square-crops and resizes an image in the browser (photograph upload). */
export async function cropImageToSquare(file: File, size = 600): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("This image could not be read."));
      el.src = url;
    });
    const dim = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Image processing is unavailable in this browser.");
    ctx.drawImage(img, (img.naturalWidth - dim) / 2, (img.naturalHeight - dim) / 2, dim, dim, 0, 0, size, size);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) throw new Error("Unable to process the photograph.");
    const base = file.name.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60) || "photo";
    return new File([blob], `${base}.jpg`, { type: "image/jpeg" });
  } finally {
    URL.revokeObjectURL(url);
  }
}
