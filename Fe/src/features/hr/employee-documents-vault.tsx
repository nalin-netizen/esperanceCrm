"use client";

import * as React from "react";
import { Check, Download, Eye, FileText, RefreshCw, Shield, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { formatDate, humanizeValue, type HrDocumentType } from "@esperance/ba/shared";
import { StatusBadge } from "@/components/shared/kpi-card";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Button, Drawer, FormField, Input, SelectNative } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { archiveEmployeeDocumentAction, verifyEmployeeDocumentAction } from "./actions";
import { getPrivateHrFileUrl, openPrivateHrFile, uploadPrivateHrFile } from "./hr-file-helpers";
import { deleteHrDocumentAction, verifyAndRegisterHrDocumentAction } from "./hrms-actions";

const DEFAULT_CATEGORIES = [
  { code: "identity_proof", name: "Approved Identity Proof (Masked ID / Passport / DL)", is_confidential: true },
  { code: "pan", name: "PAN Card Copy", is_confidential: true },
  { code: "photograph", name: "Employee Photograph", is_confidential: false },
  { code: "address_proof", name: "Address Proof", is_confidential: true },
  { code: "resume", name: "Resume / CV", is_confidential: false },
  { code: "degree_certificate", name: "Education Certificate", is_confidential: false },
  { code: "experience_letter", name: "Experience / Previous Employment Letter", is_confidential: false },
  { code: "cancelled_cheque", name: "Cancelled Cheque", is_confidential: true },
  { code: "bank_proof", name: "Bank Account Proof / Statement", is_confidential: true },
  { code: "offer_letter", name: "Offer Letter", is_confidential: false },
  { code: "appointment_letter", name: "Appointment Letter", is_confidential: false },
  { code: "employment_contract", name: "Signed Employment Agreement", is_confidential: true },
  { code: "salary_annexure", name: "Salary Annexure", is_confidential: true },
  { code: "relieving_letter", name: "Relieving Letter", is_confidential: false },
  { code: "other", name: "Other HR Document", is_confidential: false }
];

function mapCategoryToLegacyType(cat: string): HrDocumentType {
  if (cat === "aadhaar" || cat === "identity_proof") return "aadhaar";
  if (cat === "pan") return "pan";
  if (cat === "offer_letter") return "offer_letter";
  if (cat === "employment_contract") return "employment_contract";
  if (cat === "relieving_letter") return "relieving_letter";
  return "other";
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function EmployeeDocumentsVault({
  employeeId,
  onboardingId,
  docs,
  categories = [],
  canUpload = true,
  canVerify = false,
  canDelete = false,
  onChanged
}: {
  employeeId?: string | null;
  onboardingId?: string | null;
  docs: Array<Record<string, unknown>>;
  categories?: Array<Record<string, unknown>>;
  canUpload?: boolean;
  canVerify?: boolean;
  canDelete?: boolean;
  onChanged?: () => void;
}) {
  const categoryList = categories.length > 0 ? categories : DEFAULT_CATEGORIES;
  const [busy, setBusy] = React.useState(false);
  const [uploadOpen, setUploadOpen] = React.useState(false);
  const [replaceTarget, setReplaceTarget] = React.useState<Record<string, unknown> | null>(null);
  const [categoryCode, setCategoryCode] = React.useState<string>(String(categoryList[0]?.code ?? "identity_proof"));
  const [title, setTitle] = React.useState("");
  const [expiryDate, setExpiryDate] = React.useState("");
  const [pickedFile, setPickedFile] = React.useState<File | null>(null);
  const [previewState, setPreviewState] = React.useState<{
    title: string;
    url: string;
    mimeType: string;
  } | null>(null);
  const [reasonModal, setReasonModal] = React.useState<
    | null
    | { kind: "reject" | "archive" | "delete"; doc: Record<string, unknown> }
  >(null);

  const ownerTargetId = employeeId ?? onboardingId ?? null;

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pickedFile || !ownerTargetId) {
      toast.error("Select a file (PDF, PNG, JPG, WEBP) up to 15 MB.");
      return;
    }
    setBusy(true);
    try {
      const cat = replaceTarget
        ? String(replaceTarget.category_code ?? replaceTarget.document_type ?? "other")
        : categoryCode;
      const uploaded = await uploadPrivateHrFile(pickedFile, "employee_document", ownerTargetId, cat);
      if (!uploaded) return;
      const selectedCatObj = categoryList.find((c) => String(c.code) === cat);
      const docTitle = replaceTarget
        ? String(replaceTarget.title)
        : title.trim() || String(selectedCatObj?.name ?? pickedFile.name);

      await callAction(
        verifyAndRegisterHrDocumentAction({
          fileId: uploaded.fileId,
          employeeId: employeeId ?? null,
          onboardingId: onboardingId ?? null,
          documentType: mapCategoryToLegacyType(cat),
          categoryCode: cat,
          title: docTitle,
          r2FileKey: uploaded.objectKey,
          fileName: uploaded.fileName,
          fileSizeBytes: uploaded.sizeBytes,
          mimeType: uploaded.mimeType,
          expiryDate: expiryDate || null,
          replaceDocumentId: replaceTarget ? String(replaceTarget.id) : null
        })
      );
      toast.success(replaceTarget ? "Replacement version uploaded to private R2 storage." : "Document stored securely in private R2.");
      setUploadOpen(false);
      setReplaceTarget(null);
      setPickedFile(null);
      setTitle("");
      setExpiryDate("");
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save document metadata.");
    } finally {
      setBusy(false);
    }
  };

  const handlePreview = async (doc: Record<string, unknown>) => {
    if (!doc.file_id) {
      toast.error("No R2 file reference linked to this record.");
      return;
    }
    const res = await getPrivateHrFileUrl(String(doc.file_id), true);
    if (!res) return;
    if (!res.downloadUrl) {
      toast.info("Private R2 object key registered; live preview requires configured R2 credentials.");
      return;
    }
    setPreviewState({
      title: String(doc.title || doc.file_name),
      url: res.downloadUrl,
      mimeType: String(res.mimeType || doc.mime_type || "application/pdf")
    });
  };

  const executeReasonAction = async (reason: string) => {
    if (!reasonModal) return;
    const docId = String(reasonModal.doc.id);
    const docTitle = String(reasonModal.doc.title);
    setBusy(true);
    try {
      if (reasonModal.kind === "reject") {
        await callAction(verifyEmployeeDocumentAction(docId, String(reasonModal.doc.employee_id || ownerTargetId), { status: "rejected", reason }));
        toast.success(`${docTitle} marked rejected.`);
      } else if (reasonModal.kind === "archive") {
        await callAction(archiveEmployeeDocumentAction(docId, String(reasonModal.doc.employee_id || ownerTargetId), reason));
        toast.success(`${docTitle} archived.`);
      } else {
        await callAction(deleteHrDocumentAction(docId, reason));
        toast.success(`${docTitle} permanently removed from Supabase & Cloudflare R2.`);
      }
      setReasonModal(null);
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update document.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          All documents are encrypted in transit, verified against file signatures, and stored exclusively in private Cloudflare R2 ({docs.length} active).
        </p>
        {canUpload && ownerTargetId ? (
          <Button
            size="sm"
            onClick={() => {
              setReplaceTarget(null);
              setPickedFile(null);
              setTitle("");
              setUploadOpen(true);
            }}
          >
            <Upload className="h-3.5 w-3.5" /> Upload Document
          </Button>
        ) : null}
      </div>

      {docs.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
          No documents uploaded yet. Upload Identity Proof, PAN Card, Bank Proof, Education, or Employment documents.
        </div>
      ) : (
        <div className="divide-y divide-border rounded-lg border border-border bg-card">
          {docs.map((d) => {
            const isConfidential = Boolean(d.is_confidential);
            const ver = Number(d.version_number ?? 1);
            const sizeBytes = Number(d.file_size_bytes ?? 0);
            return (
              <div key={String(d.id)} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <FileText className="h-3.5 w-3.5 text-primary shrink-0" />
                    <span className="font-semibold text-foreground">{String(d.title)}</span>
                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                      v{ver}
                    </span>
                    {isConfidential ? (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-600 dark:text-amber-400">
                        <Shield className="h-3 w-3" /> Confidential
                      </span>
                    ) : null}
                  </div>
                  <p className="truncate text-muted-foreground">
                    {String(d.file_name)} · {formatBytes(sizeBytes)} · {humanizeValue(String(d.category_code || d.document_type))} · Uploaded {formatDate(String(d.created_at))}
                    {d.expiry_date ? ` · Expires ${formatDate(String(d.expiry_date))}` : ""}
                  </p>
                  {d.rejection_reason ? (
                    <p className="text-[var(--danger)]">Rejection reason: {String(d.rejection_reason)}</p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge value={String(d.verification_status)} domain="hr_document" />
                  {d.file_id ? (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => void handlePreview(d)} title="Preview">
                        <Eye className="h-3.5 w-3.5" /> Preview
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void openPrivateHrFile(String(d.file_id), false)} title="Download">
                        <Download className="h-3.5 w-3.5" />
                      </Button>
                    </>
                  ) : null}
                  {canUpload ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        setReplaceTarget(d);
                        setPickedFile(null);
                        setExpiryDate(String(d.expiry_date || ""));
                        setUploadOpen(true);
                      }}
                      title="Replace Document Version"
                    >
                      <RefreshCw className="h-3.5 w-3.5" /> Replace
                    </Button>
                  ) : null}
                  {canVerify && d.verification_status !== "verified" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await callAction(
                            verifyEmployeeDocumentAction(String(d.id), String(d.employee_id || ownerTargetId), { status: "verified" })
                          );
                          toast.success(`${String(d.title)} verified.`);
                          onChanged?.();
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : "Unable to verify document");
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      <Check className="h-3.5 w-3.5 text-[var(--success)]" /> Verify
                    </Button>
                  ) : null}
                  {canVerify && d.verification_status !== "rejected" ? (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => setReasonModal({ kind: "reject", doc: d })}>
                      <X className="h-3.5 w-3.5 text-[var(--danger)]" /> Reject
                    </Button>
                  ) : null}
                  {canDelete ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => setReasonModal({ kind: "delete", doc: d })}
                      title="Delete Document"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Drawer
        open={uploadOpen}
        onClose={() => {
          setUploadOpen(false);
          setReplaceTarget(null);
        }}
        title={replaceTarget ? `Replace Document: ${String(replaceTarget.title)}` : "Upload Private HR Document"}
        description="Files are verified and uploaded directly to private Cloudflare R2 buckets. Verified documents require re-verification when replaced."
      >
        <form onSubmit={handleUploadSubmit} className="space-y-4">
          {!replaceTarget ? (
            <>
              <FormField label="Document Category" required>
                <SelectNative value={categoryCode} onChange={(e) => setCategoryCode(e.target.value)}>
                  {categoryList.map((c) => (
                    <option key={String(c.code)} value={String(c.code)}>
                      {String(c.name)}
                    </option>
                  ))}
                </SelectNative>
              </FormField>
              <FormField label="Document Title" hint="Leave blank to use the category name">
                <Input placeholder="e.g. PAN Card - Updated" value={title} onChange={(e) => setTitle(e.target.value)} />
              </FormField>
            </>
          ) : null}
          <FormField label="Expiry Date (Optional)">
            <Input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} />
          </FormField>
          <FormField label="Select File (PDF, PNG, JPG, WEBP up to 15 MB)" required>
            <Input
              type="file"
              required
              accept=".pdf,.png,.jpg,.jpeg,.webp"
              onChange={(e) => setPickedFile(e.target.files?.[0] ?? null)}
            />
          </FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setUploadOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>
              <Upload className="h-3.5 w-3.5" /> {busy ? "Uploading to R2..." : replaceTarget ? "Upload New Version" : "Upload & Register"}
            </Button>
          </div>
        </form>
      </Drawer>

      <Drawer
        open={Boolean(previewState)}
        onClose={() => setPreviewState(null)}
        title={previewState ? `Document Preview: ${previewState.title}` : "Preview"}
        description="Short-lived authenticated Cloudflare R2 preview."
      >
        {previewState ? (
          <div className="space-y-3">
            {previewState.mimeType.startsWith("image/") ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={previewState.url} alt={previewState.title} className="max-h-[70vh] w-full rounded-md border border-border object-contain" />
            ) : (
              <iframe
                src={previewState.url}
                title={previewState.title}
                className="h-[70vh] w-full rounded-md border border-border bg-white"
              />
            )}
            <div className="flex justify-end">
              <a
                href={previewState.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium hover:bg-muted"
              >
                <Download className="h-3.5 w-3.5" /> Open in New Tab
              </a>
            </div>
          </div>
        ) : null}
      </Drawer>

      <ReasonDialog
        open={Boolean(reasonModal)}
        title={
          reasonModal?.kind === "reject"
            ? `Reject Document: ${String(reasonModal.doc.title)}`
            : reasonModal?.kind === "archive"
              ? `Archive Document: ${String(reasonModal.doc.title)}`
              : reasonModal?.kind === "delete"
                ? `Delete Document: ${String(reasonModal.doc.title)}`
                : ""
        }
        description="Your reason is recorded in the HR audit log."
        label="Reason"
        confirmLabel={
          reasonModal?.kind === "reject"
            ? "Reject Document"
            : reasonModal?.kind === "archive"
              ? "Archive Document"
              : "Permanently Delete"
        }
        confirmVariant="danger"
        busy={busy}
        onClose={() => setReasonModal(null)}
        onConfirm={executeReasonAction}
      />
    </div>
  );
}
