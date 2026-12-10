"use client";

import * as React from "react";
import { Check, CheckCircle2, ChevronLeft, ChevronRight, Plus, Save, Trash2, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { ALL_ROLES, humanizeValue, ROLE_LABELS, type AppRole } from "@esperance/ba/shared";
import { PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Button, Card, CardContent, CardHeader, CardTitle, Drawer, FormField, Input, SelectNative, Textarea, tabButtonClass } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { EmployeeBankAccountsPanel } from "./employee-bank-accounts-panel";
import { EmployeeDocumentsVault } from "./employee-documents-vault";
import { EmployeeEducationExperiencePanel } from "./employee-profile-panels";
import {
  activateEmployeeFromOnboardingAction,
  addEmployeeCertificationAction,
  createDepartmentAction,
  createDesignationAction,
  deleteOnboardingDraftAction,
  getOnboardingDetailsAction,
  saveOnboardingDraftAction
} from "./hrms-actions";

const STEPS = [
  "Personal Information",
  "Employment Information",
  "Education & Experience",
  "Documents & Banking",
  "Compensation & Letters",
  "Role & Authentication",
  "Review & Complete"
] as const;

type Row = Record<string, unknown>;

interface OnboardingDetailsState {
  education: Row[];
  experience: Row[];
  certifications: Row[];
  documents: Row[];
  bankAccounts: Row[];
  progress: {
    percent: number;
    overallStatus: string;
    sections: Array<{ key: string; label: string; status: string; details: string }>;
  } | null;
}

export function HrOnboardingView({
  initialRecords,
  initialDetails = null,
  departments,
  designations,
  workLocations = [],
  workSchedules = [],
  documentCategories = [],
  teams,
  managers,
  canActivate,
  canVerify = false
}: {
  initialRecords: Row[];
  initialDetails?: Record<string, unknown> | null;
  departments: Row[];
  designations: Row[];
  workLocations?: Row[];
  workSchedules?: Row[];
  documentCategories?: Row[];
  teams: Array<{ id: string; name: string }>;
  managers: Array<{ id: string; full_name: string }>;
  canActivate: boolean;
  canVerify?: boolean;
}) {
  const [records, setRecords] = React.useState<Row[]>(initialRecords);
  const [selected, setSelected] = React.useState<Row | null>(initialRecords[0] ?? null);
  const [step, setStep] = React.useState<number>(Math.min(7, Math.max(1, Number(initialRecords[0]?.current_step ?? 1))));
  const [showOptionalPersonal, setShowOptionalPersonal] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [deptDrawer, setDeptDrawer] = React.useState(false);
  const [deptForm, setDeptForm] = React.useState({ name: "", code: "", description: "" });
  const [desDrawer, setDesDrawer] = React.useState(false);
  const [desForm, setDesForm] = React.useState({ name: "", code: "", description: "" });
  const [deleteTarget, setDeleteTarget] = React.useState<Row | null>(null);
  const [activatedBanner, setActivatedBanner] = React.useState<{ email: string; tempPw: string } | null>(null);

  const [details, setDetails] = React.useState<OnboardingDetailsState>(() => ({
    education: ((initialDetails?.education as Row[]) ?? []),
    experience: ((initialDetails?.experience as Row[]) ?? []),
    certifications: ((initialDetails?.certifications as Row[]) ?? []),
    documents: ((initialDetails?.documents as Row[]) ?? []),
    bankAccounts: ((initialDetails?.bankAccounts as Row[]) ?? []),
    progress: (initialDetails?.progress as OnboardingDetailsState["progress"]) ?? null
  }));

  const draft = ((selected?.draft_payload ?? {}) as Record<string, unknown>);
  const [form, setForm] = React.useState({
    fullName: String(selected?.full_name ?? ""),
    preferredName: String(draft.preferredName ?? ""),
    personalEmail: String(selected?.personal_email ?? draft.personalEmail ?? ""),
    workEmail: String(selected?.work_email ?? draft.workEmail ?? ""),
    phone: String(selected?.phone ?? draft.phone ?? ""),
    alternatePhone: String(draft.alternatePhone ?? ""),
    dateOfBirth: String(draft.dateOfBirth ?? ""),
    currentAddress: String(draft.currentAddress ?? ""),
    permanentAddress: String(draft.permanentAddress ?? ""),
    city: String(draft.city ?? ""),
    state: String(draft.state ?? ""),
    postalCode: String(draft.postalCode ?? ""),
    country: String(draft.country ?? "India"),
    emergencyContactName: String(draft.emergencyContactName ?? ""),
    emergencyContactRelation: String(draft.emergencyContactRelation ?? ""),
    emergencyContactPhone: String(draft.emergencyContactPhone ?? ""),
    targetRole: String(selected?.target_role ?? "sdr") as AppRole,
    department: String(selected?.department ?? ""),
    designation: String(selected?.designation ?? ""),
    employmentType: String(selected?.employment_type ?? "permanent"),
    workLocationBase: String(selected?.work_location_base ?? draft.workLocationBase ?? "Hyderabad HQ"),
    workScheduleId: String(selected?.work_schedule_id ?? draft.workScheduleId ?? ""),
    joiningDate: String(selected?.joining_date ?? ""),
    noticePeriodDays: String(draft.noticePeriodDays ?? "30"),
    panNumber: String(draft.panNumber ?? ""),
    aadhaarLast4: String(draft.aadhaarLast4 ?? ""),
    uanNumber: String(draft.uanNumber ?? ""),
    epfNumber: String(draft.epfNumber ?? ""),
    esicNumber: String(draft.esicNumber ?? ""),
    status: String(selected?.status ?? "draft")
  });

  const [certForm, setCertForm] = React.useState({
    kind: "skill" as "skill" | "certification" | "language" | "training",
    name: "",
    issuer: "",
    proficiency: ""
  });
  const [activateForm, setActivateForm] = React.useState({
    workEmail: String(selected?.work_email ?? ""),
    role: (selected?.target_role as AppRole) ?? "sdr",
    teamId: "",
    reportingManagerId: "",
    joiningDate: String(selected?.joining_date ?? "")
  });

  const refreshSelectedDetails = async (onboardingId: string) => {
    try {
      const res = await callAction(getOnboardingDetailsAction(onboardingId));
      setDetails({
        education: res.education as Row[],
        experience: res.experience as Row[],
        certifications: res.certifications as Row[],
        documents: res.documents as Row[],
        bankAccounts: res.bankAccounts as unknown as Row[],
        progress: res.progress
      });
    } catch {
      // preserve current state if refresh fails transiently
    }
  };

  const loadRecord = async (r: Row | null) => {
    setSelected(r);
    setActivatedBanner(null);
    const d = ((r?.draft_payload ?? {}) as Record<string, unknown>);
    setStep(r ? Math.min(7, Math.max(1, Number(r.current_step ?? 1))) : 1);
    setForm({
      fullName: String(r?.full_name ?? ""),
      preferredName: String(d.preferredName ?? ""),
      personalEmail: String(r?.personal_email ?? d.personalEmail ?? ""),
      workEmail: String(r?.work_email ?? d.workEmail ?? ""),
      phone: String(r?.phone ?? d.phone ?? ""),
      alternatePhone: String(d.alternatePhone ?? ""),
      dateOfBirth: String(d.dateOfBirth ?? ""),
      currentAddress: String(d.currentAddress ?? ""),
      permanentAddress: String(d.permanentAddress ?? ""),
      city: String(d.city ?? ""),
      state: String(d.state ?? ""),
      postalCode: String(d.postalCode ?? ""),
      country: String(d.country ?? "India"),
      emergencyContactName: String(d.emergencyContactName ?? ""),
      emergencyContactRelation: String(d.emergencyContactRelation ?? ""),
      emergencyContactPhone: String(d.emergencyContactPhone ?? ""),
      targetRole: String(r?.target_role ?? "sdr") as AppRole,
      department: String(r?.department ?? ""),
      designation: String(r?.designation ?? ""),
      employmentType: String(r?.employment_type ?? "permanent"),
      workLocationBase: String(r?.work_location_base ?? d.workLocationBase ?? "Hyderabad HQ"),
      workScheduleId: String(r?.work_schedule_id ?? d.workScheduleId ?? ""),
      joiningDate: String(r?.joining_date ?? ""),
      noticePeriodDays: String(d.noticePeriodDays ?? "30"),
      panNumber: String(d.panNumber ?? ""),
      aadhaarLast4: String(d.aadhaarLast4 ?? ""),
      uanNumber: String(d.uanNumber ?? ""),
      epfNumber: String(d.epfNumber ?? ""),
      esicNumber: String(d.esicNumber ?? ""),
      status: String(r?.status ?? "draft")
    });
    setActivateForm({
      workEmail: String(r?.work_email ?? ""),
      role: (r?.target_role as AppRole) ?? "sdr",
      teamId: "",
      reportingManagerId: "",
      joiningDate: String(r?.joining_date ?? "")
    });
    if (r?.id) {
      await refreshSelectedDetails(String(r.id));
    } else {
      setDetails({ education: [], experience: [], certifications: [], documents: [], bankAccounts: [], progress: null });
    }
  };

  const saveDraft = async (nextStep = step, nextStatus?: string) => {
    if (!form.fullName.trim()) {
      toast.error("Legal full name is required.");
      return;
    }
    setBusy(true);
    try {
      const saved = await callAction(
        saveOnboardingDraftAction({
          id: selected ? String(selected.id) : null,
          fullName: form.fullName,
          workEmail: form.workEmail || null,
          personalEmail: form.personalEmail || null,
          phone: form.phone || null,
          targetRole: form.targetRole,
          department: form.department || null,
          designation: form.designation || null,
          employmentType: form.employmentType,
          workLocationBase: form.workLocationBase || null,
          workScheduleId: form.workScheduleId || null,
          joiningDate: form.joiningDate || null,
          status: (nextStatus ?? form.status) as never,
          currentStep: nextStep,
          draftPayload: { ...form }
        })
      );
      if (saved) {
        const rec = saved as Row;
        setRecords((prev) => {
          const exists = prev.some((p) => String(p.id) === String(rec.id));
          return exists ? prev.map((p) => (String(p.id) === String(rec.id) ? rec : p)) : [rec, ...prev];
        });
        toast.success("Onboarding draft persisted in Supabase.");
        await loadRecord(rec);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save onboarding draft.");
    } finally {
      setBusy(false);
    }
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    try {
      const res = await callAction(
        activateEmployeeFromOnboardingAction(String(selected.id), {
          workEmail: activateForm.workEmail || form.workEmail,
          role: activateForm.role,
          teamId: activateForm.teamId || null,
          reportingManagerId: activateForm.reportingManagerId || null,
          joiningDate: activateForm.joiningDate || form.joiningDate || undefined
        })
      );
      if (res) {
        toast.success("Employee Auth & EOS Profile activated.");
        setActivatedBanner({
          email: activateForm.workEmail || form.workEmail,
          tempPw: String((res as { temporaryPassword: string }).temporaryPassword)
        });
        await refreshSelectedDetails(String(selected.id));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to activate employee account.");
    } finally {
      setBusy(false);
    }
  };

  const currentOnboardingId = selected ? String(selected.id) : null;
  const linkedEmployeeId = (selected?.employee_id as string | null) ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employee Onboarding"
        description="7-step persistent Supabase + private Cloudflare R2 employee onboarding with documents, encrypted banking, live section verification, and Admin-controlled activation."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setDeptDrawer(true)}>
              <Plus className="h-4 w-4" /> Add Department
            </Button>
            <Button variant="outline" size="sm" onClick={() => setDesDrawer(true)}>
              <Plus className="h-4 w-4" /> Add Designation
            </Button>
            <Button size="sm" onClick={() => void loadRecord(null)}>
              <Plus className="h-4 w-4" /> New Onboarding Draft
            </Button>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[290px_1fr]">
        <Card>
          <CardHeader><CardTitle className="text-sm">Onboarding Queue ({records.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {records.length === 0 ? (
              <p className="text-xs text-muted-foreground">No onboarding drafts yet. Create a new draft or convert a selected candidate from Recruitment.</p>
            ) : (
              records.map((rec) => {
                const active = selected && String(selected.id) === String(rec.id);
                const canDeleteDraft = rec.status !== "completed" && !rec.employee_id;
                return (
                  <div
                    key={String(rec.id)}
                    className={`rounded-lg border p-3 transition-colors ${active ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}
                  >
                    <button type="button" onClick={() => void loadRecord(rec)} className="w-full text-left">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-foreground">{String(rec.full_name)}</span>
                        <span className="text-xs font-mono text-muted-foreground">{String(rec.completion_percent ?? 0)}%</span>
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>{String(rec.designation || rec.target_role)}</span>
                        <StatusBadge value={String(rec.status)} />
                      </div>
                    </button>
                    {canDeleteDraft ? (
                      <div className="mt-2 flex justify-end border-t border-border/60 pt-1.5">
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(rec)}
                          className="inline-flex items-center gap-1 text-[11px] text-[var(--danger)] hover:underline"
                        >
                          <Trash2 className="h-3 w-3" /> Delete Draft
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>{selected ? `Onboarding: ${String(selected.full_name)}` : "New Employee Onboarding Draft"}</CardTitle>
                {details.progress ? (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Live completion: <strong>{details.progress.percent}%</strong> · Status: <strong>{details.progress.overallStatus}</strong>
                  </p>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                {selected ? <StatusBadge value={String(selected.status)} /> : null}
                {selected?.status !== "completed" ? (
                  <Button size="sm" disabled={busy} onClick={() => void saveDraft(step)}>
                    <Save className="h-4 w-4" /> {busy ? "Saving..." : "Save Draft"}
                  </Button>
                ) : null}
              </div>
            </div>
            <div className="flex flex-wrap gap-1 border-b border-border pb-2">
              {STEPS.map((label, idx) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setStep(idx + 1)}
                  className={tabButtonClass(step === idx + 1)}
                >
                  {idx + 1}. {label}
                </button>
              ))}
            </div>
          </CardHeader>

          <CardContent className="space-y-5">
            {activatedBanner ? (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm">
                <p className="font-semibold text-foreground">Account Activated — Share Temporary Password Securely Once</p>
                <p className="mt-1 font-mono text-xs">Email: {activatedBanner.email} · Temporary Password: {activatedBanner.tempPw}</p>
              </div>
            ) : null}

            {/* Step 1: Personal Information (required first, optional expandable) */}
            {step === 1 ? (
              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <FormField label="Legal Full Name" required><Input value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} /></FormField>
                  <FormField label="Personal Email"><Input type="email" value={form.personalEmail} onChange={(e) => setForm({ ...form, personalEmail: e.target.value })} /></FormField>
                  <FormField label="Mobile Number"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+9198XXXXXXXX" /></FormField>
                  <FormField label="Date of Birth"><Input type="date" value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} /></FormField>
                  <FormField label="Emergency Contact Name"><Input value={form.emergencyContactName} onChange={(e) => setForm({ ...form, emergencyContactName: e.target.value })} /></FormField>
                  <FormField label="Emergency Contact Phone"><Input value={form.emergencyContactPhone} onChange={(e) => setForm({ ...form, emergencyContactPhone: e.target.value })} /></FormField>
                </div>
                <div className="pt-1">
                  <Button type="button" size="sm" variant="outline" onClick={() => setShowOptionalPersonal((v) => !v)}>
                    {showOptionalPersonal ? "Hide Optional Address & Alternate Details" : "Show Optional Address & Alternate Details"}
                  </Button>
                </div>
                {showOptionalPersonal ? (
                  <div className="space-y-4 rounded-lg border border-border bg-muted/30 p-4">
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      <FormField label="Preferred Name"><Input value={form.preferredName} onChange={(e) => setForm({ ...form, preferredName: e.target.value })} /></FormField>
                      <FormField label="Alternate Phone"><Input value={form.alternatePhone} onChange={(e) => setForm({ ...form, alternatePhone: e.target.value })} /></FormField>
                      <FormField label="Emergency Relationship"><Input value={form.emergencyContactRelation} onChange={(e) => setForm({ ...form, emergencyContactRelation: e.target.value })} /></FormField>
                      <FormField label="City"><Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></FormField>
                      <FormField label="State"><Input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} /></FormField>
                      <FormField label="PIN / Postal Code"><Input value={form.postalCode} onChange={(e) => setForm({ ...form, postalCode: e.target.value })} /></FormField>
                      <FormField label="Country"><Input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} /></FormField>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <FormField label="Current Address"><Textarea rows={2} value={form.currentAddress} onChange={(e) => setForm({ ...form, currentAddress: e.target.value })} /></FormField>
                      <FormField label="Permanent Address"><Textarea rows={2} value={form.permanentAddress} onChange={(e) => setForm({ ...form, permanentAddress: e.target.value })} /></FormField>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Step 2: Employment Details */}
            {step === 2 ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <FormField label="Official Work Email"><Input type="email" value={form.workEmail} onChange={(e) => setForm({ ...form, workEmail: e.target.value })} /></FormField>
                <FormField label="Target Role">
                  <SelectNative value={form.targetRole} onChange={(e) => setForm({ ...form, targetRole: e.target.value as AppRole })}>
                    {ALL_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                  </SelectNative>
                </FormField>
                <FormField label="Department">
                  <SelectNative value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })}>
                    <option value="">Select department...</option>
                    {form.department && !departments.some((d) => String(d.name) === form.department) ? (
                      <option value={form.department}>{form.department}</option>
                    ) : null}
                    {departments.map((d) => <option key={String(d.id)} value={String(d.name)}>{String(d.name)}</option>)}
                  </SelectNative>
                </FormField>
                <FormField label="Designation">
                  <SelectNative value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })}>
                    <option value="">Select designation...</option>
                    {form.designation && !designations.some((d) => String(d.name) === form.designation) ? (
                      <option value={form.designation}>{form.designation}</option>
                    ) : null}
                    {designations.map((d) => <option key={String(d.id)} value={String(d.name)}>{String(d.name)}</option>)}
                  </SelectNative>
                </FormField>
                <FormField label="Employment Type">
                  <SelectNative value={form.employmentType} onChange={(e) => setForm({ ...form, employmentType: e.target.value })}>
                    {["permanent", "probation", "contract", "internship", "consultant", "part_time", "temporary"].map((t) => (
                      <option key={t} value={t}>{humanizeValue(t)}</option>
                    ))}
                  </SelectNative>
                </FormField>
                <FormField label="Work Location">
                  <SelectNative value={form.workLocationBase} onChange={(e) => setForm({ ...form, workLocationBase: e.target.value })}>
                    <option value="">Select location...</option>
                    {form.workLocationBase && !workLocations.some((w) => String(w.name) === form.workLocationBase) ? (
                      <option value={form.workLocationBase}>{form.workLocationBase}</option>
                    ) : null}
                    {workLocations.map((w) => <option key={String(w.id)} value={String(w.name)}>{String(w.name)}</option>)}
                  </SelectNative>
                </FormField>
                <FormField label="Work Schedule">
                  <SelectNative value={form.workScheduleId} onChange={(e) => setForm({ ...form, workScheduleId: e.target.value })}>
                    <option value="">Default Organization Schedule</option>
                    {workSchedules.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.name)}</option>)}
                  </SelectNative>
                </FormField>
                <FormField label="Joining Date"><Input type="date" value={form.joiningDate} onChange={(e) => setForm({ ...form, joiningDate: e.target.value })} /></FormField>
                <FormField label="Notice Period (Days)"><Input type="number" value={form.noticePeriodDays} onChange={(e) => setForm({ ...form, noticePeriodDays: e.target.value })} /></FormField>
                <FormField label="Workflow Status">
                  <SelectNative value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                    {["draft", "information_pending", "documents_pending", "under_verification", "approval_pending", "ready_for_activation"].map((s) => (
                      <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
                    ))}
                  </SelectNative>
                </FormField>
              </div>
            ) : null}

            {/* Step 3: Education, Previous Employment & Certifications */}
            {step === 3 ? (
              !currentOnboardingId ? (
                <p className="text-sm text-muted-foreground">Save the onboarding draft first to add education, previous experience, and certificates.</p>
              ) : (
                <div className="space-y-6">
                  <EmployeeEducationExperiencePanel
                    employeeId={linkedEmployeeId}
                    onboardingId={currentOnboardingId}
                    initialEducation={details.education}
                    initialExperience={details.experience}
                    canManage
                    onChanged={() => void refreshSelectedDetails(currentOnboardingId)}
                  />
                  <div className="border-t border-border pt-4 space-y-3">
                    <p className="text-sm font-semibold text-foreground">Skills & Certifications ({details.certifications.length})</p>
                    <div className="grid gap-3 sm:grid-cols-4">
                      <SelectNative value={certForm.kind} onChange={(e) => setCertForm({ ...certForm, kind: e.target.value as never })}>
                        <option value="skill">Skill</option>
                        <option value="certification">Certification</option>
                        <option value="language">Language</option>
                        <option value="training">Training</option>
                      </SelectNative>
                      <Input placeholder="Name" value={certForm.name} onChange={(e) => setCertForm({ ...certForm, name: e.target.value })} />
                      <Input placeholder="Issuer / Board" value={certForm.issuer} onChange={(e) => setCertForm({ ...certForm, issuer: e.target.value })} />
                      <Button
                        size="sm"
                        disabled={busy || !certForm.name.trim()}
                        onClick={async () => {
                          await callAction(
                            addEmployeeCertificationAction({
                              onboardingId: currentOnboardingId,
                              employeeId: linkedEmployeeId,
                              kind: certForm.kind,
                              name: certForm.name,
                              issuer: certForm.issuer || null,
                              proficiency: certForm.proficiency || null
                            })
                          );
                          toast.success("Skill/certification saved.");
                          setCertForm({ kind: "skill", name: "", issuer: "", proficiency: "" });
                          await refreshSelectedDetails(currentOnboardingId);
                        }}
                      >
                        <Plus className="h-3.5 w-3.5" /> Add Skill
                      </Button>
                    </div>
                  </div>
                </div>
              )
            ) : null}

            {/* Step 4: Documents & Banking */}
            {step === 4 ? (
              <div className="space-y-6">
                <div className="grid gap-4 sm:grid-cols-3">
                  <FormField label="PAN Number (Encrypted on Activation)"><Input maxLength={10} value={form.panNumber} onChange={(e) => setForm({ ...form, panNumber: e.target.value.toUpperCase() })} placeholder="ABCDE1234F" /></FormField>
                  <FormField label="Masked Aadhaar Last 4 Only"><Input maxLength={4} value={form.aadhaarLast4} onChange={(e) => setForm({ ...form, aadhaarLast4: e.target.value.replace(/\D/g, "") })} placeholder="1234" /></FormField>
                  <FormField label="UAN / PF Number (if applicable)"><Input value={form.uanNumber} onChange={(e) => setForm({ ...form, uanNumber: e.target.value })} /></FormField>
                </div>
                {!currentOnboardingId ? (
                  <p className="text-sm text-muted-foreground">Save the draft first to upload Identity Proof, PAN Card, Photograph, Resume, or Bank Proof into private Cloudflare R2 and attach encrypted bank details.</p>
                ) : (
                  <div className="space-y-6">
                    <EmployeeDocumentsVault
                      employeeId={linkedEmployeeId}
                      onboardingId={currentOnboardingId}
                      docs={details.documents}
                      categories={documentCategories}
                      canUpload
                      canVerify={canVerify}
                      canDelete={canVerify}
                      onChanged={() => void refreshSelectedDetails(currentOnboardingId)}
                    />
                    <div className="border-t border-border pt-5">
                      <EmployeeBankAccountsPanel
                        employeeId={linkedEmployeeId}
                        onboardingId={currentOnboardingId}
                        initialAccounts={details.bankAccounts}
                        canManage
                        canVerify={canVerify}
                        canReadFull={canVerify}
                        defaultHolderName={form.fullName}
                        onChanged={() => void refreshSelectedDetails(currentOnboardingId)}
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {/* Step 5: Compensation, Letters & ID Card */}
            {step === 5 ? (
              <div className="space-y-4 text-sm">
                <p className="text-secondary-foreground">
                  Configure compensation structure under Payroll and generate Offer / Appointment letters or CR80 Employee ID cards as needed.
                </p>
                <div className="flex flex-wrap gap-2">
                  <a
                    href="/hr/payroll"
                    className="inline-flex h-9 items-center rounded-md border border-border bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90"
                  >
                    Salary & Compensation
                  </a>
                  <a href="/hr/letters" className="inline-flex h-9 items-center rounded-md border border-border px-3 text-xs font-medium hover:bg-muted">
                    Offer & Appointment Letters
                  </a>
                  <a href="/hr/id-cards" className="inline-flex h-9 items-center rounded-md border border-border px-3 text-xs font-medium hover:bg-muted">
                    Employee ID Card
                  </a>
                </div>
              </div>
            ) : null}

            {/* Step 6: Role & Authentication (Admin Only) */}
            {step === 6 ? (
              !selected ? (
                <p className="text-sm text-muted-foreground">Save the onboarding draft first before activating account login.</p>
              ) : selected.status === "completed" ? (
                <p className="text-sm text-emerald-600 dark:text-emerald-400">
                  Supabase Auth login and EOS employee profile are already activated.
                </p>
              ) : !canActivate ? (
                <p className="text-sm text-muted-foreground">Only authorized Administrators with `employee:activate` permission may provision employee Supabase Auth accounts.</p>
              ) : (
                <form onSubmit={handleActivate} className="grid gap-4 sm:grid-cols-2">
                  <FormField label="Work Login Email" required>
                    <Input required type="email" value={activateForm.workEmail} onChange={(e) => setActivateForm({ ...activateForm, workEmail: e.target.value })} />
                  </FormField>
                  <FormField label="Role" required>
                    <SelectNative value={activateForm.role} onChange={(e) => setActivateForm({ ...activateForm, role: e.target.value as AppRole })}>
                      {ALL_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                    </SelectNative>
                  </FormField>
                  <FormField label="Team">
                    <SelectNative value={activateForm.teamId} onChange={(e) => setActivateForm({ ...activateForm, teamId: e.target.value })}>
                      <option value="">No team</option>
                      {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </SelectNative>
                  </FormField>
                  <FormField label="Reporting Manager">
                    <SelectNative value={activateForm.reportingManagerId} onChange={(e) => setActivateForm({ ...activateForm, reportingManagerId: e.target.value })}>
                      <option value="">None</option>
                      {managers.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
                    </SelectNative>
                  </FormField>
                  <FormField label="Confirmed Joining Date">
                    <Input type="date" value={activateForm.joiningDate} onChange={(e) => setActivateForm({ ...activateForm, joiningDate: e.target.value })} />
                  </FormField>
                  <div className="sm:col-span-2">
                    <Button type="submit" disabled={busy}>
                      <UserCheck className="h-4 w-4" /> {busy ? "Provisioning Auth & Linking..." : "Provision Supabase Auth & Activate Employee"}
                    </Button>
                  </div>
                </form>
              )
            ) : null}

            {/* Step 7: Review & Complete */}
            {step === 7 ? (
              <div className="space-y-4 text-sm">
                <p className="text-secondary-foreground">Actual completion computed from saved Supabase records and R2 documents:</p>
                {details.progress ? (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {details.progress.sections.map((sec) => (
                      <div key={sec.key} className="flex items-start justify-between gap-2 rounded-lg border border-border p-3 text-xs">
                        <div>
                          <p className="font-semibold text-foreground">{sec.label}</p>
                          <p className="mt-0.5 text-muted-foreground">{sec.details}</p>
                        </div>
                        <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 font-medium text-foreground">
                          <CheckCircle2 className={`h-3.5 w-3.5 ${sec.status === "Completed" || sec.status === "Ready for Activation" ? "text-[var(--success)]" : "text-amber-500"}`} />
                          {sec.status}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">Save the draft to compute live section completion.</p>
                )}
                {selected && selected.status !== "completed" ? (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void saveDraft(7, "ready_for_activation")}>
                    <Check className="h-4 w-4" /> Mark Ready for Admin Activation
                  </Button>
                ) : null}
              </div>
            ) : null}

            {/* Wizard Footer Navigation */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
              <Button type="button" variant="outline" size="sm" disabled={step <= 1} onClick={() => setStep((s) => Math.max(1, s - 1))}>
                <ChevronLeft className="h-4 w-4" /> Previous
              </Button>
              <div className="flex gap-2">
                {selected?.status !== "completed" ? (
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void saveDraft(step)}>
                    <Save className="h-4 w-4" /> Save Draft
                  </Button>
                ) : null}
                <Button type="button" size="sm" disabled={step >= 7} onClick={() => setStep((s) => Math.min(7, s + 1))}>
                  Next <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Drawer open={deptDrawer} onClose={() => setDeptDrawer(false)} title="Create Department">
        <form onSubmit={async (e) => {
          e.preventDefault();
          const res = await callAction(createDepartmentAction(deptForm));
          if (res) { toast.success("Department created."); setDeptDrawer(false); setDeptForm({ name: "", code: "", description: "" }); }
        }} className="space-y-4">
          <FormField label="Department Name" required><Input required value={deptForm.name} onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} /></FormField>
          <FormField label="Code" required><Input required value={deptForm.code} onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value.toUpperCase() })} placeholder="ENG" /></FormField>
          <FormField label="Description"><Textarea rows={2} value={deptForm.description} onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })} /></FormField>
          <div className="flex justify-end gap-2"><Button variant="outline" type="button" onClick={() => setDeptDrawer(false)}>Cancel</Button><Button type="submit">Save Department</Button></div>
        </form>
      </Drawer>

      <Drawer open={desDrawer} onClose={() => setDesDrawer(false)} title="Create Designation">
        <form onSubmit={async (e) => {
          e.preventDefault();
          const res = await callAction(createDesignationAction(desForm));
          if (res) { toast.success("Designation created."); setDesDrawer(false); setDesForm({ name: "", code: "", description: "" }); }
        }} className="space-y-4">
          <FormField label="Designation Title" required><Input required value={desForm.name} onChange={(e) => setDesForm({ ...desForm, name: e.target.value })} /></FormField>
          <FormField label="Code" required><Input required value={desForm.code} onChange={(e) => setDesForm({ ...desForm, code: e.target.value.toUpperCase() })} placeholder="DES-ENG" /></FormField>
          <FormField label="Description"><Textarea rows={2} value={desForm.description} onChange={(e) => setDesForm({ ...desForm, description: e.target.value })} /></FormField>
          <div className="flex justify-end gap-2"><Button variant="outline" type="button" onClick={() => setDesDrawer(false)}>Cancel</Button><Button type="submit">Save Designation</Button></div>
        </form>
      </Drawer>

      <ReasonDialog
        open={Boolean(deleteTarget)}
        title={deleteTarget ? `Delete Onboarding Draft: ${String(deleteTarget.full_name)}` : ""}
        description="Permanently deletes this unactivated onboarding draft along with its draft documents, bank records, and private R2 objects."
        label="Deletion Reason"
        confirmLabel="Delete Draft Permanently"
        confirmVariant="danger"
        busy={busy}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async (reason) => {
          if (!deleteTarget) return;
          const id = String(deleteTarget.id);
          setBusy(true);
          try {
            await callAction(deleteOnboardingDraftAction(id, reason));
            toast.success("Onboarding draft and linked draft files deleted.");
            const nextList = records.filter((r) => String(r.id) !== id);
            setRecords(nextList);
            setDeleteTarget(null);
            if (selected && String(selected.id) === id) {
              await loadRecord(nextList[0] ?? null);
            }
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Unable to delete draft.");
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}
