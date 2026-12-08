import { getServerEnv, SIGNED_URL_TTL_SECONDS } from "@ba/config";
import type { StorageBucketScope } from "@ba/types";
import { AppError } from "@ba/utils";
import { createServiceRoleSupabaseClient, isSupabaseConfigured } from "./supabase";

export function isSupabaseStorageAvailable(): boolean {
  if (!isSupabaseConfigured()) return false;
  const env = getServerEnv();
  return Boolean(env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
}

export async function createSupabaseSignedUploadUrl(input: {
  scope: StorageBucketScope;
  objectKey: string;
}): Promise<{ uploadUrl: string; expiresInSeconds: number }> {
  const adminDb = createServiceRoleSupabaseClient();
  const { data, error } = await adminDb.storage
    .from(input.scope)
    .createSignedUploadUrl(input.objectKey);

  if (error || !data?.signedUrl) {
    throw new AppError(
      "STORAGE_ERROR",
      "Unable to generate Supabase Storage upload URL.",
      502,
      error?.message
    );
  }

  return {
    uploadUrl: data.signedUrl,
    expiresInSeconds: SIGNED_URL_TTL_SECONDS
  };
}

export async function createSupabaseSignedDownloadUrl(input: {
  scope: StorageBucketScope;
  objectKey: string;
  downloadFilename?: string;
}): Promise<{ downloadUrl: string; expiresInSeconds: number }> {
  const adminDb = createServiceRoleSupabaseClient();
  const { data, error } = await adminDb.storage
    .from(input.scope)
    .createSignedUrl(input.objectKey, SIGNED_URL_TTL_SECONDS, {
      download: input.downloadFilename ? input.downloadFilename.replace(/"/g, "") : true
    });

  if (error || !data?.signedUrl) {
    throw new AppError(
      "STORAGE_ERROR",
      "Unable to generate Supabase Storage download URL.",
      502,
      error?.message
    );
  }

  return {
    downloadUrl: data.signedUrl,
    expiresInSeconds: SIGNED_URL_TTL_SECONDS
  };
}

export async function verifySupabaseObjectExists(input: {
  scope: StorageBucketScope;
  objectKey: string;
}): Promise<{ exists: boolean }> {
  const adminDb = createServiceRoleSupabaseClient();
  const { data, error } = await adminDb.storage.from(input.scope).exists(input.objectKey);
  if (error) return { exists: false };
  return { exists: Boolean(data) };
}

export async function removeSupabaseObject(input: {
  scope: StorageBucketScope;
  objectKey: string;
}): Promise<void> {
  const adminDb = createServiceRoleSupabaseClient();
  await adminDb.storage.from(input.scope).remove([input.objectKey]).catch(() => undefined);
}
