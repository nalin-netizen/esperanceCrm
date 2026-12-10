"use client";

import * as React from "react";
import { Archive, AlertTriangle, Check, Copy, Eye, KeyRound, LogOut, Mail, Pencil, Plus, RotateCcw, ShieldAlert, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import {
  adminChangeEmailSchema,
  adminEditEmployeeSchema,
  ALL_ROLES,
  formatDate,
  formatDateTime,
  humanizeValue,
  ROLE_LABELS,
  type AppRole,
  type EmployeeAccountStatus,
  type EmploymentStatus
} from "@esperance/ba/shared";
import { StatusBadge } from "@/components/shared/kpi-card";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Button, Card, CardContent, CardHeader, CardTitle, Drawer, FormField, Input, SelectNative, Textarea } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import {
  adminChangeEmailAction,
  adminEditEmployeeAction,
  adminResetPasswordAction,
  adminRevokeSessionsAction,
  archiveEmployeeAction,
  archiveEmployeeDocumentAction,
  deleteEmployeeAction,
  inspectEmployeeDeleteEligibilityAction,
  restoreEmployeeAction,
  setAccountStatusAction,
  setEmploymentStatusAction,
  updateRoleAction,
  verifyEmployeeDocumentAction
} from "./actions";
import { openPrivateHrFile, uploadPrivateHrFile } from "./hr-file-helpers";
import {
  addEmployeeEducationAction,
  addEmployeeExperienceAction,
  deleteEmployeeEducationAction,
  deleteEmployeeExperienceAction,
  updateEmployeeEducationAction,
  updateEmployeeExperienceAction,
  upsertEmployeePersonalInfoAction
} from "./hrms-actions";

export function EmployeeDocumentsPanel({
  employeeId,
  docs,
  canVerifyDocs
}: {
  employeeId: string;
  docs: Array<Record<string, unknown>>;
  canVerifyDocs: boolean;
}) {
  const [busy, setBusy] = React.useState(false);
  const [reasonModal, setReasonModal] = React.useState<
    | null
    | { kind: "reject_doc"; documentId: string; title: string }
    | { kind: "archive_doc"; documentId: string; title: string }
  >(null);

  const executeReasonAction = async (why: string) => {
    if (!reasonModal) return;
    setBusy(true);
    try {
      if (reasonModal.kind === "reject_doc") {
        await callAction(verifyEmployeeDocumentAction(reasonModal.documentId, employeeId, { status: "rejected", reason: why }));
        toast.success(`${reasonModal.title} marked rejected.`);
      } else {
        await callAction(archiveEmployeeDocumentAction(reasonModal.documentId, employeeId, why));
        toast.success(`${reasonModal.title} archived.`);
      }
      setReasonModal(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update document.");
    } finally {
      setBusy(false);
    }
  };

  if (docs.length === 0) {
    return <p className="text-muted-foreground">No documents uploaded yet.</p>;
  }

  return (
    <>
      <div className="divide-y divide-border">
        {docs.map((d) => (
          <div key={String(d.id)} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <div>
              <p className="font-medium">{String(d.title)} ({humanizeValue(String(d.document_type))})</p>
              <p className="text-xs text-muted-foreground">
                {String(d.file_name)} · Uploaded {formatDate(String(d.created_at))}
              </p>
              {d.rejection_reason ? (
                <p className="text-xs text-[var(--danger)]">Rejected: {String(d.rejection_reason)}</p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge value={String(d.verification_status)} domain="hr_document" />
              {canVerifyDocs && d.verification_status !== "verified" ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await callAction(verifyEmployeeDocumentAction(String(d.id), employeeId, { status: "verified" }));
                      toast.success(`${String(d.title)} verified.`);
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
              {canVerifyDocs && d.verification_status !== "rejected" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setReasonModal({ kind: "reject_doc", documentId: String(d.id), title: String(d.title) })}
                >
                  <X className="h-3.5 w-3.5 text-[var(--danger)]" /> Reject
                </Button>
              ) : null}
              {canVerifyDocs ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setReasonModal({ kind: "archive_doc", documentId: String(d.id), title: String(d.title) })}
                  title="Archive Document"
                >
                  <Archive className="h-3.5 w-3.5" />
                </Button>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      <ReasonDialog
        open={Boolean(reasonModal)}
        title={
          reasonModal?.kind === "reject_doc"
            ? `Reject Document: ${reasonModal.title}`
            : reasonModal?.kind === "archive_doc"
              ? `Archive Document: ${reasonModal.title}`
              : ""
        }
        description="Your reason is saved with this change in the audit log."
        label="Reason"
        confirmLabel={reasonModal?.kind === "reject_doc" ? "Reject Document" : "Archive Document"}
        confirmVariant="danger"
        busy={busy}
        onClose={() => setReasonModal(null)}
        onConfirm={executeReasonAction}
      />
    </>
  );
}

export function EmployeePersonalInfoPanel({
  employee,
  privateInfo,
  canEdit
}: {
  employee: Record<string, unknown>;
  privateInfo: Record<string, unknown> | null;
  canEdit: boolean;
}) {
  const employeeId = String(employee.id);
  const [editing, setEditing] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [form, setForm] = React.useState({
    preferredName: String(employee.preferred_name ?? ""),
    phone: String(employee.phone ?? ""),
    personalEmail: String(privateInfo?.personal_email ?? ""),
    alternatePhone: String(privateInfo?.alternate_phone ?? ""),
    dateOfBirth: String(privateInfo?.date_of_birth ?? ""),
    currentAddress: String(privateInfo?.current_address ?? privateInfo?.personal_address ?? ""),
    permanentAddress: String(privateInfo?.permanent_address ?? ""),
    city: String(privateInfo?.city ?? ""),
    state: String(privateInfo?.state ?? ""),
    postalCode: String(privateInfo?.postal_code ?? ""),
    country: String(privateInfo?.country ?? "India"),
    emergencyContactName: String(privateInfo?.emergency_contact_name ?? ""),
    emergencyContactRelation: String(privateInfo?.emergency_contact_relation ?? ""),
    emergencyContactPhone: String(privateInfo?.emergency_contact_phone ?? ""),
    panNumber: "",
    aadhaarLast4: String(privateInfo?.aadhaar_last4 ?? "")
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await callAction(
        upsertEmployeePersonalInfoAction(employeeId, {
          preferredName: form.preferredName || null,
          phone: form.phone || null,
          personalEmail: form.personalEmail || null,
          alternatePhone: form.alternatePhone || null,
          dateOfBirth: form.dateOfBirth || null,
          currentAddress: form.currentAddress || null,
          permanentAddress: form.permanentAddress || null,
          city: form.city || null,
          state: form.state || null,
          postalCode: form.postalCode || null,
          country: form.country || "India",
          emergencyContactName: form.emergencyContactName || null,
          emergencyContactRelation: form.emergencyContactRelation || null,
          emergencyContactPhone: form.emergencyContactPhone || null,
          ...(form.panNumber.trim() ? { panNumber: form.panNumber.trim().toUpperCase() } : {}),
          aadhaarLast4: form.aadhaarLast4 || null
        })
      );
      toast.success("Personal & confidential details updated in Supabase.");
      setEditing(false);
      setForm((prev) => ({ ...prev, panNumber: "" }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save personal details.");
    } finally {
      setSaving(false);
    }
  };

  if (editing && canEdit) {
    return (
      <form onSubmit={handleSave} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <FormField label="Preferred Name">
            <Input value={form.preferredName} onChange={(e) => setForm({ ...form, preferredName: e.target.value })} />
          </FormField>
          <FormField label="Date of Birth">
            <Input type="date" value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} />
          </FormField>
          <FormField label="Personal Email">
            <Input type="email" value={form.personalEmail} onChange={(e) => setForm({ ...form, personalEmail: e.target.value })} />
          </FormField>
          <FormField label="Mobile Number">
            <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+9198XXXXXXXX" />
          </FormField>
          <FormField label="Alternate Phone">
            <Input value={form.alternatePhone} onChange={(e) => setForm({ ...form, alternatePhone: e.target.value })} />
          </FormField>
          <FormField label="PAN Number (Leave blank to keep existing)">
            <Input
              maxLength={10}
              placeholder={String(privateInfo?.pan_masked || "ABCDE1234F")}
              value={form.panNumber}
              onChange={(e) => setForm({ ...form, panNumber: e.target.value.toUpperCase() })}
            />
          </FormField>
          <FormField label="Masked Aadhaar Last 4 Only">
            <Input maxLength={4} value={form.aadhaarLast4} onChange={(e) => setForm({ ...form, aadhaarLast4: e.target.value.replace(/\D/g, "") })} />
          </FormField>
          <FormField label="City">
            <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
          </FormField>
          <FormField label="State">
            <Input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} />
          </FormField>
          <FormField label="PIN Code">
            <Input value={form.postalCode} onChange={(e) => setForm({ ...form, postalCode: e.target.value })} />
          </FormField>
          <FormField label="Country">
            <Input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} />
          </FormField>
          <FormField label="Emergency Contact Name">
            <Input value={form.emergencyContactName} onChange={(e) => setForm({ ...form, emergencyContactName: e.target.value })} />
          </FormField>
          <FormField label="Emergency Relationship">
            <Input value={form.emergencyContactRelation} onChange={(e) => setForm({ ...form, emergencyContactRelation: e.target.value })} />
          </FormField>
          <FormField label="Emergency Phone">
            <Input value={form.emergencyContactPhone} onChange={(e) => setForm({ ...form, emergencyContactPhone: e.target.value })} />
          </FormField>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Current Address">
            <Textarea rows={2} value={form.currentAddress} onChange={(e) => setForm({ ...form, currentAddress: e.target.value })} />
          </FormField>
          <FormField label="Permanent Address">
            <Textarea rows={2} value={form.permanentAddress} onChange={(e) => setForm({ ...form, permanentAddress: e.target.value })} />
          </FormField>
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
          <Button type="submit" size="sm" disabled={saving}>{saving ? "Saving..." : "Save Personal Info"}</Button>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">Restricted personal, KYC, address, and emergency contact details.</p>
        {canEdit ? (
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            <Pencil className="h-3.5 w-3.5" /> Edit Personal Info
          </Button>
        ) : null}
      </div>
      <dl className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
        <div><dt className="text-muted-foreground">Preferred Name</dt><dd className="font-medium text-foreground">{String(employee.preferred_name || "—")}</dd></div>
        <div><dt className="text-muted-foreground">Date of Birth</dt><dd className="font-medium text-foreground">{privateInfo?.date_of_birth ? formatDate(String(privateInfo.date_of_birth)) : "—"}</dd></div>
        <div><dt className="text-muted-foreground">Personal Email</dt><dd className="font-medium text-foreground">{String(privateInfo?.personal_email || "—")}</dd></div>
        <div><dt className="text-muted-foreground">Mobile / Alternate</dt><dd className="font-medium text-foreground">{String(employee.phone || "—")}{privateInfo?.alternate_phone ? ` · ${String(privateInfo.alternate_phone)}` : ""}</dd></div>
        <div><dt className="text-muted-foreground">PAN (Masked)</dt><dd className="font-mono font-medium text-foreground">{String(privateInfo?.pan_masked || "Not recorded")}</dd></div>
        <div><dt className="text-muted-foreground">Aadhaar (Last 4)</dt><dd className="font-mono font-medium text-foreground">{privateInfo?.aadhaar_last4 ? `•••• •••• ${String(privateInfo.aadhaar_last4)}` : "Not recorded"}</dd></div>
        <div><dt className="text-muted-foreground">City / State / PIN</dt><dd className="font-medium text-foreground">{[privateInfo?.city, privateInfo?.state, privateInfo?.postal_code, privateInfo?.country].filter(Boolean).join(", ") || "—"}</dd></div>
        <div className="sm:col-span-2"><dt className="text-muted-foreground">Current Address</dt><dd className="font-medium text-foreground">{String(privateInfo?.current_address || privateInfo?.personal_address || "—")}</dd></div>
        <div className="sm:col-span-2"><dt className="text-muted-foreground">Permanent Address</dt><dd className="font-medium text-foreground">{String(privateInfo?.permanent_address || "—")}</dd></div>
        <div>
          <dt className="text-muted-foreground">Emergency Contact</dt>
          <dd className="font-medium text-foreground">
            {privateInfo?.emergency_contact_name
              ? `${String(privateInfo.emergency_contact_name)} (${String(privateInfo.emergency_contact_relation || "Emergency")}) · ${String(privateInfo.emergency_contact_phone || "No phone")}`
              : "Not recorded"}
          </dd>
        </div>
      </dl>
    </div>
  );
}

export function EmployeeEducationExperiencePanel({
  employeeId,
  onboardingId,
  initialEducation,
  initialExperience,
  canManage,
  onChanged
}: {
  employeeId?: string | null;
  onboardingId?: string | null;
  initialEducation: Array<Record<string, unknown>>;
  initialExperience: Array<Record<string, unknown>>;
  canManage: boolean;
  onChanged?: () => void;
}) {
  const [education, setEducation] = React.useState(initialEducation);
  const [experience, setExperience] = React.useState(initialExperience);
  const [busy, setBusy] = React.useState(false);

  const [eduOpen, setEduOpen] = React.useState(false);
  const [eduEditId, setEduEditId] = React.useState<string | null>(null);
  const [eduFile, setEduFile] = React.useState<File | null>(null);
  const [eduForm, setEduForm] = React.useState({
    qualification: "Bachelor's",
    degree: "",
    specialization: "",
    institution: "",
    startYear: "",
    completionYear: "",
    grade: ""
  });

  const [expOpen, setExpOpen] = React.useState(false);
  const [expEditId, setExpEditId] = React.useState<string | null>(null);
  const [expFile, setExpFile] = React.useState<File | null>(null);
  const [expForm, setExpForm] = React.useState({
    organizationName: "",
    designation: "",
    startDate: "",
    endDate: "",
    responsibilities: ""
  });

  React.useEffect(() => { setEducation(initialEducation); }, [initialEducation]);
  React.useEffect(() => { setExperience(initialExperience); }, [initialExperience]);

  const ownerTargetId = employeeId ?? onboardingId ?? null;

  const saveEducation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerTargetId || busy) return;
    setBusy(true);
    try {
      let certFileId: string | null | undefined = undefined;
      if (eduFile) {
        const uploaded = await uploadPrivateHrFile(eduFile, "employee_document", ownerTargetId, "degree_certificate");
        if (!uploaded) { setBusy(false); return; }
        certFileId = uploaded.fileId;
      }
      if (eduEditId) {
        const upd = await callAction(updateEmployeeEducationAction(eduEditId, {
          qualification: eduForm.qualification,
          degree: eduForm.degree,
          specialization: eduForm.specialization || null,
          institution: eduForm.institution,
          startYear: eduForm.startYear ? Number(eduForm.startYear) : null,
          completionYear: eduForm.completionYear ? Number(eduForm.completionYear) : null,
          grade: eduForm.grade || null,
          ...(certFileId ? { certificateFileId: certFileId } : {})
        }));
        setEducation((prev) => prev.map((row) => String(row.id) === eduEditId ? (upd as Record<string, unknown>) : row));
        toast.success("Education record updated.");
      } else {
        const ins = await callAction(addEmployeeEducationAction({
          employeeId: employeeId ?? null,
          onboardingId: onboardingId ?? null,
          qualification: eduForm.qualification,
          degree: eduForm.degree,
          specialization: eduForm.specialization || null,
          institution: eduForm.institution,
          startYear: eduForm.startYear ? Number(eduForm.startYear) : null,
          completionYear: eduForm.completionYear ? Number(eduForm.completionYear) : null,
          grade: eduForm.grade || null,
          certificateFileId: certFileId ?? null
        }));
        setEducation((prev) => [ins as Record<string, unknown>, ...prev]);
        toast.success("Education record saved.");
      }
      setEduOpen(false);
      setEduEditId(null);
      setEduFile(null);
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save education record.");
    } finally {
      setBusy(false);
    }
  };

  const saveExperience = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerTargetId || busy) return;
    setBusy(true);
    try {
      let letterFileId: string | null | undefined = undefined;
      if (expFile) {
        const uploaded = await uploadPrivateHrFile(expFile, "employee_document", ownerTargetId, "experience_letter");
        if (!uploaded) { setBusy(false); return; }
        letterFileId = uploaded.fileId;
      }
      if (expEditId) {
        const upd = await callAction(updateEmployeeExperienceAction(expEditId, {
          organizationName: expForm.organizationName,
          designation: expForm.designation,
          startDate: expForm.startDate,
          endDate: expForm.endDate || null,
          responsibilities: expForm.responsibilities || null
        }));
        setExperience((prev) => prev.map((row) => String(row.id) === expEditId ? (upd as Record<string, unknown>) : row));
        toast.success("Previous employment updated.");
      } else {
        const ins = await callAction(addEmployeeExperienceAction({
          employeeId: employeeId ?? null,
          onboardingId: onboardingId ?? null,
          organizationName: expForm.organizationName,
          designation: expForm.designation,
          startDate: expForm.startDate,
          endDate: expForm.endDate || null,
          responsibilities: expForm.responsibilities || null,
          experienceLetterFileId: letterFileId ?? null
        }));
        setExperience((prev) => [ins as Record<string, unknown>, ...prev]);
        toast.success("Previous employment added.");
      }
      setExpOpen(false);
      setExpEditId(null);
      setExpFile(null);
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save previous employment.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground">Education ({education.length})</h3>
          {canManage && ownerTargetId ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setEduEditId(null);
                setEduForm({ qualification: "Bachelor's", degree: "", specialization: "", institution: "", startYear: "", completionYear: "", grade: "" });
                setEduFile(null);
                setEduOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Add Education
            </Button>
          ) : null}
        </div>
        {education.length === 0 ? (
          <p className="text-xs text-muted-foreground">No education records yet.</p>
        ) : (
          <ul className="space-y-2 text-xs">
            {education.map((ed) => (
              <li key={String(ed.id)} className="rounded-lg border border-border p-3 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-foreground">{String(ed.degree)} ({String(ed.qualification)})</p>
                    <p className="text-muted-foreground">
                      {String(ed.institution)}{ed.specialization ? ` · ${String(ed.specialization)}` : ""}
                      {ed.completion_year ? ` · ${String(ed.completion_year)}` : ""}
                    </p>
                  </div>
                  <StatusBadge value={String(ed.verification_status ?? "pending")} domain="hr_document" />
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {ed.certificate_file_id ? (
                    <Button size="sm" variant="ghost" onClick={() => void openPrivateHrFile(String(ed.certificate_file_id), true)}>
                      <Eye className="h-3.5 w-3.5" /> View Certificate
                    </Button>
                  ) : null}
                  {canManage ? (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setEduEditId(String(ed.id));
                          setEduForm({
                            qualification: String(ed.qualification || "Bachelor's"),
                            degree: String(ed.degree || ""),
                            specialization: String(ed.specialization || ""),
                            institution: String(ed.institution || ""),
                            startYear: ed.start_year ? String(ed.start_year) : "",
                            completionYear: ed.completion_year ? String(ed.completion_year) : "",
                            grade: String(ed.grade || "")
                          });
                          setEduFile(null);
                          setEduOpen(true);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await callAction(deleteEmployeeEducationAction(String(ed.id)));
                            setEducation((prev) => prev.filter((x) => String(x.id) !== String(ed.id)));
                            toast.success("Education record deleted.");
                            onChanged?.();
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                      </Button>
                    </>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground">Previous Employment ({experience.length})</h3>
          {canManage && ownerTargetId ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setExpEditId(null);
                setExpForm({ organizationName: "", designation: "", startDate: "", endDate: "", responsibilities: "" });
                setExpFile(null);
                setExpOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Add Experience
            </Button>
          ) : null}
        </div>
        {experience.length === 0 ? (
          <p className="text-xs text-muted-foreground">No previous employment records yet.</p>
        ) : (
          <ul className="space-y-2 text-xs">
            {experience.map((ex) => (
              <li key={String(ex.id)} className="rounded-lg border border-border p-3 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-foreground">{String(ex.designation)} at {String(ex.organization_name)}</p>
                    <p className="text-muted-foreground">
                      {formatDate(String(ex.start_date))} to {ex.end_date ? formatDate(String(ex.end_date)) : "Present"}
                    </p>
                  </div>
                  <StatusBadge value={String(ex.verification_status ?? "pending")} domain="hr_document" />
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {ex.experience_letter_file_id ? (
                    <Button size="sm" variant="ghost" onClick={() => void openPrivateHrFile(String(ex.experience_letter_file_id), true)}>
                      <Eye className="h-3.5 w-3.5" /> View Letter
                    </Button>
                  ) : null}
                  {canManage ? (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setExpEditId(String(ex.id));
                          setExpForm({
                            organizationName: String(ex.organization_name || ""),
                            designation: String(ex.designation || ""),
                            startDate: String(ex.start_date || ""),
                            endDate: String(ex.end_date || ""),
                            responsibilities: String(ex.responsibilities || "")
                          });
                          setExpFile(null);
                          setExpOpen(true);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await callAction(deleteEmployeeExperienceAction(String(ex.id)));
                            setExperience((prev) => prev.filter((x) => String(x.id) !== String(ex.id)));
                            toast.success("Experience record deleted.");
                            onChanged?.();
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                      </Button>
                    </>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Drawer open={eduOpen} onClose={() => setEduOpen(false)} title={eduEditId ? "Edit Education Record" : "Add Education Record"}>
        <form onSubmit={saveEducation} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Qualification" required><Input required value={eduForm.qualification} onChange={(e) => setEduForm({ ...eduForm, qualification: e.target.value })} /></FormField>
            <FormField label="Degree / Course" required><Input required value={eduForm.degree} onChange={(e) => setEduForm({ ...eduForm, degree: e.target.value })} /></FormField>
            <FormField label="Institution" required><Input required value={eduForm.institution} onChange={(e) => setEduForm({ ...eduForm, institution: e.target.value })} /></FormField>
            <FormField label="Specialization"><Input value={eduForm.specialization} onChange={(e) => setEduForm({ ...eduForm, specialization: e.target.value })} /></FormField>
            <FormField label="Start Year"><Input type="number" value={eduForm.startYear} onChange={(e) => setEduForm({ ...eduForm, startYear: e.target.value })} /></FormField>
            <FormField label="Completion Year"><Input type="number" value={eduForm.completionYear} onChange={(e) => setEduForm({ ...eduForm, completionYear: e.target.value })} /></FormField>
          </div>
          <FormField label="Supporting Certificate (PDF/Image to R2)">
            <Input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(e) => setEduFile(e.target.files?.[0] ?? null)} />
          </FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setEduOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? "Saving..." : "Save Education"}</Button>
          </div>
        </form>
      </Drawer>

      <Drawer open={expOpen} onClose={() => setExpOpen(false)} title={expEditId ? "Edit Previous Employment" : "Add Previous Employment"}>
        <form onSubmit={saveExperience} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Previous Company" required><Input required value={expForm.organizationName} onChange={(e) => setExpForm({ ...expForm, organizationName: e.target.value })} /></FormField>
            <FormField label="Designation" required><Input required value={expForm.designation} onChange={(e) => setExpForm({ ...expForm, designation: e.target.value })} /></FormField>
            <FormField label="Start Date" required><Input type="date" required value={expForm.startDate} onChange={(e) => setExpForm({ ...expForm, startDate: e.target.value })} /></FormField>
            <FormField label="End Date"><Input type="date" value={expForm.endDate} onChange={(e) => setExpForm({ ...expForm, endDate: e.target.value })} /></FormField>
          </div>
          <FormField label="Responsibilities / Relevant Experience">
            <Textarea rows={2} value={expForm.responsibilities} onChange={(e) => setExpForm({ ...expForm, responsibilities: e.target.value })} />
          </FormField>
          {!expEditId ? (
            <FormField label="Experience / Relieving Letter (PDF/Image to R2)">
              <Input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(e) => setExpFile(e.target.files?.[0] ?? null)} />
            </FormField>
          ) : null}
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setExpOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? "Saving..." : "Save Experience"}</Button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}

export function EmployeeEditPanel({
  employee,
  teams,
  managers,
  departments,
  designations,
  workLocations = [],
  workSchedules = [],
  accountActivity
}: {
  employee: Record<string, unknown>;
  teams: Array<{ id: string; name: string }>;
  managers: Array<{ id: string; full_name: string }>;
  departments: Array<{ id: string; name: string }>;
  designations: Array<{ id: string; name: string }>;
  workLocations?: Array<{ id: string; name: string }>;
  workSchedules?: Array<{ id: string; name: string }>;
  accountActivity: Array<{ id: string; action: string; entity_type: string; reason: string | null; created_at: string }>;
}) {
  const [editForm, setEditForm] = React.useState({
    fullName: String(employee.full_name || ""),
    preferredName: String(employee.preferred_name || ""),
    phone: String(employee.phone || ""),
    designation: String(employee.designation || ""),
    department: String(employee.department || ""),
    joiningDate: String(employee.joining_date || ""),
    employmentType: String(employee.employment_type || "permanent"),
    workLocationBase: String(employee.work_location_base || ""),
    workScheduleId: String(employee.work_schedule_id || ""),
    probationEndDate: String(employee.probation_end_date || ""),
    noticePeriodDays: String(employee.notice_period_days ?? 30),
    reason: ""
  });
  const [emailForm, setEmailForm] = React.useState({
    email: String(employee.email || ""),
    reason: ""
  });
  const [role, setRole] = React.useState<AppRole>(employee.role as AppRole);
  const [teamId, setTeamId] = React.useState<string>(String(employee.team_id || ""));
  const [managerId, setManagerId] = React.useState<string>(String(employee.reporting_manager_id || ""));
  const [reason, setReason] = React.useState("");
  const [tempPwBanner, setTempPwBanner] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [reasonModal, setReasonModal] = React.useState<
    | null
    | { kind: "status"; nextStatus: EmploymentStatus }
    | { kind: "account_status"; nextStatus: EmployeeAccountStatus; label: string }
    | { kind: "archive" }
    | { kind: "restore" }
    | { kind: "reset_pw" }
    | { kind: "revoke_sessions" }
  >(null);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [deleteCheck, setDeleteCheck] = React.useState<{
    loading: boolean;
    eligible: boolean;
    reason: string | null;
    dependencies: Array<{ key: string; label: string; count: number }>;
  } | null>(null);
  const [deleteConfirmCode, setDeleteConfirmCode] = React.useState("");
  const [deleteReason, setDeleteReason] = React.useState("");

  const handleEditDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const parsed = adminEditEmployeeSchema.safeParse({
      fullName: editForm.fullName,
      preferredName: editForm.preferredName || null,
      phone: editForm.phone || null,
      designation: editForm.designation || null,
      department: editForm.department || null,
      joiningDate: editForm.joiningDate || null,
      employmentType: editForm.employmentType as never,
      workLocationBase: editForm.workLocationBase || null,
      workScheduleId: editForm.workScheduleId || null,
      probationEndDate: editForm.probationEndDate || null,
      noticePeriodDays: editForm.noticePeriodDays ? Number(editForm.noticePeriodDays) : undefined,
      reason: editForm.reason
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Invalid employee profile details.");
      return;
    }
    setBusy(true);
    try {
      await callAction(adminEditEmployeeAction(String(employee.id), parsed.data));
      toast.success("Employee details updated.");
      setEditForm((f) => ({ ...f, reason: "" }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save your changes. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await callAction(
        updateRoleAction(String(employee.id), {
          role,
          teamId: teamId || null,
          reportingManagerId: managerId || null,
          reason: reason || "Admin access update"
        })
      );
      toast.success("Role and team updated.");
      setReason("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save your changes. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const executeReasonAction = async (why: string) => {
    if (!reasonModal) return;
    setBusy(true);
    try {
      if (reasonModal.kind === "status") {
        await callAction(setEmploymentStatusAction(String(employee.id), reasonModal.nextStatus, why));
        toast.success(reasonModal.nextStatus === "active" ? "Employment reactivated." : "Employment status updated.");
      } else if (reasonModal.kind === "account_status") {
        await callAction(setAccountStatusAction(String(employee.id), reasonModal.nextStatus, why));
        toast.success(`Login access updated: ${reasonModal.label}`);
      } else if (reasonModal.kind === "archive") {
        await callAction(archiveEmployeeAction(String(employee.id), why));
        toast.success("Employee archived and login disabled.");
      } else if (reasonModal.kind === "restore") {
        await callAction(restoreEmployeeAction(String(employee.id), why));
        toast.success("Employee restored. Login stays disabled until explicitly activated.");
      } else if (reasonModal.kind === "reset_pw") {
        const res = await callAction(adminResetPasswordAction(String(employee.id), why));
        setTempPwBanner(res.temporaryPassword);
        toast.success("Temporary password generated. Employee must change it on next login.");
      } else if (reasonModal.kind === "revoke_sessions") {
        await callAction(adminRevokeSessionsAction(String(employee.id), why));
        toast.success("The employee has been signed out on all devices.");
      }
      setReasonModal(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save your changes. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleChangeEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const parsed = adminChangeEmailSchema.safeParse(emailForm);
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Invalid email update fields.");
      return;
    }
    setBusy(true);
    try {
      await callAction(adminChangeEmailAction(String(employee.id), parsed.data));
      toast.success("Official work email synchronized across Supabase Auth and Employee Profile.");
      setEmailForm((f) => ({ ...f, reason: "" }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to change employee email.");
    } finally {
      setBusy(false);
    }
  };

  const openDeleteDrawer = async () => {
    setDeleteOpen(true);
    setDeleteConfirmCode("");
    setDeleteReason("");
    setDeleteCheck({ loading: true, eligible: false, reason: null, dependencies: [] });
    try {
      const res = await callAction(inspectEmployeeDeleteEligibilityAction(String(employee.id)));
      setDeleteCheck({ loading: false, ...res });
    } catch (err) {
      setDeleteCheck({
        loading: false,
        eligible: false,
        reason: err instanceof Error ? err.message : "Unable to inspect dependencies.",
        dependencies: []
      });
    }
  };

  const handleDeleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteCheck?.eligible || busy) return;
    setBusy(true);
    try {
      await callAction(
        deleteEmployeeAction(String(employee.id), {
          confirmEmployeeCode: deleteConfirmCode,
          reason: deleteReason
        })
      );
      toast.success("Employee permanently deleted.");
      window.location.assign("/employees");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to permanently delete employee.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {tempPwBanner ? (
        <div className="rounded-[8px] border border-[var(--success-border)] bg-[var(--success-bg)] p-4 text-foreground">
          <div className="flex items-center justify-between gap-2">
            <p className="font-semibold text-[var(--success)]">Temporary Password Issued (Shown Once)</p>
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(tempPwBanner);
                  toast.success("Copied temporary password.");
                } catch {
                  toast.error("Unable to copy to clipboard.");
                }
              }}
            >
              <Copy className="h-3.5 w-3.5" /> Copy
            </Button>
          </div>
          <p className="mt-1.5 font-mono text-sm font-semibold text-foreground">{tempPwBanner}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Employee will be required to change this password on their next login.
          </p>
        </div>
      ) : null}

      <Card>
        <CardHeader><CardTitle>Edit Employee Details</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={handleEditDetails} className="grid gap-3 sm:grid-cols-3">
            <FormField label="Full Name" required>
              <Input required value={editForm.fullName} onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })} />
            </FormField>
            <FormField label="Phone Number">
              <Input type="tel" placeholder="Enter phone number" value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} />
            </FormField>
            <FormField label="Department">
              <SelectNative value={editForm.department} onChange={(e) => setEditForm({ ...editForm, department: e.target.value })}>
                <option value="">Select department...</option>
                {editForm.department && !departments.some((d) => d.name === editForm.department) ? (
                  <option value={editForm.department}>{editForm.department}</option>
                ) : null}
                {departments.map((d) => (
                  <option key={d.id} value={d.name}>{d.name}</option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Designation">
              <SelectNative value={editForm.designation} onChange={(e) => setEditForm({ ...editForm, designation: e.target.value })}>
                <option value="">Select designation...</option>
                {editForm.designation && !designations.some((d) => d.name === editForm.designation) ? (
                  <option value={editForm.designation}>{editForm.designation}</option>
                ) : null}
                {designations.map((d) => (
                  <option key={d.id} value={d.name}>{d.name}</option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Joining Date">
              <Input type="date" value={editForm.joiningDate} onChange={(e) => setEditForm({ ...editForm, joiningDate: e.target.value })} />
            </FormField>
            <FormField label="Employment Type">
              <SelectNative value={editForm.employmentType} onChange={(e) => setEditForm({ ...editForm, employmentType: e.target.value })}>
                {["permanent", "probation", "contract", "internship", "consultant", "part_time", "temporary"].map((t) => (
                  <option key={t} value={t}>{humanizeValue(t)}</option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Work Location">
              <SelectNative value={editForm.workLocationBase} onChange={(e) => setEditForm({ ...editForm, workLocationBase: e.target.value })}>
                <option value="">Select work location...</option>
                {editForm.workLocationBase && !workLocations.some((w) => w.name === editForm.workLocationBase) ? (
                  <option value={editForm.workLocationBase}>{editForm.workLocationBase}</option>
                ) : null}
                {workLocations.map((w) => <option key={w.id} value={w.name}>{w.name}</option>)}
              </SelectNative>
            </FormField>
            <FormField label="Work Schedule">
              <SelectNative value={editForm.workScheduleId} onChange={(e) => setEditForm({ ...editForm, workScheduleId: e.target.value })}>
                <option value="">Default Organization Schedule</option>
                {workSchedules.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </SelectNative>
            </FormField>
            <FormField label="Notice Period (Days)">
              <Input type="number" min={0} max={365} value={editForm.noticePeriodDays} onChange={(e) => setEditForm({ ...editForm, noticePeriodDays: e.target.value })} />
            </FormField>
            <FormField label="Reason for Change" required className="sm:col-span-2">
              <Input required placeholder="Why are you making this change?" value={editForm.reason} onChange={(e) => setEditForm({ ...editForm, reason: e.target.value })} />
            </FormField>
            <div className="sm:col-span-3 flex justify-end">
              <Button type="submit" size="sm" disabled={busy}>Save Changes</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Role, Team & Reporting Manager</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={handleSaveAccess} className="grid gap-3 sm:grid-cols-2">
            <FormField label="Role" required>
              <SelectNative value={role} onChange={(e) => setRole(e.target.value as AppRole)}>
                {ALL_ROLES.map((r) => (
                  <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Team">
              <SelectNative value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                <option value="">No team</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Reporting Manager">
              <SelectNative value={managerId} onChange={(e) => setManagerId(e.target.value)}>
                <option value="">None</option>
                {managers.filter((m) => m.id !== String(employee.id)).map((m) => (
                  <option key={m.id} value={m.id}>{m.full_name}</option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Reason for Change" required>
              <Input required placeholder="Why are you making this change?" value={reason} onChange={(e) => setReason(e.target.value)} />
            </FormField>
            <div className="sm:col-span-2 flex justify-end">
              <Button type="submit" size="sm" disabled={busy}>Save Role and Team</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Mail className="h-4 w-4" /> Official Work Email (Synced with Supabase Auth)</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={handleChangeEmail} className="grid gap-3 sm:grid-cols-3">
            <FormField label="Official Email" required>
              <Input type="email" required value={emailForm.email} onChange={(e) => setEmailForm({ ...emailForm, email: e.target.value })} />
            </FormField>
            <FormField label="Reason for Email Change" required className="sm:col-span-2">
              <Input required placeholder="e.g. Name update or official domain transition" value={emailForm.reason} onChange={(e) => setEmailForm({ ...emailForm, reason: e.target.value })} />
            </FormField>
            <div className="sm:col-span-3 flex justify-end">
              <Button type="submit" size="sm" variant="outline" disabled={busy}>Sync Email Across Auth & Profile</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Account Access, Password & Lifecycle Governance</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-secondary-foreground">
              <ShieldAlert className="h-4 w-4 text-[var(--warning)]" />
              <span>Employment:</span>
              <StatusBadge value={String(employee.employment_status)} domain="employee" />
              <span className="ml-2">Access:</span>
              <StatusBadge value={String(employee.account_status || "active")} domain="account_status" />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setReasonModal({ kind: "revoke_sessions" })}>
                <LogOut className="h-3.5 w-3.5" /> Sign Out Everywhere
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setReasonModal({ kind: "reset_pw" })}>
                <KeyRound className="h-3.5 w-3.5" /> Reset Password
              </Button>
              {employee.account_status === "active" || employee.account_status === "password_setup_required" ? (
                <>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setReasonModal({ kind: "account_status", nextStatus: "suspended", label: "Suspend Login Access" })}>
                    Suspend Access
                  </Button>
                  <Button size="sm" variant="danger" disabled={busy} onClick={() => setReasonModal({ kind: "status", nextStatus: "inactive" })}>
                    Deactivate Account
                  </Button>
                </>
              ) : !employee.archived_at ? (
                <Button size="sm" disabled={busy} onClick={() => setReasonModal({ kind: "account_status", nextStatus: "active", label: "Enable Login Access" })}>
                  Activate Login Access
                </Button>
              ) : null}
              {employee.archived_at ? (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setReasonModal({ kind: "restore" })}>
                  <RotateCcw className="h-3.5 w-3.5" /> Restore Employee
                </Button>
              ) : (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setReasonModal({ kind: "archive" })}>
                  <Archive className="h-3.5 w-3.5" /> Archive Employee
                </Button>
              )}
              <Button size="sm" variant="danger" disabled={busy} onClick={() => void openDeleteDrawer()}>
                <Trash2 className="h-3.5 w-3.5" /> Delete Eligibility
              </Button>
            </div>
          </div>
          {employee.archived_at ? (
            <p className="rounded border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
              Archived on {formatDateTime(String(employee.archived_at))}{employee.archive_reason ? ` · Reason: ${String(employee.archive_reason)}` : ""}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Account Activity ({accountActivity.length})</CardTitle></CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {accountActivity.length === 0 ? (
            <p className="p-4 text-muted-foreground">No account changes recorded yet.</p>
          ) : (
            accountActivity.map((ev) => (
              <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <div>
                  <span className="font-medium">{humanizeValue(ev.action.replace(/\./g, " "))}</span>
                  {ev.reason ? <span className="ml-2 text-secondary-foreground">· {ev.reason}</span> : null}
                </div>
                <span className="tabular-nums text-muted-foreground">
                  {formatDateTime(ev.created_at)}
                </span>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <ReasonDialog
        open={Boolean(reasonModal)}
        title={
          reasonModal?.kind === "reset_pw"
            ? "Reset Employee Password"
            : reasonModal?.kind === "revoke_sessions"
              ? "Sign Out Everywhere"
              : reasonModal?.kind === "account_status"
                ? reasonModal.label
                : reasonModal?.kind === "archive"
                  ? "Archive Employee Record"
                  : reasonModal?.kind === "restore"
                    ? "Restore Archived Employee"
                    : reasonModal?.kind === "status"
                      ? reasonModal.nextStatus === "active"
                        ? "Activate Account"
                        : "Deactivate Account"
                      : ""
        }
        description="Your reason is saved with this change in the audit log."
        label="Reason"
        confirmLabel={
          reasonModal?.kind === "reset_pw"
            ? "Generate Temporary Password"
            : reasonModal?.kind === "revoke_sessions"
              ? "Sign Out Everywhere"
              : reasonModal?.kind === "account_status"
                ? reasonModal.label
                : reasonModal?.kind === "archive"
                  ? "Archive Employee"
                  : reasonModal?.kind === "restore"
                    ? "Restore Employee"
                    : reasonModal?.kind === "status" && reasonModal.nextStatus === "active"
                      ? "Activate Account"
                      : "Deactivate Account"
        }
        confirmVariant={
          reasonModal?.kind === "archive" ||
          (reasonModal?.kind === "account_status" && reasonModal.nextStatus !== "active") ||
          (reasonModal?.kind === "status" && reasonModal.nextStatus !== "active")
            ? "danger"
            : "primary"
        }
        busy={busy}
        onClose={() => setReasonModal(null)}
        onConfirm={executeReasonAction}
      />

      <Drawer
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={`Permanent Delete Check: ${String(employee.full_name)}`}
        description="Permanent deletion is permitted only when an employee has zero historical business, payroll, attendance, document, or audit dependencies."
      >
        {deleteCheck?.loading ? (
          <p className="text-sm text-muted-foreground">Inspecting database dependencies...</p>
        ) : deleteCheck && !deleteCheck.eligible ? (
          <div className="space-y-4 text-sm">
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 space-y-2">
              <div className="flex items-center gap-2 font-semibold text-foreground">
                <AlertTriangle className="h-4 w-4 text-amber-500" />
                <span>Permanent Deletion Blocked</span>
              </div>
              <p className="text-xs text-secondary-foreground">{deleteCheck.reason}</p>
            </div>
            {deleteCheck.dependencies.length > 0 ? (
              <ul className="divide-y divide-border rounded-md border border-border text-xs">
                {deleteCheck.dependencies.map((d) => (
                  <li key={d.key} className="flex items-center justify-between px-3 py-2">
                    <span>{d.label}</span>
                    <span className="font-mono font-semibold">{d.count}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDeleteOpen(false)}>Close</Button>
              {!employee.archived_at ? (
                <Button
                  variant="danger"
                  onClick={() => {
                    setDeleteOpen(false);
                    setReasonModal({ kind: "archive" });
                  }}
                >
                  <Archive className="h-3.5 w-3.5" /> Archive Instead
                </Button>
              ) : null}
            </div>
          </div>
        ) : (
          <form onSubmit={handleDeleteSubmit} className="space-y-4 text-sm">
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-foreground">
              This unused employee record has zero historical dependencies and can be permanently deleted.
            </div>
            <FormField label={`Type "${String(employee.employee_code)}" to confirm`} required>
              <Input required placeholder={String(employee.employee_code)} value={deleteConfirmCode} onChange={(e) => setDeleteConfirmCode(e.target.value)} />
            </FormField>
            <FormField label="Audit Reason" required>
              <Input required placeholder="Why are you permanently deleting this record?" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} />
            </FormField>
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <Button type="button" variant="outline" onClick={() => setDeleteOpen(false)}>Cancel</Button>
              <Button type="submit" variant="danger" disabled={busy}>
                <Trash2 className="h-3.5 w-3.5" /> {busy ? "Deleting..." : "Permanently Delete"}
              </Button>
            </div>
          </form>
        )}
      </Drawer>
    </div>
  );
}
