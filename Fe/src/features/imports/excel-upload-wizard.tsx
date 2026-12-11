"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Download, FileSpreadsheet, Upload } from "lucide-react";
import { toast } from "sonner";
import type { ImportMode } from "@esperance/ba";
import { PageHeader, SectionHeader, StatusBadge } from "@/components/shared/kpi-card";
import { Button, Card, CardContent, CardHeader, CardTitle, FormField, Input } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button-link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/tables/table";

const DEFAULT_LEAD_MAPPING = {
  company_name: "Company",
  contact_name: "Contact",
  phone: "Phone",
  email: "Email",
  designation: "Designation",
  industry: "Industry",
  city: "City",
  lead_source: "Source",
  status: "Status",
  interested_services: "Services",
  notes: "Notes"
};

const DEFAULT_ACTIVITY_MAPPING = {
  lead_reference: "LeadRef",
  work_at: "WorkAt",
  activity_type: "ActivityType",
  outcome: "Outcome",
  duration_seconds: "DurationSeconds",
  follow_up_at: "FollowUpAt",
  notes: "Notes",
  external_activity_ref: "ExternalRef"
};

interface PreviewResponse {
  batch: { id: string; status: string };
  headers: string[];
  counts: { total: number; valid: number; duplicate: number; failed: number };
  previewRows: Array<{
    rowNumber: number;
    status: string;
    errors: string[];
    normalized: Record<string, unknown> | null;
  }>;
}

const WIZARD_STEPS = [
  "1. Upload File",
  "2. Map Columns",
  "3. Validate Records",
  "4. Review & Confirm",
  "5. Import Results"
];

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const ALLOWED_EXTENSIONS = [".csv", ".xls", ".xlsx"];

export function ExcelUploadWizard({
  initialMode,
  leadBatches,
  activityBatches,
  canImportLeads = true,
  canImportActivities = true
}: {
  initialMode: ImportMode;
  leadBatches: Array<Record<string, unknown>>;
  activityBatches: Array<Record<string, unknown>>;
  canImportLeads?: boolean;
  canImportActivities?: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = React.useState<ImportMode>(initialMode);
  const [step, setStep] = React.useState<1 | 2 | 3 | 4 | 5>(1);
  const [file, setFile] = React.useState<File | null>(null);
  const [mapping, setMapping] = React.useState<Record<string, string>>(
    initialMode === "lead_import" ? DEFAULT_LEAD_MAPPING : DEFAULT_ACTIVITY_MAPPING
  );
  const [preview, setPreview] = React.useState<PreviewResponse | null>(null);
  const [commitResult, setCommitResult] = React.useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = React.useState(false);

  const selectFile = (candidate: File | null) => {
    if (!candidate) {
      setFile(null);
      return;
    }
    const lower = candidate.name.toLowerCase();
    if (!ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
      toast.error("Unsupported file format. Please upload a .csv, .xls, or .xlsx file.");
      return;
    }
    if (candidate.size > MAX_UPLOAD_BYTES) {
      toast.error("File exceeds the 15 MB upload limit.");
      return;
    }
    setFile(candidate);
  };

  const switchMode = (next: ImportMode) => {
    if (busy) return;
    if (next === "lead_import" && !canImportLeads) return;
    if (next === "activity_import" && !canImportActivities) return;
    setMode(next);
    setStep(1);
    setFile(null);
    setPreview(null);
    setCommitResult(null);
    setMapping(next === "lead_import" ? DEFAULT_LEAD_MAPPING : DEFAULT_ACTIVITY_MAPPING);
  };

  const downloadTemplate = () => {
    const csv =
      mode === "lead_import"
        ? "Company,Contact,Phone,Email,Designation,Industry,City,Source,Status,Notes\nAcme Tech,Priya Rao,+919811122233,priya@acme.example,VP Sales,SaaS,Bengaluru,excel_import,warm,Follow up next week"
        : "LeadRef,WorkAt,ActivityType,Outcome,DurationSeconds,FollowUpAt,Notes,ExternalRef\nESP-L-000001,2026-12-03T11:30:00Z,call,connected,210,2026-12-05T10:00:00Z,Discussed CRM scope,CALL-EXT-001";
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = mode === "lead_import" ? "eos-lead-import-template.csv" : "eos-work-activity-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const runPreview = async () => {
    if (!file || busy) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("mode", mode);
      fd.append("columnMapping", JSON.stringify(mapping));
      fd.append("idempotencyKey", `${mode}:${file.name}:${file.size}:${Date.now()}`);

      const res = await fetch("/api/imports/preview", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || "Preview failed");
      setPreview(data as PreviewResponse);
      setStep(3);
      toast.success("Spreadsheet validated.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to preview spreadsheet");
    } finally {
      setBusy(false);
    }
  };

  const runCommit = async () => {
    if (!preview || busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/imports/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, uploadId: preview.batch.id })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || "Import commit failed");
      setCommitResult(data);
      setStep(5);
      toast.success("Valid records committed.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Commit failed");
    } finally {
      setBusy(false);
    }
  };

  const history = mode === "lead_import" ? leadBatches : activityBatches;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Excel Imports"
        description="Explicit separation between lead ingestion and completed work activity logs."
        actions={
          <Button variant="outline" size="sm" onClick={downloadTemplate}>
            <Download className="h-3.5 w-3.5" /> Download Template
          </Button>
        }
      />

      {/* Two Clear Import Mode Cards */}
      <div className="grid gap-4 sm:grid-cols-2">
        {canImportLeads ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => switchMode("lead_import")}
            className={`rounded-[8px] border p-4 text-left transition-colors disabled:opacity-60 ${
              mode === "lead_import"
                ? "border-primary bg-[var(--brand-surface)]"
                : "border-border bg-card hover:bg-[var(--hover-bg)]"
            }`}
          >
            <p className="text-sm font-semibold text-foreground">Import Leads</p>
            <p className="mt-1 text-xs text-secondary-foreground">
              Add new prospective leads to the CRM. Lead rows never count as completed calls or activities.
            </p>
          </button>
        ) : null}

        {canImportActivities ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => switchMode("activity_import")}
            className={`rounded-[8px] border p-4 text-left transition-colors disabled:opacity-60 ${
              mode === "activity_import"
                ? "border-primary bg-[var(--brand-surface)]"
                : "border-border bg-card hover:bg-[var(--hover-bg)]"
            }`}
          >
            <p className="text-sm font-semibold text-foreground">Import Work Activities</p>
            <p className="mt-1 text-xs text-secondary-foreground">
              Import validated calls, meetings, and follow-ups matched against existing leads with duplicate protection.
            </p>
          </button>
        ) : null}
      </div>

      {/* Stepper Bar */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {WIZARD_STEPS.map((label, i) => (
          <div
            key={label}
            className={`rounded-[6px] border px-2.5 py-1.5 text-xs font-medium ${
              i + 1 === step
                ? "border-primary bg-accent text-accent-foreground"
                : i + 1 < step
                  ? "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success)]"
                  : "border-border bg-card text-muted-foreground"
            }`}
          >
            {label}
          </div>
        ))}
      </div>

      <Card>
        <CardHeader><CardTitle>{WIZARD_STEPS[step - 1]}</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {step === 1 ? (
            <div className="space-y-4">
              <label
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const dropped = e.dataTransfer.files?.[0] ?? null;
                  if (dropped) selectFile(dropped);
                }}
                className="flex cursor-pointer flex-col items-center justify-center rounded-[8px] border-2 border-dashed border-[var(--border-strong)] p-10 text-center transition-colors hover:bg-[var(--hover-bg)]"
              >
                <Upload className="mb-2 h-7 w-7 text-primary" />
                <span className="text-sm font-medium">{file ? file.name : "Drag & drop or browse spreadsheet"}</span>
                <span className="mt-1 text-xs text-muted-foreground">
                  Supported: XLS, XLSX, CSV · Max 15 MB / 5,000 rows
                </span>
                <input type="file" accept=".csv,.xls,.xlsx" className="hidden" onChange={(e) => selectFile(e.target.files?.[0] ?? null)} />
              </label>
              <div className="flex justify-end">
                <Button size="sm" disabled={!file} onClick={() => setStep(2)}>Map Columns</Button>
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="space-y-4">
              <div className="overflow-x-auto rounded-[8px] border border-border">
                <Table>
                  <TableHeader sticky={false}>
                    <tr>
                      <TableHead>Destination Field</TableHead>
                      <TableHead>Spreadsheet Column Header</TableHead>
                      <TableHead>Status</TableHead>
                    </tr>
                  </TableHeader>
                  <TableBody>
                    {Object.entries(mapping).map(([canonical, header]) => (
                      <TableRow key={canonical}>
                        <TableCell className="font-mono">{canonical}</TableCell>
                        <TableCell>
                          <FormField label="" className="space-y-0">
                            <Input value={header} onChange={(e) => setMapping({ ...mapping, [canonical]: e.target.value })} />
                          </FormField>
                        </TableCell>
                        <TableCell><StatusBadge value={header.trim() ? "mapped" : "optional"} domain="import" /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="flex justify-between">
                <Button variant="outline" size="sm" disabled={busy} onClick={() => setStep(1)}>Back</Button>
                <Button size="sm" disabled={busy} onClick={runPreview}>{busy ? "Validating..." : "Validate Records"}</Button>
              </div>
            </div>
          ) : null}

          {step === 3 && preview ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                <div className="rounded-[8px] border border-border bg-card p-3"><span className="text-muted-foreground">Total Rows</span><p className="tabular-nums text-xl font-semibold text-foreground">{preview.counts.total}</p></div>
                <div className="rounded-[8px] border border-[var(--success-border)] bg-[var(--success-bg)] p-3 text-[var(--success)]"><span>Valid</span><p className="tabular-nums text-xl font-semibold">{preview.counts.valid}</p></div>
                <div className="rounded-[8px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3 text-[var(--warning)]"><span>Duplicates</span><p className="tabular-nums text-xl font-semibold">{preview.counts.duplicate}</p></div>
                <div className="rounded-[8px] border border-[var(--danger-border)] bg-[var(--danger-bg)] p-3 text-[var(--danger)]"><span>Invalid</span><p className="tabular-nums text-xl font-semibold">{preview.counts.failed}</p></div>
              </div>

              <div className="max-h-64 overflow-y-auto rounded-[8px] border border-border">
                <Table>
                  <TableHeader>
                    <tr>
                      <TableHead>Row</TableHead>
                      <TableHead>Validation</TableHead>
                      <TableHead>Explanation</TableHead>
                    </tr>
                  </TableHeader>
                  <TableBody>
                    {preview.previewRows.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={3} className="text-center text-muted-foreground">
                          No preview rows returned.
                        </TableCell>
                      </TableRow>
                    ) : (
                      preview.previewRows.slice(0, 50).map((r) => (
                        <TableRow key={r.rowNumber}>
                          <TableCell className="tabular-nums">#{r.rowNumber}</TableCell>
                          <TableCell><StatusBadge value={r.status} domain="import" /></TableCell>
                          <TableCell className="text-secondary-foreground">
                            {r.errors.length > 0 ? r.errors.join("; ") : "Ready to import"}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
              {preview.previewRows.length > 50 ? (
                <p className="text-xs text-muted-foreground">
                  Showing first 50 of {preview.previewRows.length.toLocaleString("en-IN")} preview rows. Download the Error Report CSV for the full breakdown.
                </p>
              ) : null}

              <div className="flex justify-between">
                <ButtonLink href={`/api/imports/${preview.batch.id}/errors?mode=${mode}`} native variant="outline" size="sm"><Download className="h-3.5 w-3.5" /> Error Report CSV</ButtonLink>
                <Button size="sm" disabled={preview.counts.valid === 0} onClick={() => setStep(4)}>
                  Review & Confirm ({preview.counts.valid})
                </Button>
              </div>
            </div>
          ) : null}

          {step === 4 && preview ? (
            <div className="space-y-4 text-xs">
              <div className="rounded-[8px] border border-border bg-background p-4 space-y-1.5">
                <p><strong>Batch ID:</strong> <span className="font-mono">{preview.batch.id}</span></p>
                <p><strong>Total Records:</strong> {preview.counts.total}</p>
                <p><strong>Records to Import:</strong> {preview.counts.valid}</p>
                <p><strong>Excluded (Duplicates + Failed):</strong> {preview.counts.duplicate + preview.counts.failed}</p>
              </div>
              <div className="flex justify-between">
                <Button variant="outline" size="sm" disabled={busy} onClick={() => setStep(3)}>Back</Button>
                <Button size="sm" disabled={busy} onClick={runCommit}>{busy ? "Importing..." : "Confirm Import"}</Button>
              </div>
            </div>
          ) : null}

          {step === 5 && commitResult ? (
            <div className="space-y-3 rounded-[8px] border border-[var(--success-border)] bg-[var(--success-bg)] p-4 text-xs text-[var(--success)]">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4" /> Import Completed
              </div>
              <p>
                Added <strong>{String(commitResult.added_rows)}</strong> records · Skipped{" "}
                <strong>{String(commitResult.duplicate_rows)}</strong> duplicates ·{" "}
                <strong>{String(commitResult.failed_rows)}</strong> failed.
              </p>
              <div className="flex gap-2">
                <ButtonLink href={`/api/imports/${String(commitResult.id)}/errors?mode=${mode}`} native variant="outline" size="sm"><Download className="h-3.5 w-3.5" /> Download Error Report</ButtonLink>
                <Button size="sm" onClick={() => switchMode(mode)}>Upload Another Sheet</Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <div>
        <SectionHeader title="Import History" description={`Previous ${mode === "lead_import" ? "lead" : "work activity"} upload batches`} />
        <Card>
          <CardContent className="divide-y divide-border p-0 text-xs">
            {history.length === 0 ? (
              <p className="p-5 text-muted-foreground">No upload batches recorded yet.</p>
            ) : (
              history.map((b) => (
                <div key={String(b.id)} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <FileSpreadsheet className="h-4 w-4 text-primary" />
                    <span className="font-medium">{String(b.original_filename)}</span>
                    <StatusBadge value={String(b.status)} domain="import" />
                  </div>
                  <div className="tabular-nums text-muted-foreground">
                    Total {String(b.total_rows)} · Added {String(b.added_rows)} · Dup {String(b.duplicate_rows)} · Failed {String(b.failed_rows)}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
