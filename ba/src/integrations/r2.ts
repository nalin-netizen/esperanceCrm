import crypto from "node:crypto";
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getServerEnv, SIGNED_URL_TTL_SECONDS } from "@ba/config";
import type { StorageBucketScope } from "@ba/types";
import { AppError } from "@ba/utils";

const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "text/csv",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "image/png",
  "image/jpeg",
  "image/webp"
]);

const EXTENSION_MIME_ALLOWLIST: Record<string, Set<string>> = {
  ".pdf": new Set(["application/pdf"]),
  ".csv": new Set(["text/csv", "application/vnd.ms-excel", "text/plain"]),
  ".xls": new Set(["application/vnd.ms-excel"]),
  ".xlsx": new Set(["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]),
  ".png": new Set(["image/png"]),
  ".jpg": new Set(["image/jpeg"]),
  ".jpeg": new Set(["image/jpeg"]),
  ".webp": new Set(["image/webp"])
};

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // absolute ceiling; per-category limits are stricter

/** Approved per-category upload limits (bytes). Photographs 5 MB, standard documents 10 MB, large approved documents 20 MB. */
export const UPLOAD_SIZE_LIMITS = {
  photograph: 5 * 1024 * 1024,
  standard: 10 * 1024 * 1024,
  large: 20 * 1024 * 1024
} as const;

const LARGE_DOCUMENT_CATEGORIES = new Set(["employment_contract", "signed_appointment_letter", "signed_offer_letter", "other"]);

export function resolveUploadSizeLimit(entityType: string, subCategory?: string | null): number {
  if (entityType === "employee_avatar" || subCategory === "photograph") return UPLOAD_SIZE_LIMITS.photograph;
  if (entityType === "employee_document") {
    return subCategory && LARGE_DOCUMENT_CATEGORIES.has(subCategory) ? UPLOAD_SIZE_LIMITS.large : UPLOAD_SIZE_LIMITS.standard;
  }
  return 15 * 1024 * 1024;
}

export function isR2Configured(): boolean {
  const env = getServerEnv();
  return Boolean(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY);
}

function getR2Client(): S3Client {
  const env = getServerEnv();
  if (!env.R2_ACCOUNT_ID || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY) {
    throw new AppError("R2_UNCONFIGURED", "Cloudflare R2 storage credentials are not configured.", 503);
  }
  return new S3Client({
    region: "auto",
    // R2 + browser PUTs: only add checksums when an operation requires them, otherwise the
    // SDK signs x-amz-checksum-* parameters that a plain browser upload cannot satisfy.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY
    }
  });
}

export function resolveBucketName(scope: StorageBucketScope): string {
  const env = getServerEnv();
  return scope === "hr_confidential" ? env.R2_HR_BUCKET : env.R2_PRIVATE_BUCKET;
}

export function validateUploadMetadata(input: {
  filename: string;
  mimeType: string;
  sizeBytes: number;
}): void {
  if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0 || input.sizeBytes > MAX_FILE_SIZE_BYTES) {
    throw new AppError(
      "FILE_TOO_LARGE",
      `File size must be between 1 byte and ${MAX_FILE_SIZE_BYTES / (1024 * 1024)} MB.`,
      400
    );
  }
  if (!ALLOWED_MIME_TYPES.has(input.mimeType)) {
    throw new AppError(
      "UNSUPPORTED_FILE_TYPE",
      `MIME type "${input.mimeType}" is not permitted.`,
      400
    );
  }
  const safeName = input.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!safeName || safeName.startsWith(".")) {
    throw new AppError("INVALID_FILENAME", "Invalid upload filename.", 400);
  }
  const extMatch = /\.([a-z0-9]+)$/i.exec(safeName);
  const ext = extMatch ? `.${extMatch[1]!.toLowerCase()}` : "";
  const allowedMimesForExt = EXTENSION_MIME_ALLOWLIST[ext];
  if (!allowedMimesForExt || !allowedMimesForExt.has(input.mimeType)) {
    throw new AppError(
      "UNSUPPORTED_FILE_TYPE",
      `File extension "${ext || "unknown"}" does not match MIME type "${input.mimeType}".`,
      400
    );
  }
}

export function validateUploadMagicBytes(buffer: Buffer, filename: string): void {
  if (buffer.length === 0) {
    throw new AppError("EMPTY_FILE", "Uploaded file cannot be empty.", 400);
  }
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) {
    if (buffer.subarray(0, 4).toString("ascii") !== "%PDF") {
      throw new AppError("INVALID_FILE_CONTENT", "Invalid PDF signature.", 400);
    }
  } else if (lower.endsWith(".png")) {
    if (buffer.length < 8 || buffer[0] !== 0x89 || buffer[1] !== 0x50 || buffer[2] !== 0x4e || buffer[3] !== 0x47) {
      throw new AppError("INVALID_FILE_CONTENT", "Invalid PNG signature.", 400);
    }
  } else if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    if (buffer.length < 3 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
      throw new AppError("INVALID_FILE_CONTENT", "Invalid JPEG signature.", 400);
    }
  } else if (lower.endsWith(".webp")) {
    if (
      buffer.length < 12 ||
      buffer.subarray(0, 4).toString("ascii") !== "RIFF" ||
      buffer.subarray(8, 12).toString("ascii") !== "WEBP"
    ) {
      throw new AppError("INVALID_FILE_CONTENT", "Invalid WEBP signature.", 400);
    }
  } else if (lower.endsWith(".xlsx")) {
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      throw new AppError("INVALID_FILE_CONTENT", "Corrupted or spoofed XLSX file.", 400);
    }
  } else if (lower.endsWith(".xls")) {
    if (buffer.length < 4 || buffer[0] !== 0xd0 || buffer[1] !== 0xcf || buffer[2] !== 0x11 || buffer[3] !== 0xe0) {
      throw new AppError("INVALID_FILE_CONTENT", "Corrupted or spoofed XLS file.", 400);
    }
  } else if (lower.endsWith(".csv")) {
    if (buffer.includes(0x00)) {
      throw new AppError("INVALID_FILE_CONTENT", "Binary NUL bytes detected inside CSV upload.", 400);
    }
  }
}

export function generateServerObjectKey(input: {
  scope: StorageBucketScope;
  entityType: string;
  actorId: string;
  filename: string;
  entityId?: string | null;
  subCategory?: string | null;
}): string {
  const extMatch = /\.([a-z0-9]+)$/i.exec(input.filename);
  const ext = extMatch ? `.${extMatch[1]!.toLowerCase()}` : "";
  const fileUuid = crypto.randomUUID();

  if (input.entityId && (input.entityType === "employee_avatar" || input.entityType === "employee_document")) {
    if (input.entityType === "employee_avatar" || input.subCategory === "photograph") {
      return `employees/${input.entityId}/photos/${fileUuid}${ext}`;
    }
    const cleanSub = (input.subCategory ?? "general")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "");
    const folder =
      cleanSub === "identity_proof" || cleanSub === "aadhaar" || cleanSub === "address_proof"
        ? "identity"
        : cleanSub === "pan"
          ? "pan"
          : cleanSub === "cancelled_cheque" || cleanSub === "bank_proof" || cleanSub === "tax_declaration"
            ? "banking"
            : cleanSub === "degree_certificate" || cleanSub === "education_certificate"
              ? "education"
              : cleanSub === "experience_letter" || cleanSub === "relieving_letter" || cleanSub === "resume"
                ? "experience"
                : "other";
    return `employees/${input.entityId}/documents/${folder}/${fileUuid}${ext}`;
  }

  const safeName = input.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  const datePrefix = new Date().toISOString().slice(0, 10);
  return `${input.scope}/${input.entityType}/${datePrefix}/${input.actorId}/${fileUuid}-${safeName}`;
}

export async function createPresignedUploadUrl(input: {
  scope: StorageBucketScope;
  objectKey: string;
  mimeType: string;
  sizeBytes: number;
}): Promise<{ uploadUrl: string; expiresInSeconds: number }> {
  const client = getR2Client();
  const bucket = resolveBucketName(input.scope);
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: input.objectKey,
    ContentType: input.mimeType,
    ContentLength: input.sizeBytes
  });
  const uploadUrl = await getSignedUrl(client, command, { expiresIn: SIGNED_URL_TTL_SECONDS });
  return { uploadUrl, expiresInSeconds: SIGNED_URL_TTL_SECONDS };
}

export async function createPresignedDownloadUrl(input: {
  scope: StorageBucketScope;
  objectKey: string;
  downloadFilename?: string;
  inline?: boolean;
}): Promise<{ downloadUrl: string; expiresInSeconds: number }> {
  const client = getR2Client();
  const bucket = resolveBucketName(input.scope);
  const safeFilename = input.downloadFilename ? input.downloadFilename.replace(/"/g, "") : undefined;
  const disposition = input.inline
    ? safeFilename
      ? `inline; filename="${safeFilename}"`
      : "inline"
    : safeFilename
      ? `attachment; filename="${safeFilename}"`
      : undefined;
  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: input.objectKey,
    ResponseContentDisposition: disposition
  });
  const downloadUrl = await getSignedUrl(client, command, { expiresIn: SIGNED_URL_TTL_SECONDS });
  return { downloadUrl, expiresInSeconds: SIGNED_URL_TTL_SECONDS };
}

/** Server-side write of already-validated bytes into a private bucket. */
export async function putR2Object(input: {
  scope: StorageBucketScope;
  objectKey: string;
  mimeType: string;
  bytes: Buffer;
  checksumSha256Hex?: string;
}): Promise<void> {
  const client = getR2Client();
  await client.send(
    new PutObjectCommand({
      Bucket: resolveBucketName(input.scope),
      Key: input.objectKey,
      ContentType: input.mimeType,
      ContentLength: input.bytes.length,
      Body: input.bytes,
      Metadata: input.checksumSha256Hex ? { sha256: input.checksumSha256Hex } : undefined
    })
  );
}

export async function deleteR2Object(input: {
  scope: StorageBucketScope;
  objectKey: string;
}): Promise<{ deleted: boolean }> {
  const client = getR2Client();
  const bucket = resolveBucketName(input.scope);
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: input.objectKey }));
  return { deleted: true };
}

export async function listR2Objects(input: {
  scope: StorageBucketScope;
  prefix?: string;
  maxKeys?: number;
}): Promise<Array<{ key: string; size: number; lastModified?: string }>> {
  const client = getR2Client();
  const bucket = resolveBucketName(input.scope);
  const res = await client.send(
    new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: input.prefix,
      MaxKeys: input.maxKeys ?? 500
    })
  );
  return (res.Contents ?? [])
    .filter((o): o is { Key: string; Size?: number; LastModified?: Date } => Boolean(o.Key))
    .map((o) => ({
      key: o.Key,
      size: Number(o.Size ?? 0),
      lastModified: o.LastModified?.toISOString()
    }));
}

/** Reads a private object fully (bounded by the upload ceiling) for signature and checksum verification. */
export async function readR2ObjectBytes(input: {
  scope: StorageBucketScope;
  objectKey: string;
}): Promise<Buffer | null> {
  const client = getR2Client();
  const bucket = resolveBucketName(input.scope);
  try {
    const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: input.objectKey }));
    if (!res.Body) return null;
    const bytes = await res.Body.transformToByteArray();
    if (bytes.byteLength > MAX_FILE_SIZE_BYTES) return null;
    return Buffer.from(bytes);
  } catch {
    return null;
  }
}

export async function verifyUploadedObjectExists(input: {
  scope: StorageBucketScope;
  objectKey: string;
}): Promise<{ exists: boolean; contentLength?: number }> {
  const client = getR2Client();
  const bucket = resolveBucketName(input.scope);
  try {
    const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: input.objectKey }));
    return { exists: true, contentLength: head.ContentLength };
  } catch {
    return { exists: false };
  }
}
