"use client";

import * as React from "react";
import { Building2, Eye, EyeOff, Lock, Plus, ShieldCheck, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { formatDate } from "@esperance/ba/shared";
import { StatusBadge } from "@/components/shared/kpi-card";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Button, Card, CardContent, CardHeader, CardTitle, Drawer, FormField, Input, SelectNative } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { getPrivateHrFileUrl, openPrivateHrFile, uploadPrivateHrFile } from "./hr-file-helpers";
import {
  deactivateEmployeeBankAccountAction,
  deleteEmployeeBankAccountAction,
  listEmployeeBankAccountsAction,
  upsertEmployeeBankAccountAction,
  verifyAndRegisterHrDocumentAction,
  verifyEmployeeBankAccountAction
} from "./hrms-actions";

export function EmployeeBankAccountsPanel({
  employeeId,
  onboardingId,
  initialAccounts,
  canManage = false,
  canVerify = false,
  canReadFull = false,
  defaultHolderName = "",
  onChanged
}: {
  employeeId?: string | null;
  onboardingId?: string | null;
  initialAccounts: Array<Record<string, unknown>>;
  canManage?: boolean;
  canVerify?: boolean;
  canReadFull?: boolean;
  defaultHolderName?: string;
  onChanged?: () => void;
}) {
  const [accounts, setAccounts] = React.useState<Array<Record<string, unknown>>>(initialAccounts);
  const [busy, setBusy] = React.useState(false);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [unmaskedMap, setUnmaskedMap] = React.useState<Record<string, string>>({});
  const [proofFile, setProofFile] = React.useState<File | null>(null);
  const [proofCategory, setProofCategory] = React.useState<"cancelled_cheque" | "bank_proof">("cancelled_cheque");
  const [reasonModal, setReasonModal] = React.useState<
    | null
    | { kind: "reject" | "deactivate" | "delete"; account: Record<string, unknown> }
  >(null);

  const [form, setForm] = React.useState({
    id: "",
    accountHolderName: defaultHolderName,
    bankName: "",
    branchName: "",
    accountType: "salary" as "savings" | "current" | "salary" | "other",
    accountNumber: "",
    confirmAccountNumber: "",
    ifscCode: "",
    effectiveDate: new Date().toISOString().slice(0, 10),
    notes: ""
  });

  React.useEffect(() => {
    setAccounts(initialAccounts);
  }, [initialAccounts]);

  const ownerTargetId = employeeId ?? onboardingId ?? null;

  const refreshAccounts = async () => {
    if (!ownerTargetId) return;
    const rows = await callAction(
      listEmployeeBankAccountsAction({
        employeeId: employeeId ?? null,
        onboardingId: onboardingId ?? null,
        includeInactive: true
      })
    );
    setAccounts(rows as unknown as Array<Record<string, unknown>>);
    onChanged?.();
  };

  const handleRevealFull = async () => {
    if (!ownerTargetId || !canReadFull) return;
    setBusy(true);
    try {
      const rows = await callAction(
        listEmployeeBankAccountsAction({
          employeeId: employeeId ?? null,
          onboardingId: onboardingId ?? null,
          includeInactive: true,
          unmask: true
        })
      );
      const next: Record<string, string> = {};
      for (const r of rows) {
        if (r.account_number_full) next[r.id] = r.account_number_full;
      }
      setUnmaskedMap(next);
      toast.info("Full bank account decrypted for authorized view (access logged).");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to reveal full account number.");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerTargetId || busy) return;
    if (form.accountNumber.trim() !== form.confirmAccountNumber.trim()) {
      toast.error("Account number and confirmation must match.");
      return;
    }
    setBusy(true);
    try {
      let proofFileId: string | null = null;
      let proofDocumentId: string | null = null;

      if (proofFile) {
        const uploaded = await uploadPrivateHrFile(proofFile, "employee_document", ownerTargetId, proofCategory);
        if (!uploaded) {
          setBusy(false);
          return;
        }
        const registered = await callAction(
          verifyAndRegisterHrDocumentAction({
            fileId: uploaded.fileId,
            employeeId: employeeId ?? null,
            onboardingId: onboardingId ?? null,
            documentType: "other",
            categoryCode: proofCategory,
            title: proofCategory === "cancelled_cheque" ? "Cancelled Cheque" : "Bank Account Proof",
            r2FileKey: uploaded.objectKey,
            fileName: uploaded.fileName,
            fileSizeBytes: uploaded.sizeBytes,
            mimeType: uploaded.mimeType
          })
        );
        proofFileId = uploaded.fileId;
        proofDocumentId = String((registered as { id?: string }).id ?? "");
      }

      await callAction(
        upsertEmployeeBankAccountAction({
          id: form.id || undefined,
          employeeId: employeeId ?? null,
          onboardingId: onboardingId ?? null,
          accountHolderName: form.accountHolderName,
          bankName: form.bankName,
          branchName: form.branchName || null,
          accountType: form.accountType,
          accountNumber: form.accountNumber.replace(/\s+/g, ""),
          confirmAccountNumber: form.confirmAccountNumber.replace(/\s+/g, ""),
          ifscCode: form.ifscCode.trim().toUpperCase(),
          effectiveDate: form.effectiveDate,
          isPrimary: true,
          proofFileId,
          proofDocumentId: proofDocumentId || null,
          notes: form.notes || null
        })
      );
      toast.success("Encrypted bank account saved to Supabase.");
      setDrawerOpen(false);
      setProofFile(null);
      await refreshAccounts();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save bank account.");
    } finally {
      setBusy(false);
    }
  };

  const executeReasonAction = async (reason: string) => {
    if (!reasonModal) return;
    const id = String(reasonModal.account.id);
    setBusy(true);
    try {
      if (reasonModal.kind === "reject") {
        await callAction(verifyEmployeeBankAccountAction(id, { status: "rejected", reason }));
        toast.success("Bank account marked rejected.");
      } else if (reasonModal.kind === "deactivate") {
        await callAction(deactivateEmployeeBankAccountAction(id, reason));
        toast.success("Bank account deactivated.");
      } else {
        await callAction(deleteEmployeeBankAccountAction(id, reason));
        toast.success("Bank account permanently deleted.");
      }
      setReasonModal(null);
      await refreshAccounts();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update bank account.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Lock className="h-3.5 w-3.5 text-primary" />
          <span>Full account numbers are AES-256-GCM encrypted at rest and masked by default.</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {canReadFull && accounts.length > 0 ? (
            Object.keys(unmaskedMap).length > 0 ? (
              <Button size="sm" variant="outline" onClick={() => setUnmaskedMap({})}>
                <EyeOff className="h-3.5 w-3.5" /> Mask Numbers
              </Button>
            ) : (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void handleRevealFull()}>
                <Eye className="h-3.5 w-3.5" /> Reveal Full Account
              </Button>
            )
          ) : null}
          {canManage && ownerTargetId ? (
            <Button
              size="sm"
              onClick={() => {
                setForm({
                  id: "",
                  accountHolderName: defaultHolderName,
                  bankName: "",
                  branchName: "",
                  accountType: "salary",
                  accountNumber: "",
                  confirmAccountNumber: "",
                  ifscCode: "",
                  effectiveDate: new Date().toISOString().slice(0, 10),
                  notes: ""
                });
                setProofFile(null);
                setDrawerOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> {accounts.some((a) => a.is_active) ? "Replace / Add Bank Account" : "Add Bank Account"}
            </Button>
          ) : null}
        </div>
      </div>

      {accounts.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
          No bank account details recorded yet. Add payroll bank details and upload a cancelled cheque or bank proof.
        </div>
      ) : (
        <div className="space-y-3">
          {accounts.map((acc) => {
            const id = String(acc.id);
            const isActive = Boolean(acc.is_active);
            const fullNum = unmaskedMap[id];
            return (
              <Card key={id} className={!isActive ? "opacity-65" : undefined}>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <Building2 className="h-4 w-4 text-primary" />
                    <span>{String(acc.bank_name)}</span>
                    {acc.is_primary && isActive ? (
                      <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[11px] font-medium text-primary">Primary</span>
                    ) : null}
                    {!isActive ? (
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">Inactive</span>
                    ) : null}
                  </CardTitle>
                  <StatusBadge value={String(acc.verification_status)} domain="hr_document" />
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="grid gap-2 sm:grid-cols-3">
                    <div>
                      <p className="text-muted-foreground">Account Holder</p>
                      <p className="font-medium text-foreground">{String(acc.account_holder_name)}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Account Number</p>
                      <p className="font-mono font-semibold text-foreground">
                        {fullNum || String(acc.account_number_masked || `•••• ${String(acc.account_number_last4)}`)}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">IFSC / Branch</p>
                      <p className="font-mono text-foreground">
                        {String(acc.ifsc_code)}{acc.branch_name ? ` · ${String(acc.branch_name)}` : ""}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Account Type</p>
                      <p className="capitalize text-foreground">{String(acc.account_type)}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Effective Date</p>
                      <p className="tabular-nums text-foreground">{formatDate(String(acc.effective_date))}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Bank Proof</p>
                      {acc.proof_file_id ? (
                        <button
                          type="button"
                          onClick={async () => {
                            const r = await getPrivateHrFileUrl(String(acc.proof_file_id), true);
                            if (r?.downloadUrl) window.open(r.downloadUrl, "_blank", "noopener,noreferrer");
                            else void openPrivateHrFile(String(acc.proof_file_id));
                          }}
                          className="font-medium text-primary hover:underline"
                        >
                          View Proof Document
                        </button>
                      ) : (
                        <span className="text-muted-foreground">Not uploaded</span>
                      )}
                    </div>
                  </div>
                  {acc.rejection_reason ? (
                    <p className="text-[var(--danger)]">Rejection note: {String(acc.rejection_reason)}</p>
                  ) : null}
                  {canManage || canVerify ? (
                    <div className="flex flex-wrap gap-2 border-t border-border pt-2">
                      {canVerify && isActive && acc.verification_status !== "verified" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await callAction(verifyEmployeeBankAccountAction(id, { status: "verified" }));
                              toast.success("Bank account verified for payroll.");
                              await refreshAccounts();
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : "Failed to verify bank account");
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          <ShieldCheck className="h-3.5 w-3.5 text-[var(--success)]" /> Verify Bank Account
                        </Button>
                      ) : null}
                      {canVerify && isActive && acc.verification_status !== "rejected" ? (
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setReasonModal({ kind: "reject", account: acc })}>
                          <X className="h-3.5 w-3.5 text-[var(--danger)]" /> Reject
                        </Button>
                      ) : null}
                      {canManage && isActive ? (
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setReasonModal({ kind: "deactivate", account: acc })}>
                          Deactivate
                        </Button>
                      ) : null}
                      {canManage ? (
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setReasonModal({ kind: "delete", account: acc })}>
                          <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" /> Delete
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Save Encrypted Bank Account Details"
        description="Account numbers are encrypted before storage. Replacing sets verification back to Pending until reviewed."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <FormField label="Account Holder Name" required>
            <Input required value={form.accountHolderName} onChange={(e) => setForm({ ...form, accountHolderName: e.target.value })} />
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Bank Name" required>
              <Input required value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} placeholder="HDFC Bank" />
            </FormField>
            <FormField label="Branch Name">
              <Input value={form.branchName} onChange={(e) => setForm({ ...form, branchName: e.target.value })} placeholder="Gachibowli" />
            </FormField>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Bank Account Number" required>
              <Input
                required
                type="password"
                autoComplete="off"
                value={form.accountNumber}
                onChange={(e) => setForm({ ...form, accountNumber: e.target.value.replace(/\D/g, "") })}
                placeholder="6 to 20 digits"
              />
            </FormField>
            <FormField label="Confirm Account Number" required>
              <Input
                required
                autoComplete="off"
                value={form.confirmAccountNumber}
                onChange={(e) => setForm({ ...form, confirmAccountNumber: e.target.value.replace(/\D/g, "") })}
                placeholder="Re-enter account number"
              />
            </FormField>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField label="IFSC Code" required>
              <Input
                required
                maxLength={11}
                value={form.ifscCode}
                onChange={(e) => setForm({ ...form, ifscCode: e.target.value.toUpperCase() })}
                placeholder="HDFC0001234"
              />
            </FormField>
            <FormField label="Account Type">
              <SelectNative value={form.accountType} onChange={(e) => setForm({ ...form, accountType: e.target.value as never })}>
                <option value="salary">Salary</option>
                <option value="savings">Savings</option>
                <option value="current">Current</option>
                <option value="other">Other</option>
              </SelectNative>
            </FormField>
            <FormField label="Effective Date" required>
              <Input type="date" required value={form.effectiveDate} onChange={(e) => setForm({ ...form, effectiveDate: e.target.value })} />
            </FormField>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Bank Proof Category">
              <SelectNative value={proofCategory} onChange={(e) => setProofCategory(e.target.value as never)}>
                <option value="cancelled_cheque">Cancelled Cheque</option>
                <option value="bank_proof">Passbook / Bank Statement Proof</option>
              </SelectNative>
            </FormField>
            <FormField label="Upload Proof (PDF / Image to Private R2)">
              <Input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(e) => setProofFile(e.target.files?.[0] ?? null)} />
            </FormField>
          </div>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setDrawerOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>
              <Upload className="h-3.5 w-3.5" /> {busy ? "Encrypting & Saving..." : "Save Bank Account"}
            </Button>
          </div>
        </form>
      </Drawer>

      <ReasonDialog
        open={Boolean(reasonModal)}
        title={
          reasonModal?.kind === "reject"
            ? "Reject Bank Account"
            : reasonModal?.kind === "deactivate"
              ? "Deactivate Bank Account"
              : "Delete Bank Account"
        }
        description="Your reason is saved in the banking audit log."
        label="Reason"
        confirmLabel={
          reasonModal?.kind === "reject"
            ? "Reject"
            : reasonModal?.kind === "deactivate"
              ? "Deactivate"
              : "Delete"
        }
        confirmVariant="danger"
        busy={busy}
        onClose={() => setReasonModal(null)}
        onConfirm={executeReasonAction}
      />
    </div>
  );
}
