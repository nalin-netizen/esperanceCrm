"use client";

import * as React from "react";
import { Check, Download, Eye, FileText, Loader2, RefreshCw, RotateCcw, Shield, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { formatDate, type HrDocumentType } from "@esperance/ba/shared";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Button, Drawer } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { verifyEmployeeDocumentAction } from "../actions";
import {
  clientUploadLimitBytes,
  cropImageToSquare,
  getPrivateHrFileUrl,
  openPrivateHrFile,
  UploadCancelledError,
  uploadPrivateHrFileWithProgress
} from "../hr-file-helpers";
import { deleteHrDocumentAction, verifyAndRegisterHrDocumentAction } from "../hrms-actions";

export type Row = Record<string, unknown>;

export interface DocumentCategory {
  code: string;
  name: string;
  required: boolean;
  confidential?: boolean;
  imagesOnly?: boolean;
  hint?: string;
}

function legacyType(cat: string): HrDocumentType {
  if (cat === "identity_proof") return "aadhaar";
  if (cat === "pan") return "pan";
  if (cat === "offer_letter") return "offer_letter";
  if (cat === "employment_contract") return "employment_contract";
  if (cat === "relieving_letter") return "relieving_letter";
  return "other";
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type SlotState =
  | { kind: "idle" }
  | { kind: "uploading"; percent: number; fileName: string }
  | { kind: "failed"; message: string; file: File; replace: boolean };

const STATUS_STYLE: Record<string, string> = {
  "Not Uploaded": "bg-muted text-muted-foreground",
  Uploading: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  "Pending Verification": "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  Verified: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  Rejected: "bg-red-500/10 text-red-700 dark:text-red-300",
  "Replacement Required": "bg-red-500/10 text-red-700 dark:text-red-300",
  "Upload Failed": "bg-red-500/10 text-red-700 dark:text-red-300"
};

export function documentStatusLabel(doc: Row | null): string {
  if (!doc) return "Not Uploaded";
  if (doc.verification_status === "verified") return "Verified";
  if (doc.verification_status === "rejected") return doc.replacement_required ? "Replacement Required" : "Rejected";
  return "Pending Verification";
}

/**
 * One document category: real file input + drag and drop, upload progress, cancel, retry,
 * preview, download, replace (new version), delete and HR verification.
 */
export function DocumentSlot({
  category,
  doc,
  ensureOwnerId,
  canVerify,
  canDelete,
  disabled,
  onChanged
}: {
  category: DocumentCategory;
  doc: Row | null;
  /** Returns the draft UUID, creating the draft first if needed. */
  ensureOwnerId: () => Promise<string | null>;
  canVerify: boolean;
  canDelete: boolean;
  disabled?: boolean;
  onChanged: () => void | Promise<void>;
}) {
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const [state, setState] = React.useState<SlotState>({ kind: "idle" });
  const [dragOver, setDragOver] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [preview, setPreview] = React.useState<{ url: string; mime: string } | null>(null);
  const [reason, setReason] = React.useState<null | "reject" | "delete">(null);
  const replaceMode = React.useRef(false);

  const limitMb = clientUploadLimitBytes(category.code) / (1024 * 1024);
  const accept = category.imagesOnly ? ".png,.jpg,.jpeg,.webp" : ".pdf,.png,.jpg,.jpeg,.webp";
  const inputId = `doc-input-${category.code}`;

  const runUpload = async (picked: File, replace: boolean) => {
    const ownerId = await ensureOwnerId();
    if (!ownerId) return;
    const controller = new AbortController();
    abortRef.current = controller;
    let file = picked;
    try {
      if (category.imagesOnly) file = await cropImageToSquare(picked);
      setState({ kind: "uploading", percent: 0, fileName: file.name });
      const uploaded = await uploadPrivateHrFileWithProgress(file, {
        entityId: ownerId,
        category: category.code,
        imagesOnly: category.imagesOnly,
        signal: controller.signal,
        onProgress: (percent) => setState({ kind: "uploading", percent, fileName: file.name })
      });
      await callAction(
        verifyAndRegisterHrDocumentAction({
          fileId: uploaded.fileId,
          onboardingId: ownerId,
          employeeId: null,
          documentType: legacyType(category.code),
          categoryCode: category.code,
          title: category.name,
          r2FileKey: uploaded.objectKey,
          fileName: uploaded.fileName,
          fileSizeBytes: uploaded.sizeBytes,
          mimeType: uploaded.mimeType,
          replaceDocumentId: replace && doc ? String(doc.id) : null
        })
      );
      setState({ kind: "idle" });
      toast.success(replace ? `${category.name}: new version uploaded. It needs verification again.` : `${category.name} uploaded to private storage.`);
      await onChanged();
    } catch (err) {
      if (err instanceof UploadCancelledError || controller.signal.aborted) {
        setState({ kind: "idle" });
        toast.info("Upload cancelled.");
        return;
      }
      setState({ kind: "failed", message: err instanceof Error ? err.message : "Upload failed.", file: picked, replace });
    } finally {
      abortRef.current = null;
    }
  };

  const onPick = (files: FileList | null) => {
    const f = files?.[0];
    if (inputRef.current) inputRef.current.value = "";
    if (!f) return;
    // A slot holds one document per category: any new file on an occupied slot is a new version.
    void runUpload(f, replaceMode.current || Boolean(doc));
    replaceMode.current = false;
  };

  const openPicker = (replace: boolean) => {
    replaceMode.current = replace;
    inputRef.current?.click();
  };

  const handlePreview = async () => {
    if (!doc?.file_id) return;
    const res = await getPrivateHrFileUrl(String(doc.file_id), true);
    if (!res?.downloadUrl) return;
    setPreview({ url: res.downloadUrl, mime: String(res.mimeType || doc.mime_type || "application/pdf") });
  };

  const setVerification = async (status: "verified" | "rejected", why?: string) => {
    if (!doc) return;
    setBusy(true);
    try {
      await callAction(verifyEmployeeDocumentAction(String(doc.id), String(doc.onboarding_id ?? ""), { status, reason: why }));
      toast.success(status === "verified" ? `${category.name} verified.` : `${category.name} rejected; replacement required.`);
      await onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update verification.");
    } finally {
      setBusy(false);
    }
  };

  const status = state.kind === "uploading" ? "Uploading" : state.kind === "failed" ? "Upload Failed" : documentStatusLabel(doc);
  const locked = disabled || busy || state.kind === "uploading";

  return (
    <div
      className={`rounded-lg border p-3 transition-colors ${dragOver ? "border-primary bg-primary/5" : "border-border bg-card"}`}
      onDragOver={(e) => {
        if (locked) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (locked) return;
        replaceMode.current = Boolean(doc);
        onPick(e.dataTransfer.files);
      }}
      data-doc-category={category.code}
    >
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={accept}
        className="sr-only"
        aria-label={`Choose file for ${category.name}`}
        onChange={(e) => onPick(e.target.files)}
        disabled={locked}
      />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-foreground">
            <FileText className="h-4 w-4 shrink-0 text-primary" />
            {category.name}
            {category.required ? <span className="text-[var(--danger)]" aria-label="required">*</span> : <span className="text-xs font-normal text-muted-foreground">(optional)</span>}
            {category.confidential ? (
              <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-normal text-amber-700 dark:text-amber-300">
                <Shield className="h-3 w-3" /> Restricted
              </span>
            ) : null}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {category.hint ?? (category.imagesOnly ? `JPG, PNG or WEBP up to ${limitMb} MB · cropped to a square` : `PDF, PNG, JPG or WEBP up to ${limitMb} MB`)}
          </p>
        </div>
        <span className={`rounded px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLE[status] ?? "bg-muted"}`}>{status}</span>
      </div>

      {state.kind === "uploading" ? (
        <div className="mt-3 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="truncate">
              <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />
              {state.fileName}
            </span>
            <span className="font-mono">{state.percent}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded bg-muted" role="progressbar" aria-valuenow={state.percent} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-primary transition-[width]" style={{ width: `${state.percent}%` }} />
          </div>
          <Button type="button" size="sm" variant="ghost" onClick={() => abortRef.current?.abort()}>
            <X className="h-3.5 w-3.5" /> Cancel Upload
          </Button>
        </div>
      ) : null}

      {state.kind === "failed" ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300" role="alert">
          <span className="flex-1">{state.message}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => void runUpload(state.file, state.replace)}>
            <RotateCcw className="h-3.5 w-3.5" /> Retry Upload
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setState({ kind: "idle" })}>
            Dismiss
          </Button>
        </div>
      ) : null}

      {doc && state.kind !== "uploading" ? (
        <div className="mt-3 space-y-2">
          <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div className="min-w-0"><dt className="text-muted-foreground">File</dt><dd className="truncate text-foreground" title={String(doc.file_name)}>{String(doc.file_name)}</dd></div>
            <div><dt className="text-muted-foreground">Size · Type</dt><dd className="text-foreground">{formatBytes(Number(doc.file_size_bytes ?? 0))} · {String(doc.mime_type ?? "").replace("application/", "").replace("image/", "").toUpperCase()}</dd></div>
            <div><dt className="text-muted-foreground">Uploaded</dt><dd className="text-foreground">{formatDate(String(doc.created_at))}{doc.uploaded_by_name ? ` · ${String(doc.uploaded_by_name)}` : ""}</dd></div>
            <div><dt className="text-muted-foreground">Version</dt><dd className="text-foreground">v{Number(doc.version_number ?? 1)}{doc.verified_by_name && doc.verified_at ? ` · ${doc.verification_status === "verified" ? "Verified" : "Reviewed"} by ${String(doc.verified_by_name)} on ${formatDate(String(doc.verified_at))}` : ""}</dd></div>
          </dl>
          {doc.rejection_reason ? <p className="text-xs text-[var(--danger)]">Rejection reason: {String(doc.rejection_reason)}</p> : null}
          <div className="flex flex-wrap gap-1.5">
            <Button type="button" size="sm" variant="outline" onClick={() => void handlePreview()} disabled={!doc.file_id}>
              <Eye className="h-3.5 w-3.5" /> Preview
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => void openPrivateHrFile(String(doc.file_id), false)} disabled={!doc.file_id}>
              <Download className="h-3.5 w-3.5" /> Download
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => openPicker(true)} disabled={locked}>
              <RefreshCw className="h-3.5 w-3.5" /> Replace
            </Button>
            {canVerify && doc.verification_status !== "verified" ? (
              <Button type="button" size="sm" variant="outline" onClick={() => void setVerification("verified")} disabled={locked}>
                <Check className="h-3.5 w-3.5 text-[var(--success)]" /> Verify
              </Button>
            ) : null}
            {canVerify && doc.verification_status !== "rejected" ? (
              <Button type="button" size="sm" variant="ghost" onClick={() => setReason("reject")} disabled={locked}>
                <X className="h-3.5 w-3.5 text-[var(--danger)]" /> Reject
              </Button>
            ) : null}
            {canDelete ? (
              <Button type="button" size="sm" variant="ghost" onClick={() => setReason("delete")} disabled={locked} aria-label={`Delete ${category.name}`}>
                <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" /> Delete
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {!doc && state.kind === "idle" ? (
        <div className="mt-3 flex flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground sm:flex-row sm:justify-between sm:text-left">
          <span>Drag and drop a file here, or</span>
          <Button type="button" size="sm" onClick={() => openPicker(false)} disabled={locked}>
            <Upload className="h-3.5 w-3.5" /> Choose File
          </Button>
        </div>
      ) : null}

      <Drawer open={Boolean(preview)} onClose={() => setPreview(null)} title={`Preview: ${category.name}`} description="Short-lived authorized link to the private file." size="lg">
        {preview ? (
          preview.mime.startsWith("image/") ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview.url} alt={category.name} className="max-h-[75vh] w-full rounded-md border border-border object-contain" />
          ) : (
            <iframe src={preview.url} title={category.name} className="h-[75vh] w-full rounded-md border border-border bg-white" />
          )
        ) : null}
      </Drawer>

      <ReasonDialog
        open={reason !== null}
        title={reason === "reject" ? `Reject ${category.name}` : `Delete ${category.name}`}
        description={
          reason === "reject"
            ? "The document is marked Replacement Required and the reason is recorded in the audit log."
            : "Removes this document record and its private R2 object. The reason is kept in the audit log."
        }
        label="Reason"
        confirmLabel={reason === "reject" ? "Reject Document" : "Delete Document"}
        confirmVariant="danger"
        busy={busy}
        onClose={() => setReason(null)}
        onConfirm={async (why) => {
          if (!doc) return;
          if (reason === "reject") {
            await setVerification("rejected", why);
            setReason(null);
            return;
          }
          setBusy(true);
          try {
            await callAction(deleteHrDocumentAction(String(doc.id), why));
            toast.success(`${category.name} deleted from Supabase and private R2.`);
            setReason(null);
            await onChanged();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Unable to delete document.");
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}
