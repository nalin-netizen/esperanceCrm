"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Calculator, Check, CheckCircle2, Download, FileText, Lock, Plus, Send, ShieldAlert, X } from "lucide-react";
import { toast } from "sonner";
import { formatDate, formatInrFromPaise } from "@esperance/ba/shared";
import { PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { Button, Card, CardContent, CardHeader, CardTitle, Drawer, FormField, Input, SelectNative, tabButtonClass } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { openPrivateHrFile } from "./hr-file-helpers";
import {
  assignEmployeeCompensationAction,
  calculatePayrollPeriodAction,
  createPayrollPeriodAction,
  reviewReimbursementAction,
  transitionPayrollPeriodAction,
  updatePayrollAdjustmentAction,
  updateStatutoryRuleAction
} from "./hrms-actions";

type Row = Record<string, unknown>;

export function HrPayrollView({
  periods,
  activePeriodDetails,
  structures,
  compensations,
  statutoryRules,
  reimbursements,
  payslips,
  employees,
  canApprove,
  canPublish
}: {
  periods: Row[];
  activePeriodDetails: { period: Row; items: Row[]; payslips: Row[] } | null;
  structures: Row[];
  compensations: Row[];
  statutoryRules: Row[];
  reimbursements: Row[];
  payslips: Row[];
  employees: Array<{ id: string; employee_code: string; full_name: string }>;
  canApprove: boolean;
  canPublish: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = React.useState<"runs" | "compensation" | "reimbursements" | "statutory" | "payslips">("runs");
  const [busy, setBusy] = React.useState(false);
  const [periodDrawer, setPeriodDrawer] = React.useState(false);
  const [compDrawer, setCompDrawer] = React.useState(false);
  const [adjTarget, setAdjTarget] = React.useState<Row | null>(null);

  const now = new Date();
  const [periodForm, setPeriodForm] = React.useState({ year: String(now.getFullYear()), month: String(now.getMonth() + 1), workingDays: "22" });
  const [compForm, setCompForm] = React.useState({
    employeeId: employees[0]?.id ?? "",
    structureId: String(structures[0]?.id ?? ""),
    annualCtcRupees: "",
    effectiveFrom: now.toISOString().slice(0, 10),
    revisionReason: "Initial CTC assignment"
  });
  const [adjForm, setAdjForm] = React.useState({ bonusRupees: "0", arrearsRupees: "0", otherDeductionsRupees: "0", tdsRupees: "0", isHeld: false, holdReason: "" });

  const activePeriod = activePeriodDetails?.period ?? periods[0] ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payroll, Compensation & Payslips"
        description="Maker-checker payroll processing backed by Supabase attendance/leave records and Cloudflare R2 PDF payslips."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setCompDrawer(true)}><Plus className="h-4 w-4" /> Assign Employee CTC</Button>
            <Button size="sm" onClick={() => setPeriodDrawer(true)}><Plus className="h-4 w-4" /> New Payroll Period</Button>
          </div>
        }
      />

      <div className="flex flex-wrap gap-1 border-b border-border pb-2">
        {([
          ["runs", `Payroll Runs (${periods.length})`],
          ["compensation", `Employee Salaries (${compensations.length})`],
          ["reimbursements", `Reimbursements (${reimbursements.length})`],
          ["statutory", "Statutory Rules"],
          ["payslips", `Published Payslips (${payslips.length})`]
        ] as const).map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)} className={tabButtonClass(tab === key)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "runs" ? (
        <div className="space-y-5">
          {activePeriod ? (
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <SelectNative
                      aria-label="Select payroll period"
                      className="h-8 w-36 font-mono text-xs"
                      value={String(activePeriod.id)}
                      onChange={(e) => router.push(`/hr/payroll?periodId=${encodeURIComponent(e.target.value)}`)}
                    >
                      {periods.map((p) => (
                        <option key={String(p.id)} value={String(p.id)}>{String(p.period_code)}</option>
                      ))}
                    </SelectNative>
                    <CardTitle className="text-base">
                      ({formatDate(String(activePeriod.start_date))} – {formatDate(String(activePeriod.end_date))})
                    </CardTitle>
                  </div>
                  <p className="text-xs text-muted-foreground">Status: <StatusBadge value={String(activePeriod.status)} /></p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {!["locked", "paid", "published"].includes(String(activePeriod.status)) ? (
                    <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
                      setBusy(true);
                      try {
                        const r = await callAction(calculatePayrollPeriodAction(String(activePeriod.id)));
                        if (r) toast.success(`Calculated payroll for ${String((r as { employeesProcessed: number }).employeesProcessed)} employees.`);
                      } finally { setBusy(false); }
                    }}>
                      <Calculator className="h-4 w-4" /> Calculate Draft
                    </Button>
                  ) : null}
                  {activePeriod.status === "calculated" ? (
                    <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
                      const r = await callAction(transitionPayrollPeriodAction(String(activePeriod.id), "submit_approval"));
                      if (r) toast.success("Submitted for Admin approval.");
                    }}>
                      <Send className="h-4 w-4" /> Submit for Approval
                    </Button>
                  ) : null}
                  {canApprove && ["calculated", "pending_approval"].includes(String(activePeriod.status)) ? (
                    <Button size="sm" disabled={busy} onClick={async () => {
                      const r = await callAction(transitionPayrollPeriodAction(String(activePeriod.id), "approve"));
                      if (r) toast.success("Payroll approved.");
                    }}>
                      <Check className="h-4 w-4" /> Approve
                    </Button>
                  ) : null}
                  {canApprove && activePeriod.status === "approved" ? (
                    <Button size="sm" disabled={busy} onClick={async () => {
                      const r = await callAction(transitionPayrollPeriodAction(String(activePeriod.id), "lock"));
                      if (r) toast.success("Payroll locked permanently.");
                    }}>
                      <Lock className="h-4 w-4" /> Lock Period
                    </Button>
                  ) : null}
                  {canPublish && activePeriod.status === "locked" ? (
                    <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
                      const r = await callAction(transitionPayrollPeriodAction(String(activePeriod.id), "mark_paid"));
                      if (r) toast.success("Marked paid & reconciled approved reimbursements.");
                    }}>
                      <CheckCircle2 className="h-4 w-4" /> Mark Paid
                    </Button>
                  ) : null}
                  {canPublish && ["locked", "paid"].includes(String(activePeriod.status)) ? (
                    <Button size="sm" disabled={busy} onClick={async () => {
                      setBusy(true);
                      try {
                        const r = await callAction(transitionPayrollPeriodAction(String(activePeriod.id), "publish"));
                        if (r) toast.success("Generated PDF payslips in private R2 storage & notified employees.");
                      } finally { setBusy(false); }
                    }}>
                      <FileText className="h-4 w-4" /> {busy ? "Generating PDFs..." : "Generate & Publish R2 Payslips"}
                    </Button>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                {!activePeriodDetails || activePeriodDetails.items.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No payroll line items calculated yet. Click Calculate Draft to pull active CTCs, attendance, LOP leaves, and approved reimbursements.</p>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-muted-foreground">
                        <th className="py-2 pr-3">Employee</th>
                        <th className="py-2 pr-3">Payable / LOP</th>
                        <th className="py-2 pr-3">Gross</th>
                        <th className="py-2 pr-3">Deductions</th>
                        <th className="py-2 pr-3 font-semibold">Net Pay</th>
                        <th className="py-2 text-right">Adjust</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {activePeriodDetails.items.map((it) => {
                        const emp = (it.employee ?? {}) as { employee_code?: string; full_name?: string };
                        return (
                          <tr key={String(it.id)}>
                            <td className="py-2 pr-3 font-medium">
                              {emp.full_name} <span className="font-mono text-muted-foreground">{emp.employee_code}</span>
                              {it.calculation_notes ? <p className="text-[11px] text-amber-600">{String(it.calculation_notes)}</p> : null}
                            </td>
                            <td className="py-2 pr-3 tabular-nums">{String(it.payable_days)}d (LOP {String(it.lop_days)}d)</td>
                            <td className="py-2 pr-3 tabular-nums">{formatInrFromPaise(Number(it.gross_earnings_paise ?? 0))}</td>
                            <td className="py-2 pr-3 tabular-nums">{formatInrFromPaise(Number(it.total_deductions_paise ?? 0))}</td>
                            <td className="py-2 pr-3 font-semibold tabular-nums">{formatInrFromPaise(Number(it.net_pay_paise ?? 0))}</td>
                            <td className="py-2 text-right">
                              {!["locked", "paid", "published"].includes(String(activePeriod.status)) ? (
                                <Button size="sm" variant="ghost" onClick={() => {
                                  setAdjTarget(it);
                                  setAdjForm({
                                    bonusRupees: String(Number(it.bonus_paise ?? 0) / 100),
                                    arrearsRupees: String(Number(it.arrears_paise ?? 0) / 100),
                                    otherDeductionsRupees: String(Number(it.other_deductions_paise ?? 0) / 100),
                                    tdsRupees: String(Number(it.tds_paise ?? 0) / 100),
                                    isHeld: Boolean(it.is_held),
                                    holdReason: String(it.hold_reason ?? "")
                                  });
                                }}>Adjust</Button>
                              ) : <span className="text-muted-foreground">Locked</span>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </CardContent>
            </Card>
          ) : (
            <Card><CardContent className="p-6 text-sm text-muted-foreground">Create your first monthly Payroll Period to start calculating salaries.</CardContent></Card>
          )}
        </div>
      ) : null}

      {tab === "compensation" ? (
        <Card>
          <CardContent className="p-5 overflow-x-auto">
            {compensations.length === 0 ? <p className="text-sm text-muted-foreground">No employee compensation packages assigned yet.</p> : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-2 pr-3">Employee</th>
                    <th className="py-2 pr-3">Structure</th>
                    <th className="py-2 pr-3">Annual CTC</th>
                    <th className="py-2 pr-3">Monthly Gross</th>
                    <th className="py-2 pr-3">Effective From</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {compensations.map((c) => {
                    const emp = (c.employee ?? {}) as { employee_code?: string; full_name?: string };
                    const st = (c.structure ?? {}) as { name?: string };
                    return (
                      <tr key={String(c.id)}>
                        <td className="py-2 pr-3 font-medium">{emp.full_name} <span className="font-mono text-muted-foreground">{emp.employee_code}</span></td>
                        <td className="py-2 pr-3">{st.name ?? "Custom CTC"}</td>
                        <td className="py-2 pr-3 font-semibold tabular-nums">{formatInrFromPaise(Number(c.annual_ctc_paise ?? 0))}</td>
                        <td className="py-2 pr-3 tabular-nums">{formatInrFromPaise(Number(c.monthly_gross_paise ?? 0))}</td>
                        <td className="py-2 pr-3">{formatDate(String(c.effective_from))}</td>
                        <td className="py-2"><StatusBadge value={c.is_active ? "active" : "inactive"} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      ) : null}

      {tab === "reimbursements" ? (
        <Card>
          <CardContent className="p-5 space-y-3">
            {reimbursements.length === 0 ? <p className="text-sm text-muted-foreground">No reimbursement claims submitted yet.</p> : reimbursements.map((r) => {
              const emp = (r.employee ?? {}) as { full_name?: string; employee_code?: string };
              return (
                <div key={String(r.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-xs">
                  <div>
                    <p className="font-medium text-foreground">{emp.full_name} · {String(r.category).replace(/_/g, " ")} · <span className="font-semibold tabular-nums">{formatInrFromPaise(Number(r.amount_paise ?? 0))}</span></p>
                    <p className="text-muted-foreground">{formatDate(String(r.expense_date))} · {String(r.description)}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {r.receipt_file_id ? (
                      <Button size="sm" variant="ghost" onClick={() => openPrivateHrFile(String(r.receipt_file_id))} title="View Receipt"><Download className="h-3.5 w-3.5" /></Button>
                    ) : null}
                    <StatusBadge value={String(r.status)} />
                    {r.status === "pending" ? (
                      <>
                        <Button size="sm" variant="ghost" onClick={async () => {
                          const ok = await callAction(reviewReimbursementAction(String(r.id), "approved"));
                          if (ok) toast.success("Claim approved for next payroll run.");
                        }}><Check className="h-3.5 w-3.5 text-[var(--success)]" /></Button>
                        <Button size="sm" variant="ghost" onClick={async () => {
                          const ok = await callAction(reviewReimbursementAction(String(r.id), "rejected", "Incomplete receipt"));
                          if (ok) toast.success("Claim rejected.");
                        }}><X className="h-3.5 w-3.5 text-[var(--danger)]" /></Button>
                      </>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      {tab === "statutory" ? (
        <div className="space-y-4">
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            <span>Statutory deductions (EPF, ESIC, PT, TDS) remain disabled until an authorized Admin verifies company registration thresholds and enables each rule explicitly.</span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {statutoryRules.map((rule) => (
              <Card key={String(rule.rule_code)}>
                <CardHeader className="flex flex-row items-center justify-between">
                  <CardTitle className="text-sm">{String(rule.name)}</CardTitle>
                  <StatusBadge value={rule.is_enabled && rule.is_configured_by_admin ? "active" : "inactive"} />
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  <p className="text-muted-foreground">{String(rule.legal_disclaimer)}</p>
                  <pre className="rounded bg-muted/60 p-2 font-mono text-[11px] overflow-x-auto">{JSON.stringify(rule.config, null, 2)}</pre>
                  {canApprove ? (
                    <Button size="sm" variant="outline" onClick={async () => {
                      const nextEnabled = !Boolean(rule.is_enabled);
                      const ok = await callAction(updateStatutoryRuleAction(String(rule.rule_code), {
                        config: (rule.config ?? {}) as Record<string, unknown>,
                        isEnabled: nextEnabled
                      }));
                      if (ok) toast.success(`${String(rule.rule_code)} ${nextEnabled ? "enabled" : "disabled"}.`);
                    }}>
                      {rule.is_enabled ? "Disable Rule" : "Confirm & Enable"}
                    </Button>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      ) : null}

      {tab === "payslips" ? (
        <Card>
          <CardContent className="p-5 overflow-x-auto">
            {payslips.length === 0 ? <p className="text-sm text-muted-foreground">No payslips published yet.</p> : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-2 pr-3">Payslip No</th>
                    <th className="py-2 pr-3">Employee</th>
                    <th className="py-2 pr-3">Period</th>
                    <th className="py-2 pr-3">Net Pay</th>
                    <th className="py-2 text-right">PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {payslips.map((ps) => {
                    const emp = (ps.employee ?? {}) as { full_name?: string; employee_code?: string };
                    const snap = (ps.snapshot ?? {}) as { net_pay_paise?: number };
                    return (
                      <tr key={String(ps.id)}>
                        <td className="py-2 pr-3 font-mono font-semibold">{String(ps.payslip_number)}</td>
                        <td className="py-2 pr-3">{emp.full_name} ({emp.employee_code})</td>
                        <td className="py-2 pr-3 font-mono">{String(ps.period_code)}</td>
                        <td className="py-2 pr-3 font-semibold tabular-nums">{formatInrFromPaise(Number(snap.net_pay_paise ?? 0))}</td>
                        <td className="py-2 text-right">
                          {ps.file_id ? (
                            <Button size="sm" variant="outline" onClick={() => openPrivateHrFile(String(ps.file_id))}>
                              <Download className="h-3.5 w-3.5" /> PDF
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      ) : null}

      <Drawer open={periodDrawer} onClose={() => setPeriodDrawer(false)} title="Create Monthly Payroll Period">
        <form onSubmit={async (e) => {
          e.preventDefault();
          const res = await callAction(createPayrollPeriodAction({
            year: Number(periodForm.year),
            month: Number(periodForm.month),
            workingDays: Number(periodForm.workingDays || 22)
          }));
          if (res) { toast.success("Payroll period created."); setPeriodDrawer(false); }
        }} className="space-y-4">
          <FormField label="Year" required><Input required type="number" value={periodForm.year} onChange={(e) => setPeriodForm({ ...periodForm, year: e.target.value })} /></FormField>
          <FormField label="Month (1-12)" required><Input required type="number" min={1} max={12} value={periodForm.month} onChange={(e) => setPeriodForm({ ...periodForm, month: e.target.value })} /></FormField>
          <FormField label="Working Days"><Input type="number" value={periodForm.workingDays} onChange={(e) => setPeriodForm({ ...periodForm, workingDays: e.target.value })} /></FormField>
          <Button type="submit">Create Period</Button>
        </form>
      </Drawer>

      <Drawer open={compDrawer} onClose={() => setCompDrawer(false)} title="Assign / Revise Employee CTC">
        <form onSubmit={async (e) => {
          e.preventDefault();
          const res = await callAction(assignEmployeeCompensationAction({
            employeeId: compForm.employeeId,
            structureId: compForm.structureId || null,
            annualCtcRupees: Number(compForm.annualCtcRupees),
            effectiveFrom: compForm.effectiveFrom,
            revisionReason: compForm.revisionReason
          }));
          if (res) { toast.success("Compensation saved."); setCompDrawer(false); }
        }} className="space-y-4">
          <FormField label="Employee" required>
            <SelectNative value={compForm.employeeId} onChange={(e) => setCompForm({ ...compForm, employeeId: e.target.value })}>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>)}
            </SelectNative>
          </FormField>
          <FormField label="Salary Structure">
            <SelectNative value={compForm.structureId} onChange={(e) => setCompForm({ ...compForm, structureId: e.target.value })}>
              {structures.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.name)}</option>)}
            </SelectNative>
          </FormField>
          <FormField label="Annual CTC (INR)" required><Input required type="number" min={0} value={compForm.annualCtcRupees} onChange={(e) => setCompForm({ ...compForm, annualCtcRupees: e.target.value })} placeholder="600000" /></FormField>
          <FormField label="Effective From" required><Input required type="date" value={compForm.effectiveFrom} onChange={(e) => setCompForm({ ...compForm, effectiveFrom: e.target.value })} /></FormField>
          <FormField label="Revision / Approval Reason" required><Input required value={compForm.revisionReason} onChange={(e) => setCompForm({ ...compForm, revisionReason: e.target.value })} /></FormField>
          <Button type="submit">Assign CTC Structure</Button>
        </form>
      </Drawer>

      <Drawer open={Boolean(adjTarget)} onClose={() => setAdjTarget(null)} title="Adjust Payroll Item">
        <form onSubmit={async (e) => {
          e.preventDefault();
          if (!adjTarget) return;
          const res = await callAction(updatePayrollAdjustmentAction(String(adjTarget.id), {
            bonusRupees: Number(adjForm.bonusRupees || 0),
            arrearsRupees: Number(adjForm.arrearsRupees || 0),
            otherDeductionsRupees: Number(adjForm.otherDeductionsRupees || 0),
            tdsRupees: Number(adjForm.tdsRupees || 0),
            isHeld: adjForm.isHeld,
            holdReason: adjForm.holdReason || null
          }));
          if (res) { toast.success("Payroll item recalculated."); setAdjTarget(null); }
        }} className="space-y-4">
          <FormField label="Bonus / Incentive (INR)"><Input type="number" min={0} value={adjForm.bonusRupees} onChange={(e) => setAdjForm({ ...adjForm, bonusRupees: e.target.value })} /></FormField>
          <FormField label="Arrears (INR)"><Input type="number" min={0} value={adjForm.arrearsRupees} onChange={(e) => setAdjForm({ ...adjForm, arrearsRupees: e.target.value })} /></FormField>
          <FormField label="TDS Withholding (INR)"><Input type="number" min={0} value={adjForm.tdsRupees} onChange={(e) => setAdjForm({ ...adjForm, tdsRupees: e.target.value })} /></FormField>
          <FormField label="Other Deduction (INR)"><Input type="number" min={0} value={adjForm.otherDeductionsRupees} onChange={(e) => setAdjForm({ ...adjForm, otherDeductionsRupees: e.target.value })} /></FormField>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={adjForm.isHeld} onChange={(e) => setAdjForm({ ...adjForm, isHeld: e.target.checked })} /> Hold Salary Payout</label>
          <Button type="submit">Save Adjustment</Button>
        </form>
      </Drawer>
    </div>
  );
}
