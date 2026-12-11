"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Info } from "lucide-react";
import { toast } from "sonner";
import { registerProspectSchema, routes, type LeadRecord } from "@esperance/ba/shared";
import type { LeadServiceItem } from "@esperance/ba";
import { PageHeader } from "@/components/shared/kpi-card";
import { Button, Card, CardContent, CardHeader, CardTitle, FormField, Input, SelectNative, Textarea } from "@/components/ui/primitives";
import { ServicePicker, type ServicePickerValue, useSelectableServices } from "@/features/services/service-picker";
import { registerProspectAction } from "./actions";

import { callAction } from "@/lib/action-result";
const STEPS = [
  "1. Company Information",
  "2. Client Requirements",
  "3. Qualification",
  "4. Review & Register"
];

export function ProspectWizard({
  availableLeads,
  preselectedLead,
  preselectedServices = []
}: {
  availableLeads: LeadRecord[];
  preselectedLead?: LeadRecord | null;
  preselectedServices?: LeadServiceItem[];
}) {
  const router = useRouter();
  const { items: catalogue } = useSelectableServices();
  const [step, setStep] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);

  const initialServiceIds = preselectedServices
    .map((s) => s.serviceId)
    .filter((id): id is string => Boolean(id));
  const initialPrimaryId = preselectedServices.find((s) => s.isPrimary)?.serviceId ?? initialServiceIds[0] ?? null;
  const initialOther = preselectedServices
    .filter((s) => s.isOther)
    .map((s) => s.serviceName.replace(/^Other:\s*/i, ""))
    .join(", ");
  const initialBudgetTotal = preselectedServices.reduce((acc, s) => acc + (s.budgetPaise ?? 0), 0);
  const initialTimeline = preselectedServices.find((s) => s.expectedTimeline)?.expectedTimeline ?? "Q1 2027";
  const initialScope = preselectedServices
    .map((s) => s.requirements)
    .filter(Boolean)
    .join("\n");

  const [servicePicker, setServicePicker] = React.useState<ServicePickerValue>({
    serviceIds: initialServiceIds,
    primaryId: initialPrimaryId
  });
  const [customServiceText, setCustomServiceText] = React.useState(initialOther);

  const [form, setForm] = React.useState({
    existingLeadId: preselectedLead?.id ?? "",
    companyName: preselectedLead?.company_name ?? "",
    contactPerson: preselectedLead?.contact_name ?? "",
    phone: preselectedLead?.phone ?? "",
    email: preselectedLead?.email ?? "",
    website: preselectedLead?.website ?? "",
    industry: preselectedLead?.industry ?? "",
    city: preselectedLead?.city ?? "",
    country: preselectedLead?.country ?? "India",
    businessObjectives: preselectedServices.find((s) => s.objectives)?.objectives ?? "",
    scopeSummary: initialScope,
    budgetInr: initialBudgetTotal > 0 ? String(Math.round(initialBudgetTotal / 100)) : "",
    expectedTimeline: initialTimeline,
    requirementNotes: "",
    leadStatus: (preselectedLead?.status ?? "warm") as "cold" | "warm" | "hot",
    interested: preselectedLead?.interested ?? true,
    callOutcome: "interested" as const,
    followUpAt: "",
    nextActionNotes: ""
  });

  const handleSelectLead = (leadId: string) => {
    const found = availableLeads.find((l) => l.id === leadId);
    if (!found) {
      setForm((f) => ({ ...f, existingLeadId: "" }));
      return;
    }
    const leadSvcs = found.services ?? [];
    const sIds = leadSvcs.map((s) => s.serviceId).filter((id): id is string => Boolean(id));
    setServicePicker({
      serviceIds: sIds,
      primaryId: leadSvcs.find((s) => s.isPrimary)?.serviceId ?? sIds[0] ?? null
    });
    setForm((f) => ({
      ...f,
      existingLeadId: found.id,
      companyName: found.company_name,
      contactPerson: found.contact_name,
      phone: found.phone ?? "",
      email: found.email ?? "",
      website: found.website ?? "",
      industry: found.industry ?? "",
      city: found.city ?? "",
      country: found.country ?? "India",
      leadStatus: found.status,
      interested: found.interested
    }));
  };

  const resolvedServiceNames = React.useMemo(() => {
    const byId = new Map(catalogue.map((s) => [s.id, s.name]));
    const picked = servicePicker.serviceIds.map((id) => byId.get(id)).filter((n): n is string => Boolean(n));
    const extras = customServiceText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return [...new Set([...picked, ...extras])];
  }, [catalogue, servicePicker.serviceIds, customServiceText]);

  const handleRegister = async () => {
    if (submitting) return;

    const rawBudget = form.budgetInr.trim();
    const budgetNum = rawBudget === "" ? null : Number(rawBudget);
    if (budgetNum !== null && (!Number.isFinite(budgetNum) || budgetNum < 0)) {
      toast.error("Please enter a valid non-negative estimated budget in INR.");
      return;
    }

    let followUpAt: string | null = null;
    if (form.followUpAt) {
      const dt = new Date(form.followUpAt);
      if (Number.isNaN(dt.getTime())) {
        toast.error("Please select a valid follow-up date and time.");
        return;
      }
      followUpAt = dt.toISOString();
    }

    const parsed = registerProspectSchema.safeParse({
      existingLeadId: form.existingLeadId || null,
      companyName: form.companyName,
      contactPerson: form.contactPerson,
      phone: form.phone || null,
      email: form.email || "",
      website: form.website || null,
      industry: form.industry || null,
      city: form.city || null,
      country: form.country,
      interestedServices: resolvedServiceNames,
      serviceIds: servicePicker.serviceIds,
      businessObjectives: form.businessObjectives || null,
      scopeSummary: form.scopeSummary,
      budgetPaise: budgetNum !== null ? Math.round(budgetNum * 100) : null,
      expectedTimeline: form.expectedTimeline || null,
      requirementNotes: form.requirementNotes || null,
      leadStatus: form.leadStatus,
      interested: form.interested,
      callOutcome: form.callOutcome,
      followUpAt,
      nextActionNotes: form.nextActionNotes || null
    });

    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Please complete all required client registration fields.");
      return;
    }

    setSubmitting(true);
    try {
      const client = await callAction(registerProspectAction(parsed.data));
      toast.success(`Prospect ${client.client_code} registered.`);
      router.push(routes.client({ id: client.id, code: client.client_code }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Prospect registration failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader
        title="Register Prospective Client"
        description="Capture company information, requirements, and qualification prior to commercial closure."
      />

      <div className="flex items-start gap-2.5 rounded-[8px] border border-[var(--success-border)] bg-[var(--success-bg)] p-3 text-xs text-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <span>
          Initial client registration creates a <strong>Prospective Client</strong> record and preserves your SDR source attribution. It does not mark any deal Won or activate commercial billing.
        </span>
      </div>

      {/* Compact Step Indicator */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {STEPS.map((label, idx) => (
          <button
            key={label}
            type="button"
            onClick={() => idx <= step && setStep(idx)}
            className={`rounded-[6px] border px-3 py-2 text-left text-xs font-medium transition-colors ${
              idx === step
                ? "border-primary bg-accent text-accent-foreground"
                : idx < step
                  ? "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success)]"
                  : "border-border bg-card text-muted-foreground"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <Card>
        <CardHeader><CardTitle>{STEPS[step]}</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {step === 0 ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Prefill from Existing Lead" className="sm:col-span-2">
                <SelectNative value={form.existingLeadId} onChange={(e) => handleSelectLead(e.target.value)}>
                  <option value="">— Create new lead automatically —</option>
                  {availableLeads.map((l) => (
                    <option key={l.id} value={l.id}>{l.lead_code} · {l.company_name} ({l.contact_name})</option>
                  ))}
                </SelectNative>
              </FormField>
              <FormField label="Company Name" required>
                <Input value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} required />
              </FormField>
              <FormField label="Primary Contact Person" required>
                <Input value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value })} required />
              </FormField>
              <FormField label="Phone">
                <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </FormField>
              <FormField label="Email">
                <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </FormField>
              <FormField label="Industry">
                <Input value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} />
              </FormField>
              <FormField label="City">
                <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
              </FormField>
            </div>
          ) : null}

          {step === 1 ? (
            <div className="space-y-4">
              <FormField label="Interested Catalogue Services" hint="Pre-populated from lead when linked; pick from active services">
                <ServicePicker value={servicePicker} onChange={setServicePicker} />
              </FormField>
              <FormField label="Additional / Custom Services" hint="Optional comma-separated custom scope items">
                <Input
                  value={customServiceText}
                  onChange={(e) => setCustomServiceText(e.target.value)}
                  placeholder="Optional custom deliverables not yet in catalogue"
                />
              </FormField>
              <FormField label="Requirement Summary" required>
                <Textarea
                  value={form.scopeSummary}
                  onChange={(e) => setForm({ ...form, scopeSummary: e.target.value })}
                  placeholder="Describe business objectives, deliverables, and pain points..."
                />
              </FormField>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Estimated Budget (INR)">
                  <Input type="number" min={0} placeholder="500000" value={form.budgetInr} onChange={(e) => setForm({ ...form, budgetInr: e.target.value })} />
                </FormField>
                <FormField label="Expected Timeline">
                  <Input value={form.expectedTimeline} onChange={(e) => setForm({ ...form, expectedTimeline: e.target.value })} />
                </FormField>
              </div>
              <FormField label="Additional Requirement Notes">
                <Textarea value={form.requirementNotes} onChange={(e) => setForm({ ...form, requirementNotes: e.target.value })} />
              </FormField>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Lead Status">
                <SelectNative value={form.leadStatus} onChange={(e) => setForm({ ...form, leadStatus: e.target.value as "cold" | "warm" | "hot" })}>
                  <option value="warm">Warm</option>
                  <option value="hot">Hot</option>
                  <option value="cold">Cold</option>
                </SelectNative>
              </FormField>
              <FormField label="Call Outcome">
                <SelectNative value={form.callOutcome} onChange={(e) => setForm({ ...form, callOutcome: e.target.value as typeof form.callOutcome })}>
                  <option value="interested">Interested</option>
                  <option value="connected">Connected</option>
                  <option value="callback">Callback</option>
                </SelectNative>
              </FormField>
              <FormField label="Next Follow-Up">
                <Input type="datetime-local" value={form.followUpAt} onChange={(e) => setForm({ ...form, followUpAt: e.target.value })} />
              </FormField>
              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={form.interested}
                    onChange={(e) => setForm({ ...form, interested: e.target.checked })}
                    className="accent-primary"
                  />
                  Interested (moves to Hot queue)
                </label>
              </div>
              <FormField label="Next Action Notes" className="sm:col-span-2">
                <Textarea value={form.nextActionNotes} onChange={(e) => setForm({ ...form, nextActionNotes: e.target.value })} />
              </FormField>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="space-y-3 rounded-[8px] border border-border bg-background p-4 text-xs">
              <div className="flex items-center gap-2 font-semibold text-primary">
                <CheckCircle2 className="h-4 w-4" />
                Review Prospective Client Details
              </div>
              <p><strong>Company:</strong> {form.companyName} · Contact: {form.contactPerson}</p>
              <p><strong>Services:</strong> {resolvedServiceNames.join(", ") || "Carried over from Lead"}</p>
              <p><strong>Scope:</strong> {form.scopeSummary || "Pending"}</p>
              <p><strong>Lifecycle Status:</strong> Prospective Client (`prospect`)</p>
            </div>
          ) : null}

          <div className="flex items-center justify-between border-t border-border pt-4">
            <Button variant="outline" size="sm" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>Back</Button>
            {step < 3 ? (
              <Button size="sm" onClick={() => setStep((s) => s + 1)}>Continue</Button>
            ) : (
              <Button size="sm" disabled={submitting} onClick={handleRegister}>
                {submitting ? "Registering..." : "Register Prospect"}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
