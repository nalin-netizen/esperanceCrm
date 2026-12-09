"use client";

import * as React from "react";
import { Check, CheckCircle2, Download, Plus, Upload } from "lucide-react";
import { toast } from "sonner";
import { formatDate, formatInrFromPaise, ROLE_LABELS, type AppRole, type HrDocumentType } from "@esperance/ba/shared";
import { PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { Button, Card, CardContent, CardHeader, CardTitle, Drawer, FormField, Input, SelectNative, Textarea, tabButtonClass } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { ButtonLink } from "@/components/ui/button-link";
import { openPrivateHrFile, uploadPrivateHrFile } from "./hr-file-helpers";
import {
  acknowledgePolicyAction,
  completeTrainingAction,
  requestCompOffAction,
  submitProfileUpdateRequestAction,
  submitReimbursementAction,
  submitResignationAction,
  transitionHrLetterAction,
  verifyAndRegisterHrDocumentAction
} from "./hrms-actions";

type Row = Record<string, unknown>;

export function MyHrView({
  profile,
  documents,
  leaveBalances,
  leaveTransactions,
  payslips,
  letters,
  policies,
  assets,
  reimbursements,
  trainings,
  profileRequests,
  documentCategories
}: {
  profile: Row;
  documents: Row[];
  leaveBalances: Row[];
  leaveTransactions: Row[];
  payslips: Row[];
  letters: Row[];
  policies: Row[];
  assets: Row[];
  reimbursements: Row[];
  trainings: Row[];
  profileRequests: Row[];
  documentCategories?: Array<{ code: string; name: string }>;
}) {
  const [tab, setTab] = React.useState<"overview" | "documents" | "leave" | "payslips" | "letters" | "policies" | "requests">("overview");
  const [docDrawer, setDocDrawer] = React.useState(false);
  const [reqDrawer, setReqDrawer] = React.useState(false);
  const [reimbDrawer, setReimbDrawer] = React.useState(false);
  const [compOffDrawer, setCompOffDrawer] = React.useState(false);
  const [resigDrawer, setResigDrawer] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const [docForm, setDocForm] = React.useState({ documentType: "other" as HrDocumentType, title: "", expiryDate: "" });
  const [docFile, setDocFile] = React.useState<File | null>(null);
  const [reqForm, setReqForm] = React.useState({ phone: "", personalEmail: "", currentAddress: "", emergencyContactName: "", emergencyContactPhone: "", reason: "" });
  const [reimbForm, setReimbForm] = React.useState({ category: "travel", expenseDate: "", amountRupees: "", description: "" });
  const [receiptFile, setReceiptFile] = React.useState<File | null>(null);
  const [compForm, setCompForm] = React.useState({ workedDate: "", hoursWorked: "8", daysRequested: "1", reason: "" });
  const [resigForm, setResigForm] = React.useState({ requestedLastWorkingDay: "", reasonCategory: "career_growth", comments: "" });

  return (
    <div className="space-y-6">
      <PageHeader
        title="My HR & Self-Service"
        description={`${String(profile.full_name)} · ${String(profile.employee_code)} · ${ROLE_LABELS[profile.role as AppRole] ?? String(profile.role)}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <ButtonLink variant="outline" size="sm" href="/my-id-card">My Digital ID Card</ButtonLink>
            <Button variant="outline" size="sm" onClick={() => setReqDrawer(true)}>Request Profile Update</Button>
            <Button variant="outline" size="sm" onClick={() => setReimbDrawer(true)}><Plus className="h-4 w-4" /> Expense Claim</Button>
            <Button size="sm" onClick={() => setDocDrawer(true)}><Upload className="h-4 w-4" /> Upload Document</Button>
          </div>
        }
      />

      <div className="flex flex-wrap gap-1 border-b border-border pb-2">
        {([
          ["overview", "Overview & Assets"],
          ["payslips", `Payslips (${payslips.length})`],
          ["letters", `HR Letters (${letters.length})`],
          ["leave", "Leave & Comp-Off"],
          ["documents", `Documents (${documents.length})`],
          ["policies", `Policies (${policies.length})`],
          ["requests", "Expenses & Exit"]
        ] as const).map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)} className={tabButtonClass(tab === key)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "overview" ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle className="text-base">Employment Summary</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-xs">
              <p><span className="text-muted-foreground">Employee Code:</span> <span className="font-mono font-semibold">{String(profile.employee_code)}</span></p>
              <p><span className="text-muted-foreground">Email:</span> {String(profile.email)}</p>
              <p><span className="text-muted-foreground">Department / Designation:</span> {String(profile.department || "—")} · {String(profile.designation || "—")}</p>
              <p><span className="text-muted-foreground">Employment Type:</span> <span className="capitalize">{String(profile.employment_type || "permanent")}</span></p>
              <p><span className="text-muted-foreground">Joining Date:</span> {formatDate(String(profile.joining_date || ""))}</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-base">Assigned Company Assets & Trainings</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-xs">
              {assets.length === 0 ? <p className="text-muted-foreground">No company assets currently assigned.</p> : assets.map((a) => {
                const asset = (a.asset ?? {}) as { asset_tag?: string; name?: string };
                return (
                  <div key={String(a.id)} className="flex items-center justify-between rounded border border-border px-3 py-2">
                    <span><span className="font-mono font-semibold">{asset.asset_tag}</span> · {asset.name}</span>
                    <StatusBadge value={String(a.clearance_status)} />
                  </div>
                );
              })}
              {trainings.map((t) => (
                <div key={String(t.id)} className="flex items-center justify-between rounded border border-border px-3 py-2">
                  <span>Training: {String(t.title)}</span>
                  {t.status !== "completed" ? (
                    <Button size="sm" variant="outline" onClick={async () => {
                      const ok = await callAction(completeTrainingAction(String(t.id)));
                      if (ok) toast.success("Training marked completed.");
                    }}>Mark Complete</Button>
                  ) : <StatusBadge value="completed" />}
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "payslips" ? (
        <Card>
          <CardContent className="p-5 space-y-2 text-xs">
            {payslips.length === 0 ? <p className="text-sm text-muted-foreground">No published payslips yet.</p> : payslips.map((ps) => {
              const snap = (ps.snapshot ?? {}) as { net_pay_paise?: number; payable_days?: number };
              return (
                <div key={String(ps.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
                  <div>
                    <p className="font-semibold text-foreground">{String(ps.period_code)} · {String(ps.payslip_number)}</p>
                    <p className="text-muted-foreground">Net Pay: <span className="font-semibold text-foreground">{formatInrFromPaise(Number(snap.net_pay_paise ?? 0))}</span> · Payable Days: {String(snap.payable_days ?? "—")}</p>
                  </div>
                  {ps.file_id ? (
                    <Button size="sm" variant="outline" onClick={() => openPrivateHrFile(String(ps.file_id))}><Download className="h-3.5 w-3.5" /> Download Payslip PDF</Button>
                  ) : null}
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      {tab === "letters" ? (
        <Card>
          <CardContent className="p-5 space-y-3 text-xs">
            {letters.length === 0 ? <p className="text-sm text-muted-foreground">No HR letters issued to your profile yet.</p> : letters.map((l) => (
              <div key={String(l.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
                <div>
                  <p className="font-semibold text-foreground">{String(l.title)} <span className="font-mono text-muted-foreground">({String(l.letter_number)})</span></p>
                  <p className="text-muted-foreground">Issued: {formatDate(String(l.issued_at ?? l.created_at))}</p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge value={String(l.status)} />
                  {l.file_id ? (
                    <Button size="sm" variant="outline" onClick={() => openPrivateHrFile(String(l.file_id))}><Download className="h-3.5 w-3.5" /> PDF</Button>
                  ) : null}
                  {l.status === "issued" && l.requires_acknowledgement ? (
                    <Button size="sm" onClick={async () => {
                      const ok = await callAction(transitionHrLetterAction(String(l.id), "acknowledge"));
                      if (ok) toast.success("Letter digitally acknowledged.");
                    }}><Check className="h-3.5 w-3.5" /> Acknowledge</Button>
                  ) : null}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {tab === "leave" ? (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button size="sm" variant="outline" onClick={() => setCompOffDrawer(true)}><Plus className="h-4 w-4" /> Request Comp-Off</Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {leaveBalances.map((b) => {
              const info = (b.type_info ?? {}) as { name?: string };
              const avail = Number(b.opening_balance ?? 0) + Number(b.accrued_days ?? 0) + Number(b.carry_forwarded_days ?? 0) + Number(b.adjusted_days ?? 0) - Number(b.used_days ?? 0);
              return (
                <Card key={String(b.id)}>
                  <CardContent className="p-4">
                    <p className="text-xs text-muted-foreground">{info.name ?? String(b.leave_type)}</p>
                    <p className="mt-1 text-2xl font-semibold tabular-nums">{avail} days</p>
                    <p className="text-[11px] text-muted-foreground">Used: {String(b.used_days)} · Opening: {String(b.opening_balance)}</p>
                  </CardContent>
                </Card>
              );
            })}
          </div>
          {leaveTransactions.length > 0 ? (
            <Card>
              <CardHeader><CardTitle className="text-sm">Leave Ledger History</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-xs">
                {leaveTransactions.map((tx) => (
                  <div key={String(tx.id)} className="flex items-center justify-between rounded border border-border px-3 py-2">
                    <span>{String(tx.leave_type)} · {String(tx.reason)}</span>
                    <span className="font-mono font-semibold">{Number(tx.days_delta) > 0 ? `+${String(tx.days_delta)}` : String(tx.days_delta)}d (Bal: {String(tx.balance_after)}d)</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}

      {tab === "documents" ? (
        <Card>
          <CardContent className="p-5 space-y-2 text-xs">
            {documents.length === 0 ? <p className="text-sm text-muted-foreground">No documents uploaded yet.</p> : documents.map((d) => (
              <div key={String(d.id)} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border p-3">
                <div>
                  <p className="font-semibold text-foreground">{String(d.title)} (v{String(d.version_number ?? 1)})</p>
                  <p className="text-muted-foreground">{String(d.file_name)} {d.rejection_reason ? `· Rejected: ${String(d.rejection_reason)}` : ""}</p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge value={String(d.verification_status)} />
                  {d.file_id ? <Button size="sm" variant="ghost" onClick={() => openPrivateHrFile(String(d.file_id))}><Download className="h-3.5 w-3.5" /></Button> : null}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {tab === "policies" ? (
        <div className="space-y-4">
          {policies.map((p) => (
            <Card key={String(p.id)}>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm">{String(p.title)} (v{String(p.version)})</CardTitle>
                {p.myAcknowledgement ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--success)]"><CheckCircle2 className="h-4 w-4" /> Acknowledged</span>
                ) : p.requires_acknowledgement ? (
                  <Button size="sm" onClick={async () => {
                    const ok = await callAction(acknowledgePolicyAction(String(p.id)));
                    if (ok) toast.success("Policy acknowledged.");
                  }}>Acknowledge Policy</Button>
                ) : null}
              </CardHeader>
              <CardContent className="whitespace-pre-wrap text-xs text-secondary-foreground">{String(p.content_markdown)}</CardContent>
            </Card>
          ))}
        </div>
      ) : null}

      {tab === "requests" ? (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button size="sm" variant="outline" onClick={() => setResigDrawer(true)}>Submit Resignation</Button>
          </div>
          <Card>
            <CardHeader><CardTitle className="text-sm">My Expense Reimbursements ({reimbursements.length})</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-xs">
              {reimbursements.map((r) => (
                <div key={String(r.id)} className="flex items-center justify-between rounded border border-border p-2.5">
                  <span>{formatDate(String(r.expense_date))} · {String(r.category)} · {formatInrFromPaise(Number(r.amount_paise ?? 0))}</span>
                  <StatusBadge value={String(r.status)} />
                </div>
              ))}
              {profileRequests.map((pr) => (
                <div key={String(pr.id)} className="flex items-center justify-between rounded border border-border p-2.5">
                  <span>Profile Request ({String(pr.request_type)}): {String(pr.reason)}</span>
                  <StatusBadge value={String(pr.status)} />
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      ) : null}

      <Drawer open={docDrawer} onClose={() => setDocDrawer(false)} title="Upload Personal Document to R2">
        <form onSubmit={async (e) => {
          e.preventDefault();
          if (!docFile) { toast.error("Select a file."); return; }
          setBusy(true);
          try {
            const up = await uploadPrivateHrFile(docFile, "employee_document", String(profile.id));
            if (!up) return;
            const ok = await callAction(verifyAndRegisterHrDocumentAction({
              fileId: up.fileId,
              employeeId: String(profile.id),
              documentType: docForm.documentType,
              title: docForm.title || docFile.name,
              r2FileKey: up.objectKey,
              fileName: up.fileName,
              fileSizeBytes: up.sizeBytes,
              expiryDate: docForm.expiryDate || null
            }));
            if (ok) { toast.success("Document uploaded for HR verification."); setDocDrawer(false); setDocFile(null); }
          } finally { setBusy(false); }
        }} className="space-y-4">
          <FormField label="Document Type">
            <SelectNative value={docForm.documentType} onChange={(e) => setDocForm({ ...docForm, documentType: e.target.value as HrDocumentType })}>
              {documentCategories && documentCategories.length > 0 ? (
                documentCategories.map((cat) => (
                  <option key={cat.code} value={cat.code}>{cat.name}</option>
                ))
              ) : (
                <>
                  <option value="pan">PAN Card</option>
                  <option value="offer_letter">Signed Offer</option>
                  <option value="relieving_letter">Relieving Letter</option>
                  <option value="other">Other / Address / Degree</option>
                </>
              )}
            </SelectNative>
          </FormField>
          <FormField label="Title" required><Input required value={docForm.title} onChange={(e) => setDocForm({ ...docForm, title: e.target.value })} /></FormField>
          <FormField label="File" required><Input required type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(e) => setDocFile(e.target.files?.[0] ?? null)} /></FormField>
          <Button type="submit" disabled={busy}>{busy ? "Uploading..." : "Upload Securely"}</Button>
        </form>
      </Drawer>

      <Drawer open={reqDrawer} onClose={() => setReqDrawer(false)} title="Request Profile / Contact Update">
        <form onSubmit={async (e) => {
          e.preventDefault();
          const ok = await callAction(submitProfileUpdateRequestAction({
            requestType: "personal_details",
            requestedChanges: {
              ...(reqForm.phone ? { phone: reqForm.phone } : {}),
              ...(reqForm.personalEmail ? { personalEmail: reqForm.personalEmail } : {}),
              ...(reqForm.currentAddress ? { currentAddress: reqForm.currentAddress } : {}),
              ...(reqForm.emergencyContactName ? { emergencyContactName: reqForm.emergencyContactName } : {}),
              ...(reqForm.emergencyContactPhone ? { emergencyContactPhone: reqForm.emergencyContactPhone } : {})
            },
            reason: reqForm.reason
          }));
          if (ok) { toast.success("Update request sent to HR."); setReqDrawer(false); }
        }} className="space-y-3">
          <FormField label="New Phone"><Input value={reqForm.phone} onChange={(e) => setReqForm({ ...reqForm, phone: e.target.value })} /></FormField>
          <FormField label="Personal Email"><Input type="email" value={reqForm.personalEmail} onChange={(e) => setReqForm({ ...reqForm, personalEmail: e.target.value })} /></FormField>
          <FormField label="Current Address"><Input value={reqForm.currentAddress} onChange={(e) => setReqForm({ ...reqForm, currentAddress: e.target.value })} /></FormField>
          <FormField label="Emergency Contact Name"><Input value={reqForm.emergencyContactName} onChange={(e) => setReqForm({ ...reqForm, emergencyContactName: e.target.value })} /></FormField>
          <FormField label="Reason" required><Input required value={reqForm.reason} onChange={(e) => setReqForm({ ...reqForm, reason: e.target.value })} /></FormField>
          <Button type="submit">Submit Request</Button>
        </form>
      </Drawer>

      <Drawer open={reimbDrawer} onClose={() => setReimbDrawer(false)} title="Submit Expense Reimbursement">
        <form onSubmit={async (e) => {
          e.preventDefault();
          let receiptFileId: string | null = null;
          let receiptR2Key: string | null = null;
          if (receiptFile) {
            const up = await uploadPrivateHrFile(receiptFile, "reimbursement_claim", String(profile.id));
            if (up) { receiptFileId = up.fileId; receiptR2Key = up.objectKey; }
          }
          const ok = await callAction(submitReimbursementAction({
            category: reimbForm.category,
            expenseDate: reimbForm.expenseDate,
            amountRupees: Number(reimbForm.amountRupees),
            description: reimbForm.description,
            receiptFileId,
            receiptR2Key
          }));
          if (ok) { toast.success("Reimbursement submitted."); setReimbDrawer(false); }
        }} className="space-y-4">
          <FormField label="Category">
            <SelectNative value={reimbForm.category} onChange={(e) => setReimbForm({ ...reimbForm, category: e.target.value })}>
              {["travel", "meals", "client_meeting", "internet_phone", "equipment", "medical", "other"].map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}
            </SelectNative>
          </FormField>
          <FormField label="Expense Date" required><Input required type="date" value={reimbForm.expenseDate} onChange={(e) => setReimbForm({ ...reimbForm, expenseDate: e.target.value })} /></FormField>
          <FormField label="Amount (INR)" required><Input required type="number" min={1} value={reimbForm.amountRupees} onChange={(e) => setReimbForm({ ...reimbForm, amountRupees: e.target.value })} /></FormField>
          <FormField label="Description" required><Textarea required rows={2} value={reimbForm.description} onChange={(e) => setReimbForm({ ...reimbForm, description: e.target.value })} /></FormField>
          <FormField label="Receipt (Stored in R2)"><Input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)} /></FormField>
          <Button type="submit">Submit Claim</Button>
        </form>
      </Drawer>

      <Drawer open={compOffDrawer} onClose={() => setCompOffDrawer(false)} title="Request Compensatory Off">
        <form onSubmit={async (e) => {
          e.preventDefault();
          const ok = await callAction(requestCompOffAction({
            workedDate: compForm.workedDate,
            hoursWorked: Number(compForm.hoursWorked),
            daysRequested: Number(compForm.daysRequested) === 0.5 ? 0.5 : 1,
            reason: compForm.reason
          }));
          if (ok) { toast.success("Comp-off request submitted."); setCompOffDrawer(false); }
        }} className="space-y-4">
          <FormField label="Holiday / Weekend Date Worked" required><Input required type="date" value={compForm.workedDate} onChange={(e) => setCompForm({ ...compForm, workedDate: e.target.value })} /></FormField>
          <FormField label="Hours Worked"><Input type="number" value={compForm.hoursWorked} onChange={(e) => setCompForm({ ...compForm, hoursWorked: e.target.value })} /></FormField>
          <FormField label="Credit Requested">
            <SelectNative value={compForm.daysRequested} onChange={(e) => setCompForm({ ...compForm, daysRequested: e.target.value })}>
              <option value="1">Full Day (1.0)</option>
              <option value="0.5">Half Day (0.5)</option>
            </SelectNative>
          </FormField>
          <FormField label="Reason" required><Input required value={compForm.reason} onChange={(e) => setCompForm({ ...compForm, reason: e.target.value })} /></FormField>
          <Button type="submit">Submit Comp-Off Request</Button>
        </form>
      </Drawer>

      <Drawer open={resigDrawer} onClose={() => setResigDrawer(false)} title="Submit Resignation">
        <form onSubmit={async (e) => {
          e.preventDefault();
          const ok = await callAction(submitResignationAction(resigForm));
          if (ok) { toast.success("Resignation submitted to HR & Reporting Manager."); setResigDrawer(false); }
        }} className="space-y-4">
          <FormField label="Requested Last Working Day" required><Input required type="date" value={resigForm.requestedLastWorkingDay} onChange={(e) => setResigForm({ ...resigForm, requestedLastWorkingDay: e.target.value })} /></FormField>
          <FormField label="Reason">
            <SelectNative value={resigForm.reasonCategory} onChange={(e) => setResigForm({ ...resigForm, reasonCategory: e.target.value })}>
              {["career_growth", "compensation", "relocation", "personal", "higher_studies", "health", "other"].map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}
            </SelectNative>
          </FormField>
          <FormField label="Comments"><Textarea rows={3} value={resigForm.comments} onChange={(e) => setResigForm({ ...resigForm, comments: e.target.value })} /></FormField>
          <Button type="submit">Submit Resignation</Button>
        </form>
      </Drawer>
    </div>
  );
}
