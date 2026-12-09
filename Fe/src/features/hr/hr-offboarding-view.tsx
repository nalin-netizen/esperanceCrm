"use client";

import * as React from "react";
import Link from "next/link";
import { Check, CheckCircle2, FileText, Laptop, LogOut, Plus, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { formatDate, formatInrFromPaise } from "@esperance/ba/shared";
import { PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { Button, Card, CardContent, CardHeader, CardTitle, Drawer, FormField, Input, SelectNative, Textarea, tabButtonClass } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { openPrivateHrFile } from "./hr-file-helpers";
import {
  assignAssetAction,
  assignTrainingAction,
  createAppraisalAction,
  createAssetAction,
  generateFinalSettlementAction,
  returnAssetAction,
  submitProbationReviewAction,
  submitResignationAction,
  toggleExitChecklistItemAction,
  transitionResignationAction
} from "./hrms-actions";

type Row = Record<string, unknown>;

export function HrOffboardingView({
  assetsData,
  lifecycleData,
  resignations,
  resignationDetail,
  employees,
  canManageRoles
}: {
  assetsData: { assets: Row[]; assignments: Row[] };
  lifecycleData: { probationReviews: Row[]; appraisals: Row[]; trainings: Row[] };
  resignations: Row[];
  resignationDetail: {
    resignation: Row;
    checklist: Row[];
    settlement: Row | null;
    blockers: { activeLeadsCount: number; activeClientsCount: number; unreturnedAssetsCount: number };
  } | null;
  employees: Array<{ id: string; employee_code: string; full_name: string }>;
  canManageRoles: boolean;
}) {
  const [tab, setTab] = React.useState<"offboarding" | "assets" | "reviews">("offboarding");
  const [assetDrawer, setAssetDrawer] = React.useState(false);
  const [assignDrawer, setAssignDrawer] = React.useState(false);
  const [resigDrawer, setResigDrawer] = React.useState(false);
  const [reviewDrawer, setReviewDrawer] = React.useState(false);
  const [fnfDrawer, setFnfDrawer] = React.useState(false);

  const [assetForm, setAssetForm] = React.useState({ assetTag: "", name: "", category: "laptop", serialNumber: "", model: "", purchaseValueRupees: "" });
  const [assignForm, setAssignForm] = React.useState({ assetId: "", employeeId: employees[0]?.id ?? "", issueCondition: "Good" });
  const [resigForm, setResigForm] = React.useState({ employeeId: employees[0]?.id ?? "", requestedLastWorkingDay: "", reasonCategory: "career_growth", comments: "" });
  const [revForm, setRevForm] = React.useState({ kind: "probation" as "probation" | "appraisal" | "training", employeeId: employees[0]?.id ?? "", summary: "", recommendation: "confirm" as "confirm" | "extend" | "terminate", cycleName: "Annual 2026", rating: "4.0", title: "" });
  const [fnfForm, setFnfForm] = React.useState({ proratedSalaryRupees: "0", leaveEncashmentRupees: "0", bonusArrearsRupees: "0", deductionsRecoveryRupees: "0", approveAndStorePdf: true, notes: "" });

  const availableAssets = assetsData.assets.filter((a) => a.status === "available");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Assets, Reviews & Offboarding"
        description="Company assets lifecycle, probation confirmations, performance appraisals, resignations, clearances, and F&F settlements."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setAssetDrawer(true)}><Laptop className="h-4 w-4" /> New Asset</Button>
            <Button variant="outline" size="sm" onClick={() => setReviewDrawer(true)}><Plus className="h-4 w-4" /> Probation / Appraisal</Button>
            <Button size="sm" onClick={() => setResigDrawer(true)}><LogOut className="h-4 w-4" /> Record Resignation / Exit</Button>
          </div>
        }
      />

      <div className="flex flex-wrap gap-1 border-b border-border pb-2">
        {([
          ["offboarding", `Offboarding & Exits (${resignations.length})`],
          ["assets", `Company Assets (${assetsData.assets.length})`],
          ["reviews", `Probation, Appraisals & Training (${lifecycleData.probationReviews.length + lifecycleData.appraisals.length})`]
        ] as const).map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)} className={tabButtonClass(tab === key)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "offboarding" ? (
        <div className="space-y-6">
          {resignations.length === 0 ? (
            <Card><CardContent className="p-6 text-sm text-muted-foreground">No active or past resignations recorded.</CardContent></Card>
          ) : (
            <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
              <Card>
                <CardHeader><CardTitle className="text-sm">Resignation Cases</CardTitle></CardHeader>
                <CardContent className="space-y-2 text-xs">
                  {resignations.map((r) => {
                    const emp = (r.employee ?? {}) as { full_name?: string; employee_code?: string };
                    const isSelected = String(resignationDetail?.resignation?.id ?? "") === String(r.id);
                    return (
                      <Link
                        key={String(r.id)}
                        href={`/hr/offboarding?resignationId=${encodeURIComponent(String(r.id))}`}
                        className={`block rounded-lg border p-3 transition-colors ${isSelected ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-foreground">{emp.full_name} ({emp.employee_code})</span>
                          <StatusBadge value={String(r.status)} />
                        </div>
                        <p className="mt-1 text-muted-foreground">LWD: {formatDate(String(r.approved_last_working_day || r.requested_last_working_day))}</p>
                      </Link>
                    );
                  })}
                </CardContent>
              </Card>

              {resignationDetail ? (
                <Card>
                  <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-base">
                        Exit Clearance — {String(((resignationDetail.resignation.employee ?? {}) as { full_name?: string }).full_name)}
                      </CardTitle>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Open Leads: {resignationDetail.blockers.activeLeadsCount} · Open Clients: {resignationDetail.blockers.activeClientsCount} · Unreturned Assets: {resignationDetail.blockers.unreturnedAssetsCount}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {resignationDetail.resignation.status === "submitted" ? (
                        <Button size="sm" variant="outline" onClick={async () => {
                          const ok = await callAction(transitionResignationAction(String(resignationDetail.resignation.id), { action: "approve_notice" }));
                          if (ok) toast.success("Notice period approved (employee set On Notice).");
                        }}><Check className="h-3.5 w-3.5" /> Approve Notice</Button>
                      ) : null}
                      <Button size="sm" variant="outline" onClick={() => setFnfDrawer(true)}><FileText className="h-3.5 w-3.5" /> Full & Final Settlement</Button>
                      {canManageRoles && resignationDetail.resignation.status !== "completed" ? (
                        <Button size="sm" onClick={async () => {
                          const ok = await callAction(transitionResignationAction(String(resignationDetail.resignation.id), { action: "complete_exit" }));
                          if (ok) toast.success("Exit completed & account deactivated while preserving history.");
                        }}><CheckCircle2 className="h-3.5 w-3.5" /> Complete Exit</Button>
                      ) : null}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4 text-xs">
                    <div className="space-y-2">
                      {resignationDetail.checklist.map((item) => (
                        <label key={String(item.id)} className="flex items-center justify-between gap-2 rounded border border-border px-3 py-2 cursor-pointer">
                          <span><span className="font-mono uppercase text-muted-foreground mr-2">[{String(item.department_area)}]</span>{String(item.label)}</span>
                          <input
                            type="checkbox"
                            checked={Boolean(item.is_cleared)}
                            onChange={async (e) => {
                              const ok = await callAction(toggleExitChecklistItemAction(String(item.id), e.target.checked));
                              if (ok) toast.success("Clearance item updated.");
                            }}
                          />
                        </label>
                      ))}
                    </div>
                    {resignationDetail.settlement ? (
                      <div className="flex items-center justify-between rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3">
                        <div>
                          <p className="font-semibold">F&F {String(resignationDetail.settlement.settlement_number)} · Net: {formatInrFromPaise(Number(resignationDetail.settlement.net_settlement_paise ?? 0))}</p>
                        </div>
                        {resignationDetail.settlement.file_id ? (
                          <Button size="sm" variant="outline" onClick={() => openPrivateHrFile(String(resignationDetail.settlement!.file_id))}>Download F&F PDF</Button>
                        ) : null}
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {tab === "assets" ? (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button size="sm" variant="outline" disabled={availableAssets.length === 0} onClick={() => { setAssignForm({ ...assignForm, assetId: String(availableAssets[0]?.id ?? "") }); setAssignDrawer(true); }}>
              Assign Available Asset ({availableAssets.length})
            </Button>
          </div>
          <Card>
            <CardContent className="p-5 overflow-x-auto">
              {assetsData.assets.length === 0 ? <p className="text-sm text-muted-foreground">No company assets registered yet.</p> : (
                <table className="w-full text-left text-xs">
                  <thead><tr className="border-b border-border text-muted-foreground"><th className="py-2 pr-3">Tag</th><th className="py-2 pr-3">Asset</th><th className="py-2 pr-3">Category</th><th className="py-2 pr-3">Status</th><th className="py-2 text-right">Active Assignment</th></tr></thead>
                  <tbody className="divide-y divide-border">
                    {assetsData.assets.map((a) => {
                      const activeAssign = assetsData.assignments.find((as) => String(as.asset_id) === String(a.id) && !as.returned_at);
                      const emp = (activeAssign?.employee ?? {}) as { full_name?: string };
                      return (
                        <tr key={String(a.id)}>
                          <td className="py-2 pr-3 font-mono font-semibold">{String(a.asset_tag)}</td>
                          <td className="py-2 pr-3">{String(a.name)} {a.serial_number ? `(${String(a.serial_number)})` : ""}</td>
                          <td className="py-2 pr-3 capitalize">{String(a.category).replace(/_/g, " ")}</td>
                          <td className="py-2 pr-3"><StatusBadge value={String(a.status)} /></td>
                          <td className="py-2 text-right">
                            {activeAssign ? (
                              <Button size="sm" variant="ghost" onClick={async () => {
                                const ok = await callAction(returnAssetAction(String(activeAssign.id), { clearanceStatus: "returned" }));
                                if (ok) toast.success(`Returned from ${emp.full_name ?? "employee"}.`);
                              }}><RotateCcw className="h-3.5 w-3.5 mr-1" /> Return ({emp.full_name})</Button>
                            ) : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "reviews" ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle className="text-base">Probation Reviews</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-xs">
              {lifecycleData.probationReviews.length === 0 ? <p className="text-muted-foreground">No probation reviews recorded.</p> : lifecycleData.probationReviews.map((pr) => {
                const emp = (pr.employee ?? {}) as { full_name?: string; employee_code?: string };
                return (
                  <div key={String(pr.id)} className="rounded border border-border p-3">
                    <div className="flex items-center justify-between"><span className="font-semibold">{emp.full_name} ({emp.employee_code})</span><StatusBadge value={String(pr.recommendation)} /></div>
                    <p className="mt-1 text-muted-foreground">{String(pr.summary)}</p>
                  </div>
                );
              })}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-base">Performance Appraisals & Training</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-xs">
              {lifecycleData.appraisals.map((ap) => {
                const emp = (ap.employee ?? {}) as { full_name?: string };
                return (
                  <div key={String(ap.id)} className="rounded border border-border p-3">
                    <div className="flex items-center justify-between"><span className="font-semibold">{emp.full_name} · {String(ap.cycle_name)}</span><StatusBadge value={String(ap.status)} /></div>
                    <p className="mt-1 text-muted-foreground">Rating: {String(ap.rating ?? "—")} · {String(ap.manager_review ?? "")}</p>
                  </div>
                );
              })}
              {lifecycleData.trainings.map((tr) => {
                const emp = (tr.employee ?? {}) as { full_name?: string };
                return (
                  <div key={String(tr.id)} className="flex items-center justify-between rounded border border-border p-2.5">
                    <span>{emp.full_name} · {String(tr.title)}</span>
                    <StatusBadge value={String(tr.status)} />
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </div>
      ) : null}

      <Drawer open={assetDrawer} onClose={() => setAssetDrawer(false)} title="Register Company Asset">
        <form onSubmit={async (e) => {
          e.preventDefault();
          const res = await callAction(createAssetAction({
            assetTag: assetForm.assetTag,
            name: assetForm.name,
            category: assetForm.category,
            serialNumber: assetForm.serialNumber || null,
            model: assetForm.model || null,
            purchaseValueRupees: assetForm.purchaseValueRupees ? Number(assetForm.purchaseValueRupees) : null
          }));
          if (res) { toast.success("Asset added."); setAssetDrawer(false); }
        }} className="space-y-4">
          <FormField label="Asset Tag" required><Input required value={assetForm.assetTag} onChange={(e) => setAssetForm({ ...assetForm, assetTag: e.target.value })} placeholder="ESP-LAP-001" /></FormField>
          <FormField label="Asset Name" required><Input required value={assetForm.name} onChange={(e) => setAssetForm({ ...assetForm, name: e.target.value })} placeholder="MacBook Air M3" /></FormField>
          <FormField label="Category">
            <SelectNative value={assetForm.category} onChange={(e) => setAssetForm({ ...assetForm, category: e.target.value })}>
              {["laptop", "monitor", "phone", "sim", "id_card", "software", "other"].map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}
            </SelectNative>
          </FormField>
          <FormField label="Serial Number"><Input value={assetForm.serialNumber} onChange={(e) => setAssetForm({ ...assetForm, serialNumber: e.target.value })} /></FormField>
          <Button type="submit">Save Asset</Button>
        </form>
      </Drawer>

      <Drawer open={assignDrawer} onClose={() => setAssignDrawer(false)} title="Assign Asset to Employee">
        <form onSubmit={async (e) => {
          e.preventDefault();
          const res = await callAction(assignAssetAction(assignForm));
          if (res) { toast.success("Asset assigned."); setAssignDrawer(false); }
        }} className="space-y-4">
          <FormField label="Asset" required>
            <SelectNative value={assignForm.assetId} onChange={(e) => setAssignForm({ ...assignForm, assetId: e.target.value })}>
              {availableAssets.map((a) => <option key={String(a.id)} value={String(a.id)}>{String(a.asset_tag)} — {String(a.name)}</option>)}
            </SelectNative>
          </FormField>
          <FormField label="Employee" required>
            <SelectNative value={assignForm.employeeId} onChange={(e) => setAssignForm({ ...assignForm, employeeId: e.target.value })}>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>)}
            </SelectNative>
          </FormField>
          <Button type="submit">Assign Asset</Button>
        </form>
      </Drawer>

      <Drawer open={resigDrawer} onClose={() => setResigDrawer(false)} title="Record Resignation / Initiate Offboarding">
        <form onSubmit={async (e) => {
          e.preventDefault();
          const res = await callAction(submitResignationAction(resigForm));
          if (res) { toast.success("Offboarding case & exit checklist created."); setResigDrawer(false); }
        }} className="space-y-4">
          <FormField label="Employee" required>
            <SelectNative value={resigForm.employeeId} onChange={(e) => setResigForm({ ...resigForm, employeeId: e.target.value })}>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>)}
            </SelectNative>
          </FormField>
          <FormField label="Requested Last Working Day" required><Input required type="date" value={resigForm.requestedLastWorkingDay} onChange={(e) => setResigForm({ ...resigForm, requestedLastWorkingDay: e.target.value })} /></FormField>
          <FormField label="Reason">
            <SelectNative value={resigForm.reasonCategory} onChange={(e) => setResigForm({ ...resigForm, reasonCategory: e.target.value })}>
              {["career_growth", "compensation", "relocation", "personal", "higher_studies", "health", "termination", "other"].map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}
            </SelectNative>
          </FormField>
          <FormField label="Comments"><Textarea rows={2} value={resigForm.comments} onChange={(e) => setResigForm({ ...resigForm, comments: e.target.value })} /></FormField>
          <Button type="submit">Create Offboarding Case</Button>
        </form>
      </Drawer>

      <Drawer open={reviewDrawer} onClose={() => setReviewDrawer(false)} title="Probation / Appraisal / Training">
        <form onSubmit={async (e) => {
          e.preventDefault();
          const res = revForm.kind === "probation"
            ? await callAction(submitProbationReviewAction({ employeeId: revForm.employeeId, recommendation: revForm.recommendation, summary: revForm.summary, approveNow: true }))
            : revForm.kind === "appraisal"
              ? await callAction(createAppraisalAction({ employeeId: revForm.employeeId, cycleName: revForm.cycleName, periodStart: "2026-01-01", periodEnd: "2026-12-31", managerReview: revForm.summary, rating: Number(revForm.rating || 4), finalize: true }))
              : await callAction(assignTrainingAction({ employeeId: revForm.employeeId, title: revForm.title || "Compliance Training" }));
          if (res) { toast.success("Record saved."); setReviewDrawer(false); }
        }} className="space-y-4">
          <FormField label="Type">
            <SelectNative value={revForm.kind} onChange={(e) => setRevForm({ ...revForm, kind: e.target.value as never })}>
              <option value="probation">Probation Review</option>
              <option value="appraisal">Performance Appraisal</option>
              <option value="training">Assign Training</option>
            </SelectNative>
          </FormField>
          <FormField label="Employee" required>
            <SelectNative value={revForm.employeeId} onChange={(e) => setRevForm({ ...revForm, employeeId: e.target.value })}>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>)}
            </SelectNative>
          </FormField>
          {revForm.kind === "probation" ? (
            <FormField label="Outcome">
              <SelectNative value={revForm.recommendation} onChange={(e) => setRevForm({ ...revForm, recommendation: e.target.value as never })}>
                <option value="confirm">Confirm Permanent Employment</option>
                <option value="extend">Extend Probation</option>
                <option value="terminate">Terminate</option>
              </SelectNative>
            </FormField>
          ) : revForm.kind === "appraisal" ? (
            <FormField label="Rating (1-5)"><Input type="number" step="0.5" min={1} max={5} value={revForm.rating} onChange={(e) => setRevForm({ ...revForm, rating: e.target.value })} /></FormField>
          ) : (
            <FormField label="Training Title" required><Input required value={revForm.title} onChange={(e) => setRevForm({ ...revForm, title: e.target.value })} /></FormField>
          )}
          <FormField label="Notes / Review Summary" required><Textarea required rows={3} value={revForm.summary} onChange={(e) => setRevForm({ ...revForm, summary: e.target.value })} /></FormField>
          <Button type="submit">Save</Button>
        </form>
      </Drawer>

      <Drawer open={fnfDrawer} onClose={() => setFnfDrawer(false)} title="Full & Final Settlement Calculation">
        <form onSubmit={async (e) => {
          e.preventDefault();
          if (!resignationDetail) return;
          const res = await callAction(generateFinalSettlementAction(String(resignationDetail.resignation.id), {
            proratedSalaryRupees: Number(fnfForm.proratedSalaryRupees || 0),
            leaveEncashmentRupees: Number(fnfForm.leaveEncashmentRupees || 0),
            bonusArrearsRupees: Number(fnfForm.bonusArrearsRupees || 0),
            deductionsRecoveryRupees: Number(fnfForm.deductionsRecoveryRupees || 0),
            approveAndStorePdf: fnfForm.approveAndStorePdf,
            notes: fnfForm.notes || null
          }));
          if (res) { toast.success("F&F Settlement generated & PDF stored in R2."); setFnfDrawer(false); }
        }} className="space-y-4">
          <FormField label="Prorated Salary Due (INR)"><Input type="number" value={fnfForm.proratedSalaryRupees} onChange={(e) => setFnfForm({ ...fnfForm, proratedSalaryRupees: e.target.value })} /></FormField>
          <FormField label="Leave Encashment (INR)"><Input type="number" value={fnfForm.leaveEncashmentRupees} onChange={(e) => setFnfForm({ ...fnfForm, leaveEncashmentRupees: e.target.value })} /></FormField>
          <FormField label="Bonus / Arrears (INR)"><Input type="number" value={fnfForm.bonusArrearsRupees} onChange={(e) => setFnfForm({ ...fnfForm, bonusArrearsRupees: e.target.value })} /></FormField>
          <FormField label="Recoveries / Deductions (INR)"><Input type="number" value={fnfForm.deductionsRecoveryRupees} onChange={(e) => setFnfForm({ ...fnfForm, deductionsRecoveryRupees: e.target.value })} /></FormField>
          <FormField label="Notes"><Textarea rows={2} value={fnfForm.notes} onChange={(e) => setFnfForm({ ...fnfForm, notes: e.target.value })} /></FormField>
          <Button type="submit">Calculate & Store F&F Statement PDF</Button>
        </form>
      </Drawer>
    </div>
  );
}
