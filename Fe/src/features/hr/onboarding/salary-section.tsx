"use client";

import * as React from "react";
import { CheckCircle2, Plus, Trash2 } from "lucide-react";
import {
  calculateCompensation,
  formatPaiseAsInr,
  type OnboardingCompensationDraft,
  type OnboardingSalaryComponent
} from "@esperance/ba/shared";
import { Button, FormField, Input, SelectNative } from "@/components/ui/primitives";

export const DEFAULT_COMPONENTS: OnboardingSalaryComponent[] = [
  { code: "BASIC", name: "Basic Salary", type: "earning", frequency: "monthly", amount: "" },
  { code: "HRA", name: "House Rent Allowance", type: "earning", frequency: "monthly", amount: "" },
  { code: "SPECIAL", name: "Special Allowance", type: "earning", frequency: "monthly", amount: "" },
  { code: "CONVEYANCE", name: "Conveyance Allowance", type: "earning", frequency: "monthly", amount: "" },
  { code: "OTHER_ALLOWANCES", name: "Other Allowances", type: "earning", frequency: "monthly", amount: "" }
];

const TYPE_LABEL: Record<OnboardingSalaryComponent["type"], string> = {
  earning: "Earning",
  deduction: "Employee deduction",
  employer_contribution: "Employer contribution"
};

const SUGGESTIONS: Array<Omit<OnboardingSalaryComponent, "amount">> = [
  { code: "FIXED_INCENTIVE", name: "Fixed Incentive", type: "earning", frequency: "monthly" },
  { code: "VARIABLE_INCENTIVE", name: "Variable Incentive (annual target)", type: "earning", frequency: "annual" },
  { code: "EPF_EMPLOYEE", name: "Employee Provident Fund", type: "deduction", frequency: "monthly" },
  { code: "ESI_EMPLOYEE", name: "ESI (Employee)", type: "deduction", frequency: "monthly" },
  { code: "PROFESSIONAL_TAX", name: "Professional Tax", type: "deduction", frequency: "monthly" },
  { code: "TDS", name: "TDS (estimate)", type: "deduction", frequency: "monthly" },
  { code: "EPF_EMPLOYER", name: "Employer Provident Fund", type: "employer_contribution", frequency: "monthly" },
  { code: "ESI_EMPLOYER", name: "Employer ESI", type: "employer_contribution", frequency: "monthly" },
  { code: "GRATUITY", name: "Gratuity Provision", type: "employer_contribution", frequency: "annual" },
  { code: "INSURANCE", name: "Group Insurance", type: "employer_contribution", frequency: "annual" }
];

export function SalarySection({
  value,
  onChange,
  errors,
  statutoryRules,
  approvedLabel,
  canApprove,
  approveDisabledReason,
  onApprove,
  readOnly
}: {
  value: OnboardingCompensationDraft | undefined;
  onChange: (next: OnboardingCompensationDraft) => void;
  errors: Record<string, string>;
  statutoryRules: Array<Record<string, unknown>>;
  approvedLabel: string | null;
  canApprove: boolean;
  approveDisabledReason: string | null;
  onApprove: () => void;
  readOnly: boolean;
}) {
  const comp = value ?? {};
  const components = comp.components ?? [];
  const totals = calculateCompensation(components);
  const setComponents = (next: OnboardingSalaryComponent[]) => onChange({ ...comp, components: next, currency: "INR", payFrequency: "monthly" });
  const update = (i: number, patch: Partial<OnboardingSalaryComponent>) =>
    setComponents(components.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));
  const unused = SUGGESTIONS.filter((s) => !components.some((c) => c.code === s.code));
  const [suggestion, setSuggestion] = React.useState("");

  const enabledRules = statutoryRules.filter((r) => r.is_enabled);

  return (
    <div className="space-y-5">
      <div className="grid gap-4 md:grid-cols-2">
        <FormField label="Compensation Effective Date" required error={errors["compensation.effectiveFrom"]}>
          <Input type="date" disabled={readOnly} value={comp.effectiveFrom ?? ""} onChange={(e) => onChange({ ...comp, effectiveFrom: e.target.value })} />
        </FormField>
        <div className="grid grid-cols-2 gap-4">
          <FormField label="Currency"><Input value="INR" disabled readOnly /></FormField>
          <FormField label="Pay Frequency"><Input value="Monthly" disabled readOnly /></FormField>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Component</th>
              <th className="px-3 py-2 font-medium">Type</th>
              <th className="px-3 py-2 font-medium">Frequency</th>
              <th className="px-3 py-2 text-right font-medium">Amount (₹)</th>
              <th className="w-10 px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {components.map((c, i) => (
              <tr key={`${c.code}-${i}`} className="border-t border-border">
                <td className="px-3 py-1.5">
                  <Input aria-label="Component name" disabled={readOnly} value={c.name} maxLength={80} onChange={(e) => update(i, { name: e.target.value })} />
                  {errors[`compensation.components.${i}.name`] ? <p className="mt-1 text-xs text-[var(--danger)]">{errors[`compensation.components.${i}.name`]}</p> : null}
                </td>
                <td className="px-3 py-1.5">
                  <SelectNative aria-label="Component type" disabled={readOnly} value={c.type} onChange={(e) => update(i, { type: e.target.value as OnboardingSalaryComponent["type"] })}>
                    {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </SelectNative>
                </td>
                <td className="px-3 py-1.5">
                  <SelectNative aria-label="Frequency" disabled={readOnly} value={c.frequency} onChange={(e) => update(i, { frequency: e.target.value as OnboardingSalaryComponent["frequency"] })}>
                    <option value="monthly">Monthly</option>
                    <option value="annual">Annual</option>
                  </SelectNative>
                </td>
                <td className="px-3 py-1.5">
                  <Input
                    aria-label={`${c.name} amount`}
                    disabled={readOnly}
                    inputMode="decimal"
                    className="text-right font-mono"
                    value={c.amount}
                    placeholder="0"
                    onChange={(e) => update(i, { amount: e.target.value.replace(/[^\d.]/g, "") })}
                  />
                  {errors[`compensation.components.${i}.amount`] ? <p className="mt-1 text-xs text-[var(--danger)]">{errors[`compensation.components.${i}.amount`]}</p> : null}
                </td>
                <td className="px-3 py-1.5">
                  {!readOnly ? (
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${c.name}`} onClick={() => setComponents(components.filter((_, idx) => idx !== i))}>
                      <Trash2 className="text-[var(--danger)]" />
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {errors["compensation.components"] ? <p className="text-xs text-[var(--danger)]" role="alert">{errors["compensation.components"]}</p> : null}

      {!readOnly ? (
        <div className="flex flex-wrap items-end gap-2">
          {components.length === 0 ? (
            <Button type="button" size="sm" variant="outline" onClick={() => setComponents(DEFAULT_COMPONENTS)}>
              <Plus className="h-4 w-4" /> Start with standard earnings
            </Button>
          ) : null}
          <SelectNative aria-label="Add salary component" className="w-auto" value={suggestion} onChange={(e) => setSuggestion(e.target.value)}>
            <option value="">Add a component…</option>
            {unused.map((s) => <option key={s.code} value={s.code}>{s.name} ({TYPE_LABEL[s.type]})</option>)}
            <option value="__custom">Custom component</option>
          </SelectNative>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!suggestion}
            onClick={() => {
              const s = SUGGESTIONS.find((x) => x.code === suggestion);
              setComponents([...components, s ? { ...s, amount: "" } : { code: `CUSTOM_${components.length + 1}`, name: "", type: "earning", frequency: "monthly", amount: "" }]);
              setSuggestion("");
            }}
          >
            <Plus className="h-4 w-4" /> Add
          </Button>
        </div>
      ) : null}

      <p className="text-xs text-muted-foreground">
        {enabledRules.length === 0
          ? "No statutory deduction rules are enabled in Payroll settings, so nothing is deducted automatically. Add employee deductions only where they apply to this employee."
          : `Payroll applies the enabled statutory rules (${enabledRules.map((r) => String(r.rule_code)).join(", ")}) at payroll run. Deductions entered here are an estimate for the net-pay preview.`}
      </p>

      <dl className="grid gap-3 rounded-lg border border-border bg-muted/30 p-4 text-sm sm:grid-cols-2 lg:grid-cols-4" aria-label="Salary calculation">
        <div><dt className="text-xs text-muted-foreground">Monthly gross</dt><dd className="font-mono font-semibold text-foreground" data-testid="monthly-gross">{formatPaiseAsInr(totals.monthlyGrossPaise)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Monthly employee deductions</dt><dd className="font-mono text-foreground" data-testid="monthly-deductions">{formatPaiseAsInr(totals.monthlyDeductionsPaise)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Estimated monthly net</dt><dd className="font-mono font-semibold text-foreground" data-testid="monthly-net">{formatPaiseAsInr(totals.monthlyNetPaise)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Employer contributions / month</dt><dd className="font-mono text-foreground">{formatPaiseAsInr(totals.monthlyEmployerContributionPaise)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Annual gross</dt><dd className="font-mono text-foreground" data-testid="annual-gross">{formatPaiseAsInr(totals.annualGrossPaise)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Annual variable earnings</dt><dd className="font-mono text-foreground">{formatPaiseAsInr(totals.annualVariableEarningsPaise)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Annual employer contributions</dt><dd className="font-mono text-foreground">{formatPaiseAsInr(totals.annualEmployerContributionPaise)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Annual CTC</dt><dd className="font-mono font-semibold text-primary" data-testid="annual-ctc">{formatPaiseAsInr(totals.annualCtcPaise)}</dd></div>
      </dl>
      {totals.monthlyNetPaise < 0 ? <p className="text-xs text-[var(--danger)]" role="alert">Deductions exceed monthly gross. Check the amounts.</p> : null}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
        <div className="text-sm">
          <p className="font-medium text-foreground">Compensation approval</p>
          {approvedLabel ? (
            <p className="flex items-center gap-1 text-xs text-[var(--success)]"><CheckCircle2 className="h-3.5 w-3.5" /> {approvedLabel}</p>
          ) : (
            <p className="text-xs text-muted-foreground">Not approved. Any change to the structure after approval needs approval again.</p>
          )}
        </div>
        {canApprove && !approvedLabel ? (
          <Button type="button" size="sm" onClick={onApprove} disabled={Boolean(approveDisabledReason)} title={approveDisabledReason ?? undefined}>
            <CheckCircle2 className="h-4 w-4" /> Approve Salary Structure
          </Button>
        ) : null}
        {!canApprove && !approvedLabel ? <p className="text-xs text-muted-foreground">An Admin approves salary structures.</p> : null}
        {approveDisabledReason && canApprove && !approvedLabel ? <p className="w-full text-xs text-muted-foreground">{approveDisabledReason}</p> : null}
      </div>
    </div>
  );
}
