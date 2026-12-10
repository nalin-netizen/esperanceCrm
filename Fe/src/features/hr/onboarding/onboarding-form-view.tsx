"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, ExternalLink, Plus, Save, Trash2, UserCheck, X } from "lucide-react";
import { toast } from "sonner";
import {
  ALL_ROLES,
  BLOOD_GROUPS,
  EMPLOYMENT_TYPES,
  GENDERS,
  MARITAL_STATUSES,
  PERMISSION_CATALOG,
  ROLE_LABELS,
  WORK_ARRANGEMENTS,
  addMonthsToIsoDate,
  composeDisplayName,
  formatDate,
  getPermissionScope,
  humanizeValue,
  proRataLeaveDays,
  validateOnboardingPayload,
  type AppRole,
  type FieldErrors,
  type OnboardingAddress,
  type OnboardingFormPayload
} from "@esperance/ba/shared";
import { StatusBadge } from "@/components/shared/kpi-card";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Button, FormField, Input, SelectNative, Textarea } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { EmployeeBankAccountsPanel } from "../employee-bank-accounts-panel";
import {
  approveOnboardingCompensationAction,
  completeOnboardingAction,
  deleteOnboardingDraftAction,
  getOnboardingDetailsAction,
  saveOnboardingFormAction
} from "../hrms-actions";
import { DocumentSlot, documentStatusLabel, type DocumentCategory, type Row } from "./document-slot";
import { LettersAndIdCardSection } from "./letters-section";
import { EducationSection, ExperienceSection } from "./records-sections";
import { SalarySection } from "./salary-section";

interface Details {
  record: Row | null;
  education: Row[];
  experience: Row[];
  documents: Row[];
  bankAccounts: Row[];
}

const SECTIONS = [
  { id: "personal", label: "Personal Information" },
  { id: "employment", label: "Employment" },
  { id: "address", label: "Address" },
  { id: "emergency", label: "Emergency Contact" },
  { id: "education", label: "Education" },
  { id: "experience", label: "Experience" },
  { id: "identity", label: "Identity & Statutory" },
  { id: "documents", label: "Employment Documents" },
  { id: "banking", label: "Bank Account" },
  { id: "salary", label: "Salary & Compensation" },
  { id: "schedule", label: "Attendance & Leave" },
  { id: "letters", label: "Letters & ID Card" },
  { id: "access", label: "Role & Account Access" }
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

/** Where each document category is shown on the page. */
const PERSONAL_DOCS = ["photograph"];
const IDENTITY_DOCS = ["pan", "identity_proof", "address_proof"];
const BANK_DOCS = ["cancelled_cheque", "bank_proof"];
const EXCLUDED_DOCS = new Set(["employee_id_card", "relieving_letter", "experience_letter", "degree_certificate"]);
const DOC_HINTS: Record<string, string> = {
  identity_proof: "Masked Aadhaar (first 8 digits hidden), passport, voter ID or driving licence. Never upload an unmasked Aadhaar.",
  pan: "PAN card copy. PDF, PNG, JPG or WEBP up to 10 MB.",
  offer_letter: "Signed offer letter returned by the employee.",
  employment_contract: "Signed employment agreement and NDA. Up to 20 MB.",
  cancelled_cheque: "Either a cancelled cheque or a bank proof document is required."
};

function sectionForField(key: string): SectionId {
  if (key.startsWith("currentAddress") || key.startsWith("permanentAddress")) return "address";
  if (key.startsWith("emergency")) return "emergency";
  if (key.startsWith("compensation")) return "salary";
  if (["department", "designation", "employmentType", "workLocationBase", "joiningDate", "probationMonths", "probationEndDate", "noticePeriodDays", "workArrangement", "teamId", "reportingManagerId", "branch", "workScheduleId"].includes(key)) return "employment";
  if (key === "targetRole") return "access";
  if (["panNumber", "aadhaarLast4", "uanNumber", "esicNumber"].includes(key)) return "identity";
  if (key === "experienceType") return "experience";
  return "personal";
}

function fromRecord(r: Row | null): OnboardingFormPayload {
  const d = ((r?.draft_payload ?? {}) as OnboardingFormPayload & Record<string, unknown>);
  const legacyName = String(r?.full_name ?? "");
  const firstName = d.firstName ?? (legacyName ? legacyName.split(" ")[0] : "");
  const lastName = d.lastName ?? (legacyName && !d.firstName ? legacyName.split(" ").slice(1).join(" ") : "");
  const legacyAddr = (v: unknown): OnboardingAddress | undefined => (typeof v === "string" && v ? { line1: v } : (v as OnboardingAddress | undefined));
  return {
    ...d,
    firstName,
    lastName,
    fullName: d.fullName ?? legacyName,
    personalEmail: d.personalEmail ?? String(r?.personal_email ?? ""),
    workEmail: d.workEmail ?? String(r?.work_email ?? ""),
    phone: d.phone ?? String(r?.phone ?? ""),
    department: d.department ?? String(r?.department ?? ""),
    designation: d.designation ?? String(r?.designation ?? ""),
    employmentType: d.employmentType ?? String(r?.employment_type ?? "permanent"),
    workLocationBase: d.workLocationBase ?? String(r?.work_location_base ?? ""),
    workScheduleId: d.workScheduleId ?? String(r?.work_schedule_id ?? ""),
    joiningDate: d.joiningDate ?? String(r?.joining_date ?? ""),
    targetRole: d.targetRole ?? String(r?.target_role ?? "sdr"),
    nationality: d.nationality ?? "Indian",
    noticePeriodDays: d.noticePeriodDays ?? "30",
    currentAddress: legacyAddr(d.currentAddress) ?? { country: "India" },
    permanentAddress: legacyAddr(d.permanentAddress) ?? { country: "India" },
    panNumber: ""
  };
}

function Section({ id, title, description, children, issues }: { id: SectionId; title: string; description?: string; children: React.ReactNode; issues?: number }) {
  return (
    <section id={`section-${id}`} aria-labelledby={`heading-${id}`} className="scroll-mt-24 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2 border-b border-border pb-3">
        <div>
          <h2 id={`heading-${id}`} className="text-base font-semibold text-foreground">{title}</h2>
          {description ? <p className="mt-0.5 text-xs text-muted-foreground">{description}</p> : null}
        </div>
        {issues ? (
          <span className="inline-flex items-center gap-1 rounded bg-red-500/10 px-2 py-0.5 text-[11px] font-medium text-red-700 dark:text-red-300">
            <AlertTriangle className="h-3 w-3" /> {issues} to fix
          </span>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export function OnboardingFormView({
  records: initialRecords,
  initialDetails,
  departments,
  designations,
  workLocations,
  workSchedules,
  documentCategories,
  teams,
  managers,
  leaveTypes,
  statutoryRules,
  letterTemplates,
  permissions
}: {
  records: Row[];
  initialDetails: Details | null;
  departments: Row[];
  designations: Row[];
  workLocations: Row[];
  workSchedules: Row[];
  documentCategories: Row[];
  teams: Array<{ id: string; name: string }>;
  managers: Array<{ id: string; full_name: string }>;
  leaveTypes: Row[];
  statutoryRules: Row[];
  letterTemplates: Row[];
  permissions: {
    actorRole: AppRole;
    canActivate: boolean;
    canVerify: boolean;
    canDeleteDocs: boolean;
    canApproveSalary: boolean;
    canManageLetters: boolean;
    canGenerateCard: boolean;
  };
}) {
  const router = useRouter();
  const [records, setRecords] = React.useState<Row[]>(initialRecords);
  const [details, setDetails] = React.useState<Details>(
    initialDetails ?? { record: null, education: [], experience: [], documents: [], bankAccounts: [] }
  );
  const record = details.record;
  const draftId = record ? String(record.id) : null;
  const employeeId = (record?.employee_id as string | null) ?? null;
  const completed = record?.status === "completed";
  const [form, setFormState] = React.useState<OnboardingFormPayload>(() => fromRecord(initialDetails?.record ?? null));
  const [dirty, setDirty] = React.useState(false);
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [serverIssues, setServerIssues] = React.useState<Array<{ section: string; field?: string; message: string }>>([]);
  const [saving, setSaving] = React.useState(false);
  const [completing, setCompleting] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [activation, setActivation] = React.useState<{ email: string; tempPw: string; employeeId: string } | null>(null);
  const [activeSection, setActiveSection] = React.useState<SectionId>("personal");
  const savingRef = React.useRef<Promise<string | null> | null>(null);

  const set = <K extends keyof OnboardingFormPayload>(key: K, value: OnboardingFormPayload[K]) => {
    setFormState((f) => ({ ...f, [key]: value }));
    setDirty(true);
    if (errors[key as string]) setErrors((e) => { const n = { ...e }; delete n[key as string]; return n; });
  };
  const setAddr = (which: "currentAddress" | "permanentAddress", key: keyof OnboardingAddress, value: string) => {
    setFormState((f) => ({ ...f, [which]: { ...(f[which] ?? {}), [key]: value } }));
    setDirty(true);
    const ek = `${which}.${key}`;
    if (errors[ek]) setErrors((e) => { const n = { ...e }; delete n[ek]; return n; });
  };

  // ---- Unsaved changes protection
  React.useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (!dirty) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  // ---- Section index highlighting
  React.useEffect(() => {
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible) setActiveSection(visible.target.id.replace("section-", "") as SectionId);
      },
      { rootMargin: "-20% 0px -70% 0px" }
    );
    for (const s of SECTIONS) {
      const el = document.getElementById(`section-${s.id}`);
      if (el) obs.observe(el);
    }
    return () => obs.disconnect();
  }, []);

  const scrollTo = (id: SectionId) => document.getElementById(`section-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });

  const refreshDetails = React.useCallback(async (id: string) => {
    const res = await callAction(getOnboardingDetailsAction(id));
    setDetails({
      record: res.record as Row,
      education: res.education as Row[],
      experience: res.experience as Row[],
      documents: res.documents as Row[],
      bankAccounts: res.bankAccounts as unknown as Row[]
    });
    setRecords((prev) => prev.map((p) => (String(p.id) === id ? (res.record as Row) : p)));
    return res.record as Row;
  }, []);

  const showErrors = (errs: FieldErrors, toastMessage: string) => {
    setErrors(errs);
    const first = Object.keys(errs)[0];
    if (first) {
      scrollTo(sectionForField(first));
      toast.error(toastMessage);
    }
  };

  /** Persists the form. Returns the draft UUID (created on first save). */
  const saveDraft = async (opts: { quiet?: boolean } = {}): Promise<string | null> => {
    if (savingRef.current) return savingRef.current;
    const payload: OnboardingFormPayload = { ...form, fullName: form.fullName?.trim() || composeDisplayName(form) };
    const errs = validateOnboardingPayload(payload, "draft");
    if (Object.keys(errs).length > 0) {
      showErrors(errs, `Fix ${Object.keys(errs).length} field(s) before saving.`);
      return null;
    }
    const run = (async () => {
      setSaving(true);
      try {
        const saved = (await callAction(saveOnboardingFormAction({ id: draftId, payload }))) as Row;
        const id = String(saved.id);
        setRecords((prev) => (prev.some((p) => String(p.id) === id) ? prev.map((p) => (String(p.id) === id ? saved : p)) : [saved, ...prev]));
        setDetails((d) => ({ ...d, record: saved }));
        setFormState((f) => ({ ...f, panNumber: "", panMasked: (saved.draft_payload as OnboardingFormPayload | undefined)?.panMasked, compensation: (saved.draft_payload as OnboardingFormPayload | undefined)?.compensation ?? f.compensation }));
        setDirty(false);
        setErrors({});
        if (!draftId) {
          // Update the URL without a server round-trip so in-flight uploads keep running.
          window.history.replaceState(null, "", `/hr/onboarding?id=${id}`);
        }
        if (!opts.quiet) toast.success("Draft saved.");
        return id;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Unable to save the draft.");
        return null;
      } finally {
        setSaving(false);
        savingRef.current = null;
      }
    })();
    savingRef.current = run;
    return run;
  };

  /** Uploads and records need a draft UUID first: create it silently when needed. */
  const ensureDraftId = async (): Promise<string | null> => {
    if (draftId && !dirty) return draftId;
    if (!form.firstName?.trim()) {
      setErrors((e) => ({ ...e, firstName: "Enter the first name so a draft can be created." }));
      scrollTo("personal");
      toast.error("Enter the employee's first name first. The draft is created automatically.");
      return null;
    }
    return saveDraft({ quiet: Boolean(draftId) });
  };

  const onDocsChanged = async () => {
    if (draftId) await refreshDetails(draftId);
  };

  const loadDraft = (id: string | null) => {
    if (dirty && !window.confirm("You have unsaved changes. Discard them?")) return;
    setDirty(false);
    router.push(id ? `/hr/onboarding?id=${id}` : "/hr/onboarding?new=1");
  };

  const complete = async () => {
    const payload: OnboardingFormPayload = { ...form, fullName: form.fullName?.trim() || composeDisplayName(form) };
    const errs = validateOnboardingPayload(payload, "final");
    if (Object.keys(errs).length > 0) {
      showErrors(errs, `Complete ${Object.keys(errs).length} required field(s) first.`);
      return;
    }
    const id = dirty || !draftId ? await saveDraft({ quiet: true }) : draftId;
    if (!id) return;
    setCompleting(true);
    try {
      const res = await callAction(completeOnboardingAction(id, { provisionAccount: permissions.canActivate }), { timeoutMs: 60_000 });
      if (!res.completed) {
        setServerIssues(res.issues);
        const first = res.issues[0];
        if (first) scrollTo((first.section as SectionId) ?? "personal");
        toast.error(`${res.issues.length} requirement(s) are still open. See the summary.`);
        return;
      }
      setServerIssues([]);
      const rec = await refreshDetails(id);
      if (res.activated && "employeeId" in res && res.employeeId) {
        setActivation({ email: String(rec.work_email ?? form.workEmail ?? ""), tempPw: String(res.temporaryPassword ?? ""), employeeId: String(res.employeeId) });
        toast.success("Onboarding completed. Employee record and account created.");
      } else {
        toast.success("Onboarding marked complete and ready for Admin account activation.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to complete onboarding.");
    } finally {
      setCompleting(false);
    }
  };

  // ---- Derived values
  const employmentType = form.employmentType || "permanent";
  const applicable = documentCategories.filter((c) => {
    const types = (c.applicable_employment_types as string[] | null) ?? null;
    return !EXCLUDED_DOCS.has(String(c.code)) && (!types || types.includes(employmentType));
  });
  const toCategory = (c: Row): DocumentCategory => ({
    code: String(c.code),
    name: String(c.name),
    required: Boolean(c.is_mandatory),
    confidential: Boolean(c.is_confidential),
    imagesOnly: c.code === "photograph",
    hint: DOC_HINTS[String(c.code)]
  });
  const docFor = (code: string) => details.documents.find((d) => String(d.category_code ?? d.document_type) === code) ?? null;
  const slot = (c: DocumentCategory) => (
    <DocumentSlot
      key={c.code}
      category={c}
      doc={docFor(c.code)}
      ensureOwnerId={ensureDraftId}
      canVerify={permissions.canVerify}
      canDelete={permissions.canDeleteDocs}
      disabled={completed}
      onChanged={onDocsChanged}
    />
  );
  const catsIn = (codes: string[]) => applicable.filter((c) => codes.includes(String(c.code))).map(toCategory);
  const otherDocs = applicable.filter((c) => ![...PERSONAL_DOCS, ...IDENTITY_DOCS, ...BANK_DOCS].includes(String(c.code))).map(toCategory);
  const requiredDocs = applicable.filter((c) => c.is_mandatory).map(toCategory);

  const comp = form.compensation;
  const approvedLabel = comp?.status === "approved" && comp.approvedAt ? `Approved on ${formatDate(comp.approvedAt)}` : null;
  const schedule = workSchedules.find((s) => String(s.id) === form.workScheduleId) ?? workSchedules.find((s) => s.is_default);
  const issuesBySection = (id: SectionId) =>
    Object.keys(errors).filter((k) => sectionForField(k) === id).length + serverIssues.filter((i) => i.section === id).length;
  const targetRole = (form.targetRole || "sdr") as AppRole;
  const rolePermissions = PERMISSION_CATALOG.filter((p) => getPermissionScope(targetRole, p.action) !== "none");
  const permissionModules = Array.from(new Set(rolePermissions.map((p) => p.module)));
  const profileEmployee = record?.employee as Row | undefined;
  const statusLabel = !record ? "New" : humanizeValue(String(record.status));

  const field = (key: keyof OnboardingFormPayload) => ({ error: errors[key as string] });
  const text = (key: keyof OnboardingFormPayload) => ({
    value: String(form[key] ?? ""),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => set(key, e.target.value as never),
    disabled: completed,
    "aria-invalid": errors[key as string] ? true : undefined
  });

  const addressFields = (which: "currentAddress" | "permanentAddress", disabled: boolean) => {
    const a = form[which] ?? {};
    const e = (k: string) => errors[`${which}.${k}`];
    const req = true;
    return (
      <div className="grid gap-4 md:grid-cols-2">
        <FormField label="Address Line 1" required={req} error={e("line1")} className="md:col-span-2"><Input maxLength={200} disabled={disabled} value={a.line1 ?? ""} onChange={(ev) => setAddr(which, "line1", ev.target.value)} /></FormField>
        <FormField label="Address Line 2" error={e("line2")} className="md:col-span-2"><Input maxLength={200} disabled={disabled} value={a.line2 ?? ""} onChange={(ev) => setAddr(which, "line2", ev.target.value)} /></FormField>
        <FormField label="City" required={req} error={e("city")}><Input maxLength={200} disabled={disabled} value={a.city ?? ""} onChange={(ev) => setAddr(which, "city", ev.target.value)} /></FormField>
        <FormField label="District" error={e("district")}><Input maxLength={200} disabled={disabled} value={a.district ?? ""} onChange={(ev) => setAddr(which, "district", ev.target.value)} /></FormField>
        <FormField label="State" required={req} error={e("state")}><Input maxLength={200} disabled={disabled} value={a.state ?? ""} onChange={(ev) => setAddr(which, "state", ev.target.value)} /></FormField>
        <FormField label="PIN Code" required={req} error={e("postalCode")}><Input inputMode="numeric" maxLength={10} disabled={disabled} value={a.postalCode ?? ""} onChange={(ev) => setAddr(which, "postalCode", ev.target.value)} /></FormField>
        <FormField label="Country" required={req} error={e("country")}><Input maxLength={200} disabled={disabled} value={a.country ?? ""} onChange={(ev) => setAddr(which, "country", ev.target.value)} /></FormField>
      </div>
    );
  };

  const errorCount = Object.keys(errors).length + serverIssues.length;

  return (
    <div className="pb-28">
      {/* Header */}
      <div className="mb-6 flex flex-col gap-4 border-b border-border pb-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Employee Onboarding</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">Create and manage a complete employee record.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>Status:</span>
            {record ? <StatusBadge value={String(record.status)} /> : <span className="rounded bg-muted px-2 py-0.5 font-medium text-foreground">{statusLabel}</span>}
            {record ? <span>· Draft saved {formatDate(String(record.updated_at))}</span> : null}
            {profileEmployee?.employee_code ? <span className="font-mono text-foreground">· {String(profileEmployee.employee_code)}</span> : null}
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <FormField label="Resume a draft" className="min-w-[240px]">
            <SelectNative value={draftId ?? ""} onChange={(e) => loadDraft(e.target.value || null)} aria-label="Resume onboarding draft">
              <option value="">{draftId ? "— New onboarding —" : "Select a saved draft…"}</option>
              {records.map((r) => (
                <option key={String(r.id)} value={String(r.id)}>
                  {String(r.full_name)} · {humanizeValue(String(r.status))}
                </option>
              ))}
            </SelectNative>
          </FormField>
          <Button type="button" variant="outline" size="sm" onClick={() => loadDraft(null)}><Plus className="h-4 w-4" /> New Onboarding</Button>
          {record && !completed && !employeeId ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setDeleteOpen(true)}><Trash2 className="h-4 w-4 text-[var(--danger)]" /> Delete Draft</Button>
          ) : null}
          {employeeId ? (
            <a href={`/employees/${employeeId}`} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border px-3 text-[13px] font-medium hover:bg-[var(--hover-bg)]">
              <ExternalLink className="h-4 w-4" /> Employee Profile
            </a>
          ) : null}
        </div>
      </div>

      {activation ? (
        <div className="mb-6 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm" role="status">
          <p className="font-semibold text-foreground">Account created. Share the temporary password once, through a secure channel.</p>
          <p className="mt-1 font-mono text-xs">Login: {activation.email} · Temporary password: {activation.tempPw}</p>
          <p className="mt-1 text-xs text-muted-foreground">The employee must set a new password at first sign-in before any module opens. This password is not shown again.</p>
          <div className="mt-3 flex gap-2">
            <a href={`/employees/${activation.employeeId}`} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">Open Employee Profile</a>
            <Button type="button" size="sm" variant="ghost" onClick={() => setActivation(null)}><X className="h-3.5 w-3.5" /> Dismiss</Button>
          </div>
        </div>
      ) : null}

      {completed && !activation ? (
        <div className="mb-6 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-foreground" role="status">
          Onboarding is complete. Edit this employee from the <a className="font-medium text-primary underline" href={`/employees/${employeeId}`}>employee profile</a>; letters and ID card remain available below.
        </div>
      ) : null}

      {errorCount > 0 ? (
        <div className="mb-6 rounded-lg border border-red-500/40 bg-red-500/5 p-4 text-sm" role="alert" aria-live="polite">
          <p className="font-semibold text-foreground">{errorCount} item(s) need attention</p>
          <ul className="mt-2 space-y-1 text-xs">
            {Object.entries(errors).slice(0, 12).map(([k, msg]) => (
              <li key={k}><button type="button" className="text-left text-[var(--danger)] hover:underline" onClick={() => scrollTo(sectionForField(k))}>{SECTIONS.find((s) => s.id === sectionForField(k))?.label}: {msg}</button></li>
            ))}
            {serverIssues.map((i, idx) => (
              <li key={`s${idx}`}><button type="button" className="text-left text-[var(--danger)] hover:underline" onClick={() => scrollTo(i.section as SectionId)}>{SECTIONS.find((s) => s.id === i.section)?.label ?? humanizeValue(i.section)}: {i.message}</button></li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[200px_minmax(0,1fr)]">
        {/* Desktop section index (not a wizard: every section is on this page) */}
        <nav aria-label="Onboarding sections" className="hidden lg:block">
          <ul className="sticky top-20 space-y-0.5 text-[13px]">
            {SECTIONS.map((s) => {
              const n = issuesBySection(s.id);
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => scrollTo(s.id)}
                    className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left transition-colors ${activeSection === s.id ? "bg-primary/10 font-medium text-primary" : "text-secondary-foreground hover:bg-[var(--hover-bg)]"}`}
                  >
                    {s.label}
                    {n ? <span className="rounded bg-red-500/15 px-1.5 text-[10px] text-red-700 dark:text-red-300">{n}</span> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="min-w-0 space-y-6">
          <Section id="personal" title="Personal Information" description="Only the first name is required to start a draft. Middle and last names are optional." issues={issuesBySection("personal")}>
            <div className="grid gap-4 md:grid-cols-2">
              <FormField label="First Name" required {...field("firstName")}><Input maxLength={80} autoComplete="off" {...text("firstName")} /></FormField>
              <FormField label="Middle Name" {...field("middleName")}><Input maxLength={80} {...text("middleName")} /></FormField>
              <FormField label="Last Name" hint="Leave empty if the employee has a single name" {...field("lastName")}><Input maxLength={80} {...text("lastName")} /></FormField>
              <FormField label="Full Display Name" hint={`Defaults to "${composeDisplayName(form) || "first middle last"}"`} {...field("fullName")}><Input maxLength={160} {...text("fullName")} /></FormField>
              <FormField label="Date of Birth" required {...field("dateOfBirth")}><Input type="date" max={new Date().toISOString().slice(0, 10)} {...text("dateOfBirth")} /></FormField>
              <FormField label="Gender (optional)" {...field("gender")}>
                <SelectNative {...text("gender")}><option value="">Not specified</option>{GENDERS.map((g) => <option key={g} value={g}>{humanizeValue(g)}</option>)}</SelectNative>
              </FormField>
              <FormField label="Blood Group (optional)" hint="Printed on the ID card" {...field("bloodGroup")}>
                <SelectNative {...text("bloodGroup")}><option value="">Not specified</option>{BLOOD_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}</SelectNative>
              </FormField>
              <FormField label="Marital Status (optional)" {...field("maritalStatus")}>
                <SelectNative {...text("maritalStatus")}><option value="">Not specified</option>{MARITAL_STATUSES.map((g) => <option key={g} value={g}>{humanizeValue(g)}</option>)}</SelectNative>
              </FormField>
              <FormField label="Nationality" {...field("nationality")}><Input maxLength={60} {...text("nationality")} /></FormField>
              <FormField label="Personal Email" required {...field("personalEmail")}><Input type="email" maxLength={254} {...text("personalEmail")} /></FormField>
              <FormField label="Primary Mobile Number" required hint="+91 is assumed when no country code is given" {...field("phone")}><Input type="tel" maxLength={20} {...text("phone")} /></FormField>
              <FormField label="Alternate Mobile Number" {...field("alternatePhone")}><Input type="tel" maxLength={20} {...text("alternatePhone")} /></FormField>
            </div>
            <div className="mt-5 space-y-2">
              <p className="text-sm font-medium text-foreground">Profile Photograph</p>
              {catsIn(PERSONAL_DOCS).map(slot)}
            </div>
          </Section>

          <Section id="employment" title="Employment Information" description="Options come from the live organization configuration." issues={issuesBySection("employment")}>
            <div className="grid gap-4 md:grid-cols-2">
              <FormField label="Employee ID" hint="Issued automatically in ESP-E-XXXX format when the employee record is created">
                <Input value={String(profileEmployee?.employee_code ?? "Assigned on completion")} disabled readOnly />
              </FormField>
              <FormField label="Official Email" required {...field("workEmail")}><Input type="email" maxLength={254} {...text("workEmail")} /></FormField>
              <FormField label="Joining Date" required {...field("joiningDate")}>
                <Input type="date" {...text("joiningDate")} onChange={(e) => {
                  set("joiningDate", e.target.value);
                  if (form.probationMonths) set("probationEndDate", addMonthsToIsoDate(e.target.value, Number(form.probationMonths)) ?? "");
                }} />
              </FormField>
              <FormField label="Department" required {...field("department")}>
                <SelectNative {...text("department")}>
                  <option value="">Select department…</option>
                  {departments.filter((d) => d.is_active !== false).map((d) => <option key={String(d.id)} value={String(d.name)}>{String(d.name)}</option>)}
                </SelectNative>
              </FormField>
              <FormField label="Designation" required {...field("designation")}>
                <SelectNative {...text("designation")}>
                  <option value="">Select designation…</option>
                  {designations.map((d) => <option key={String(d.id)} value={String(d.name)}>{String(d.name)}</option>)}
                </SelectNative>
              </FormField>
              <FormField label="Team" {...field("teamId")}>
                <SelectNative {...text("teamId")}><option value="">No team</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectNative>
              </FormField>
              <FormField label="Reporting Manager" required={targetRole !== "admin"} error={errors.reportingManagerId ?? serverIssues.find((i) => i.field === "reportingManagerId")?.message}>
                <SelectNative {...text("reportingManagerId")}>
                  <option value="">Select manager…</option>
                  {managers.filter((m) => m.id !== employeeId).map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
                </SelectNative>
              </FormField>
              <FormField label="Employment Type" required {...field("employmentType")}>
                <SelectNative {...text("employmentType")}>{EMPLOYMENT_TYPES.map((t) => <option key={t} value={t}>{humanizeValue(t)}</option>)}</SelectNative>
              </FormField>
              <FormField label="Employment Status" hint="Becomes Active when onboarding is completed">
                <Input value={completed ? "Active" : "Pre-joining (onboarding)"} disabled readOnly />
              </FormField>
              <FormField label="Work Location" required {...field("workLocationBase")}>
                <SelectNative {...text("workLocationBase")}>
                  <option value="">Select location…</option>
                  {workLocations.map((w) => <option key={String(w.id)} value={String(w.name)}>{String(w.name)}</option>)}
                </SelectNative>
              </FormField>
              <FormField label="Work Arrangement" {...field("workArrangement")}>
                <SelectNative {...text("workArrangement")}><option value="">Not specified</option>{WORK_ARRANGEMENTS.map((w) => <option key={w} value={w}>{humanizeValue(w)}</option>)}</SelectNative>
              </FormField>
              <FormField label="Work Schedule" {...field("workScheduleId")}>
                <SelectNative {...text("workScheduleId")}>
                  <option value="">Organization default</option>
                  {workSchedules.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.name)}</option>)}
                </SelectNative>
              </FormField>
              <FormField label="Probation Period (months)" {...field("probationMonths")}>
                <Input inputMode="numeric" maxLength={2} {...text("probationMonths")} onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, "");
                  set("probationMonths", v);
                  if (form.joiningDate && v) set("probationEndDate", addMonthsToIsoDate(form.joiningDate, Number(v)) ?? "");
                }} />
              </FormField>
              <FormField label="Probation End Date" hint="Calculated from joining date; can be adjusted" {...field("probationEndDate")}><Input type="date" {...text("probationEndDate")} /></FormField>
              <FormField label="Notice Period (days)" {...field("noticePeriodDays")}><Input inputMode="numeric" maxLength={3} {...text("noticePeriodDays")} /></FormField>
              <FormField label="Company Branch (if applicable)" {...field("branch")}><Input maxLength={200} {...text("branch")} /></FormField>
            </div>
          </Section>

          <Section id="address" title="Address" issues={issuesBySection("address")}>
            <p className="mb-3 text-sm font-medium text-foreground">Current Address</p>
            {addressFields("currentAddress", completed)}
            <div className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-foreground">Permanent Address</p>
              <label className="inline-flex items-center gap-2 text-sm">
                <input type="checkbox" disabled={completed} checked={Boolean(form.permanentSameAsCurrent)} onChange={(e) => set("permanentSameAsCurrent", e.target.checked)} className="accent-[var(--primary)]" />
                Same as current address
              </label>
            </div>
            {form.permanentSameAsCurrent ? (
              <p className="text-xs text-muted-foreground">The permanent address is copied from the current address when the draft is saved.</p>
            ) : (
              addressFields("permanentAddress", completed)
            )}
          </Section>

          <Section id="emergency" title="Emergency Contact" description="Visible only to HR and Admin." issues={issuesBySection("emergency")}>
            <div className="grid gap-4 md:grid-cols-2">
              <FormField label="Contact Name" required {...field("emergencyContactName")}><Input maxLength={160} {...text("emergencyContactName")} /></FormField>
              <FormField label="Relationship" required {...field("emergencyContactRelation")}><Input maxLength={60} placeholder="e.g. Parent, Spouse, Sibling" {...text("emergencyContactRelation")} /></FormField>
              <FormField label="Primary Phone" required {...field("emergencyContactPhone")}><Input type="tel" maxLength={20} {...text("emergencyContactPhone")} /></FormField>
              <FormField label="Alternate Phone" {...field("emergencyContactAltPhone")}><Input type="tel" maxLength={20} {...text("emergencyContactAltPhone")} /></FormField>
              <FormField label="Address (only if different from the employee's)" className="md:col-span-2" {...field("emergencyContactAddress")}><Textarea rows={2} maxLength={300} {...text("emergencyContactAddress")} /></FormField>
            </div>
          </Section>

          <Section id="education" title="Educational Qualifications" description="Add each relevant qualification with its certificate. Only applicable qualifications are needed." issues={issuesBySection("education")}>
            <EducationSection ownerId={draftId} employeeId={employeeId} records={details.education} ensureOwnerId={ensureDraftId} onChanged={onDocsChanged} />
          </Section>

          <Section id="experience" title="Previous Employment & Experience" issues={issuesBySection("experience")}>
            <ExperienceSection
              ownerId={draftId}
              employeeId={employeeId}
              records={details.experience}
              experienceType={form.experienceType}
              onExperienceTypeChange={(v) => set("experienceType", v)}
              experienceTypeError={errors.experienceType}
              ensureOwnerId={ensureDraftId}
              onChanged={onDocsChanged}
            />
          </Section>

          <Section id="identity" title="Identity & Statutory Details" description="PAN is encrypted on the server and shown masked. Only the last 4 Aadhaar digits are kept; no full Aadhaar number is stored." issues={issuesBySection("identity")}>
            <div className="grid gap-4 md:grid-cols-2">
              <FormField label="PAN Number" required={employmentType !== "internship"} hint={form.panMasked ? `Saved: ${form.panMasked} (enter again only to change it)` : "Format ABCDE1234F"} error={errors.panNumber ?? serverIssues.find((i) => i.field === "panNumber")?.message}>
                <Input maxLength={10} autoComplete="off" spellCheck={false} {...text("panNumber")} onChange={(e) => set("panNumber", e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} placeholder={form.panMasked ?? "ABCDE1234F"} />
              </FormField>
              <FormField label="PAN Verification Status" hint="Based on HR review of the uploaded PAN card. No government verification is performed.">
                <Input value={documentStatusLabel(docFor("pan"))} disabled readOnly />
              </FormField>
              <FormField label="Aadhaar Last 4 Digits (optional)" {...field("aadhaarLast4")}>
                <Input inputMode="numeric" maxLength={4} autoComplete="off" {...text("aadhaarLast4")} onChange={(e) => set("aadhaarLast4", e.target.value.replace(/\D/g, ""))} />
              </FormField>
              <FormField label="UAN (if previously employed)" {...field("uanNumber")}><Input inputMode="numeric" maxLength={12} {...text("uanNumber")} /></FormField>
            </div>
            <div className="mt-5 space-y-3">{catsIn(IDENTITY_DOCS).map(slot)}</div>
          </Section>

          <Section id="documents" title="Employment Documents" description="Required documents follow company policy for this employment type." issues={issuesBySection("documents")}>
            <div className="mb-4 rounded-lg border border-border bg-muted/30 p-3">
              <p className="mb-2 text-xs font-medium text-foreground">Required documents for {humanizeValue(employmentType)} employees</p>
              <ul className="grid gap-1 text-xs sm:grid-cols-2">
                {requiredDocs.filter((c) => c.code !== "bank_proof").map((c) => {
                  const st = BANK_DOCS.includes(c.code)
                    ? (docFor("cancelled_cheque") || docFor("bank_proof") ? documentStatusLabel(docFor("cancelled_cheque") ?? docFor("bank_proof")) : "Not Uploaded")
                    : documentStatusLabel(docFor(c.code));
                  return (
                    <li key={c.code} className="flex items-center justify-between gap-2">
                      <span>{BANK_DOCS.includes(c.code) ? "Bank proof or cancelled cheque" : c.name}</span>
                      <span className={st === "Verified" ? "text-[var(--success)]" : st === "Not Uploaded" ? "text-muted-foreground" : "text-amber-600 dark:text-amber-400"}>{st}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="space-y-3">{otherDocs.map(slot)}</div>
          </Section>

          <Section id="banking" title="Bank Account" description="Account numbers are encrypted and masked. Full numbers are visible only to authorized HR and Admin." issues={issuesBySection("banking")}>
            {draftId ? (
              <EmployeeBankAccountsPanel
                employeeId={employeeId}
                onboardingId={draftId}
                initialAccounts={details.bankAccounts}
                canManage={!completed}
                canVerify={permissions.canVerify}
                canReadFull={permissions.canVerify}
                defaultHolderName={form.fullName || composeDisplayName(form)}
                onChanged={() => void onDocsChanged()}
              />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
                <span>Bank details are stored against the draft record.</span>
                <Button type="button" size="sm" variant="outline" onClick={() => void ensureDraftId()}>Create draft to add bank details</Button>
              </div>
            )}
            <div className="mt-5 space-y-3">{catsIn(BANK_DOCS).map(slot)}</div>
          </Section>

          <Section id="salary" title="Salary & Compensation" description="Amounts are in INR. Calculations use whole paise, so there is no rounding drift." issues={issuesBySection("salary")}>
            <SalarySection
              value={form.compensation}
              onChange={(next) => set("compensation", next)}
              errors={errors}
              statutoryRules={statutoryRules}
              approvedLabel={approvedLabel}
              canApprove={permissions.canApproveSalary}
              approveDisabledReason={!draftId ? "Save the draft first." : dirty ? "Save your changes before approving." : null}
              readOnly={completed}
              onApprove={async () => {
                if (!draftId) return;
                try {
                  await callAction(approveOnboardingCompensationAction(draftId));
                  const rec = await refreshDetails(draftId);
                  setFormState((f) => ({ ...f, compensation: (rec.draft_payload as OnboardingFormPayload).compensation }));
                  toast.success("Salary structure approved.");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Unable to approve salary.");
                }
              }}
            />
            {completed ? (
              <p className="mt-3 text-xs text-muted-foreground">This approved structure is now the employee&apos;s active payroll compensation. Revise salary and view history in <a className="text-primary underline" href="/hr/payroll">Payroll</a>.</p>
            ) : null}
          </Section>

          <Section id="schedule" title="Attendance & Leave" description="The employee appears in attendance and leave only after onboarding is completed. No attendance is recorded automatically.">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-lg border border-border p-3 text-sm">
                <p className="font-medium text-foreground">Work schedule</p>
                {schedule ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {String(schedule.name)} · {String(schedule.shift_start_time ?? "").slice(0, 5)}–{String(schedule.shift_end_time ?? "").slice(0, 5)}
                    {form.workScheduleId ? "" : " (organization default)"}
                  </p>
                ) : <p className="mt-1 text-xs text-muted-foreground">No schedule configured.</p>}
                <p className="mt-2 text-xs text-muted-foreground">Change the schedule in Employment Information. Shifts, grace periods and holidays are managed under Attendance settings.</p>
              </div>
              <div className="rounded-lg border border-border p-3 text-sm">
                <p className="font-medium text-foreground">Leave policy</p>
                <table className="mt-2 w-full text-xs">
                  <thead className="text-muted-foreground"><tr><th className="text-left font-normal">Leave type</th><th className="text-right font-normal">Annual quota</th><th className="text-right font-normal">First-year estimate</th></tr></thead>
                  <tbody>
                    {leaveTypes.filter((t) => t.is_active !== false && Number(t.annual_quota_days) > 0).map((t) => (
                      <tr key={String(t.code)}>
                        <td>{String(t.name)}</td>
                        <td className="text-right font-mono">{Number(t.annual_quota_days)}</td>
                        <td className="text-right font-mono">{form.joiningDate ? proRataLeaveDays(Number(t.annual_quota_days), form.joiningDate) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-[11px] text-muted-foreground">Estimate = annual quota × remaining months in the joining year. Actual balances are created by the leave module when the employee is activated.</p>
              </div>
            </div>
          </Section>

          <Section id="letters" title="Employment Letters & ID Card">
            <LettersAndIdCardSection
              employeeId={employeeId}
              employeeCode={(profileEmployee?.employee_code as string | null) ?? null}
              templates={letterTemplates}
              canManageLetters={permissions.canManageLetters}
              canGenerateCard={permissions.canGenerateCard}
            />
          </Section>

          <Section id="access" title="Role & Account Access" issues={issuesBySection("access")}>
            <div className="grid gap-4 md:grid-cols-2">
              <FormField label="Assigned Role" required {...field("targetRole")}>
                <SelectNative {...text("targetRole")}>
                  {ALL_ROLES.filter((r) => r !== "admin" || permissions.actorRole === "admin").map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                </SelectNative>
              </FormField>
              <FormField label="Official Login Email"><Input value={form.workEmail || "Set the official email above"} disabled readOnly /></FormField>
              <FormField label="Account Status"><Input value={employeeId ? "Created · password setup required at first sign-in" : "No account yet"} disabled readOnly /></FormField>
              <FormField label="Activation Eligibility">
                <Input value={employeeId ? "Activated" : permissions.canActivate ? "Complete Onboarding creates the account" : "An Admin creates the account after completion"} disabled readOnly />
              </FormField>
            </div>
            <div className="mt-4 rounded-lg border border-border p-3 text-xs">
              <p className="font-medium text-foreground">Effective permissions for {ROLE_LABELS[targetRole]} ({rolePermissions.length} actions)</p>
              <p className="mt-1 text-muted-foreground">{permissionModules.join(" · ") || "None"}</p>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              No password is stored with the employee record. When an Admin completes onboarding, a random one-time password is generated, and the employee must replace it before any module opens.
            </p>
          </Section>
        </div>
      </div>

      {/* Sticky action bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {saving ? "Saving…" : dirty ? <span className="font-medium text-amber-600 dark:text-amber-400">Unsaved changes</span> : record ? "All changes saved" : "Not saved yet"}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => {
              if (dirty && !window.confirm("Discard unsaved changes?")) return;
              setDirty(false);
              router.push("/hr");
            }}>Cancel</Button>
            {!completed ? (
              <>
                <Button type="button" variant="secondary" size="sm" disabled={saving || completing} onClick={() => void saveDraft()}>
                  <Save className="h-4 w-4" /> {saving ? "Saving…" : "Save Draft"}
                </Button>
                <Button type="button" size="sm" disabled={saving || completing} onClick={() => void complete()}>
                  {completing ? "Checking…" : permissions.canActivate ? <><UserCheck className="h-4 w-4" /> Complete Onboarding</> : <><CheckCircle2 className="h-4 w-4" /> Complete Onboarding</>}
                </Button>
              </>
            ) : null}
          </div>
        </div>
      </div>

      <ReasonDialog
        open={deleteOpen}
        title={`Delete onboarding draft${record ? `: ${String(record.full_name)}` : ""}`}
        description="Deletes the draft with its education, experience, bank details and every uploaded file in private R2. The deletion reason stays in the audit log."
        label="Deletion reason"
        confirmLabel="Delete Draft Permanently"
        confirmVariant="danger"
        onClose={() => setDeleteOpen(false)}
        onConfirm={async (reason) => {
          if (!draftId) return;
          try {
            await callAction(deleteOnboardingDraftAction(draftId, reason));
            toast.success("Draft and its files deleted.");
            setDeleteOpen(false);
            setDirty(false);
            setRecords((prev) => prev.filter((r) => String(r.id) !== draftId));
            router.push("/hr/onboarding?new=1");
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Unable to delete the draft.");
          }
        }}
      />
    </div>
  );
}
