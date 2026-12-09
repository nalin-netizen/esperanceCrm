import { assertActiveActor, canPerform, getPermissionScope, requirePermission } from "@ba/authorization";
import {
  createPresignedDownloadUrl,
  createPresignedUploadUrl,
  createSupabaseSignedDownloadUrl,
  createSupabaseSignedUploadUrl,
  generateServerObjectKey,
  isR2Configured,
  isSupabaseStorageAvailable,
  validateUploadMetadata,
  verifySupabaseObjectExists,
  verifyUploadedObjectExists
} from "@ba/integrations";
import type { StorageBucketScope } from "@ba/types";
import { AppError } from "@ba/utils";
import { AuditService } from "./audit.service";
import { assertValidOptionalUuid, assertValidUuid, type ServiceContext, unwrapSupabaseError } from "./base";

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
    }
  ) {
    if (input.scope === "hr_confidential") {
      if (input.entityType === "employee_avatar") {
        assertActiveActor(ctx.actor);
        const isSelf = input.entityId === ctx.actor.userId;
        if (!isSelf && !canPerform(ctx.actor, "hr_document:manage") && getPermissionScope(ctx.actor, "id_card:generate") !== "all") {
          throw new AppError("FORBIDDEN", "Not authorized to upload another employee's photograph.", 403);
        }
      } else {
        requirePermission(ctx.actor, "hr_document:manage");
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

    const objectKey = generateServerObjectKey({
      scope: input.scope,
      entityType: input.entityType,
      actorId: ctx.actor.userId,
      filename: input.filename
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

  static async verifyUpload(ctx: ServiceContext, fileId: string) {
    assertActiveActor(ctx.actor);
    assertValidUuid(fileId, "file");
    const fileRes = await ctx.db.from("files").select("*").eq("id", fileId).single();
    const file = unwrapSupabaseError(fileRes, "File metadata not found");
    if (
      file.owner_id !== ctx.actor.userId &&
      ctx.actor.role !== "admin" &&
      ctx.actor.role !== "ops_manager"
    ) {
      throw new AppError("FORBIDDEN", "You are not authorized to verify this file upload.", 403);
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

    const upd = await ctx.db
      .from("files")
      .update({ status: "verified" })
      .eq("id", fileId)
      .select("*")
      .single();

    return unwrapSupabaseError(upd, "Unable to mark file verified");
  }

  static async requestDownloadUrl(ctx: ServiceContext, fileId: string) {
    assertActiveActor(ctx.actor);
    assertValidUuid(fileId, "file");
    const fileRes = await ctx.db.from("files").select("*").eq("id", fileId).single();
    const file = unwrapSupabaseError(fileRes, "File not found or inaccessible");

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
        if (scope === "own" && file.owner_id !== ctx.actor.userId) {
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
          downloadFilename: file.original_filename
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
      filename: file.original_filename
    };
  }
}
