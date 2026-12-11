import crypto from "node:crypto";
import { getServerEnv } from "@ba/config";
import type { StorageBucketScope } from "@ba/types";
import { AppError } from "@ba/utils";
import { createServiceRoleSupabaseClient, isSupabaseConfigured } from "./supabase";
import { isSupabaseStorageAvailable } from "./supabase-storage";

function hmac(key: crypto.BinaryLike, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data: Buffer | Uint8Array | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function hasR2Credentials(): boolean {
  const env = getServerEnv();
  return Boolean(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY);
}

/**
 * Uploads binary bytes directly to Cloudflare R2 via AWS SigV4 over `fetch`
 * (zero `@aws-sdk/client-s3` dependency so Worker routes stay lean).
 */
async function putObjectR2SigV4(input: {
  scope: StorageBucketScope;
  objectKey: string;
  contentType: string;
  bytes: Uint8Array;
}): Promise<void> {
  const env = getServerEnv();
  const bucket = input.scope === "hr_confidential" ? env.R2_HR_BUCKET : env.R2_PRIVATE_BUCKET;
  const host = `${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const encodedKey = input.objectKey.split("/").map(encodeURIComponent).join("/");
  const canonicalUri = `/${encodeURIComponent(bucket)}/${encodedKey}`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(input.bytes);

  const canonicalHeaders =
    `content-type:${input.contentType}\n` +
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = "content-type;host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = [
    "PUT",
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join("\n");

  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join("\n");

  const kDate = hmac(`AWS4${env.R2_SECRET_ACCESS_KEY}`, dateStamp);
  const kRegion = hmac(kDate, "auto");
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = crypto.createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${env.R2_ACCESS_KEY_ID}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(`https://${host}${canonicalUri}`, {
    method: "PUT",
    headers: {
      "Content-Type": input.contentType,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      Authorization: authorization
    },
    body: Buffer.from(input.bytes)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new AppError("STORAGE_ERROR", `R2 PDF upload failed (${res.status}).`, 502, errText.slice(0, 200));
  }
}

function safeExt(filename: string): string {
  const cleaned = filename.toLowerCase().replace(/[^a-z0-9._-]/g, "");
  const parts = cleaned.split(".");
  return parts.length > 1 ? `.${parts[parts.length - 1]}` : ".bin";
}

/**
 * Generates opaque server-side R2 object keys without sensitive PII/Aadhaar/PAN numbers.
 */
export function buildHrOpaqueObjectKey(input: {
  folder: "employees" | "recruitment" | "policies" | "settlements" | "commercial";
  ownerId: string;
  subfolder: "documents" | "payroll" | "letters" | "resumes" | "reimbursements" | "policies" | "fnf" | "id-cards" | "profile" | "proposals";
  filename: string;
}): string {
  const uuid = crypto.randomUUID();
  const ext = safeExt(input.filename);
  const yearMonth = new Date().toISOString().slice(0, 7);
  return `${input.folder}/${input.ownerId}/${input.subfolder}/${yearMonth}/${uuid}${ext}`;
}

/**
 * Uploads server-generated PDF bytes (Payslips, HR Letters, F&F statements) directly
 * into private Cloudflare R2 storage (falling back to Supabase private storage in dev/fallback),
 * and records an authoritative verified `public.files` row.
 */
export async function storeGeneratedPrivatePdf(input: {
  db: { from: (t: string) => any };
  actorId: string;
  ownerId: string;
  scope?: StorageBucketScope;
  entityType: string;
  entityId: string;
  subfolder: "payroll" | "letters" | "fnf" | "id-cards" | "proposals";
  filename: string;
  bytes: Uint8Array;
}): Promise<{ fileId: string; objectKey: string; storageProvider: "r2" | "supabase" | "metadata_only" }> {
  const scope: StorageBucketScope = input.scope ?? "hr_confidential";
  const objectKey = buildHrOpaqueObjectKey({
    folder: input.subfolder === "fnf" ? "settlements" : input.subfolder === "proposals" ? "commercial" : "employees",
    ownerId: input.ownerId,
    subfolder: input.subfolder,
    filename: input.filename
  });

  const checksum = sha256Hex(input.bytes);
  let storageProvider: "r2" | "supabase" | "metadata_only" = "metadata_only";

  if (hasR2Credentials()) {
    await putObjectR2SigV4({
      scope,
      objectKey,
      contentType: "application/pdf",
      bytes: input.bytes
    });
    storageProvider = "r2";
  } else if (isSupabaseStorageAvailable() && isSupabaseConfigured()) {
    const adminDb = createServiceRoleSupabaseClient();
    const { error } = await adminDb.storage.from(scope).upload(objectKey, input.bytes, {
      contentType: "application/pdf",
      upsert: false
    });
    if (error) {
      throw new AppError("STORAGE_ERROR", "Failed to store PDF in private storage.", 502, error.message);
    }
    storageProvider = "supabase";
  } else if (isSupabaseConfigured()) {
    // Never record a "verified" file whose bytes were not stored anywhere: employees would
    // see a payslip/letter/ID card that 404s on download. Only the in-memory local-dev
    // store (no Supabase) may keep metadata without an object.
    throw new AppError(
      "STORAGE_UNCONFIGURED",
      "Document storage is not configured (Cloudflare R2 credentials are missing). The document was not generated.",
      503
    );
  }

  // Server-generated PDFs (Payslips, HR Letters, F&F statements, ID Cards) are owned by
  // `input.ownerId` (the target employee) even when generated by Admin/HR. `files_insert` RLS
  // requires `owner_id = auth.uid()` for untrusted client writes, so finalized system metadata
  // is written server-side with service role after backend RBAC has already been enforced.
  let fileDb = input.db;
  if (isSupabaseConfigured()) {
    try {
      fileDb = createServiceRoleSupabaseClient();
    } catch {
      fileDb = input.db;
    }
  }

  const fileRes = await fileDb
    .from("files")
    .insert({
      bucket_scope: scope,
      r2_object_key: objectKey,
      original_filename: input.filename,
      mime_type: "application/pdf",
      size_bytes: Math.max(1, input.bytes.byteLength),
      checksum_sha256: checksum,
      owner_id: input.ownerId,
      entity_type: input.entityType,
      entity_id: input.entityId,
      status: "verified",
      created_by: input.actorId
    })
    .select("id")
    .single();

  if (fileRes.error || !fileRes.data?.id) {
    throw new AppError("FILE_METADATA_ERROR", "PDF uploaded but metadata failed to finalize.", 500, fileRes.error?.message);
  }

  return {
    fileId: String(fileRes.data.id),
    objectKey,
    storageProvider
  };
}
