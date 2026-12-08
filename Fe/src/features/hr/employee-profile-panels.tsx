"use client";

import * as React from "react";
import { Archive, Check, Copy, KeyRound, LogOut, ShieldAlert, X } from "lucide-react";
import { toast } from "sonner";
import {
  adminEditEmployeeSchema,
  ALL_ROLES,
  formatDate,
  formatDateTime,
  humanizeValue,
  ROLE_LABELS,
  type AppRole,
  type EmploymentStatus
} from "@esperance/ba/shared";
import { StatusBadge } from "@/components/shared/kpi-card";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Button, Card, CardContent, CardHeader, CardTitle, FormField, Input, SelectNative } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import {
  adminEditEmployeeAction,
  adminResetPasswordAction,
  adminRevokeSessionsAction,
  archiveEmployeeDocumentAction,
  setEmploymentStatusAction,
  updateRoleAction,
  verifyEmployeeDocumentAction
} from "./actions";

export function EmployeeDocumentsPanel({
  employeeId,
  docs,
  canVerifyDocs
}: {
  employeeId: string;
  docs: Array<Record<string, unknown>>;
  canVerifyDocs: boolean;
}) {
  const [busy, setBusy] = React.useState(false);
  const [reasonModal, setReasonModal] = React.useState<
    | null
    | { kind: "reject_doc"; documentId: string; title: string }
    | { kind: "archive_doc"; documentId: string; title: string }
  >(null);

  const executeReasonAction = async (why: string) => {
    if (!reasonModal) return;
    setBusy(true);
    try {
      if (reasonModal.kind === "reject_doc") {
        await callAction(verifyEmployeeDocumentAction(reasonModal.documentId, employeeId, { status: "rejected", reason: why }));
        toast.success(`${reasonModal.title} marked rejected.`);
      } else {
        await callAction(archiveEmployeeDocumentAction(reasonModal.documentId, employeeId, why));
        toast.success(`${reasonModal.title} archived.`);
      }
      setReasonModal(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update document.");
    } finally {
      setBusy(false);
    }
  };

  if (docs.length === 0) {
    return <p className="text-muted-foreground">No documents uploaded yet.</p>;
  }

  return (
    <>
      <div className="divide-y divide-border">
        {docs.map((d) => (
          <div key={String(d.id)} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <div>
              <p className="font-medium">{String(d.title)} ({humanizeValue(String(d.document_type))})</p>
              <p className="text-xs text-muted-foreground">
                {String(d.file_name)} · Uploaded {formatDate(String(d.created_at))}
              </p>
              {d.rejection_reason ? (
                <p className="text-xs text-[var(--danger)]">Rejected: {String(d.rejection_reason)}</p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge value={String(d.verification_status)} domain="hr_document" />
              {canVerifyDocs && d.verification_status !== "verified" ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await callAction(verifyEmployeeDocumentAction(String(d.id), employeeId, { status: "verified" }));
                      toast.success(`${String(d.title)} verified.`);
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "Unable to verify document");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <Check className="h-3.5 w-3.5 text-[var(--success)]" /> Verify
                </Button>
              ) : null}
              {canVerifyDocs && d.verification_status !== "rejected" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setReasonModal({ kind: "reject_doc", documentId: String(d.id), title: String(d.title) })}
                >
                  <X className="h-3.5 w-3.5 text-[var(--danger)]" /> Reject
                </Button>
              ) : null}
              {canVerifyDocs ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setReasonModal({ kind: "archive_doc", documentId: String(d.id), title: String(d.title) })}
                  title="Archive Document"
                >
                  <Archive className="h-3.5 w-3.5" />
                </Button>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      <ReasonDialog
        open={Boolean(reasonModal)}
        title={
          reasonModal?.kind === "reject_doc"
            ? `Reject Document: ${reasonModal.title}`
            : reasonModal?.kind === "archive_doc"
              ? `Archive Document: ${reasonModal.title}`
              : ""
        }
        description="Your reason is saved with this change in the audit log."
        label="Reason"
        confirmLabel={reasonModal?.kind === "reject_doc" ? "Reject Document" : "Archive Document"}
        confirmVariant="danger"
        busy={busy}
        onClose={() => setReasonModal(null)}
        onConfirm={executeReasonAction}
      />
    </>
  );
}

export function EmployeeEditPanel({
  employee,
  teams,
  managers,
  accountActivity
}: {
  employee: Record<string, unknown>;
  teams: Array<{ id: string; name: string }>;
  managers: Array<{ id: string; full_name: string }>;
  accountActivity: Array<{ id: string; action: string; entity_type: string; reason: string | null; created_at: string }>;
}) {
  const [editForm, setEditForm] = React.useState({
    fullName: String(employee.full_name || ""),
    phone: String(employee.phone || ""),
    designation: String(employee.designation || ""),
    department: String(employee.department || ""),
    joiningDate: String(employee.joining_date || ""),
    reason: ""
  });
  const [role, setRole] = React.useState<AppRole>(employee.role as AppRole);
  const [teamId, setTeamId] = React.useState<string>(String(employee.team_id || ""));
  const [managerId, setManagerId] = React.useState<string>(String(employee.reporting_manager_id || ""));
  const [reason, setReason] = React.useState("");
  const [tempPwBanner, setTempPwBanner] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [reasonModal, setReasonModal] = React.useState<
    | null
    | { kind: "status"; nextStatus: EmploymentStatus }
    | { kind: "reset_pw" }
    | { kind: "revoke_sessions" }
  >(null);

  const handleEditDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const parsed = adminEditEmployeeSchema.safeParse({
      fullName: editForm.fullName,
      phone: editForm.phone || null,
      designation: editForm.designation || null,
      department: editForm.department || null,
      joiningDate: editForm.joiningDate || null,
      reason: editForm.reason
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Invalid employee profile details.");
      return;
    }
    setBusy(true);
    try {
      await callAction(adminEditEmployeeAction(String(employee.id), parsed.data));
      toast.success("Employee details updated.");
      setEditForm((f) => ({ ...f, reason: "" }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save your changes. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await callAction(
        updateRoleAction(String(employee.id), {
          role,
          teamId: teamId || null,
          reportingManagerId: managerId || null,
          reason: reason || "Admin access update"
        })
      );
      toast.success("Role and team updated.");
      setReason("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save your changes. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const executeReasonAction = async (why: string) => {
    if (!reasonModal) return;
    setBusy(true);
    try {
      if (reasonModal.kind === "status") {
        await callAction(setEmploymentStatusAction(String(employee.id), reasonModal.nextStatus, why));
        toast.success(reasonModal.nextStatus === "active" ? "Account activated." : "Account deactivated.");
      } else if (reasonModal.kind === "reset_pw") {
        const res = await callAction(adminResetPasswordAction(String(employee.id), why));
        setTempPwBanner(res.temporaryPassword);
        toast.success("Temporary password generated. Employee must change it on next login.");
      } else if (reasonModal.kind === "revoke_sessions") {
        await callAction(adminRevokeSessionsAction(String(employee.id), why));
        toast.success("The employee has been signed out on all devices.");
      }
      setReasonModal(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save your changes. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {tempPwBanner ? (
        <div className="rounded-[8px] border border-[var(--success-border)] bg-[var(--success-bg)] p-4 text-foreground">
          <div className="flex items-center justify-between gap-2">
            <p className="font-semibold text-[var(--success)]">Temporary Password Issued (Shown Once)</p>
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(tempPwBanner);
                  toast.success("Copied temporary password.");
                } catch {
                  toast.error("Unable to copy to clipboard.");
                }
              }}
            >
              <Copy className="h-3.5 w-3.5" /> Copy
            </Button>
          </div>
          <p className="mt-1.5 font-mono text-sm font-semibold text-foreground">{tempPwBanner}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Employee will be required to change this password on their next login.
          </p>
        </div>
      ) : null}

      <Card>
        <CardHeader><CardTitle>Edit Employee Details</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={handleEditDetails} className="grid gap-3 sm:grid-cols-3">
            <FormField label="Full Name" required>
              <Input required value={editForm.fullName} onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })} />
            </FormField>
            <FormField label="Phone Number">
              <Input type="tel" placeholder="Enter phone number" value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} />
            </FormField>
            <FormField label="Department">
              <Input placeholder="Enter department" value={editForm.department} onChange={(e) => setEditForm({ ...editForm, department: e.target.value })} />
            </FormField>
            <FormField label="Designation">
              <Input placeholder="Enter designation" value={editForm.designation} onChange={(e) => setEditForm({ ...editForm, designation: e.target.value })} />
            </FormField>
            <FormField label="Joining Date">
              <Input type="date" value={editForm.joiningDate} onChange={(e) => setEditForm({ ...editForm, joiningDate: e.target.value })} />
            </FormField>
            <FormField label="Reason for Change" required>
              <Input required placeholder="Why are you making this change?" value={editForm.reason} onChange={(e) => setEditForm({ ...editForm, reason: e.target.value })} />
            </FormField>
            <div className="sm:col-span-3 flex justify-end">
              <Button type="submit" size="sm" disabled={busy}>Save Changes</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Role, Team & Reporting Manager</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={handleSaveAccess} className="grid gap-3 sm:grid-cols-2">
            <FormField label="Role" required>
              <SelectNative value={role} onChange={(e) => setRole(e.target.value as AppRole)}>
                {ALL_ROLES.map((r) => (
                  <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Team">
              <SelectNative value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                <option value="">No team</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Reporting Manager">
              <SelectNative value={managerId} onChange={(e) => setManagerId(e.target.value)}>
                <option value="">None</option>
                {managers.filter((m) => m.id !== String(employee.id)).map((m) => (
                  <option key={m.id} value={m.id}>{m.full_name}</option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Reason for Change" required>
              <Input required placeholder="Why are you making this change?" value={reason} onChange={(e) => setReason(e.target.value)} />
            </FormField>
            <div className="sm:col-span-2 flex justify-end">
              <Button type="submit" size="sm" disabled={busy}>Save Role and Team</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Account and Password</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-secondary-foreground">
            <ShieldAlert className="h-4 w-4 text-[var(--warning)]" />
            <span>
              Account status: <strong>{humanizeValue(String(employee.employment_status))}</strong>
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setReasonModal({ kind: "revoke_sessions" })}>
              <LogOut className="h-3.5 w-3.5" /> Sign Out Everywhere
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setReasonModal({ kind: "reset_pw" })}>
              <KeyRound className="h-3.5 w-3.5" /> Reset Password
            </Button>
            {employee.employment_status === "active" || employee.employment_status === "on_notice" ? (
              <Button size="sm" variant="danger" disabled={busy} onClick={() => setReasonModal({ kind: "status", nextStatus: "inactive" })}>
                Deactivate Account
              </Button>
            ) : (
              <Button size="sm" disabled={busy} onClick={() => setReasonModal({ kind: "status", nextStatus: "active" })}>
                Activate Account
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Account Activity ({accountActivity.length})</CardTitle></CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {accountActivity.length === 0 ? (
            <p className="p-4 text-muted-foreground">No account changes recorded yet.</p>
          ) : (
            accountActivity.map((ev) => (
              <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <div>
                  <span className="font-medium">{humanizeValue(ev.action.replace(/\./g, " "))}</span>
                  {ev.reason ? <span className="ml-2 text-secondary-foreground">· {ev.reason}</span> : null}
                </div>
                <span className="tabular-nums text-muted-foreground">
                  {formatDateTime(ev.created_at)}
                </span>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <ReasonDialog
        open={Boolean(reasonModal)}
        title={
          reasonModal?.kind === "reset_pw"
            ? "Reset Employee Password"
            : reasonModal?.kind === "revoke_sessions"
              ? "Sign Out Everywhere"
              : reasonModal?.kind === "status"
                ? reasonModal.nextStatus === "active"
                  ? "Activate Account"
                  : "Deactivate Account"
                : ""
        }
        description="Your reason is saved with this change in the audit log."
        label="Reason"
        confirmLabel={
          reasonModal?.kind === "reset_pw"
            ? "Generate Temporary Password"
            : reasonModal?.kind === "revoke_sessions"
              ? "Sign Out Everywhere"
              : reasonModal?.kind === "status" && reasonModal.nextStatus === "active"
                ? "Activate Account"
                : "Deactivate Account"
        }
        confirmVariant={reasonModal?.kind === "status" && reasonModal.nextStatus !== "active" ? "danger" : "primary"}
        busy={busy}
        onClose={() => setReasonModal(null)}
        onConfirm={executeReasonAction}
      />
    </div>
  );
}
