"use client";

import * as React from "react";
import { Download, Loader2, Pencil, Plus, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { computeExperienceMonths, formatDate, humanizeValue } from "@esperance/ba/shared";
import { Button, ConfirmDialog, FormField, Input, SelectNative, Textarea } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { openPrivateHrFile, UploadCancelledError, uploadPrivateHrFileWithProgress } from "../hr-file-helpers";
import {
  addEmployeeEducationAction,
  addEmployeeExperienceAction,
  deleteEmployeeEducationAction,
  deleteEmployeeExperienceAction,
  updateEmployeeEducationAction,
  updateEmployeeExperienceAction
} from "../hrms-actions";
import type { Row } from "./document-slot";

const QUALIFICATIONS = [
  "Secondary (10th)",
  "Higher Secondary (12th)",
  "Diploma",
  "Graduation",
  "Postgraduation",
  "Doctorate",
  "Professional Certification",
  "Other"
];

/** A file input that uploads immediately (with progress) and reports the verified file id. */
function RecordFileField({
  label,
  category,
  ownerId,
  currentFileId,
  pendingFileId,
  onUploaded
}: {
  label: string;
  category: string;
  ownerId: string;
  currentFileId: string | null;
  pendingFileId: string | null;
  onUploaded: (fileId: string | null) => void;
}) {
  const [progress, setProgress] = React.useState<number | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [lastFile, setLastFile] = React.useState<File | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const id = React.useId();

  const upload = async (file: File) => {
    setLastFile(file);
    setError(null);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setProgress(0);
    try {
      const res = await uploadPrivateHrFileWithProgress(file, { entityId: ownerId, category, signal: ctrl.signal, onProgress: setProgress });
      onUploaded(res.fileId);
      toast.success(`${label}: ${file.name} uploaded. Save the record to attach it.`);
    } catch (err) {
      if (!(err instanceof UploadCancelledError)) setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setProgress(null);
      abortRef.current = null;
    }
  };

  return (
    <FormField label={label} error={error ?? undefined} hint="PDF, PNG, JPG or WEBP up to 10 MB">
      <div className="flex flex-wrap items-center gap-2">
        <label
          htmlFor={id}
          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-3 text-[13px] font-medium hover:bg-[var(--hover-bg)]"
        >
          <Upload className="h-4 w-4" /> {currentFileId || pendingFileId ? "Replace File" : "Choose File"}
        </label>
        <input
          id={id}
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.webp"
          className="sr-only"
          disabled={progress !== null}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void upload(f);
          }}
        />
        {progress !== null ? (
          <>
            <span className="text-xs text-muted-foreground"><Loader2 className="mr-1 inline h-3 w-3 animate-spin" />{progress}%</span>
            <Button type="button" size="sm" variant="ghost" onClick={() => abortRef.current?.abort()}>
              <X className="h-3.5 w-3.5" /> Cancel
            </Button>
          </>
        ) : null}
        {error && lastFile ? (
          <Button type="button" size="sm" variant="outline" onClick={() => void upload(lastFile)}>Retry</Button>
        ) : null}
        {pendingFileId ? <span className="text-xs text-[var(--success)]">New file ready</span> : currentFileId ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => void openPrivateHrFile(currentFileId, true)}>
            <Download className="h-3.5 w-3.5" /> View current
          </Button>
        ) : null}
      </div>
    </FormField>
  );
}

const emptyEdu = { qualification: "Graduation", degree: "", institution: "", boardUniversity: "", specialization: "", startYear: "", completionYear: "", grade: "" };

export function EducationSection({
  ownerId,
  employeeId,
  records,
  ensureOwnerId,
  onChanged
}: {
  ownerId: string | null;
  employeeId: string | null;
  records: Row[];
  ensureOwnerId: () => Promise<string | null>;
  onChanged: () => Promise<void> | void;
}) {
  const [editing, setEditing] = React.useState<null | { id: string | null }>(null);
  const [form, setForm] = React.useState(emptyEdu);
  const [certFileId, setCertFileId] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const [deleteId, setDeleteId] = React.useState<string | null>(null);

  const startAdd = async () => {
    const id = await ensureOwnerId();
    if (!id) return;
    setForm(emptyEdu);
    setCertFileId(null);
    setErrors({});
    setEditing({ id: null });
  };

  const startEdit = (r: Row) => {
    setForm({
      qualification: String(r.qualification ?? ""),
      degree: String(r.degree ?? ""),
      institution: String(r.institution ?? ""),
      boardUniversity: String(r.board_university ?? ""),
      specialization: String(r.specialization ?? ""),
      startYear: r.start_year ? String(r.start_year) : "",
      completionYear: r.completion_year ? String(r.completion_year) : "",
      grade: String(r.grade ?? "")
    });
    setCertFileId(null);
    setErrors({});
    setEditing({ id: String(r.id) });
  };

  const validate = () => {
    const e: Record<string, string> = {};
    const year = new Date().getFullYear();
    if (!form.qualification.trim()) e.qualification = "Qualification is required.";
    if (!form.degree.trim()) e.degree = "Degree or course is required.";
    if (!form.institution.trim()) e.institution = "Institution is required.";
    for (const k of ["startYear", "completionYear"] as const) {
      if (form[k] && (!/^\d{4}$/.test(form[k]) || Number(form[k]) < 1950 || Number(form[k]) > year + 6)) e[k] = `Enter a year between 1950 and ${year + 6}.`;
    }
    if (form.startYear && form.completionYear && Number(form.completionYear) < Number(form.startYear)) e.completionYear = "Completion must be after the start year.";
    if (form.grade && form.grade.length > 20) e.grade = "Max 20 characters.";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const save = async () => {
    if (!editing || !validate()) return;
    const owner = ownerId ?? (await ensureOwnerId());
    if (!owner) return;
    setBusy(true);
    const common = {
      qualification: form.qualification.trim(),
      degree: form.degree.trim(),
      institution: form.institution.trim(),
      boardUniversity: form.boardUniversity.trim() || null,
      specialization: form.specialization.trim() || null,
      startYear: form.startYear ? Number(form.startYear) : null,
      completionYear: form.completionYear ? Number(form.completionYear) : null,
      grade: form.grade.trim() || null
    };
    try {
      if (editing.id) {
        await callAction(updateEmployeeEducationAction(editing.id, { ...common, ...(certFileId ? { certificateFileId: certFileId } : {}) }));
        toast.success("Qualification updated.");
      } else {
        await callAction(addEmployeeEducationAction({ ...common, onboardingId: owner, employeeId, certificateFileId: certFileId }));
        toast.success("Qualification added.");
      }
      setEditing(null);
      await onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save qualification.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {records.length === 0 && !editing ? (
        <p className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">No qualifications added yet. At least one qualification is required to complete onboarding.</p>
      ) : null}
      {records.map((r) => (
        <div key={String(r.id)} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border p-3 text-sm" data-education-id={String(r.id)}>
          <div className="min-w-0">
            <p className="font-medium text-foreground">{String(r.qualification)} · {String(r.degree)}</p>
            <p className="text-xs text-muted-foreground">
              {String(r.institution)}{r.board_university ? ` · ${String(r.board_university)}` : ""}
              {r.specialization ? ` · ${String(r.specialization)}` : ""}
              {r.start_year || r.completion_year ? ` · ${String(r.start_year ?? "?")}–${String(r.completion_year ?? "present")}` : ""}
              {r.grade ? ` · ${String(r.grade)}` : ""}
            </p>
            <p className="mt-1 text-xs">
              Certificate: {r.certificate_file_id ? <span className="text-foreground">uploaded</span> : <span className="text-amber-600 dark:text-amber-400">not uploaded</span>}
              {" · "}Verification: {humanizeValue(String(r.verification_status ?? "pending"))}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {r.certificate_file_id ? (
              <Button type="button" size="sm" variant="outline" onClick={() => void openPrivateHrFile(String(r.certificate_file_id), true)}>
                <Download className="h-3.5 w-3.5" /> Certificate
              </Button>
            ) : null}
            <Button type="button" size="sm" variant="outline" onClick={() => startEdit(r)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setDeleteId(String(r.id))} aria-label="Delete qualification">
              <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" /> Delete
            </Button>
          </div>
        </div>
      ))}

      {editing ? (
        <div className="space-y-4 rounded-lg border border-primary/40 bg-primary/5 p-4">
          <p className="text-sm font-semibold text-foreground">{editing.id ? "Edit Qualification" : "Add Qualification"}</p>
          <div className="grid gap-4 md:grid-cols-2">
            <FormField label="Qualification" required error={errors.qualification}>
              <SelectNative value={form.qualification} onChange={(e) => setForm({ ...form, qualification: e.target.value })}>
                {(QUALIFICATIONS.includes(form.qualification) ? QUALIFICATIONS : [form.qualification, ...QUALIFICATIONS]).map((q) => <option key={q} value={q}>{q}</option>)}
              </SelectNative>
            </FormField>
            <FormField label="Degree or Course" required error={errors.degree}><Input maxLength={150} value={form.degree} onChange={(e) => setForm({ ...form, degree: e.target.value })} /></FormField>
            <FormField label="Institution" required error={errors.institution}><Input maxLength={150} value={form.institution} onChange={(e) => setForm({ ...form, institution: e.target.value })} /></FormField>
            <FormField label="University or Board"><Input maxLength={150} value={form.boardUniversity} onChange={(e) => setForm({ ...form, boardUniversity: e.target.value })} /></FormField>
            <FormField label="Specialization"><Input maxLength={150} value={form.specialization} onChange={(e) => setForm({ ...form, specialization: e.target.value })} /></FormField>
            <FormField label="Grade or Percentage" error={errors.grade}><Input maxLength={20} value={form.grade} onChange={(e) => setForm({ ...form, grade: e.target.value })} placeholder="e.g. 8.2 CGPA or 76%" /></FormField>
            <FormField label="Start Year" error={errors.startYear}><Input inputMode="numeric" maxLength={4} value={form.startYear} onChange={(e) => setForm({ ...form, startYear: e.target.value.replace(/\D/g, "") })} /></FormField>
            <FormField label="Completion Year" error={errors.completionYear}><Input inputMode="numeric" maxLength={4} value={form.completionYear} onChange={(e) => setForm({ ...form, completionYear: e.target.value.replace(/\D/g, "") })} /></FormField>
          </div>
          {ownerId ? (
            <RecordFileField
              label="Certificate"
              category="degree_certificate"
              ownerId={ownerId}
              currentFileId={editing.id ? (records.find((r) => String(r.id) === editing.id)?.certificate_file_id as string | null) ?? null : null}
              pendingFileId={certFileId}
              onUploaded={setCertFileId}
            />
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setEditing(null)}>Cancel</Button>
            <Button type="button" size="sm" onClick={() => void save()} disabled={busy}>{busy ? "Saving..." : "Save Qualification"}</Button>
          </div>
        </div>
      ) : (
        <Button type="button" size="sm" variant="outline" onClick={() => void startAdd()}><Plus className="h-4 w-4" /> Add Qualification</Button>
      )}

      <ConfirmDialog
        open={Boolean(deleteId)}
        onClose={() => setDeleteId(null)}
        title="Delete qualification?"
        description="The education record and its certificate file in private storage are removed."
        confirmLabel="Delete Qualification"
        danger
        busy={busy}
        onConfirm={async () => {
          if (!deleteId) return;
          setBusy(true);
          try {
            await callAction(deleteEmployeeEducationAction(deleteId));
            toast.success("Qualification deleted.");
            setDeleteId(null);
            await onChanged();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Unable to delete.");
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}

const emptyExp = { organizationName: "", designation: "", startDate: "", endDate: "", responsibilities: "" };

export function ExperienceSection({
  ownerId,
  employeeId,
  records,
  experienceType,
  onExperienceTypeChange,
  experienceTypeError,
  ensureOwnerId,
  onChanged
}: {
  ownerId: string | null;
  employeeId: string | null;
  records: Row[];
  experienceType: "fresher" | "experienced" | undefined;
  onExperienceTypeChange: (v: "fresher" | "experienced") => void;
  experienceTypeError?: string;
  ensureOwnerId: () => Promise<string | null>;
  onChanged: () => Promise<void> | void;
}) {
  const [editing, setEditing] = React.useState<null | { id: string | null }>(null);
  const [form, setForm] = React.useState(emptyExp);
  const [expLetter, setExpLetter] = React.useState<string | null>(null);
  const [relLetter, setRelLetter] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const [deleteId, setDeleteId] = React.useState<string | null>(null);
  const today = new Date().toISOString().slice(0, 10);
  const months = computeExperienceMonths(records as Array<{ start_date?: string; end_date?: string }>);

  const startAdd = async () => {
    const id = await ensureOwnerId();
    if (!id) return;
    setForm(emptyExp);
    setExpLetter(null);
    setRelLetter(null);
    setErrors({});
    setEditing({ id: null });
  };

  const startEdit = (r: Row) => {
    setForm({
      organizationName: String(r.organization_name ?? ""),
      designation: String(r.designation ?? ""),
      startDate: String(r.start_date ?? ""),
      endDate: String(r.end_date ?? ""),
      responsibilities: String(r.responsibilities ?? "")
    });
    setExpLetter(null);
    setRelLetter(null);
    setErrors({});
    setEditing({ id: String(r.id) });
  };

  const validate = () => {
    const e: Record<string, string> = {};
    if (!form.organizationName.trim()) e.organizationName = "Company name is required.";
    if (!form.designation.trim()) e.designation = "Designation is required.";
    if (!form.startDate) e.startDate = "Start date is required.";
    else if (form.startDate > today) e.startDate = "Start date cannot be in the future.";
    if (form.endDate) {
      if (form.endDate > today) e.endDate = "End date cannot be in the future.";
      else if (form.startDate && form.endDate < form.startDate) e.endDate = "End date must be after the start date.";
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const save = async () => {
    if (!editing || !validate()) return;
    const owner = ownerId ?? (await ensureOwnerId());
    if (!owner) return;
    setBusy(true);
    const common = {
      organizationName: form.organizationName.trim(),
      designation: form.designation.trim(),
      startDate: form.startDate,
      endDate: form.endDate || null,
      responsibilities: form.responsibilities.trim() || null
    };
    try {
      if (editing.id) {
        await callAction(
          updateEmployeeExperienceAction(editing.id, {
            ...common,
            ...(expLetter ? { experienceLetterFileId: expLetter } : {}),
            ...(relLetter ? { relievingLetterFileId: relLetter } : {})
          })
        );
        toast.success("Previous employment updated.");
      } else {
        await callAction(
          addEmployeeExperienceAction({ ...common, onboardingId: owner, employeeId, experienceLetterFileId: expLetter, relievingLetterFileId: relLetter })
        );
        toast.success("Previous employment added.");
      }
      setEditing(null);
      await onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save previous employment.");
    } finally {
      setBusy(false);
    }
  };

  const current = editing?.id ? records.find((r) => String(r.id) === editing.id) : null;

  return (
    <div className="space-y-4">
      <FormField label="Experience Level" required error={experienceTypeError}>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Experience level">
          {(["fresher", "experienced"] as const).map((v) => (
            <label key={v} className={`inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm ${experienceType === v ? "border-primary bg-primary/10 text-foreground" : "border-border"}`}>
              <input type="radio" name="experienceType" value={v} checked={experienceType === v} onChange={() => onExperienceTypeChange(v)} className="accent-[var(--primary)]" />
              {v === "fresher" ? "Fresher" : "Experienced"}
            </label>
          ))}
        </div>
      </FormField>

      {experienceType === "fresher" ? (
        <p className="text-xs text-muted-foreground">Freshers do not need previous employment records.</p>
      ) : experienceType === "experienced" ? (
        <>
          {records.length > 0 ? (
            <p className="text-xs text-muted-foreground">Total experience (overlaps counted once): <strong className="text-foreground">{Math.floor(months / 12)} yr {months % 12} mo</strong></p>
          ) : null}
          {records.map((r) => (
            <div key={String(r.id)} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border p-3 text-sm" data-experience-id={String(r.id)}>
              <div className="min-w-0">
                <p className="font-medium text-foreground">{String(r.designation)} · {String(r.organization_name)}</p>
                <p className="text-xs text-muted-foreground">{formatDate(String(r.start_date))} – {r.end_date ? formatDate(String(r.end_date)) : "Present"}</p>
                <p className="mt-1 text-xs">
                  Experience letter: {r.experience_letter_file_id ? "uploaded" : <span className="text-amber-600 dark:text-amber-400">not uploaded</span>}
                  {" · "}Relieving letter: {r.relieving_letter_file_id ? "uploaded" : <span className="text-amber-600 dark:text-amber-400">not uploaded</span>}
                  {" · "}Verification: {humanizeValue(String(r.verification_status ?? "pending"))}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {r.experience_letter_file_id ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => void openPrivateHrFile(String(r.experience_letter_file_id), true)}><Download className="h-3.5 w-3.5" /> Experience</Button>
                ) : null}
                {r.relieving_letter_file_id ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => void openPrivateHrFile(String(r.relieving_letter_file_id), true)}><Download className="h-3.5 w-3.5" /> Relieving</Button>
                ) : null}
                <Button type="button" size="sm" variant="outline" onClick={() => startEdit(r)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setDeleteId(String(r.id))} aria-label="Delete experience"><Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" /> Delete</Button>
              </div>
            </div>
          ))}
          {editing ? (
            <div className="space-y-4 rounded-lg border border-primary/40 bg-primary/5 p-4">
              <p className="text-sm font-semibold text-foreground">{editing.id ? "Edit Previous Employment" : "Add Previous Employment"}</p>
              <div className="grid gap-4 md:grid-cols-2">
                <FormField label="Company Name" required error={errors.organizationName}><Input maxLength={150} value={form.organizationName} onChange={(e) => setForm({ ...form, organizationName: e.target.value })} /></FormField>
                <FormField label="Previous Designation" required error={errors.designation}><Input maxLength={150} value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} /></FormField>
                <FormField label="Employment Start Date" required error={errors.startDate}><Input type="date" max={today} value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></FormField>
                <FormField label="Employment End Date" hint="Leave empty if this is the current employer" error={errors.endDate}><Input type="date" max={today} value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></FormField>
              </div>
              <FormField label="Relevant Responsibilities (optional)"><Textarea rows={2} maxLength={2000} value={form.responsibilities} onChange={(e) => setForm({ ...form, responsibilities: e.target.value })} /></FormField>
              {ownerId ? (
                <div className="grid gap-4 md:grid-cols-2">
                  <RecordFileField label="Experience Letter" category="experience_letter" ownerId={ownerId} currentFileId={(current?.experience_letter_file_id as string | null) ?? null} pendingFileId={expLetter} onUploaded={setExpLetter} />
                  <RecordFileField label="Relieving Letter" category="relieving_letter" ownerId={ownerId} currentFileId={(current?.relieving_letter_file_id as string | null) ?? null} pendingFileId={relLetter} onUploaded={setRelLetter} />
                </div>
              ) : null}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setEditing(null)}>Cancel</Button>
                <Button type="button" size="sm" onClick={() => void save()} disabled={busy}>{busy ? "Saving..." : "Save Experience"}</Button>
              </div>
            </div>
          ) : (
            <Button type="button" size="sm" variant="outline" onClick={() => void startAdd()}><Plus className="h-4 w-4" /> Add Experience</Button>
          )}
        </>
      ) : null}

      <ConfirmDialog
        open={Boolean(deleteId)}
        onClose={() => setDeleteId(null)}
        title="Delete previous employment?"
        description="The record and its experience and relieving letters in private storage are removed."
        confirmLabel="Delete Experience"
        danger
        busy={busy}
        onConfirm={async () => {
          if (!deleteId) return;
          setBusy(true);
          try {
            await callAction(deleteEmployeeExperienceAction(deleteId));
            toast.success("Previous employment deleted.");
            setDeleteId(null);
            await onChanged();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Unable to delete.");
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}
