"use client";

import * as React from "react";
import { AlertTriangle, Archive, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/shared/kpi-card";
import { Button, Drawer, FormField, Input } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import {
  deleteEmployeeAction,
  inspectEmployeeDeleteEligibilityAction
} from "@/features/hr/actions";

export interface DeleteTargetEmployee {
  id: string;
  employee_code: string;
  full_name: string;
  employment_status?: string | null;
  account_status?: string | null;
  archived_at?: string | null;
}

export function DeleteEligibilityDialog({
  employee,
  open,
  onClose,
  onDeleted,
  onRequestArchive
}: {
  employee: DeleteTargetEmployee | null;
  open: boolean;
  onClose: () => void;
  onDeleted?: (deleted: DeleteTargetEmployee) => void;
  onRequestArchive?: (employee: DeleteTargetEmployee) => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const [confirmCode, setConfirmCode] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [ackUnlink, setAckUnlink] = React.useState(false);
  const [check, setCheck] = React.useState<{
    loading: boolean;
    eligible: boolean;
    reason: string | null;
    dependencies: Array<{ key: string; label: string; count: number }>;
    unlinkWarnings?: Array<{ key: string; label: string; count: number }>;
  } | null>(null);

  React.useEffect(() => {
    if (!open || !employee) return;
    let cancelled = false;
    setConfirmCode("");
    setReason("");
    setAckUnlink(false);
    setCheck({ loading: true, eligible: false, reason: null, dependencies: [], unlinkWarnings: [] });
    void (async () => {
      try {
        const res = await callAction(inspectEmployeeDeleteEligibilityAction(employee.id));
        if (!cancelled) setCheck({ loading: false, ...res });
      } catch (err) {
        if (!cancelled) {
          setCheck({
            loading: false,
            eligible: false,
            reason: err instanceof Error ? err.message : "Unable to inspect employee dependencies.",
            dependencies: [],
            unlinkWarnings: []
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, employee]);

  const unlinkWarnings = check?.unlinkWarnings ?? [];
  const needsUnlinkAck = unlinkWarnings.length > 0;

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!employee || !check?.eligible || busy) return;
    if (needsUnlinkAck && !ackUnlink) {
      toast.error("Confirm unassigning direct reports / teams before permanently deleting.");
      return;
    }
    setBusy(true);
    try {
      await callAction(
        deleteEmployeeAction(employee.id, {
          confirmEmployeeCode: confirmCode,
          reason
        })
      );
      toast.success(`${employee.full_name} (${employee.employee_code}) permanently deleted across EOS, Supabase Auth, and R2.`);
      onClose();
      if (onDeleted) onDeleted(employee);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to delete employee record.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      open={open && Boolean(employee)}
      onClose={onClose}
      title={employee ? `Delete Employee: ${employee.full_name}` : "Delete Employee"}
      description="Employees with zero payroll, attendance, leave, CRM, or document history can be permanently deleted."
    >
      {employee ? (
        <div className="space-y-4 text-sm">
          <div className="rounded-lg border border-border bg-muted/50 p-3 text-xs space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground">{employee.full_name}</span>
              <span className="font-mono font-semibold text-foreground">{employee.employee_code}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {employee.employment_status ? (
                <StatusBadge value={String(employee.employment_status)} domain="employee" />
              ) : null}
              {employee.account_status ? (
                <StatusBadge value={String(employee.account_status)} domain="account_status" />
              ) : null}
              {employee.archived_at ? (
                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  Archived
                </span>
              ) : null}
            </div>
          </div>

          {check?.loading ? (
            <p className="text-sm text-muted-foreground">
              Inspecting dependencies across payroll, payslips, attendance, leave, documents, CRM, and reporting lines...
            </p>
          ) : check && !check.eligible ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 space-y-2">
                <div className="flex items-center gap-2 font-semibold text-foreground">
                  <AlertTriangle className="h-4 w-4 text-amber-500" />
                  <span>Permanent Deletion Blocked</span>
                </div>
                <p className="text-xs text-secondary-foreground">{check.reason}</p>
              </div>
              {check.dependencies.length > 0 ? (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-foreground">Protected Business / HR Records Found:</p>
                  <ul className="divide-y divide-border rounded-md border border-border text-xs">
                    {check.dependencies.map((d) => (
                      <li key={d.key} className="flex items-center justify-between px-3 py-2">
                        <span>{d.label}</span>
                        <span className="font-mono font-semibold">{d.count}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
                <Button variant="outline" onClick={onClose}>Close</Button>
                <Button
                  type="button"
                  variant="danger"
                  disabled
                  title="Permanent delete is disabled while protected business or HR history exists."
                >
                  <Trash2 className="h-3.5 w-3.5" /> Permanently Delete (Blocked)
                </Button>
                {onRequestArchive && !employee.archived_at ? (
                  <Button
                    variant="danger"
                    onClick={() => {
                      onClose();
                      onRequestArchive(employee);
                    }}
                  >
                    <Archive className="h-3.5 w-3.5" /> Archive Employee Instead
                  </Button>
                ) : null}
              </div>
            </div>
          ) : (
            <form onSubmit={handleConfirmDelete} className="space-y-4">
              {needsUnlinkAck ? (
                <div className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs">
                  <p className="font-semibold text-foreground">
                    Structural References Will Be Unassigned
                  </p>
                  <p className="text-secondary-foreground">
                    This account has no protected payroll, attendance, leave, CRM, or document history. Deleting will clear reporting assignments and preserve immutable audit logs:
                  </p>
                  <ul className="divide-y divide-border/60 rounded border border-border bg-card">
                    {unlinkWarnings.map((w) => (
                      <li key={w.key} className="flex items-center justify-between px-3 py-1.5">
                        <span>{w.label}</span>
                        <span className="font-mono font-semibold">{w.count}</span>
                      </li>
                    ))}
                  </ul>
                  <label className="flex items-start gap-2 pt-1 text-foreground">
                    <input
                      type="checkbox"
                      checked={ackUnlink}
                      onChange={(e) => setAckUnlink(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 rounded border-border"
                    />
                    <span>I understand this unassigns direct reports / team leadership and permanently deletes this employee.</span>
                  </label>
                </div>
              ) : (
                <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-foreground">
                  This employee record has zero historical dependencies and is eligible for permanent removal across Supabase Auth, PostgreSQL, and Cloudflare R2.
                </div>
              )}

              <FormField label={`Confirm by typing "${employee.employee_code}"`} required>
                <Input
                  required
                  placeholder={employee.employee_code}
                  value={confirmCode}
                  onChange={(e) => setConfirmCode(e.target.value)}
                />
              </FormField>
              <FormField label="Audit Deletion Reason" required>
                <Input
                  required
                  minLength={3}
                  placeholder="e.g. Removing unused test account or duplicate unactivated profile"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </FormField>
              <div className="flex justify-end gap-2 border-t border-border pt-4">
                <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
                <Button type="submit" variant="danger" disabled={busy || (needsUnlinkAck && !ackUnlink)}>
                  <Trash2 className="h-3.5 w-3.5" /> {busy ? "Deleting..." : "Permanently Delete Employee"}
                </Button>
              </div>
            </form>
          )}
        </div>
      ) : null}
    </Drawer>
  );
}
