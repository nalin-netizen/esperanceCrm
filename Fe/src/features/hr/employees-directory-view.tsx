"use client";

import * as React from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { Archive, AlertTriangle, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  ROLE_LABELS,
  routes,
  type AppRole,
  type EmployeeAccountStatus,
  type EmployeeStatusSnapshot,
  type EmploymentStatus
} from "@esperance/ba/shared-core";
import { AvailabilityBadge, EmployeeAvatar, WorkLocationBadge } from "@/components/shared/attendance-presence";
import { StatusBadge } from "@/components/shared/kpi-card";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { DataTable } from "@/components/tables/data-table";
import { TableRowActions, type RowActionItem } from "@/components/tables/table-row-actions";
import { useListQueryState } from "@/components/tables/use-list-query-state";
import { Button, Drawer, FormField, Input, SelectNative } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import {
  archiveEmployeeAction,
  deleteEmployeeAction,
  inspectEmployeeDeleteEligibilityAction,
  restoreEmployeeAction
} from "./actions";

export interface EmployeeDirectoryItem {
  id: string;
  employee_code: string;
  full_name: string;
  email: string;
  designation: string | null;
  department: string | null;
  team_name?: string | null;
  reporting_manager_id: string | null;
  reporting_manager_name?: string | null;
  reporting_manager_code?: string | null;
  role: AppRole;
  joining_date: string | null;
  employment_status: EmploymentStatus;
  account_status: EmployeeAccountStatus;
  avatar_file_id: string | null;
  archived_at: string | null;
  liveStatus?: EmployeeStatusSnapshot | null;
}

export function EmployeesDirectoryView({
  employees,
  total,
  page,
  pageSize,
  search,
  roleFilter,
  statusFilter,
  accountStatusFilter,
  departmentFilter,
  archivedOnly,
  sortBy,
  sortDir,
  departments,
  currentActorId,
  canManageLifecycle
}: {
  employees: EmployeeDirectoryItem[];
  total: number;
  page: number;
  pageSize: number;
  search: string;
  roleFilter: string;
  statusFilter: string;
  accountStatusFilter: string;
  departmentFilter: string;
  archivedOnly: boolean;
  sortBy: string;
  sortDir: "asc" | "desc";
  departments: Array<{ id: string; name: string }>;
  currentActorId: string;
  canManageLifecycle: boolean;
}) {
  const listState = useListQueryState();
  const hasFilters =
    roleFilter !== "all" ||
    statusFilter !== "all" ||
    accountStatusFilter !== "all" ||
    departmentFilter !== "all" ||
    archivedOnly ||
    search !== "";

  const [busy, setBusy] = React.useState(false);
  const [lifecycleModal, setLifecycleModal] = React.useState<
    | null
    | { kind: "archive"; employee: EmployeeDirectoryItem }
    | { kind: "restore"; employee: EmployeeDirectoryItem }
  >(null);

  const [deleteTarget, setDeleteTarget] = React.useState<EmployeeDirectoryItem | null>(null);
  const [deleteCheck, setDeleteCheck] = React.useState<{
    loading: boolean;
    eligible: boolean;
    reason: string | null;
    dependencies: Array<{ key: string; label: string; count: number }>;
  } | null>(null);
  const [deleteConfirmCode, setDeleteConfirmCode] = React.useState("");
  const [deleteReason, setDeleteReason] = React.useState("");

  const openDeleteInspect = async (emp: EmployeeDirectoryItem) => {
    setDeleteTarget(emp);
    setDeleteConfirmCode("");
    setDeleteReason("");
    setDeleteCheck({ loading: true, eligible: false, reason: null, dependencies: [] });
    try {
      const res = await callAction(inspectEmployeeDeleteEligibilityAction(emp.id));
      setDeleteCheck({ loading: false, ...res });
    } catch (err) {
      setDeleteCheck({
        loading: false,
        eligible: false,
        reason: err instanceof Error ? err.message : "Unable to inspect employee dependencies.",
        dependencies: []
      });
    }
  };

  const handleLifecycleConfirm = async (reason: string) => {
    if (!lifecycleModal) return;
    setBusy(true);
    try {
      if (lifecycleModal.kind === "archive") {
        await callAction(archiveEmployeeAction(lifecycleModal.employee.id, reason));
        toast.success(`${lifecycleModal.employee.full_name} archived and authentication disabled.`);
      } else {
        await callAction(restoreEmployeeAction(lifecycleModal.employee.id, reason));
        toast.success(`${lifecycleModal.employee.full_name} restored (login remains disabled until explicitly activated).`);
      }
      setLifecycleModal(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update employee status.");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTarget || !deleteCheck?.eligible || busy) return;
    setBusy(true);
    try {
      await callAction(
        deleteEmployeeAction(deleteTarget.id, {
          confirmEmployeeCode: deleteConfirmCode,
          reason: deleteReason
        })
      );
      toast.success(`${deleteTarget.full_name} (${deleteTarget.employee_code}) permanently deleted.`);
      setDeleteTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to delete employee record.");
    } finally {
      setBusy(false);
    }
  };

  const columns: ColumnDef<EmployeeDirectoryItem>[] = [
    {
      accessorKey: "full_name",
      header: "Employee",
      cell: ({ row }) => (
        <div className="flex min-w-[210px] items-center gap-2.5">
          <EmployeeAvatar
            name={row.original.full_name}
            avatarFileId={row.original.avatar_file_id}
            presence={row.original.liveStatus?.presenceStatus ?? "offline"}
            size="sm"
          />
          <div className="min-w-0">
            <Link
              href={routes.employee({ id: row.original.id, code: row.original.employee_code })}
              className="font-medium text-foreground hover:text-primary"
            >
              {row.original.full_name}
            </Link>
            <p className="truncate text-[12px] text-muted-foreground">{row.original.email}</p>
          </div>
        </div>
      )
    },
    {
      accessorKey: "employee_code",
      header: "Employee ID",
      cell: ({ row }) => <span className="font-mono text-[13px]">{row.original.employee_code}</span>
    },
    {
      id: "designation_dept",
      header: "Designation & Dept",
      cell: ({ row }) => (
        <div className="min-w-[140px]">
          <p className="text-[13px] font-medium text-foreground">{row.original.designation || "—"}</p>
          <p className="text-[12px] text-muted-foreground">{row.original.department || "No department"}</p>
        </div>
      )
    },
    {
      id: "team_manager",
      header: "Team & Manager",
      cell: ({ row }) => (
        <div className="min-w-[140px]">
          <p className="text-[13px] text-foreground">{row.original.team_name || "No team"}</p>
          {row.original.reporting_manager_id && row.original.reporting_manager_name ? (
            <Link
              href={routes.employee({
                id: row.original.reporting_manager_id,
                code: row.original.reporting_manager_code ?? null
              })}
              className="text-[12px] text-primary hover:underline"
            >
              {row.original.reporting_manager_name}
            </Link>
          ) : (
            <p className="text-[12px] text-muted-foreground">No manager</p>
          )}
        </div>
      )
    },
    { accessorKey: "role", header: "Role", cell: ({ row }) => ROLE_LABELS[row.original.role] },
    {
      id: "availability",
      header: "Presence & Location",
      cell: ({ row }) =>
        row.original.liveStatus ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <WorkLocationBadge value={row.original.liveStatus.workLocation} />
            <AvailabilityBadge value={row.original.liveStatus.availabilityStatus} />
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )
    },
    {
      accessorKey: "joining_date",
      header: "Joined",
      cell: ({ row }) => <span className="tabular-nums text-[13px]">{row.original.joining_date || "—"}</span>
    },
    {
      accessorKey: "employment_status",
      header: "Employment",
      cell: ({ row }) => <StatusBadge value={row.original.employment_status} domain="employee" />
    },
    {
      accessorKey: "account_status",
      header: "Account Access",
      cell: ({ row }) => <StatusBadge value={row.original.account_status || "active"} domain="account_status" />
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      enableHiding: false,
      cell: ({ row }) => {
        const emp = row.original;
        const href = routes.employee({ id: emp.id, code: emp.employee_code });
        const actions: RowActionItem[] = [
          { key: "view", kind: "view", label: `View Profile: ${emp.full_name}`, href }
        ];
        if (canManageLifecycle) {
          actions.push(
            { key: "edit", kind: "edit", label: `Edit Employee: ${emp.full_name}`, href: `${href}?tab=edit`, secondary: true },
            { key: "docs", kind: "view", label: "Manage Documents", href: `${href}?tab=documents`, secondary: true },
            { key: "bank", kind: "view", label: "Manage Banking Details", href: `${href}?tab=bank`, secondary: true },
            { key: "idcard", kind: "view", label: "Manage ID Card", href: `${href}?tab=id-card`, secondary: true }
          );
          if (emp.id !== currentActorId) {
            if (emp.archived_at) {
              actions.push({
                key: "restore",
                kind: "restore",
                label: `Restore ${emp.full_name}`,
                onClick: () => setLifecycleModal({ kind: "restore", employee: emp }),
                secondary: true
              });
            } else {
              actions.push({
                key: "archive",
                kind: "archive",
                label: `Archive ${emp.full_name}`,
                onClick: () => setLifecycleModal({ kind: "archive", employee: emp }),
                secondary: true
              });
            }
            actions.push({
              key: "delete",
              kind: "delete",
              label: `Delete ${emp.full_name}`,
              danger: true,
              onClick: () => void openDeleteInspect(emp),
              secondary: true
            });
          }
        }
        return <TableRowActions actions={actions} />;
      }
    }
  ];

  return (
    <>
      <DataTable
        columns={columns}
        data={employees}
        server={{
          total,
          page,
          pageSize,
          search,
          pending: listState.pending,
          onSearchChange: (q) => listState.update({ q }),
          onPageChange: (p) => listState.update({ page: p })
        }}
        searchPlaceholder="Search name, email, designation, or ESP-E ID..."
        emptyTitle={hasFilters ? "No employees match your filters" : "No employees found"}
        emptyDescription={
          hasFilters
            ? "Try clearing your search query or adjusting role, status, or department filters."
            : "Employee accounts provisioned by an Admin appear here."
        }
        toolbarExtra={
          <div className="flex flex-wrap items-center gap-2">
            <SelectNative
              aria-label="Filter by role"
              value={roleFilter}
              onChange={(e) => listState.update({ role: e.target.value })}
              className="w-36"
            >
              <option value="all">All Roles</option>
              {(Object.keys(ROLE_LABELS) as AppRole[]).map((r) => (
                <option key={r} value={r}>{ROLE_LABELS[r]}</option>
              ))}
            </SelectNative>
            <SelectNative
              aria-label="Filter by department"
              value={departmentFilter}
              onChange={(e) => listState.update({ department: e.target.value })}
              className="w-44"
            >
              <option value="all">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.name}>{d.name}</option>
              ))}
            </SelectNative>
            <SelectNative
              aria-label="Filter by employment status"
              value={statusFilter}
              onChange={(e) => listState.update({ status: e.target.value })}
              className="w-36"
            >
              <option value="all">Employment: All</option>
              <option value="active">Active</option>
              <option value="on_notice">On Notice</option>
              <option value="inactive">Inactive</option>
              <option value="exited">Exited</option>
              <option value="invited">Invited</option>
            </SelectNative>
            <SelectNative
              aria-label="Filter by account status"
              value={accountStatusFilter}
              onChange={(e) => listState.update({ account_status: e.target.value })}
              className="w-40"
            >
              <option value="all">Access: All</option>
              <option value="active">Account Active</option>
              <option value="password_setup_required">Password Setup</option>
              <option value="pending_activation">Pending Activation</option>
              <option value="not_created">No Auth Login</option>
              <option value="suspended">Suspended</option>
              <option value="disabled">Disabled</option>
              <option value="revoked">Revoked</option>
            </SelectNative>
            <SelectNative
              aria-label="Sort employees"
              value={`${sortBy}:${sortDir}`}
              onChange={(e) => {
                const [col, dir] = e.target.value.split(":");
                listState.update({ sort: col ?? "full_name", dir: dir ?? "asc" });
              }}
              className="w-40"
            >
              <option value="full_name:asc">Name (A-Z)</option>
              <option value="full_name:desc">Name (Z-A)</option>
              <option value="employee_code:asc">ID (Asc)</option>
              <option value="employee_code:desc">ID (Desc)</option>
              <option value="joining_date:desc">Newest Joiners</option>
              <option value="joining_date:asc">Earliest Joiners</option>
            </SelectNative>
            {canManageLifecycle ? (
              <Button
                size="sm"
                variant={archivedOnly ? "secondary" : "outline"}
                onClick={() => listState.update({ archived: archivedOnly ? null : "1" })}
              >
                <Archive className="h-3.5 w-3.5" /> {archivedOnly ? "Viewing Archived" : "Archived"}
              </Button>
            ) : null}
          </div>
        }
      />

      <ReasonDialog
        open={Boolean(lifecycleModal)}
        title={
          lifecycleModal?.kind === "archive"
            ? `Archive Employee: ${lifecycleModal.employee.full_name}`
            : lifecycleModal?.kind === "restore"
              ? `Restore Employee: ${lifecycleModal.employee.full_name}`
              : ""
        }
        description={
          lifecycleModal?.kind === "archive"
            ? "Archiving preserves all attendance, payroll, CRM, and audit history while disabling EOS login immediately."
            : "Restoring makes the profile visible again without automatically enabling login access."
        }
        label="Audit Reason"
        confirmLabel={lifecycleModal?.kind === "archive" ? "Archive Employee" : "Restore Employee"}
        confirmVariant={lifecycleModal?.kind === "archive" ? "danger" : "primary"}
        busy={busy}
        onClose={() => setLifecycleModal(null)}
        onConfirm={handleLifecycleConfirm}
      />

      <Drawer
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={deleteTarget ? `Permanent Delete Check: ${deleteTarget.full_name}` : "Delete Employee"}
        description="Only records with zero protected business, payroll, attendance, document, or audit history can be permanently deleted."
      >
        {deleteCheck?.loading ? (
          <p className="text-sm text-muted-foreground">Inspecting database dependencies across payroll, attendance, documents, CRM, and audit logs...</p>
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
              <div className="space-y-2">
                <p className="text-xs font-semibold text-foreground">Protected Historical Records Found:</p>
                <ul className="divide-y divide-border rounded-md border border-border text-xs">
                  {deleteCheck.dependencies.map((d) => (
                    <li key={d.key} className="flex items-center justify-between px-3 py-2">
                      <span>{d.label}</span>
                      <span className="font-mono font-semibold">{d.count}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setDeleteTarget(null)}>Close</Button>
              {deleteTarget && !deleteTarget.archived_at ? (
                <Button
                  variant="danger"
                  onClick={() => {
                    const target = deleteTarget;
                    setDeleteTarget(null);
                    setLifecycleModal({ kind: "archive", employee: target });
                  }}
                >
                  <Archive className="h-3.5 w-3.5" /> Archive Instead
                </Button>
              ) : null}
            </div>
          </div>
        ) : deleteTarget ? (
          <form onSubmit={handleConfirmDelete} className="space-y-4 text-sm">
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-foreground">
              Zero protected historical records found. Permanent deletion will remove this unused employee profile and its Supabase Auth login permanently.
            </div>
            <FormField label={`Type "${deleteTarget.employee_code}" to confirm`} required>
              <Input
                required
                placeholder={deleteTarget.employee_code}
                value={deleteConfirmCode}
                onChange={(e) => setDeleteConfirmCode(e.target.value)}
              />
            </FormField>
            <FormField label="Reason for Permanent Deletion" required>
              <Input
                required
                placeholder="e.g. Accidental duplicate draft created in error"
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
              />
            </FormField>
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)}>Cancel</Button>
              <Button type="submit" variant="danger" disabled={busy}>
                <Trash2 className="h-3.5 w-3.5" /> {busy ? "Deleting..." : "Permanently Delete"}
              </Button>
            </div>
          </form>
        ) : null}
      </Drawer>
    </>
  );
}
