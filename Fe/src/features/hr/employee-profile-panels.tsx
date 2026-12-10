"use client";

import * as React from "react";
import { Archive, AlertTriangle, Check, Copy, KeyRound, LogOut, Mail, RotateCcw, ShieldAlert, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import {
  adminChangeEmailSchema,
  adminEditEmployeeSchema,
  ALL_ROLES,
  formatDate,
  formatDateTime,
  humanizeValue,
  ROLE_LABELS,
  type AppRole,
  type EmployeeAccountStatus,
  type EmploymentStatus
} from "@esperance/ba/shared";
import { StatusBadge } from "@/components/shared/kpi-card";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Button, Card, CardContent, CardHeader, CardTitle, Drawer, FormField, Input, SelectNative } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import {
  adminChangeEmailAction,
  adminEditEmployeeAction,
  adminResetPasswordAction,
  adminRevokeSessionsAction,
  archiveEmployeeAction,
  archiveEmployeeDocumentAction,
  deleteEmployeeAction,
  inspectEmployeeDeleteEligibilityAction,
  restoreEmployeeAction,
  setAccountStatusAction,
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
  departments,
  designations,
  accountActivity
}: {
  employee: Record<string, unknown>;
  teams: Array<{ id: string; name: string }>;
  managers: Array<{ id: string; full_name: string }>;
  departments: Array<{ id: string; name: string }>;
  designations: Array<{ id: string; name: string }>;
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
  const [emailForm, setEmailForm] = React.useState({
    email: String(employee.email || ""),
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
    | { kind: "account_status"; nextStatus: EmployeeAccountStatus; label: string }
    | { kind: "archive" }
    | { kind: "restore" }
    | { kind: "reset_pw" }
    | { kind: "revoke_sessions" }
  >(null);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [deleteCheck, setDeleteCheck] = React.useState<{
    loading: boolean;
    eligible: boolean;
    reason: string | null;
    dependencies: Array<{ key: string; label: string; count: number }>;
  } | null>(null);
  const [deleteConfirmCode, setDeleteConfirmCode] = React.useState("");
  const [deleteReason, setDeleteReason] = React.useState("");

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
        toast.success(reasonModal.nextStatus === "active" ? "Employment reactivated." : "Employment status updated.");
      } else if (reasonModal.kind === "account_status") {
        await callAction(setAccountStatusAction(String(employee.id), reasonModal.nextStatus, why));
        toast.success(`Login access updated: ${reasonModal.label}`);
      } else if (reasonModal.kind === "archive") {
        await callAction(archiveEmployeeAction(String(employee.id), why));
        toast.success("Employee archived and login disabled.");
      } else if (reasonModal.kind === "restore") {
        await callAction(restoreEmployeeAction(String(employee.id), why));
        toast.success("Employee restored. Login stays disabled until explicitly activated.");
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

  const handleChangeEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const parsed = adminChangeEmailSchema.safeParse(emailForm);
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Invalid email update fields.");
      return;
    }
    setBusy(true);
    try {
      await callAction(adminChangeEmailAction(String(employee.id), parsed.data));
      toast.success("Official work email synchronized across Supabase Auth and Employee Profile.");
      setEmailForm((f) => ({ ...f, reason: "" }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to change employee email.");
    } finally {
      setBusy(false);
    }
  };

  const openDeleteDrawer = async () => {
    setDeleteOpen(true);
    setDeleteConfirmCode("");
    setDeleteReason("");
    setDeleteCheck({ loading: true, eligible: false, reason: null, dependencies: [] });
    try {
      const res = await callAction(inspectEmployeeDeleteEligibilityAction(String(employee.id)));
      setDeleteCheck({ loading: false, ...res });
    } catch (err) {
      setDeleteCheck({
        loading: false,
        eligible: false,
        reason: err instanceof Error ? err.message : "Unable to inspect dependencies.",
        dependencies: []
      });
    }
  };

  const handleDeleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteCheck?.eligible || busy) return;
    setBusy(true);
    try {
      await callAction(
        deleteEmployeeAction(String(employee.id), {
          confirmEmployeeCode: deleteConfirmCode,
          reason: deleteReason
        })
      );
      toast.success("Employee permanently deleted.");
      window.location.assign("/employees");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to permanently delete employee.");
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
              <SelectNative value={editForm.department} onChange={(e) => setEditForm({ ...editForm, department: e.target.value })}>
                <option value="">Select department...</option>
                {editForm.department && !departments.some((d) => d.name === editForm.department) ? (
                  <option value={editForm.department}>{editForm.department}</option>
                ) : null}
                {departments.map((d) => (
                  <option key={d.id} value={d.name}>{d.name}</option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Designation">
              <SelectNative value={editForm.designation} onChange={(e) => setEditForm({ ...editForm, designation: e.target.value })}>
                <option value="">Select designation...</option>
                {editForm.designation && !designations.some((d) => d.name === editForm.designation) ? (
                  <option value={editForm.designation}>{editForm.designation}</option>
                ) : null}
                {designations.map((d) => (
                  <option key={d.id} value={d.name}>{d.name}</option>
                ))}
              </SelectNative>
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
        <CardHeader><CardTitle className="flex items-center gap-2"><Mail className="h-4 w-4" /> Official Work Email (Synced with Supabase Auth)</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={handleChangeEmail} className="grid gap-3 sm:grid-cols-3">
            <FormField label="Official Email" required>
              <Input type="email" required value={emailForm.email} onChange={(e) => setEmailForm({ ...emailForm, email: e.target.value })} />
            </FormField>
            <FormField label="Reason for Email Change" required className="sm:col-span-2">
              <Input required placeholder="e.g. Name update or official domain transition" value={emailForm.reason} onChange={(e) => setEmailForm({ ...emailForm, reason: e.target.value })} />
            </FormField>
            <div className="sm:col-span-3 flex justify-end">
              <Button type="submit" size="sm" variant="outline" disabled={busy}>Sync Email Across Auth & Profile</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Account Access, Password & Lifecycle Governance</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-secondary-foreground">
              <ShieldAlert className="h-4 w-4 text-[var(--warning)]" />
              <span>Employment:</span>
              <StatusBadge value={String(employee.employment_status)} domain="employee" />
              <span className="ml-2">Access:</span>
              <StatusBadge value={String(employee.account_status || "active")} domain="account_status" />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setReasonModal({ kind: "revoke_sessions" })}>
                <LogOut className="h-3.5 w-3.5" /> Sign Out Everywhere
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setReasonModal({ kind: "reset_pw" })}>
                <KeyRound className="h-3.5 w-3.5" /> Reset Password
              </Button>
              {employee.account_status === "active" || employee.account_status === "password_setup_required" ? (
                <>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setReasonModal({ kind: "account_status", nextStatus: "suspended", label: "Suspend Login Access" })}>
                    Suspend Access
                  </Button>
                  <Button size="sm" variant="danger" disabled={busy} onClick={() => setReasonModal({ kind: "status", nextStatus: "inactive" })}>
                    Deactivate Account
                  </Button>
                </>
              ) : !employee.archived_at ? (
                <Button size="sm" disabled={busy} onClick={() => setReasonModal({ kind: "account_status", nextStatus: "active", label: "Enable Login Access" })}>
                  Activate Login Access
                </Button>
              ) : null}
              {employee.archived_at ? (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setReasonModal({ kind: "restore" })}>
                  <RotateCcw className="h-3.5 w-3.5" /> Restore Employee
                </Button>
              ) : (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setReasonModal({ kind: "archive" })}>
                  <Archive className="h-3.5 w-3.5" /> Archive Employee
                </Button>
              )}
              <Button size="sm" variant="danger" disabled={busy} onClick={() => void openDeleteDrawer()}>
                <Trash2 className="h-3.5 w-3.5" /> Delete Eligibility
              </Button>
            </div>
          </div>
          {employee.archived_at ? (
            <p className="rounded border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
              Archived on {formatDateTime(String(employee.archived_at))}{employee.archive_reason ? ` · Reason: ${String(employee.archive_reason)}` : ""}
            </p>
          ) : null}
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
              : reasonModal?.kind === "account_status"
                ? reasonModal.label
                : reasonModal?.kind === "archive"
                  ? "Archive Employee Record"
                  : reasonModal?.kind === "restore"
                    ? "Restore Archived Employee"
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
              : reasonModal?.kind === "account_status"
                ? reasonModal.label
                : reasonModal?.kind === "archive"
                  ? "Archive Employee"
                  : reasonModal?.kind === "restore"
                    ? "Restore Employee"
                    : reasonModal?.kind === "status" && reasonModal.nextStatus === "active"
                      ? "Activate Account"
                      : "Deactivate Account"
        }
        confirmVariant={
          reasonModal?.kind === "archive" ||
          (reasonModal?.kind === "account_status" && reasonModal.nextStatus !== "active") ||
          (reasonModal?.kind === "status" && reasonModal.nextStatus !== "active")
            ? "danger"
            : "primary"
        }
        busy={busy}
        onClose={() => setReasonModal(null)}
        onConfirm={executeReasonAction}
      />

      <Drawer
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={`Permanent Delete Check: ${String(employee.full_name)}`}
        description="Permanent deletion is permitted only when an employee has zero historical business, payroll, attendance, document, or audit dependencies."
      >
        {deleteCheck?.loading ? (
          <p className="text-sm text-muted-foreground">Inspecting database dependencies...</p>
        ) : deleteCheck && !deleteCheck.eligible ? (
          <div className="space-y-4 text-sm">
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 space-y-2">
              <div className="flex items-center gap-2 font-semibold text-foreground">
                <AlertTriangle className="h-4 w-4 text-amber-500" />
                <span>Permanent Deletion Blocked</span>
              </div>
              <p className="text-xs text-secondary-foreground">{deleteCheck.reason}</p>
            </div>
            {deleteCheck.dependencies.length > 0 ? (
              <ul className="divide-y divide-border rounded-md border border-border text-xs">
                {deleteCheck.dependencies.map((d) => (
                  <li key={d.key} className="flex items-center justify-between px-3 py-2">
                    <span>{d.label}</span>
                    <span className="font-mono font-semibold">{d.count}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDeleteOpen(false)}>Close</Button>
              {!employee.archived_at ? (
                <Button
                  variant="danger"
                  onClick={() => {
                    setDeleteOpen(false);
                    setReasonModal({ kind: "archive" });
                  }}
                >
                  <Archive className="h-3.5 w-3.5" /> Archive Instead
                </Button>
              ) : null}
            </div>
          </div>
        ) : (
          <form onSubmit={handleDeleteSubmit} className="space-y-4 text-sm">
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-foreground">
              This unused employee record has zero historical dependencies and can be permanently deleted.
            </div>
            <FormField label={`Type "${String(employee.employee_code)}" to confirm`} required>
              <Input required placeholder={String(employee.employee_code)} value={deleteConfirmCode} onChange={(e) => setDeleteConfirmCode(e.target.value)} />
            </FormField>
            <FormField label="Audit Reason" required>
              <Input required placeholder="Why are you permanently deleting this record?" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} />
            </FormField>
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <Button type="button" variant="outline" onClick={() => setDeleteOpen(false)}>Cancel</Button>
              <Button type="submit" variant="danger" disabled={busy}>
                <Trash2 className="h-3.5 w-3.5" /> {busy ? "Deleting..." : "Permanently Delete"}
              </Button>
            </div>
          </form>
        )}
      </Drawer>
    </div>
  );
}
