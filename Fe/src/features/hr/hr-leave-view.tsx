"use client";

import * as React from "react";
import { Check, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { formatDate } from "@esperance/ba/shared";
import { PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { Button, Card, CardContent, CardHeader, CardTitle, Drawer, FormField, Input, SelectNative, tabButtonClass } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { adjustLeaveBalanceAction, createCompanyHolidayAction, reviewCompOffAction, reviewLeaveRequestHrAction, upsertLeaveTypeAction } from "./hrms-actions";

type Row = Record<string, unknown>;

export function HrLeaveView({
  leaveTypes,
  balances,
  leaveRequests,
  compOffs,
  holidays,
  employees
}: {
  leaveTypes: Row[];
  balances: Row[];
  leaveRequests: Row[];
  compOffs: Row[];
  holidays: Row[];
  employees: Array<{ id: string; employee_code: string; full_name: string }>;
}) {
  const [tab, setTab] = React.useState<"requests" | "balances" | "policies" | "holidays">("requests");
  const [policyDrawer, setPolicyDrawer] = React.useState(false);
  const [adjustDrawer, setAdjustDrawer] = React.useState(false);
  const [holidayDrawer, setHolidayDrawer] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const [polForm, setPolForm] = React.useState({
    code: "",
    name: "",
    isPaid: true,
    annualQuotaDays: "12",
    monthlyAccrualDays: "1",
    maxCarryForwardDays: "0",
    allowHalfDay: true,
    description: ""
  });
  const [adjForm, setAdjForm] = React.useState({
    employeeId: employees[0]?.id ?? "",
    leaveType: String(leaveTypes[0]?.code ?? "casual"),
    year: String(new Date().getFullYear()),
    daysDelta: "1",
    reason: ""
  });
  const [holForm, setHolForm] = React.useState({ holidayDate: "", name: "", holidayType: "public" as "public" | "company" | "optional", description: "" });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leave Management & Holidays"
        description="Configurable leave policies, immutable employee balance ledger, comp-off credits, and holiday calendar."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setAdjustDrawer(true)}><Plus className="h-4 w-4" /> Adjust Balance</Button>
            <Button variant="outline" size="sm" onClick={() => setHolidayDrawer(true)}><Plus className="h-4 w-4" /> Add Holiday</Button>
            <Button size="sm" onClick={() => setPolicyDrawer(true)}><Plus className="h-4 w-4" /> Leave Type / Policy</Button>
          </div>
        }
      />

      <div className="flex flex-wrap gap-1 border-b border-border pb-2">
        {([
          ["requests", `Leave & Comp-Off Queue (${leaveRequests.length + compOffs.length})`],
          ["balances", `Employee Balances (${balances.length})`],
          ["policies", `Leave Policies (${leaveTypes.length})`],
          ["holidays", `Holidays (${holidays.length})`]
        ] as const).map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)} className={tabButtonClass(tab === key)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "requests" ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle className="text-base">Leave Requests</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {leaveRequests.length === 0 ? <p className="text-sm text-muted-foreground">No leave requests recorded.</p> : leaveRequests.map((req) => {
                const emp = (req.employee ?? {}) as { full_name?: string; employee_code?: string };
                return (
                  <div key={String(req.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-xs">
                    <div>
                      <p className="font-medium text-foreground">{emp.full_name} <span className="font-mono text-muted-foreground">({emp.employee_code})</span></p>
                      <p className="text-muted-foreground">{String(req.leave_type)} · {formatDate(String(req.start_date))} to {formatDate(String(req.end_date))} ({String(req.total_days)}d)</p>
                      <p className="text-secondary-foreground mt-0.5">{String(req.reason)}</p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge value={String(req.status)} />
                      {req.status === "pending" ? (
                        <>
                          <Button size="sm" variant="ghost" onClick={async () => {
                            const ok = await callAction(reviewLeaveRequestHrAction(String(req.id), "approve"));
                            if (ok) toast.success("Leave approved.");
                          }}><Check className="h-3.5 w-3.5 text-[var(--success)]" /></Button>
                          <Button size="sm" variant="ghost" onClick={async () => {
                            const ok = await callAction(reviewLeaveRequestHrAction(String(req.id), "reject", "Declined by HR"));
                            if (ok) toast.success("Leave rejected.");
                          }}><X className="h-3.5 w-3.5 text-[var(--danger)]" /></Button>
                        </>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Compensatory Off Requests</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {compOffs.length === 0 ? <p className="text-sm text-muted-foreground">No comp-off requests yet.</p> : compOffs.map((c) => {
                const emp = (c.employee ?? {}) as { full_name?: string; employee_code?: string };
                return (
                  <div key={String(c.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-xs">
                    <div>
                      <p className="font-medium text-foreground">{emp.full_name} · {formatDate(String(c.worked_date))}</p>
                      <p className="text-muted-foreground">{String(c.hours_worked)}h worked · {String(c.days_requested)}d requested</p>
                      <p className="text-secondary-foreground">{String(c.reason)}</p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge value={String(c.status)} />
                      {c.status === "pending" ? (
                        <>
                          <Button size="sm" variant="ghost" onClick={async () => {
                            const ok = await callAction(reviewCompOffAction(String(c.id), "approved"));
                            if (ok) toast.success("Comp-Off approved & balance credited.");
                          }}><Check className="h-3.5 w-3.5 text-[var(--success)]" /></Button>
                          <Button size="sm" variant="ghost" onClick={async () => {
                            const ok = await callAction(reviewCompOffAction(String(c.id), "rejected", "Not eligible"));
                            if (ok) toast.success("Comp-Off rejected.");
                          }}><X className="h-3.5 w-3.5 text-[var(--danger)]" /></Button>
                        </>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "balances" ? (
        <Card>
          <CardContent className="p-5 overflow-x-auto">
            {balances.length === 0 ? <p className="text-sm text-muted-foreground">No leave balances initialized yet.</p> : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-2 pr-3">Employee</th>
                    <th className="py-2 pr-3">Leave Type</th>
                    <th className="py-2 pr-3">Opening</th>
                    <th className="py-2 pr-3">Accrued</th>
                    <th className="py-2 pr-3">Adjusted</th>
                    <th className="py-2 pr-3">Used</th>
                    <th className="py-2 font-semibold">Available</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {balances.map((b) => {
                    const emp = (b.employee ?? {}) as { full_name?: string; employee_code?: string };
                    const avail = Number(b.opening_balance ?? 0) + Number(b.accrued_days ?? 0) + Number(b.carry_forwarded_days ?? 0) + Number(b.adjusted_days ?? 0) - Number(b.used_days ?? 0);
                    return (
                      <tr key={String(b.id)}>
                        <td className="py-2 pr-3 font-medium">{emp.full_name} <span className="font-mono text-muted-foreground">{emp.employee_code}</span></td>
                        <td className="py-2 pr-3 capitalize">{String(b.leave_type).replace(/_/g, " ")}</td>
                        <td className="py-2 pr-3 tabular-nums">{String(b.opening_balance)}</td>
                        <td className="py-2 pr-3 tabular-nums">{String(b.accrued_days)}</td>
                        <td className="py-2 pr-3 tabular-nums">{String(b.adjusted_days)}</td>
                        <td className="py-2 pr-3 tabular-nums">{String(b.used_days)}</td>
                        <td className="py-2 font-semibold tabular-nums">{avail}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      ) : null}

      {tab === "policies" ? (
        <Card>
          <CardContent className="p-5 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="py-2 pr-3">Code</th>
                  <th className="py-2 pr-3">Name</th>
                  <th className="py-2 pr-3">Paid</th>
                  <th className="py-2 pr-3">Annual Quota</th>
                  <th className="py-2 pr-3">Monthly Accrual</th>
                  <th className="py-2">Carry Forward</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {leaveTypes.map((lt) => (
                  <tr key={String(lt.code)}>
                    <td className="py-2 pr-3 font-mono font-semibold">{String(lt.code)}</td>
                    <td className="py-2 pr-3 font-medium">{String(lt.name)}</td>
                    <td className="py-2 pr-3">{lt.is_paid ? "Paid" : "Unpaid (LOP)"}</td>
                    <td className="py-2 pr-3 tabular-nums">{String(lt.annual_quota_days)} d</td>
                    <td className="py-2 pr-3 tabular-nums">{String(lt.monthly_accrual_days)} d</td>
                    <td className="py-2 tabular-nums">{String(lt.max_carry_forward_days)} d</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : null}

      {tab === "holidays" ? (
        <Card>
          <CardContent className="p-5 space-y-2 text-xs">
            {holidays.length === 0 ? <p className="text-sm text-muted-foreground">No company holidays configured yet.</p> : holidays.map((h) => (
              <div key={String(h.id)} className="flex items-center justify-between rounded border border-border px-3 py-2">
                <div>
                  <span className="font-mono font-semibold">{formatDate(String(h.holiday_date))}</span> · <span className="font-medium text-foreground">{String(h.name)}</span>
                </div>
                <StatusBadge value={String(h.holiday_type)} />
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Drawer open={policyDrawer} onClose={() => setPolicyDrawer(false)} title="Configure Leave Type & Policy">
        <form onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            const res = await callAction(upsertLeaveTypeAction({
              code: polForm.code,
              name: polForm.name,
              isPaid: polForm.isPaid,
              annualQuotaDays: Number(polForm.annualQuotaDays || 0),
              monthlyAccrualDays: Number(polForm.monthlyAccrualDays || 0),
              maxCarryForwardDays: Number(polForm.maxCarryForwardDays || 0),
              allowHalfDay: polForm.allowHalfDay,
              description: polForm.description || null
            }));
            if (res) { toast.success("Leave policy saved."); setPolicyDrawer(false); }
          } finally { setBusy(false); }
        }} className="space-y-4">
          <FormField label="Code" required><Input required value={polForm.code} onChange={(e) => setPolForm({ ...polForm, code: e.target.value })} placeholder="maternity" /></FormField>
          <FormField label="Policy Name" required><Input required value={polForm.name} onChange={(e) => setPolForm({ ...polForm, name: e.target.value })} placeholder="Maternity Leave" /></FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Annual Quota (Days)"><Input type="number" step="0.5" value={polForm.annualQuotaDays} onChange={(e) => setPolForm({ ...polForm, annualQuotaDays: e.target.value })} /></FormField>
            <FormField label="Monthly Accrual"><Input type="number" step="0.05" value={polForm.monthlyAccrualDays} onChange={(e) => setPolForm({ ...polForm, monthlyAccrualDays: e.target.value })} /></FormField>
          </div>
          <FormField label="Max Carry Forward"><Input type="number" step="0.5" value={polForm.maxCarryForwardDays} onChange={(e) => setPolForm({ ...polForm, maxCarryForwardDays: e.target.value })} /></FormField>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={polForm.isPaid} onChange={(e) => setPolForm({ ...polForm, isPaid: e.target.checked })} /> Paid leave</label>
          <Button type="submit" disabled={busy}>Save Leave Policy</Button>
        </form>
      </Drawer>

      <Drawer open={adjustDrawer} onClose={() => setAdjustDrawer(false)} title="Adjust Employee Leave Balance">
        <form onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            const res = await callAction(adjustLeaveBalanceAction({
              employeeId: adjForm.employeeId,
              leaveType: adjForm.leaveType,
              year: Number(adjForm.year),
              daysDelta: Number(adjForm.daysDelta),
              reason: adjForm.reason
            }));
            if (res) { toast.success("Leave ledger updated."); setAdjustDrawer(false); }
          } finally { setBusy(false); }
        }} className="space-y-4">
          <FormField label="Employee" required>
            <SelectNative value={adjForm.employeeId} onChange={(e) => setAdjForm({ ...adjForm, employeeId: e.target.value })}>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>)}
            </SelectNative>
          </FormField>
          <FormField label="Leave Type" required>
            <SelectNative value={adjForm.leaveType} onChange={(e) => setAdjForm({ ...adjForm, leaveType: e.target.value })}>
              {leaveTypes.map((l) => <option key={String(l.code)} value={String(l.code)}>{String(l.name)}</option>)}
            </SelectNative>
          </FormField>
          <FormField label="Days Delta (+ credit / - debit)" required><Input required type="number" step="0.5" value={adjForm.daysDelta} onChange={(e) => setAdjForm({ ...adjForm, daysDelta: e.target.value })} /></FormField>
          <FormField label="Audit Reason" required><Input required value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} /></FormField>
          <Button type="submit" disabled={busy}>Record Adjustment</Button>
        </form>
      </Drawer>

      <Drawer open={holidayDrawer} onClose={() => setHolidayDrawer(false)} title="Add Company Holiday">
        <form onSubmit={async (e) => {
          e.preventDefault();
          const res = await callAction(createCompanyHolidayAction(holForm));
          if (res) { toast.success("Holiday added."); setHolidayDrawer(false); setHolForm({ holidayDate: "", name: "", holidayType: "public", description: "" }); }
        }} className="space-y-4">
          <FormField label="Date" required><Input required type="date" value={holForm.holidayDate} onChange={(e) => setHolForm({ ...holForm, holidayDate: e.target.value })} /></FormField>
          <FormField label="Holiday Name" required><Input required value={holForm.name} onChange={(e) => setHolForm({ ...holForm, name: e.target.value })} /></FormField>
          <FormField label="Type">
            <SelectNative value={holForm.holidayType} onChange={(e) => setHolForm({ ...holForm, holidayType: e.target.value as never })}>
              <option value="public">Public Holiday</option>
              <option value="company">Company Holiday</option>
              <option value="optional">Optional Holiday</option>
            </SelectNative>
          </FormField>
          <Button type="submit">Save Holiday</Button>
        </form>
      </Drawer>
    </div>
  );
}
