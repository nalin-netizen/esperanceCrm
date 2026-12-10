"use client";

import * as React from "react";
import { Check, CheckCircle2, Plus, Save, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { ALL_ROLES, ROLE_LABELS, type AppRole } from "@esperance/ba/shared";
import { PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { Button, Card, CardContent, CardHeader, CardTitle, Drawer, FormField, Input, SelectNative, Textarea, tabButtonClass } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import {
  activateEmployeeFromOnboardingAction,
  addEmployeeCertificationAction,
  addEmployeeEducationAction,
  addEmployeeExperienceAction,
  createDepartmentAction,
  createDesignationAction,
  saveOnboardingDraftAction
} from "./hrms-actions";

const STEPS = [
  "Personal",
  "Employment",
  "Education",
  "Experience",
  "Identity & KYC",
  "Bank & Statutory",
  "Salary Structure",
  "Skills & Certs",
  "Review",
  "ID Card & Activate"
] as const;

type Row = Record<string, unknown>;

export function HrOnboardingView({
  initialRecords,
  departments,
  designations,
  teams,
  managers,
  canActivate
}: {
  initialRecords: Row[];
  departments: Row[];
  designations: Row[];
  teams: Array<{ id: string; name: string }>;
  managers: Array<{ id: string; full_name: string }>;
  canActivate: boolean;
}) {
  const [selected, setSelected] = React.useState<Row | null>(initialRecords[0] ?? null);
  const [step, setStep] = React.useState<number>(Number(initialRecords[0]?.current_step ?? 1));
  const [busy, setBusy] = React.useState(false);
  const [deptDrawer, setDeptDrawer] = React.useState(false);
  const [deptForm, setDeptForm] = React.useState({ name: "", code: "", description: "" });
  const [desDrawer, setDesDrawer] = React.useState(false);
  const [desForm, setDesForm] = React.useState({ name: "", code: "", description: "" });
  const [activatedBanner, setActivatedBanner] = React.useState<{ email: string; tempPw: string } | null>(null);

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
    emergencyContactName: String(draft.emergencyContactName ?? ""),
    emergencyContactRelation: String(draft.emergencyContactRelation ?? ""),
    emergencyContactPhone: String(draft.emergencyContactPhone ?? ""),
    targetRole: String(selected?.target_role ?? "sdr") as AppRole,
    department: String(selected?.department ?? ""),
    designation: String(selected?.designation ?? ""),
    employmentType: String(selected?.employment_type ?? "permanent"),
    joiningDate: String(selected?.joining_date ?? ""),
    noticePeriodDays: String(draft.noticePeriodDays ?? "30"),
    panNumber: String(draft.panNumber ?? ""),
    aadhaarLast4: String(draft.aadhaarLast4 ?? ""),
    uanNumber: String(draft.uanNumber ?? ""),
    epfNumber: String(draft.epfNumber ?? ""),
    esicNumber: String(draft.esicNumber ?? ""),
    bankName: String(draft.bankName ?? ""),
    bankBranch: String(draft.bankBranch ?? ""),
    accountHolderName: String(draft.accountHolderName ?? ""),
    bankAccountNumber: String(draft.bankAccountNumber ?? ""),
    ifscCode: String(draft.ifscCode ?? ""),
    status: String(selected?.status ?? "draft")
  });

  const [eduForm, setEduForm] = React.useState({ qualification: "Bachelor's", degree: "", specialization: "", institution: "", completionYear: "" });
  const [expForm, setExpForm] = React.useState({ organizationName: "", designation: "", startDate: "", endDate: "", responsibilities: "" });
  const [certForm, setCertForm] = React.useState({ kind: "skill" as "skill" | "certification" | "language" | "training", name: "", issuer: "", proficiency: "" });
  const [activateForm, setActivateForm] = React.useState({ workEmail: "", role: "sdr" as AppRole, teamId: "", reportingManagerId: "", joiningDate: "" });

  const loadRecord = (r: Row | null) => {
    setSelected(r);
    setActivatedBanner(null);
    const d = ((r?.draft_payload ?? {}) as Record<string, unknown>);
    setStep(Number(r?.current_step ?? 1));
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
      emergencyContactName: String(d.emergencyContactName ?? ""),
      emergencyContactRelation: String(d.emergencyContactRelation ?? ""),
      emergencyContactPhone: String(d.emergencyContactPhone ?? ""),
      targetRole: String(r?.target_role ?? "sdr") as AppRole,
      department: String(r?.department ?? ""),
      designation: String(r?.designation ?? ""),
      employmentType: String(r?.employment_type ?? "permanent"),
      joiningDate: String(r?.joining_date ?? ""),
      noticePeriodDays: String(d.noticePeriodDays ?? "30"),
      panNumber: String(d.panNumber ?? ""),
      aadhaarLast4: String(d.aadhaarLast4 ?? ""),
      uanNumber: String(d.uanNumber ?? ""),
      epfNumber: String(d.epfNumber ?? ""),
      esicNumber: String(d.esicNumber ?? ""),
      bankName: String(d.bankName ?? ""),
      bankBranch: String(d.bankBranch ?? ""),
      accountHolderName: String(d.accountHolderName ?? ""),
      bankAccountNumber: String(d.bankAccountNumber ?? ""),
      ifscCode: String(d.ifscCode ?? ""),
      status: String(r?.status ?? "draft")
    });
    setActivateForm({
      workEmail: String(r?.work_email ?? ""),
      role: (r?.target_role as AppRole) ?? "sdr",
      teamId: "",
      reportingManagerId: "",
      joiningDate: String(r?.joining_date ?? "")
    });
  };

  const saveDraft = async (nextStep = step, nextStatus?: string) => {
    if (!form.fullName.trim()) {
      toast.error("Legal full name is required.");
      return;
    }
    setBusy(true);
    try {
      const saved = await callAction(saveOnboardingDraftAction({
          id: selected ? String(selected.id) : null,
          fullName: form.fullName,
          workEmail: form.workEmail || null,
          personalEmail: form.personalEmail || null,
          phone: form.phone || null,
          targetRole: form.targetRole,
          department: form.department || null,
          designation: form.designation || null,
          employmentType: form.employmentType,
          joiningDate: form.joiningDate || null,
          status: (nextStatus ?? form.status) as never,
          currentStep: nextStep,
          draftPayload: { ...form }
        })
      );
      if (saved) {
        toast.success("Onboarding draft saved in Supabase.");
        loadRecord(saved as Row);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    try {
      const res = await callAction(activateEmployeeFromOnboardingAction(String(selected.id), {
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
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employee Onboarding"
        description="10-step persistent onboarding wizard saved to Supabase with Salary assignment, ID Card readiness, and Admin account activation."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setDeptDrawer(true)}>
              <Plus className="h-4 w-4" /> Add Department
            </Button>
            <Button variant="outline" size="sm" onClick={() => setDesDrawer(true)}>
              <Plus className="h-4 w-4" /> Add Designation
            </Button>
            <Button size="sm" onClick={() => loadRecord(null)}>
              <Plus className="h-4 w-4" /> New Onboarding Draft
            </Button>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <Card>
          <CardHeader><CardTitle className="text-sm">Onboarding Queue ({initialRecords.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {initialRecords.length === 0 ? (
              <p className="text-xs text-muted-foreground">No onboarding drafts yet. Create one or convert a selected candidate from Recruitment.</p>
            ) : (
              initialRecords.map((rec) => {
                const active = selected && String(selected.id) === String(rec.id);
                return (
                  <button
                    key={String(rec.id)}
                    type="button"
                    onClick={() => loadRecord(rec)}
                    className={`w-full rounded-lg border p-3 text-left transition-colors ${active ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-foreground">{String(rec.full_name)}</span>
                      <span className="text-xs font-mono text-muted-foreground">{String(rec.completion_percent ?? 0)}%</span>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span>{String(rec.designation || rec.target_role)}</span>
                      <StatusBadge value={String(rec.status)} />
                    </div>
                  </button>
                );
              })
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>{selected ? `Onboarding: ${String(selected.full_name)}` : "New Employee Onboarding Draft"}</CardTitle>
              <div className="flex items-center gap-2">
                {selected ? <StatusBadge value={String(selected.status)} /> : null}
                {selected?.status !== "completed" ? (
                  <Button size="sm" disabled={busy} onClick={() => saveDraft(step)}>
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
          <CardContent className="space-y-4">
            {activatedBanner ? (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm">
                <p className="font-semibold text-foreground">Account Activated — Share Temporary Password Securely Once</p>
                <p className="mt-1 font-mono text-xs">Email: {activatedBanner.email} · Temporary Password: {activatedBanner.tempPw}</p>
              </div>
            ) : null}

            {step === 1 ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Legal Full Name" required><Input value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} /></FormField>
                <FormField label="Preferred Name"><Input value={form.preferredName} onChange={(e) => setForm({ ...form, preferredName: e.target.value })} /></FormField>
                <FormField label="Personal Email"><Input type="email" value={form.personalEmail} onChange={(e) => setForm({ ...form, personalEmail: e.target.value })} /></FormField>
                <FormField label="Mobile Number"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></FormField>
                <FormField label="Date of Birth"><Input type="date" value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} /></FormField>
                <FormField label="City"><Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></FormField>
                <FormField label="Current Address"><Input value={form.currentAddress} onChange={(e) => setForm({ ...form, currentAddress: e.target.value })} /></FormField>
                <FormField label="Emergency Contact Name"><Input value={form.emergencyContactName} onChange={(e) => setForm({ ...form, emergencyContactName: e.target.value })} /></FormField>
                <FormField label="Emergency Relation"><Input value={form.emergencyContactRelation} onChange={(e) => setForm({ ...form, emergencyContactRelation: e.target.value })} /></FormField>
                <FormField label="Emergency Phone"><Input value={form.emergencyContactPhone} onChange={(e) => setForm({ ...form, emergencyContactPhone: e.target.value })} /></FormField>
              </div>
            ) : null}

            {step === 2 ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Work Email"><Input type="email" value={form.workEmail} onChange={(e) => setForm({ ...form, workEmail: e.target.value })} /></FormField>
                <FormField label="Target Role">
                  <SelectNative value={form.targetRole} onChange={(e) => setForm({ ...form, targetRole: e.target.value as AppRole })}>
                    {ALL_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                  </SelectNative>
                </FormField>
                <FormField label="Department">
                  <SelectNative value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })}>
                    <option value="">Select department...</option>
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
                      <option key={t} value={t}>{t}</option>
                    ))}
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

            {step === 3 ? (
              <div className="space-y-4">
                {!selected ? <p className="text-sm text-muted-foreground">Save the draft first to attach education records.</p> : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormField label="Qualification"><Input value={eduForm.qualification} onChange={(e) => setEduForm({ ...eduForm, qualification: e.target.value })} /></FormField>
                    <FormField label="Degree / Program"><Input value={eduForm.degree} onChange={(e) => setEduForm({ ...eduForm, degree: e.target.value })} /></FormField>
                    <FormField label="Institution"><Input value={eduForm.institution} onChange={(e) => setEduForm({ ...eduForm, institution: e.target.value })} /></FormField>
                    <FormField label="Completion Year"><Input type="number" value={eduForm.completionYear} onChange={(e) => setEduForm({ ...eduForm, completionYear: e.target.value })} /></FormField>
                    <div className="sm:col-span-2">
                      <Button size="sm" disabled={busy} onClick={async () => {
                        const res = await callAction(addEmployeeEducationAction({
                          onboardingId: String(selected.id),
                          employeeId: (selected.employee_id as string | null) ?? null,
                          qualification: eduForm.qualification,
                          degree: eduForm.degree,
                          specialization: eduForm.specialization || null,
                          institution: eduForm.institution,
                          completionYear: eduForm.completionYear ? Number(eduForm.completionYear) : null
                        }));
                        if (res) { toast.success("Education record saved."); setEduForm({ qualification: "Bachelor's", degree: "", specialization: "", institution: "", completionYear: "" }); }
                      }}>
                        <Plus className="h-4 w-4" /> Add Education Record
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {step === 4 ? (
              <div className="space-y-4">
                {!selected ? <p className="text-sm text-muted-foreground">Save the draft first to attach previous employment.</p> : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormField label="Previous Organization"><Input value={expForm.organizationName} onChange={(e) => setExpForm({ ...expForm, organizationName: e.target.value })} /></FormField>
                    <FormField label="Designation"><Input value={expForm.designation} onChange={(e) => setExpForm({ ...expForm, designation: e.target.value })} /></FormField>
                    <FormField label="Start Date"><Input type="date" value={expForm.startDate} onChange={(e) => setExpForm({ ...expForm, startDate: e.target.value })} /></FormField>
                    <FormField label="End Date"><Input type="date" value={expForm.endDate} onChange={(e) => setExpForm({ ...expForm, endDate: e.target.value })} /></FormField>
                    <div className="sm:col-span-2">
                      <FormField label="Responsibilities"><Textarea rows={2} value={expForm.responsibilities} onChange={(e) => setExpForm({ ...expForm, responsibilities: e.target.value })} /></FormField>
                    </div>
                    <div className="sm:col-span-2">
                      <Button size="sm" disabled={busy} onClick={async () => {
                        const res = await callAction(addEmployeeExperienceAction({
                          onboardingId: String(selected.id),
                          employeeId: (selected.employee_id as string | null) ?? null,
                          organizationName: expForm.organizationName,
                          designation: expForm.designation,
                          startDate: expForm.startDate,
                          endDate: expForm.endDate || null,
                          responsibilities: expForm.responsibilities || null
                        }));
                        if (res) { toast.success("Previous employment added."); setExpForm({ organizationName: "", designation: "", startDate: "", endDate: "", responsibilities: "" }); }
                      }}>
                        <Plus className="h-4 w-4" /> Add Previous Employment
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {step === 5 ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="PAN Number (Masked in directory)"><Input value={form.panNumber} onChange={(e) => setForm({ ...form, panNumber: e.target.value.toUpperCase() })} placeholder="ABCDE1234F" /></FormField>
                <FormField label="Masked Aadhaar Last 4 Only (Never store full number)">
                  <Input maxLength={4} value={form.aadhaarLast4} onChange={(e) => setForm({ ...form, aadhaarLast4: e.target.value.replace(/\D/g, "") })} placeholder="1234" />
                </FormField>
              </div>
            ) : null}

            {step === 6 ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Account Holder Name"><Input value={form.accountHolderName} onChange={(e) => setForm({ ...form, accountHolderName: e.target.value })} /></FormField>
                <FormField label="Bank Name"><Input value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} /></FormField>
                <FormField label="Account Number (Only last 4 retained in masked summary)">
                  <Input value={form.bankAccountNumber} onChange={(e) => setForm({ ...form, bankAccountNumber: e.target.value })} />
                </FormField>
                <FormField label="IFSC Code"><Input value={form.ifscCode} onChange={(e) => setForm({ ...form, ifscCode: e.target.value.toUpperCase() })} /></FormField>
                <FormField label="UAN (if applicable)"><Input value={form.uanNumber} onChange={(e) => setForm({ ...form, uanNumber: e.target.value })} /></FormField>
                <FormField label="ESIC Number (if applicable)"><Input value={form.esicNumber} onChange={(e) => setForm({ ...form, esicNumber: e.target.value })} /></FormField>
              </div>
            ) : null}

            {step === 7 ? (
              <div className="space-y-4 text-sm">
                <p className="text-secondary-foreground">
                  Assign an approved compensation structure and monthly CTC breakdown under Payroll before final onboarding sign-off.
                </p>
                <div className="flex flex-wrap gap-2">
                  <a
                    href="/hr/payroll"
                    className="inline-flex h-9 items-center rounded-md border border-border bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90"
                  >
                    Open Salary & Compensation Assignment
                  </a>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => saveDraft(8)}>
                    Continue to Skills & Certifications
                  </Button>
                </div>
              </div>
            ) : null}

            {step === 8 ? (
              <div className="space-y-4">
                {!selected ? <p className="text-sm text-muted-foreground">Save draft first to record skills and certifications.</p> : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormField label="Category">
                      <SelectNative value={certForm.kind} onChange={(e) => setCertForm({ ...certForm, kind: e.target.value as never })}>
                        <option value="skill">Skill</option>
                        <option value="certification">Certification</option>
                        <option value="language">Language</option>
                        <option value="training">Training</option>
                      </SelectNative>
                    </FormField>
                    <FormField label="Name"><Input value={certForm.name} onChange={(e) => setCertForm({ ...certForm, name: e.target.value })} /></FormField>
                    <FormField label="Issuer / Board"><Input value={certForm.issuer} onChange={(e) => setCertForm({ ...certForm, issuer: e.target.value })} /></FormField>
                    <FormField label="Proficiency / Score"><Input value={certForm.proficiency} onChange={(e) => setCertForm({ ...certForm, proficiency: e.target.value })} /></FormField>
                    <div className="sm:col-span-2">
                      <Button size="sm" disabled={busy} onClick={async () => {
                        const res = await callAction(addEmployeeCertificationAction({
                          onboardingId: String(selected.id),
                          employeeId: (selected.employee_id as string | null) ?? null,
                          kind: certForm.kind,
                          name: certForm.name,
                          issuer: certForm.issuer || null,
                          proficiency: certForm.proficiency || null
                        }));
                        if (res) { toast.success("Skill/certification added."); setCertForm({ kind: "skill", name: "", issuer: "", proficiency: "" }); }
                      }}>
                        <Plus className="h-4 w-4" /> Add Skill / Certification
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {step === 9 ? (
              <div className="space-y-3 text-sm">
                <p className="text-secondary-foreground">Verify mandatory fields below before marking Ready for Activation.</p>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {[
                    ["Full Name", Boolean(form.fullName)],
                    ["Contact Phone & Email", Boolean(form.phone && (form.personalEmail || form.workEmail))],
                    ["Designation & Department", Boolean(form.designation && form.department)],
                    ["Joining Date", Boolean(form.joiningDate)],
                    ["Banking IFSC", Boolean(form.ifscCode && form.bankName)],
                    ["Emergency Contact", Boolean(form.emergencyContactName)]
                  ].map(([lbl, ok]) => (
                    <li key={String(lbl)} className="flex items-center gap-2 rounded border border-border px-3 py-2">
                      <CheckCircle2 className={`h-4 w-4 ${ok ? "text-[var(--success)]" : "text-muted-foreground"}`} />
                      <span>{String(lbl)}</span>
                    </li>
                  ))}
                </ul>
                {selected && selected.status !== "completed" ? (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => saveDraft(10, "ready_for_activation")}>
                    <Check className="h-4 w-4" /> Mark Ready for Admin Activation
                  </Button>
                ) : null}
              </div>
            ) : null}

            {step === 10 ? (
              !selected ? <p className="text-sm text-muted-foreground">Save draft first before activating account.</p> : selected.status === "completed" ? (
                <div className="space-y-3">
                  <p className="text-sm text-emerald-600 dark:text-emerald-400">Account already activated and linked to an EOS Employee profile.</p>
                  <a
                    href="/hr/id-cards"
                    className="inline-flex h-8 items-center rounded-md border border-border px-3 text-xs font-medium hover:bg-muted"
                  >
                    Generate CR80 Employee ID Card
                  </a>
                </div>
              ) : !canActivate ? (
                <p className="text-sm text-muted-foreground">Only authorized Administrators with `employee:activate` permission can create the employee Supabase Auth login.</p>
              ) : (
                <form onSubmit={handleActivate} className="grid gap-4 sm:grid-cols-2">
                  <FormField label="Work Login Email" required><Input required type="email" value={activateForm.workEmail} onChange={(e) => setActivateForm({ ...activateForm, workEmail: e.target.value })} /></FormField>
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
                  <FormField label="Confirmed Joining Date"><Input type="date" value={activateForm.joiningDate} onChange={(e) => setActivateForm({ ...activateForm, joiningDate: e.target.value })} /></FormField>
                  <div className="sm:col-span-2">
                    <Button type="submit" disabled={busy}><UserCheck className="h-4 w-4" /> {busy ? "Activating..." : "Provision Supabase Auth & Activate Employee"}</Button>
                  </div>
                </form>
              )
            ) : null}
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
    </div>
  );
}
