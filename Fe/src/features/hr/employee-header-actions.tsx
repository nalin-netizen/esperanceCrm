"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Archive, Ellipsis, Gauge, KeyRound, Pencil, RotateCcw, Shield, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DeleteEligibilityDialog, type DeleteTargetEmployee } from "@/components/shared/delete-eligibility-dialog";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { ButtonLink } from "@/components/ui/button-link";
import { Button } from "@/components/ui/primitives";
import { useAnchoredPopover } from "@/components/ui/use-anchored-popover";
import { callAction } from "@/lib/action-result";
import { archiveEmployeeAction, restoreEmployeeAction } from "./actions";

export function EmployeeHeaderActions({
  employee,
  canonicalHref,
  canEdit,
  canManageGovernance,
  isSelf,
  canViewIdCard,
  canViewPerformance
}: {
  employee: DeleteTargetEmployee;
  canonicalHref: string;
  canEdit: boolean;
  canManageGovernance: boolean;
  isSelf: boolean;
  canViewIdCard: boolean;
  canViewPerformance: boolean;
}) {
  const router = useRouter();
  const menu = useAnchoredPopover({ width: 220, align: "end", estimatedHeight: 220 });
  const [busy, setBusy] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [lifecycleModal, setLifecycleModal] = React.useState<"archive" | "restore" | null>(null);

  const handleLifecycleConfirm = async (reason: string) => {
    if (!lifecycleModal) return;
    setBusy(true);
    try {
      if (lifecycleModal === "archive") {
        await callAction(archiveEmployeeAction(employee.id, reason));
        toast.success(`${employee.full_name} archived and login disabled.`);
      } else {
        await callAction(restoreEmployeeAction(employee.id, reason));
        toast.success(`${employee.full_name} restored. Login remains disabled until explicitly activated.`);
      }
      setLifecycleModal(null);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update employee status.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
        {canViewIdCard ? (
          <ButtonLink href={isSelf ? "/my-id-card" : `${canonicalHref}?tab=documents`} variant="outline" size="sm">
            ID Card
          </ButtonLink>
        ) : null}
        {canViewPerformance ? (
          <ButtonLink href={isSelf ? "/my-performance" : `/performance/${employee.id}`} variant="outline" size="sm">
            <Gauge className="h-4 w-4" /> Performance
          </ButtonLink>
        ) : null}
        {canEdit ? (
          <ButtonLink href={`${canonicalHref}?tab=${canManageGovernance ? "employment" : "personal"}`} size="sm">
            <Pencil className="h-4 w-4" /> Edit Employee
          </ButtonLink>
        ) : null}
        {canManageGovernance ? (
          <div className="relative">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label="Employee governance actions"
              aria-expanded={menu.open}
              aria-haspopup="menu"
              ref={menu.triggerRef}
              onClick={() => menu.setOpen((o) => !o)}
            >
              <Ellipsis className="h-4 w-4" /> Actions
            </Button>
            {menu.open ? (
              <div
                role="menu"
                ref={menu.panelRef}
                style={menu.style}
                className="z-50 rounded-[8px] border border-border bg-popover p-1 text-popover-foreground shadow-lg"
              >
                <a
                  href={`${canonicalHref}?tab=access`}
                  role="menuitem"
                  onClick={() => menu.setOpen(false)}
                  className="flex items-center gap-2 rounded-[6px] px-2.5 py-2 text-[13px] font-medium hover:bg-[var(--hover-bg)]"
                >
                  <KeyRound className="h-4 w-4 text-muted-foreground" />
                  <span>Manage Account</span>
                </a>
                <a
                  href={`${canonicalHref}?tab=access`}
                  role="menuitem"
                  onClick={() => menu.setOpen(false)}
                  className="flex items-center gap-2 rounded-[6px] px-2.5 py-2 text-[13px] font-medium hover:bg-[var(--hover-bg)]"
                >
                  <Shield className="h-4 w-4 text-muted-foreground" />
                  <span>Manage Permissions</span>
                </a>
                {employee.archived_at ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      menu.setOpen(false);
                      setLifecycleModal("restore");
                    }}
                    className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] font-medium hover:bg-[var(--hover-bg)]"
                  >
                    <RotateCcw className="h-4 w-4 text-muted-foreground" />
                    <span>Restore Employee</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      menu.setOpen(false);
                      setLifecycleModal("archive");
                    }}
                    className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] font-medium hover:bg-[var(--hover-bg)]"
                  >
                    <Archive className="h-4 w-4 text-muted-foreground" />
                    <span>Archive Employee</span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    menu.setOpen(false);
                    setDeleteOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] font-medium text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                >
                  <Trash2 className="h-4 w-4 shrink-0" />
                  <span>Delete Employee</span>
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <ReasonDialog
        open={Boolean(lifecycleModal)}
        title={lifecycleModal === "archive" ? `Archive Employee: ${employee.full_name}` : `Restore Employee: ${employee.full_name}`}
        description={
          lifecycleModal === "archive"
            ? "Archiving preserves all business, payroll, attendance, and audit history while disabling login immediately."
            : "Restoring makes the record visible again without automatically re-enabling login."
        }
        label="Audit Reason"
        confirmLabel={lifecycleModal === "archive" ? "Archive Employee" : "Restore Employee"}
        confirmVariant={lifecycleModal === "archive" ? "danger" : "primary"}
        busy={busy}
        onClose={() => setLifecycleModal(null)}
        onConfirm={handleLifecycleConfirm}
      />

      <DeleteEligibilityDialog
        employee={employee}
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onDeleted={() => window.location.assign("/employees")}
        onRequestArchive={() => setLifecycleModal("archive")}
      />
    </>
  );
}
