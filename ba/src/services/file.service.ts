import { assertActiveActor, canPerform, getPermissionScope, requirePermission } from "@ba/authorization";
import {
  createServiceRoleSupabaseClient,
  createPresignedDownloadUrl,
  createPresignedUploadUrl,
  createSupabaseSignedDownloadUrl,
  createSupabaseSignedUploadUrl,
  deleteR2Object,
  generateServerObjectKey,
  isR2Configured,
  isSupabaseConfigured,
  isSupabaseStorageAvailable,
  putR2Object,
  readR2ObjectBytes,
  resolveUploadSizeLimit,
  validateUploadMagicBytes,
  validateUploadMetadata,
  verifySupabaseObjectExists,
  verifyUploadedObjectExists
} from "@ba/integrations";
import type { StorageBucketScope } from "@ba/types";
import crypto from "node:crypto";
import { AppError } from "@ba/utils";
import { AuditService } from "./audit.service";
import { assertValidOptionalUuid, assertValidUuid, type ServiceContext, unwrapSupabaseError } from "./base";

/**
 * `files` has no UPDATE policy for end users, so status transitions (verified / quarantined /
 * deleted) are written server-side after this service has authorized the actor.
 */
function fileMetadataClient(ctx: ServiceContext) {
  return isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
}

type UploadRequest = {
  scope: StorageBucketScope;
  entityType: string;
  entityId?: string | null;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  subCategory?: string | null;
};

/** Shared authorization + metadata rules for presigned and server-proxied uploads. */
function assertUploadAllowed(ctx: ServiceContext, input: UploadRequest) {
  if (input.scope === "hr_confidential") {
    if (input.entityType === "employee_avatar") {
      assertActiveActor(ctx.actor);
      const isSelf = input.entityId === ctx.actor.userId;
      if (!isSelf && !canPerform(ctx.actor, "hr_document:manage") && getPermissionScope(ctx.actor, "id_card:generate") !== "all") {
        throw new AppError("FORBIDDEN", "Not authorized to upload another employee's photograph.", 403);
      }
    } else {
      requirePermission(ctx.actor, "hr_document:manage");
      // "own" scope (SDR/BDM/Sales) may only attach files to their own employee record:
      // reject identifier substitution onto another employee or an onboarding draft.
      if (getPermissionScope(ctx.actor, "hr_document:manage") !== "all" && input.entityId !== ctx.actor.userId) {
        throw new AppError("FORBIDDEN", "You can only upload documents to your own employee record.", 403);
      }
    }
  } else {
    // Operational uploads require active non-HR or non-commercial entity
    assertActiveActor(ctx.actor);
    if (
      ctx.actor.role === "hr" &&
      ["proposal", "deal", "lead", "client"].includes(input.entityType.toLowerCase())
    ) {
      throw new AppError("FORBIDDEN", "HR role cannot upload private commercial or client documents.", 403);
    }
  }
  assertValidOptionalUuid(input.entityId, "entity");

  validateUploadMetadata({
    filename: input.filename,
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes
  });
  const sizeLimit = resolveUploadSizeLimit(input.entityType, input.subCategory ?? null);
  if (input.sizeBytes > sizeLimit) {
    throw new AppError("FILE_TOO_LARGE", `This document type accepts files up to ${Math.round(sizeLimit / (1024 * 1024))} MB.`, 400);
  }
  if ((input.entityType === "employee_avatar" || input.subCategory === "photograph") && !input.mimeType.startsWith("image/")) {
    throw new AppError("UNSUPPORTED_FILE_TYPE", "Employee photographs must be JPG, PNG or WEBP images.", 400);
  }
}

export class FileService {
  static async requestUploadUrl(
    ctx: ServiceContext,
    input: {
      scope: StorageBucketScope;
      entityType: string;
      entityId?: string | null;
      filename: string;
      mimeType: string;
      sizeBytes: number;
      subCategory?: string | null;
    }
  ) {
    assertUploadAllowed(ctx, input);

    const objectKey = generateServerObjectKey({
      scope: input.scope,
      entityType: input.entityType,
      actorId: ctx.actor.userId,
      filename: input.filename,
      entityId: input.entityId ?? null,
      subCategory: input.subCategory ?? null
    });

    const useR2 = isR2Configured();
    const useSupabaseStorage = !useR2 && isSupabaseStorageAvailable();
    if (!useR2 && !useSupabaseStorage && process.env.NODE_ENV === "production") {
      throw new AppError("STORAGE_UNCONFIGURED", "Private object storage is not configured.", 503);
    }

    const signed = useR2
      ? await createPresignedUploadUrl({
          scope: input.scope,
          objectKey,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes
        })
      : useSupabaseStorage
        ? await createSupabaseSignedUploadUrl({
            scope: input.scope,
            objectKey
          })
        : { uploadUrl: null as string | null, expiresInSeconds: 900 };

    const fileRes = await ctx.db
      .from("files")
      .insert({
        bucket_scope: input.scope,
        r2_object_key: objectKey,
        original_filename: input.filename,
        mime_type: input.mimeType,
        size_bytes: input.sizeBytes,
        owner_id: ctx.actor.userId,
        entity_type: input.entityType,
        entity_id: input.entityId ?? null,
        status: !useR2 && !useSupabaseStorage ? "verified" : "pending_upload",
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();

    const fileRecord = unwrapSupabaseError(fileRes, "Unable to register file metadata");

    return {
      file: fileRecord,
      objectKey,
      uploadUrl: signed.uploadUrl,
      expiresInSeconds: signed.expiresInSeconds
    };
  }

  /**
   * Server-proxied upload: validates the real bytes (signature, size, category limit) before
   * anything is written, stores them in private R2 and records a verified file with its SHA-256.
   * Avoids browser-to-bucket CORS and never stores an unverified object.
   */
  static async uploadDirect(ctx: ServiceContext, input: Omit<UploadRequest, "sizeBytes"> & { bytes: Buffer }) {
    const req: UploadRequest = { ...input, sizeBytes: input.bytes.length };
    assertUploadAllowed(ctx, req);
    validateUploadMagicBytes(input.bytes, input.filename);
    if (!isR2Configured()) {
      throw new AppError("STORAGE_UNCONFIGURED", "Private object storage is not configured.", 503);
    }
    const objectKey = generateServerObjectKey({
      scope: input.scope,
      entityType: input.entityType,
      actorId: ctx.actor.userId,
      filename: input.filename,
      entityId: input.entityId ?? null,
      subCategory: input.subCategory ?? null
    });
    const checksum = crypto.createHash("sha256").update(input.bytes).digest("hex");
    await putR2Object({ scope: input.scope, objectKey, mimeType: input.mimeType, bytes: input.bytes, checksumSha256Hex: checksum });
    const head = await verifyUploadedObjectExists({ scope: input.scope, objectKey });
    if (!head.exists || (head.contentLength !== undefined && head.contentLength !== input.bytes.length)) {
      await deleteR2Object({ scope: input.scope, objectKey }).catch(() => undefined);
      throw new AppError("UPLOAD_NOT_FOUND", "The file could not be confirmed in private storage. Retry the upload.", 502);
    }
    const fileRes = await ctx.db
      .from("files")
      .insert({
        bucket_scope: input.scope,
        r2_object_key: objectKey,
        original_filename: input.filename,
        mime_type: input.mimeType,
        size_bytes: input.bytes.length,
        checksum_sha256: checksum,
        owner_id: ctx.actor.userId,
        entity_type: input.entityType,
        entity_id: input.entityId ?? null,
        status: "verified",
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    if (fileRes.error || !fileRes.data) {
      // Metadata failed: remove the object so no uncontrolled orphan remains.
      await deleteR2Object({ scope: input.scope, objectKey }).catch(() => undefined);
    }
    const file = unwrapSupabaseError(fileRes, "Unable to register file metadata");
    return { file, objectKey };
  }

  static async verifyUpload(ctx: ServiceContext, fileId: string) {
    assertActiveActor(ctx.actor);
    assertValidUuid(fileId, "file");
    const fileRes = await ctx.db.from("files").select("*").eq("id", fileId).single();
    const file = unwrapSupabaseError(fileRes, "File metadata not found");
    if (file.status === "quarantined" || file.status === "deleted") {
      throw new AppError("INVALID_STATE", "This file was removed or failed verification. Upload it again.", 409);
    }
    if (
      file.owner_id !== ctx.actor.userId &&
      ctx.actor.role !== "admin" &&
      ctx.actor.role !== "hr" &&
      ctx.actor.role !== "ops_manager"
    ) {
      throw new AppError("FORBIDDEN", "You are not authorized to verify this file upload.", 403);
    }

    // Server-proxied uploads were already signature-checked and checksummed before storage.
    if (file.status === "verified" && file.checksum_sha256) {
      return file;
    }

    const check = isR2Configured()
      ? await verifyUploadedObjectExists({
          scope: file.bucket_scope as StorageBucketScope,
          objectKey: file.r2_object_key
        })
      : isSupabaseStorageAvailable()
        ? await verifySupabaseObjectExists({
            scope: file.bucket_scope as StorageBucketScope,
            objectKey: file.r2_object_key
          })
        : { exists: false };

    if (!check.exists) {
      throw new AppError("UPLOAD_NOT_FOUND", "Uploaded object was not found in private storage.", 404);
    }

    // Integrity: the stored bytes must match the declared size and the real file signature.
    let checksum: string | null = null;
    if (isR2Configured()) {
      const bytes = await readR2ObjectBytes({ scope: file.bucket_scope as StorageBucketScope, objectKey: file.r2_object_key });
      const quarantine = async (message: string) => {
        await deleteR2Object({ scope: file.bucket_scope as StorageBucketScope, objectKey: file.r2_object_key }).catch(() => undefined);
        await fileMetadataClient(ctx).from("files").update({ status: "quarantined" }).eq("id", fileId);
        await AuditService.record(ctx, {
          action: "file.upload_quarantined",
          entityType: "file",
          entityId: fileId,
          reason: message
        });
        throw new AppError("INVALID_FILE_CONTENT", message, 400);
      };
      if (!bytes) await quarantine("Uploaded file could not be read back from private storage.");
      if (bytes && bytes.length !== Number(file.size_bytes)) await quarantine("Uploaded file size does not match the declared size.");
      try {
        validateUploadMagicBytes(bytes as Buffer, String(file.original_filename));
      } catch (err) {
        await quarantine(err instanceof AppError ? err.message : "File content does not match its type.");
      }
      checksum = crypto.createHash("sha256").update(bytes as Buffer).digest("hex");
    }

    const upd = await fileMetadataClient(ctx)
      .from("files")
      .update({ status: "verified", ...(checksum ? { checksum_sha256: checksum } : {}) })
      .eq("id", fileId)
      .select("*")
      .single();

    return unwrapSupabaseError(upd, "Unable to mark file verified");
  }

  static async requestAvatarUrl(ctx: ServiceContext, fileId: string) {
    return FileService.requestDownloadUrl(ctx, fileId, {
      inline: true,
      expectedEntityType: "employee_avatar"
    });
  }

  static async requestDownloadUrl(
    ctx: ServiceContext,
    fileId: string,
    options: { inline?: boolean; expectedEntityType?: string } = {}
  ) {
    assertActiveActor(ctx.actor);
    assertValidUuid(fileId, "file");
    const fileRes = await ctx.db.from("files").select("*").eq("id", fileId).single();
    const file = unwrapSupabaseError(fileRes, "File not found or inaccessible");
    if (file.status === "deleted") {
      throw new AppError("NOT_FOUND", "This file has been permanently deleted.", 404);
    }
    if (options.expectedEntityType && file.entity_type !== options.expectedEntityType) {
      throw new AppError("FORBIDDEN", "This endpoint cannot serve that document category.", 403);
    }

    if (file.bucket_scope === "hr_confidential") {
      if (file.entity_type === "payslip") {
        const scope = requirePermission(ctx.actor, "payslip:read");
        if (scope === "own" && file.owner_id !== ctx.actor.userId) {
          throw new AppError("FORBIDDEN", "Not authorized to download another employee's payslip.", 403);
        }
      } else if (file.entity_type === "hr_letter") {
        const scope = requirePermission(ctx.actor, "hr_letter:read");
        if (scope === "own" && file.owner_id !== ctx.actor.userId) {
          throw new AppError("FORBIDDEN", "Not authorized to download another employee's HR letter.", 403);
        }
      } else if (file.entity_type === "employee_id_card") {
        const scope = requirePermission(ctx.actor, "id_card:generate");
        if (scope === "own" && file.owner_id !== ctx.actor.userId && file.entity_id !== ctx.actor.userId) {
          throw new AppError("FORBIDDEN", "Not authorized to download another employee's ID card.", 403);
        }
      } else if (file.entity_type === "employee_avatar") {
        assertActiveActor(ctx.actor);
        const dirScope = getPermissionScope(ctx.actor, "employee:read_directory");
        const isSelfFile = file.owner_id === ctx.actor.userId || file.entity_id === ctx.actor.userId;
        if (!isSelfFile && dirScope !== "all") {
          let allowedTeamAvatar = false;
          if (dirScope === "team" && ctx.actor.teamId && file.entity_id) {
            const targetRes = await ctx.db
              .from("profiles")
              .select("team_id")
              .eq("id", String(file.entity_id))
              .maybeSingle();
            if (targetRes.data?.team_id === ctx.actor.teamId) {
              allowedTeamAvatar = true;
            }
          }
          if (!allowedTeamAvatar) {
            throw new AppError("FORBIDDEN", "Not authorized to view this employee photograph.", 403);
          }
        }
      } else if (file.entity_type === "candidate_resume") {
        requirePermission(ctx.actor, "hiring:read");
      } else {
        const scope = requirePermission(ctx.actor, "hr_document:read");
        if (scope === "own" && file.owner_id !== ctx.actor.userId && file.entity_id !== ctx.actor.userId) {
          throw new AppError("FORBIDDEN", "Not authorized to download this HR file.", 403);
        }
      }
      await AuditService.record(ctx, {
        action: "hr_document.downloaded",
        entityType: "file",
        entityId: fileId,
        afterData: { filename: file.original_filename, entity_type: file.entity_type }
      });
    } else {
      if (ctx.actor.employmentStatus !== "active" && ctx.actor.employmentStatus !== "on_notice") {
        throw new AppError("FORBIDDEN", "Inactive account cannot download files.", 403);
      }
      if (ctx.actor.role === "hr" && file.entity_type !== "work_item") {
        throw new AppError("FORBIDDEN", "HR role cannot access private commercial or client documents.", 403);
      }
      if (file.entity_type === "work_item" && file.entity_id) {
        const wRes = await ctx.db
          .from("work_items")
          .select("id, owner_id, created_by, is_private")
          .eq("id", file.entity_id)
          .maybeSingle();
        const w = wRes.data as { owner_id?: string; created_by?: string; is_private?: boolean } | null;
        const canViewWorkItem =
          w &&
          (w.owner_id === ctx.actor.userId ||
            w.created_by === ctx.actor.userId ||
            (!w.is_private && (ctx.actor.role === "admin" || ctx.actor.role === "ops_manager")));
        if (!canViewWorkItem) {
          throw new AppError("FORBIDDEN", "You do not have permission to download this work item attachment.", 403);
        }
      } else if (file.entity_type === "proposal") {
        if (!canPerform(ctx.actor, "proposal:manage")) {
          throw new AppError("FORBIDDEN", "Your role cannot download commercial proposal files.", 403);
        }
        if (
          ctx.actor.role !== "admin" &&
          ctx.actor.role !== "ops_manager" &&
          ctx.actor.role !== "manager" &&
          file.owner_id !== ctx.actor.userId
        ) {
          throw new AppError("FORBIDDEN", "You can only download proposals owned by your account.", 403);
        }
      } else if (file.entity_type === "client" || file.entity_type === "deal" || file.entity_type === "lead") {
        const needed = file.entity_type === "deal" ? "deal:read" : file.entity_type === "client" ? "client:read" : "lead:read";
        if (!canPerform(ctx.actor, needed)) {
          throw new AppError("FORBIDDEN", "You are not authorized to download this record file.", 403);
        }
        if (file.entity_type === "deal" && ctx.actor.role === "sdr") {
          throw new AppError("FORBIDDEN", "SDR role cannot download deal attachments.", 403);
        }
      }
      if (
        file.entity_type !== "work_item" &&
        ctx.actor.role !== "admin" &&
        ctx.actor.role !== "ops_manager" &&
        file.owner_id !== ctx.actor.userId
      ) {
        throw new AppError("FORBIDDEN", "You do not have permission to download this private file.", 403);
      }
    }

    const useR2 = isR2Configured();
    const useSupabaseStorage = !useR2 && isSupabaseStorageAvailable();
    if (!useR2 && !useSupabaseStorage && process.env.NODE_ENV === "production") {
      throw new AppError("STORAGE_UNCONFIGURED", "Private object storage is not configured.", 503);
    }

    const signed = useR2
      ? await createPresignedDownloadUrl({
          scope: file.bucket_scope as StorageBucketScope,
          objectKey: file.r2_object_key,
          downloadFilename: file.original_filename,
          inline: options.inline
        })
      : useSupabaseStorage
        ? await createSupabaseSignedDownloadUrl({
            scope: file.bucket_scope as StorageBucketScope,
            objectKey: file.r2_object_key,
            downloadFilename: file.original_filename
          })
        : { downloadUrl: null as string | null, expiresInSeconds: 900 };

    return {
      downloadUrl: signed.downloadUrl,
      expiresInSeconds: signed.expiresInSeconds,
      filename: file.original_filename,
      mimeType: file.mime_type
    };
  }

  /**
   * Authorized removal of an R2 object and metadata marking (`status = 'deleted'`).
   * Used when deleting eligible documents, avatars, or unactivated employee drafts.
   */
  static async deleteFile(ctx: ServiceContext, fileId: string, reason = "Authorized removal") {
    assertActiveActor(ctx.actor);
    assertValidUuid(fileId, "file");
    const fileRes = await ctx.db.from("files").select("*").eq("id", fileId).single();
    const file = unwrapSupabaseError(fileRes, "File metadata not found");
    if (file.status === "deleted") {
      return { deletedId: fileId, objectKey: String(file.r2_object_key) };
    }

    const isSelf = file.owner_id === ctx.actor.userId || file.entity_id === ctx.actor.userId;
    if (file.bucket_scope === "hr_confidential") {
      if (file.entity_type === "employee_avatar") {
        if (!isSelf && ctx.actor.role !== "admin" && ctx.actor.role !== "hr") {
          throw new AppError("FORBIDDEN", "Not authorized to delete another employee's photograph.", 403);
        }
      } else {
        const scope = requirePermission(ctx.actor, "hr_document:manage");
        if (scope === "own" && !isSelf) {
          throw new AppError("FORBIDDEN", "You can only delete your own files.", 403);
        }
      }
    } else if (!isSelf && ctx.actor.role !== "admin" && ctx.actor.role !== "ops_manager") {
      throw new AppError("FORBIDDEN", "Not authorized to delete this file.", 403);
    }

    if (isR2Configured()) {
      await deleteR2Object({
        scope: file.bucket_scope as StorageBucketScope,
        objectKey: String(file.r2_object_key)
      });
    }

    const upd = await fileMetadataClient(ctx)
      .from("files")
      .update({ status: "deleted" })
      .eq("id", fileId)
      .select("id, r2_object_key, status")
      .single();
    unwrapSupabaseError(upd, "Unable to finalize file deletion metadata");

    await AuditService.record(ctx, {
      action: "file.deleted",
      entityType: "file",
      entityId: fileId,
      reason,
      afterData: { object_key: file.r2_object_key, entity_type: file.entity_type }
    });

    return { deletedId: fileId, objectKey: String(file.r2_object_key) };
  }
}
