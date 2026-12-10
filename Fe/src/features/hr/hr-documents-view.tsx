"use client";

import * as React from "react";
import { Archive, Check, Download, Eye, RefreshCw, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { formatDate, type HrDocumentType } from "@esperance/ba/shared";
import { PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Button, Card, CardContent, CardHeader, CardTitle, Drawer, FormField, Input, SelectNative } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { archiveEmployeeDocumentAction, verifyEmployeeDocumentAction } from "./actions";
import { getPrivateHrFileUrl, openPrivateHrFile, uploadPrivateHrFile } from "./hr-file-helpers";
import { deleteHrDocumentAction, verifyAndRegisterHrDocumentAction } from "./hrms-actions";

type DocRow = Record<string, unknown>;

export function HrDocumentsView({
  documents,
  categories,
  employees,
  canVerify
}: {
  documents: DocRow[];
  categories: DocRow[];
  employees: Array<{ id: string; employee_code: string; full_name: string }>;
  canVerify: boolean;
}) {
  const [statusFilter, setStatusFilter] = React.useState("all");
  const [uploadOpen, setUploadOpen] = React.useState(false);
  const [replaceTarget, setReplaceTarget] = React.useState<DocRow | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [reasonModal, setReasonModal] = React.useState<null | { kind: "reject" | "archive" | "delete"; doc: DocRow }>(null);
  const [previewState, setPreviewState] = React.useState<{ title: string; url: string; mimeType: string } | null>(null);

  const [form, setForm] = React.useState({
    employeeId: employees[0]?.id ?? "",
    documentType: "identity_proof",
    title: "",
    expiryDate: ""
  });
  const [file, setFile] = React.useState<File | null>(null);

  const filtered = documents.filter((d) => statusFilter === "all" || String(d.verification_status) === statusFilter);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) { toast.error("Select a file to upload to Cloudflare R2."); return; }
    const targetEmp = replaceTarget ? String(replaceTarget.employee_id) : form.employeeId;
    if (!targetEmp) { toast.error("Select an employee."); return; }
    setBusy(true);
    try {
      const cat = replaceTarget ? String(replaceTarget.category_code ?? replaceTarget.document_type ?? "other") : form.documentType;
      const uploaded = await uploadPrivateHrFile(file, "employee_document", targetEmp, cat);
      if (!uploaded) return;
      const mappedType: HrDocumentType = (
        cat === "identity_proof" || cat === "aadhaar"
          ? "aadhaar"
          : ["pan", "offer_letter", "employment_contract", "relieving_letter"].includes(cat)
            ? cat
            : "other"
      ) as HrDocumentType;

      const saved = await callAction(verifyAndRegisterHrDocumentAction({
          fileId: uploaded.fileId,
          employeeId: targetEmp,
          documentType: mappedType,
          categoryCode: cat,
          title: replaceTarget ? String(replaceTarget.title) : (form.title || file.name),
          r2FileKey: uploaded.objectKey,
          fileName: uploaded.fileName,
          fileSizeBytes: uploaded.sizeBytes,
          mimeType: uploaded.mimeType,
          expiryDate: form.expiryDate || null,
          replaceDocumentId: replaceTarget ? String(replaceTarget.id) : null
        })
      );
      if (saved) {
        toast.success(replaceTarget ? "Replacement version uploaded to private R2 storage." : "Document stored in private R2 storage.");
        setUploadOpen(false);
        setReplaceTarget(null);
        setFile(null);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="HR Document Vault"
        description="Private Cloudflare R2 employee documents with versioning, verification, expiry tracking, and audit logs."
        actions={
          <Button size="sm" onClick={() => { setReplaceTarget(null); setUploadOpen(true); }}>
            <Upload className="h-4 w-4" /> Upload Employee Document
          </Button>
        }
      />

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <CardTitle className="text-base">Compliance & Verification Queue ({filtered.length})</CardTitle>
          <SelectNative className="w-48" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">All statuses</option>
            <option value="pending">Pending verification</option>
            <option value="verified">Verified</option>
            <option value="rejected">Rejected</option>
            <option value="expired">Expired</option>
          </SelectNative>
        </CardHeader>
        <CardContent>
          {filtered.length === 0 ? (
            <p className="text-sm text-muted-foreground">No employee documents match the current filter.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Employee</th>
                    <th className="py-2 pr-3 font-medium">Document</th>
                    <th className="py-2 pr-3 font-medium">Version</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 pr-3 font-medium">Expiry</th>
                    <th className="py-2 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filtered.map((doc) => {
                    const emp = (doc.employee ?? {}) as { employee_code?: string; full_name?: string };
                    return (
                      <tr key={String(doc.id)}>
                        <td className="py-2.5 pr-3">
                          <span className="font-medium text-foreground">{emp.full_name ?? "Employee"}</span>
                          <span className="ml-1.5 font-mono text-muted-foreground">{emp.employee_code}</span>
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-foreground">{String(doc.title)}</div>
                          <div className="text-muted-foreground">{String(doc.file_name)}</div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono">v{String(doc.version_number ?? 1)}</td>
                        <td className="py-2.5 pr-3"><StatusBadge value={String(doc.verification_status)} /></td>
                        <td className="py-2.5 pr-3">{doc.expiry_date ? formatDate(String(doc.expiry_date)) : "—"}</td>
                        <td className="py-2.5 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1">
                            {doc.file_id ? (
                              <>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={async () => {
                                    const res = await getPrivateHrFileUrl(String(doc.file_id), true);
                                    if (res?.downloadUrl) {
                                      setPreviewState({
                                        title: String(doc.title || doc.file_name),
                                        url: res.downloadUrl,
                                        mimeType: String(res.mimeType || doc.mime_type || "application/pdf")
                                      });
                                    } else {
                                      void openPrivateHrFile(String(doc.file_id), true);
                                    }
                                  }}
                                  title="Preview Document"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => openPrivateHrFile(String(doc.file_id))} title="Secure Download">
                                  <Download className="h-3.5 w-3.5" />
                                </Button>
                              </>
                            ) : null}
                            <Button size="sm" variant="ghost" onClick={() => { setReplaceTarget(doc); setUploadOpen(true); }} title="Upload New Version">
                              <RefreshCw className="h-3.5 w-3.5" />
                            </Button>
                            {canVerify && doc.verification_status !== "verified" ? (
                              <Button size="sm" variant="ghost" onClick={async () => {
                                const res = await callAction(verifyEmployeeDocumentAction(String(doc.id), String(doc.employee_id), { status: "verified" }));
                                if (res) toast.success("Document verified.");
                              }}>
                                <Check className="h-3.5 w-3.5 text-[var(--success)]" />
                              </Button>
                            ) : null}
                            {canVerify && doc.verification_status !== "rejected" ? (
                              <Button size="sm" variant="ghost" onClick={() => setReasonModal({ kind: "reject", doc })}>
                                <X className="h-3.5 w-3.5 text-[var(--danger)]" />
                              </Button>
                            ) : null}
                            {canVerify ? (
                              <>
                                <Button size="sm" variant="ghost" onClick={() => setReasonModal({ kind: "archive", doc })} title="Archive Document">
                                  <Archive className="h-3.5 w-3.5" />
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => setReasonModal({ kind: "delete", doc })} title="Delete Document">
                                  <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                                </Button>
                              </>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Drawer open={uploadOpen} onClose={() => { setUploadOpen(false); setReplaceTarget(null); }} title={replaceTarget ? `Replace: ${String(replaceTarget.title)}` : "Upload Employee Document to R2"}>
        <form onSubmit={handleUpload} className="space-y-4">
          {!replaceTarget ? (
            <>
              <FormField label="Employee" required>
                <SelectNative value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })}>
                  {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>)}
                </SelectNative>
              </FormField>
              <FormField label="Category" required>
                <SelectNative value={form.documentType} onChange={(e) => setForm({ ...form, documentType: e.target.value })}>
                  {categories.map((c) => <option key={String(c.code)} value={String(c.code)}>{String(c.name)}</option>)}
                </SelectNative>
              </FormField>
              <FormField label="Document Title" required>
                <Input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Signed Appointment Letter" />
              </FormField>
            </>
          ) : null}
          <FormField label="Expiry Date (if applicable)">
            <Input type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} />
          </FormField>
          <FormField label="Select or Drag & Drop Private Document (PDF / PNG / JPG, max 15 MB)" required>
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files?.[0];
                if (f) setFile(f);
              }}
              className="rounded-lg border border-dashed border-border p-3"
            >
              <Input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              {file ? <p className="mt-1 text-xs text-foreground">Selected: {file.name} ({Math.round(file.size / 1024)} KB)</p> : null}
            </div>
          </FormField>
          <p className="text-xs text-muted-foreground">Stored in private Cloudflare R2 with opaque non-PII object keys. Never upload raw unmasked Aadhaar images unless approved.</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setUploadOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? "Uploading..." : "Upload to R2"}</Button>
          </div>
        </form>
      </Drawer>

      <Drawer
        open={Boolean(previewState)}
        onClose={() => setPreviewState(null)}
        title={previewState ? `Preview: ${previewState.title}` : "Document Preview"}
        description="Authenticated short-lived Cloudflare R2 preview."
      >
        {previewState ? (
          previewState.mimeType.startsWith("image/") ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={previewState.url} alt={previewState.title} className="max-h-[70vh] w-full rounded border border-border object-contain" />
          ) : (
            <iframe src={previewState.url} title={previewState.title} className="h-[70vh] w-full rounded border border-border bg-white" />
          )
        ) : null}
      </Drawer>

      <ReasonDialog
        open={Boolean(reasonModal)}
        title={reasonModal?.kind === "reject" ? "Reject Document" : reasonModal?.kind === "delete" ? "Delete Document Permanently" : "Archive Document"}
        description="Reason is recorded in the confidential HR audit trail."
        label="Reason"
        confirmLabel={reasonModal?.kind === "reject" ? "Reject" : reasonModal?.kind === "delete" ? "Delete Permanently" : "Archive"}
        confirmVariant="danger"
        busy={busy}
        onClose={() => setReasonModal(null)}
        onConfirm={async (reason) => {
          if (!reasonModal) return;
          setBusy(true);
          try {
            if (reasonModal.kind === "reject") {
              await callAction(verifyEmployeeDocumentAction(String(reasonModal.doc.id), String(reasonModal.doc.employee_id), { status: "rejected", reason }));
              toast.success("Document marked rejected.");
            } else if (reasonModal.kind === "delete") {
              await callAction(deleteHrDocumentAction(String(reasonModal.doc.id), reason));
              toast.success("Document deleted from Supabase & R2.");
            } else {
              await callAction(archiveEmployeeDocumentAction(String(reasonModal.doc.id), String(reasonModal.doc.employee_id), reason));
              toast.success("Document archived.");
            }
            setReasonModal(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Unable to update document.");
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}
