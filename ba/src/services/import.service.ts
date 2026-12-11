import { getPermissionScope, requirePermission } from "@ba/authorization";
import {
  parseSpreadsheetBuffer,
  validateAndPreviewActivityRows,
  validateAndPreviewLeadRows,
  validateUploadMagicBytes
} from "@ba/integrations";
import type { ImportMode } from "@ba/types";
import { AppError, generateSafeCsv } from "@ba/utils";
import { findExistingLeadFingerprints } from "./aggregates";
import { AuditService } from "./audit.service";
import { LeadServiceRequirementService } from "./lead-service-requirements.service";
import { NotificationService } from "./notification.service";
import { assertValidUuid, getTeamMemberIds, type ServiceContext, unwrapSupabaseError } from "./base";

// Keeps each IN (...) URL well under proxy limits and each response far below
// the 1,000-row cap.
const LOOKUP_CHUNK = 200;
const STAGING_CHUNK = 500;
const STAGING_READ_PAGE = 1000;

function chunkValues<T>(values: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size));
  return out;
}

function applyExistingDuplicateCheck<T extends { status: "valid" | "duplicate" | "failed"; errors: string[]; fingerprint: string | null; normalized: unknown }>(
  preview: { previewRows: T[]; counts: { total: number; valid: number; duplicate: number; failed: number } },
  existingFingerprints: Set<string>,
  duplicateMessage: string
) {
  if (existingFingerprints.size === 0) return preview;
  let valid = preview.counts.valid;
  let duplicate = preview.counts.duplicate;
  for (const row of preview.previewRows) {
    if (row.status === "valid" && row.fingerprint && existingFingerprints.has(row.fingerprint)) {
      row.status = "duplicate";
      row.errors = [duplicateMessage];
      row.normalized = null;
      valid -= 1;
      duplicate += 1;
    }
  }
  return {
    previewRows: preview.previewRows,
    counts: { ...preview.counts, valid, duplicate }
  };
}

export class ImportService {
  static async listBatches(ctx: ServiceContext, mode: ImportMode) {
    const scope = requirePermission(ctx.actor, mode === "lead_import" ? "lead:import" : "work:import");
    const table = mode === "lead_import" ? "lead_uploads" : "activity_uploads";
    let query = ctx.db.from(table).select("*").order("created_at", { ascending: false }).limit(50);
    if (scope === "own" || (scope === "team" && !ctx.actor.teamId)) {
      query = query.eq("uploader_id", ctx.actor.userId);
    } else if (scope === "team") {
      const memberIds = await getTeamMemberIds(ctx);
      query = query.in("uploader_id", memberIds);
    }
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load import history");
  }

  static async previewSpreadsheet(
    ctx: ServiceContext,
    input: {
      mode: ImportMode;
      filename: string;
      fileSizeBytes: number;
      mimeType: string;
      r2FileKey: string;
      idempotencyKey: string;
      buffer: Buffer;
      columnMapping: Record<string, string>;
    }
  ) {
    const startedAt = Date.now();
    requirePermission(ctx.actor, input.mode === "lead_import" ? "lead:import" : "work:import");

    // Check SDR work upload feature toggle if actor is SDR
    if (input.mode === "activity_import" && ctx.actor.role === "sdr") {
      const cfg = await ctx.db.from("application_settings").select("value").eq("key", "import_limits").maybeSingle();
      const sdrEnabled = (cfg.data?.value as { sdr_work_upload_enabled?: boolean } | undefined)?.sdr_work_upload_enabled ?? true;
      if (!sdrEnabled) {
        throw new AppError("FORBIDDEN", "SDR work activity uploads are disabled by management policy.", 403);
      }
    }

    if (input.fileSizeBytes <= 0 || input.fileSizeBytes > 15 * 1024 * 1024) {
      throw new AppError("FILE_TOO_LARGE", "Spreadsheet must be under 15 MB.", 400);
    }
    validateUploadMagicBytes(input.buffer, input.filename);

    const parsed = parseSpreadsheetBuffer(input.buffer, input.filename);
    if (parsed.rows.length === 0) {
      throw new AppError("EMPTY_SPREADSHEET", "Spreadsheet has no data rows.", 400);
    }
    if (parsed.rows.length > 5000) {
      throw new AppError("IMPORT_LIMIT_EXCEEDED", "Maximum 5,000 rows per upload batch.", 400);
    }

    if (input.mode === "lead_import") {
      const svcRes = await ctx.db
        .from("services")
        .select("id, code, name")
        .eq("is_active", true)
        .is("archived_at", null);
      const activeServices = (svcRes.data ?? []) as Array<{ id: string; code: string; name: string }>;

      // Look up ONLY the fingerprints present in this spreadsheet instead of
      // downloading every lead fingerprint (that read was truncated at
      // PostgREST's 1,000-row cap). The lookup RPC checks ALL leads, not just
      // the ones the uploader's RLS can see, because the fingerprint unique
      // index is global; it returns only the matching hashes.
      const firstPass = validateAndPreviewLeadRows({
        rows: parsed.rows,
        columnMapping: input.columnMapping,
        existingFingerprints: new Set<string>(),
        activeServices
      });
      const existingFingerprints = await findExistingLeadFingerprints(
        ctx,
        firstPass.previewRows.map((r) => r.fingerprint).filter((f): f is string => Boolean(f))
      );
      const preview = applyExistingDuplicateCheck(
        firstPass,
        existingFingerprints,
        "Duplicate lead detected in system or batch"
      );

      const batchRes = await ctx.db
        .from("lead_uploads")
        .insert({
          uploader_id: ctx.actor.userId,
          r2_file_key: input.r2FileKey,
          original_filename: input.filename,
          file_size_bytes: input.fileSizeBytes,
          mime_type: input.mimeType,
          status: "previewed",
          idempotency_key: input.idempotencyKey,
          column_mapping: input.columnMapping,
          total_rows: preview.counts.total,
          valid_rows: preview.counts.valid,
          duplicate_rows: preview.counts.duplicate,
          failed_rows: preview.counts.failed,
          started_at: new Date(startedAt).toISOString(),
          created_by: ctx.actor.userId
        })
        .select("*")
        .single();

      const batch = unwrapSupabaseError(batchRes, "Unable to create lead import batch");

      const stagingPayload = preview.previewRows.map((row) => ({
        upload_kind: "lead",
        upload_id: batch.id,
        row_number: row.rowNumber,
        raw_payload: parsed.rows[row.rowNumber - 1] ?? {},
        normalized_payload: row.normalized ?? {},
        duplicate_fingerprint: row.fingerprint,
        validation_status: row.status,
        error_messages: row.errors
      }));
      for (const chunk of chunkValues(stagingPayload, STAGING_CHUNK)) {
        const stRes = await ctx.db.from("import_staging_rows").insert(chunk);
        if (stRes.error) {
          throw new AppError("IMPORT_STAGING_FAILED", "Unable to stage lead import rows.", 500, stRes.error.message);
        }
      }

      return { batch, headers: parsed.headers, previewRows: preview.previewRows.slice(0, 100), counts: preview.counts };
    }

    // Activity Import Mode (never creates leads or treats lead rows as calls).
    // Resolve only the lead references and fingerprints that appear in this
    // file (chunked IN lookups) instead of downloading every lead and activity,
    // which PostgREST silently truncated at 1,000 rows.
    const refColumn = input.columnMapping.lead_reference || "lead_reference";
    const refs = Array.from(
      new Set(parsed.rows.map((r) => String(r[refColumn] ?? "").trim()).filter(Boolean))
    );
    const leadLookupByRef = new Map<string, string>();
    type LeadRefRow = { id: string; lead_code: string; normalized_email: string | null; normalized_phone: string | null };
    const leadScope = getPermissionScope(ctx.actor, "lead:read");
    const buildLeadLookup = (col: string, vals: string[]) => {
      let q = ctx.db.from("leads").select("id, lead_code, normalized_email, normalized_phone").in(col, vals);
      if (leadScope === "own" || (leadScope === "team" && !ctx.actor.teamId)) {
        q = q.eq("current_handler_id", ctx.actor.userId);
      } else if (leadScope === "team" && ctx.actor.teamId) {
        q = q.eq("team_id", ctx.actor.teamId);
      }
      return q;
    };
    const leadLookups = chunkValues(refs, LOOKUP_CHUNK).flatMap((chunk) => {
      const upper = Array.from(new Set(chunk.map((v) => v.toUpperCase())));
      const lower = Array.from(new Set(chunk.map((v) => v.toLowerCase())));
      return [
        buildLeadLookup("lead_code", upper),
        buildLeadLookup("normalized_email", lower),
        buildLeadLookup("normalized_phone", lower)
      ];
    });
    for (const res of await Promise.all(leadLookups)) {
      if (res.error) throw new AppError("IMPORT_LOOKUP_FAILED", "Unable to match activity rows to leads.", 500);
      for (const l of (res.data ?? []) as LeadRefRow[]) {
        leadLookupByRef.set(String(l.lead_code).toUpperCase(), l.id);
        if (l.normalized_email) leadLookupByRef.set(String(l.normalized_email).toLowerCase(), l.id);
        if (l.normalized_phone) leadLookupByRef.set(String(l.normalized_phone).toLowerCase(), l.id);
      }
    }

    const firstActivityPass = validateAndPreviewActivityRows({
      rows: parsed.rows,
      columnMapping: input.columnMapping,
      performerId: ctx.actor.userId,
      leadLookupByRef,
      existingFingerprints: new Set<string>()
    });
    const candidateActFingerprints = Array.from(
      new Set(firstActivityPass.previewRows.map((r) => r.fingerprint).filter((f): f is string => Boolean(f)))
    );
    const existingActFingerprints = new Set<string>();
    const actLookups = chunkValues(candidateActFingerprints, LOOKUP_CHUNK).map((chunk) =>
      ctx.db.from("activities").select("duplicate_fingerprint").in("duplicate_fingerprint", chunk)
    );
    for (const res of await Promise.all(actLookups)) {
      if (res.error) throw new AppError("IMPORT_DUPLICATE_CHECK_FAILED", "Unable to check existing activities for duplicates.", 500);
      for (const a of (res.data ?? []) as Array<{ duplicate_fingerprint: string }>) {
        existingActFingerprints.add(a.duplicate_fingerprint);
      }
    }

    const preview = applyExistingDuplicateCheck(
      firstActivityPass,
      existingActFingerprints,
      "Duplicate activity already logged or present in sheet"
    );

    const batchRes = await ctx.db
      .from("activity_uploads")
      .insert({
        uploader_id: ctx.actor.userId,
        r2_file_key: input.r2FileKey,
        original_filename: input.filename,
        file_size_bytes: input.fileSizeBytes,
        mime_type: input.mimeType,
        import_mode: "activity_import",
        status: "previewed",
        idempotency_key: input.idempotencyKey,
        column_mapping: input.columnMapping,
        total_rows: preview.counts.total,
        valid_rows: preview.counts.valid,
        duplicate_rows: preview.counts.duplicate,
        failed_rows: preview.counts.failed,
        started_at: new Date(startedAt).toISOString(),
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();

    const batch = unwrapSupabaseError(batchRes, "Unable to create activity import batch");

    const stagingPayload = preview.previewRows.map((row) => ({
      upload_kind: "activity",
      upload_id: batch.id,
      row_number: row.rowNumber,
      raw_payload: parsed.rows[row.rowNumber - 1] ?? {},
      normalized_payload: row.normalized ?? {},
      duplicate_fingerprint: row.fingerprint,
      validation_status: row.status,
      error_messages: row.errors
    }));
    for (const chunk of chunkValues(stagingPayload, STAGING_CHUNK)) {
      const stRes = await ctx.db.from("import_staging_rows").insert(chunk);
      if (stRes.error) {
        throw new AppError("IMPORT_STAGING_FAILED", "Unable to stage activity import rows.", 500, stRes.error.message);
      }
    }

    return { batch, headers: parsed.headers, previewRows: preview.previewRows.slice(0, 100), counts: preview.counts };
  }

  static async commitBatch(ctx: ServiceContext, mode: ImportMode, uploadId: string) {
    const startTime = Date.now();
    requirePermission(ctx.actor, mode === "lead_import" ? "lead:import" : "work:import");
    assertValidUuid(uploadId, "import batch");

    const table = mode === "lead_import" ? "lead_uploads" : "activity_uploads";
    const batchRes = await ctx.db.from(table).select("*").eq("id", uploadId).single();
    const batch = unwrapSupabaseError(batchRes, "Import batch not found");

    if (
      batch.uploader_id !== ctx.actor.userId &&
      ctx.actor.role !== "admin" &&
      ctx.actor.role !== "ops_manager"
    ) {
      throw new AppError("FORBIDDEN", "Only the batch uploader, Ops Manager, or Admin may commit this import.", 403);
    }

    if (batch.status === "completed") {
      // Idempotent return
      return batch;
    }

    // Paginate staging reads so batches with >1,000 rows never truncate at PostgREST's cap.
    const validRows: Array<Record<string, unknown>> = [];
    for (let offset = 0; ; offset += STAGING_READ_PAGE) {
      const stagingRes = await ctx.db
        .from("import_staging_rows")
        .select("row_number, normalized_payload, duplicate_fingerprint")
        .eq("upload_kind", mode === "lead_import" ? "lead" : "activity")
        .eq("upload_id", uploadId)
        .eq("validation_status", "valid")
        .order("row_number", { ascending: true })
        .range(offset, offset + STAGING_READ_PAGE - 1);
      if (stagingRes.error) {
        throw new AppError("IMPORT_COMMIT_FAILED", "Unable to read staged rows.", 500, stagingRes.error.message);
      }
      const pageRows = (stagingRes.data ?? []) as Array<Record<string, unknown>>;
      validRows.push(...pageRows);
      if (pageRows.length < STAGING_READ_PAGE) break;
    }

    let addedRows = 0;

    if (mode === "lead_import" && validRows.length > 0) {
      const inserts = validRows.map((row) => {
        const n = row.normalized_payload as Record<string, unknown>;
        const status = (n.leadStatus as string) || "cold";
        return {
          company_name: String(n.companyName),
          contact_name: String(n.contactName),
          designation: (n.designation as string) ?? null,
          phone: (n.phone as string) ?? null,
          normalized_phone: (n.normalizedPhone as string) ?? null,
          email: (n.email as string) ?? null,
          normalized_email: (n.normalizedEmail as string) ?? null,
          website: (n.website as string) ?? null,
          industry: (n.industry as string) ?? null,
          city: (n.city as string) ?? null,
          lead_source: String(n.leadSource || "excel_import"),
          status,
          interested: status === "hot",
          original_generator_id: ctx.actor.userId,
          current_handler_id: ctx.actor.userId,
          team_id: ctx.actor.teamId,
          notes: (n.notes as string) ?? null,
          upload_batch_id: uploadId,
          duplicate_fingerprint: row.duplicate_fingerprint,
          created_by: ctx.actor.userId
        };
      });

      for (const chunk of chunkValues(inserts, STAGING_CHUNK)) {
        const insRes = await ctx.db.from("leads").insert(chunk).select("id, duplicate_fingerprint");
        if (insRes.error) {
          if (insRes.error.code === "23505") {
            throw new AppError("CONFLICT", "One or more leads in this batch already exist in the system.", 409, insRes.error.message);
          }
          throw new AppError("IMPORT_COMMIT_FAILED", "Lead batch commit failed.", 500, insRes.error.message);
        }
        const insertedRows = (insRes.data ?? []) as Array<{ id: string; duplicate_fingerprint?: string | null }>;
        addedRows += insertedRows.length || chunk.length;
        for (const inserted of insertedRows) {
          const matchingStaged = validRows.find((r) => r.duplicate_fingerprint === inserted.duplicate_fingerprint);
          const n = (matchingStaged?.normalized_payload ?? {}) as Record<string, unknown>;
          const sIds = Array.isArray(n.serviceIds) ? (n.serviceIds as string[]) : [];
          if (sIds.length > 0) {
            await LeadServiceRequirementService.attachOnCreate(
              ctx,
              inserted.id,
              sIds.map((sid) => ({ serviceId: sid }))
            );
          }
        }
      }
    } else if (mode === "activity_import" && validRows.length > 0) {
      const performerId = String(batch.uploader_id || ctx.actor.userId);
      const inserts = validRows.map((row) => {
        const n = row.normalized_payload as Record<string, unknown>;
        return {
          lead_id: String(n.resolvedLeadId),
          performer_id: performerId,
          activity_type: String(n.activityType),
          call_outcome: (n.callOutcome as string) ?? null,
          duration_seconds: (n.durationSeconds as number) ?? null,
          work_at: String(n.workAtIso),
          scheduled_follow_up_at: (n.followUpAtIso as string) ?? null,
          notes: (n.notes as string) ?? null,
          upload_batch_id: uploadId,
          external_activity_ref: (n.externalActivityRef as string) ?? null,
          duplicate_fingerprint: String(row.duplicate_fingerprint),
          created_by: ctx.actor.userId
        };
      });

      for (const chunk of chunkValues(inserts, STAGING_CHUNK)) {
        const insRes = await ctx.db.from("activities").insert(chunk).select("id");
        if (insRes.error) {
          if (insRes.error.code === "23505") {
            throw new AppError("CONFLICT", "One or more activities in this batch are already logged.", 409, insRes.error.message);
          }
          throw new AppError("IMPORT_COMMIT_FAILED", "Activity batch commit failed.", 500, insRes.error.message);
        }
        addedRows += insRes.data?.length ?? chunk.length;
      }
    }

    const durationMs = Date.now() - startTime;
    const updRes = await ctx.db
      .from(table)
      .update({
        status: "completed",
        added_rows: addedRows,
        duration_ms: durationMs,
        completed_at: new Date().toISOString()
      })
      .eq("id", uploadId)
      .select("*")
      .single();

    const completed = unwrapSupabaseError(updRes, "Unable to finalize import batch");

    await AuditService.record(ctx, {
      action: mode === "lead_import" ? "import.leads_committed" : "import.activities_committed",
      entityType: table,
      entityId: uploadId,
      afterData: {
        total_rows: completed.total_rows,
        added_rows: addedRows,
        duplicate_rows: completed.duplicate_rows,
        failed_rows: completed.failed_rows
      }
    });

    await NotificationService.dispatch(ctx, {
      recipientId: ctx.actor.userId,
      category: "imports",
      eventType: "import_completed",
      title: `${mode === "lead_import" ? "Lead" : "Work Activity"} import completed`,
      message: `Batch imported ${addedRows} new records (${completed.duplicate_rows} duplicates skipped, ${completed.failed_rows} failed).`,
      entityType: table,
      entityId: uploadId,
      actionPath: "/uploads"
    });

    return completed;
  }

  static async generateErrorReportCsv(ctx: ServiceContext, mode: ImportMode, uploadId: string): Promise<string> {
    requirePermission(ctx.actor, mode === "lead_import" ? "lead:import" : "work:import");
    assertValidUuid(uploadId, "import batch");
    const table = mode === "lead_import" ? "lead_uploads" : "activity_uploads";
    const batchRes = await ctx.db.from(table).select("uploader_id").eq("id", uploadId).single();
    const batch = unwrapSupabaseError(batchRes, "Import batch not found");
    if (
      batch.uploader_id !== ctx.actor.userId &&
      ctx.actor.role !== "admin" &&
      ctx.actor.role !== "ops_manager"
    ) {
      throw new AppError("FORBIDDEN", "Not authorized to download this batch error report.", 403);
    }
    const rows: Array<{
      row_number: number;
      validation_status: string;
      error_messages: string[];
      raw_payload: unknown;
    }> = [];
    for (let offset = 0; ; offset += STAGING_READ_PAGE) {
      const res = await ctx.db
        .from("import_staging_rows")
        .select("row_number, validation_status, error_messages, raw_payload")
        .eq("upload_kind", mode === "lead_import" ? "lead" : "activity")
        .eq("upload_id", uploadId)
        .neq("validation_status", "valid")
        .order("row_number", { ascending: true })
        .range(offset, offset + STAGING_READ_PAGE - 1);
      if (res.error) {
        throw new AppError("IMPORT_ERROR_REPORT_FAILED", "Unable to load failed import rows.", 500, res.error.message);
      }
      const pageRows = (res.data ?? []) as typeof rows;
      rows.push(...pageRows);
      if (pageRows.length < STAGING_READ_PAGE) break;
    }

    return generateSafeCsv(
      ["Row Number", "Status", "Errors", "Raw Data"],
      rows.map((r) => [
        r.row_number,
        r.validation_status,
        (r.error_messages as string[]).join("; "),
        JSON.stringify(r.raw_payload)
      ])
    );
  }
}
