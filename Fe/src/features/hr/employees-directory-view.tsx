"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { Archive } from "lucide-react";
import { toast } from "sonner";
import {
  ROLE_LABELS,
  routes,
  type AppRole,
  type EmployeeAccountStatus,
  type EmploymentStatus
} from "@esperance/ba/shared-core";
import { EmployeeAvatar } from "@/components/shared/attendance-presence";
import { DeleteEligibilityDialog, type DeleteTargetEmployee } from "@/components/shared/delete-eligibility-dialog";
import { StatusBadge } from "@/components/shared/kpi-card";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { DataTable } from "@/components/tables/data-table";
import { TableRowActions, type RowActionItem } from "@/components/tables/table-row-actions";
import { useListQueryState } from "@/components/tables/use-list-query-state";
import { Button, Card, CardContent, SelectNative } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { archiveEmployeeAction, restoreEmployeeAction } from "./actions";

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
}

export function EmployeesDirectoryView({
  employees,
  stats,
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
  canManageLifecycle,
  canEditHr = false
}: {
  employees: EmployeeDirectoryItem[];
  stats: { active: number; onboarding: number; pendingActivation: number; archived: number };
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
  canEditHr?: boolean;
}) {
  const router = useRouter();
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
    | { kind: "archive"; employee: DeleteTargetEmployee }
    | { kind: "restore"; employee: DeleteTargetEmployee }
  >(null);
  const [deleteTarget, setDeleteTarget] = React.useState<DeleteTargetEmployee | null>(null);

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
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update employee status.");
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
          <EmployeeAvatar name={row.original.full_name} avatarFileId={row.original.avatar_file_id} size="sm" />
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
      header: "Designation & Department",
      cell: ({ row }) => (
        <div className="min-w-[150px]">
          <p className="text-[13px] font-medium text-foreground">{row.original.designation || ROLE_LABELS[row.original.role]}</p>
          <p className="text-[12px] text-muted-foreground">{row.original.department || "Unassigned"}</p>
        </div>
      )
    },
    {
      id: "reporting_manager",
      header: "Reporting Manager",
      cell: ({ row }) =>
        row.original.reporting_manager_id && row.original.reporting_manager_name ? (
          <Link
            href={routes.employee({
              id: row.original.reporting_manager_id,
              code: row.original.reporting_manager_code ?? null
            })}
            className="text-[13px] text-primary hover:underline"
          >
            {row.original.reporting_manager_name}
          </Link>
        ) : (
          <span className="text-[12px] text-muted-foreground">None</span>
        )
    },
    {
      accessorKey: "employment_status",
      header: "Employment Status",
      cell: ({ row }) => <StatusBadge value={row.original.employment_status} domain="employee" />
    },
    {
      accessorKey: "account_status",
      header: "Account Status",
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
          { key: "view", kind: "view", label: `View Employee: ${emp.full_name}`, href }
        ];
        if (canManageLifecycle || canEditHr) {
          actions.push({
            key: "edit",
            kind: "edit",
            label: `Edit Employee: ${emp.full_name}`,
            href: canManageLifecycle ? `${href}?tab=employment` : `${href}?tab=personal`
          });
        }
        if (canManageLifecycle) {
          actions.push(
            {
              key: "delete",
              kind: "delete",
              label: `Delete Employee: ${emp.full_name}`,
              danger: true,
              onClick: () => setDeleteTarget(emp)
            },
            {
              key: "manage-account",
              kind: "view",
              label: "Manage Account",
              href: `${href}?tab=access`,
              secondary: true
            },
            {
              key: "manage-permissions",
              kind: "tags",
              label: "Manage Permissions",
              href: `${href}?tab=access`,
              secondary: true
            }
          );
          if (emp.id !== currentActorId) {
            if (emp.archived_at) {
              actions.push({
                key: "restore",
                kind: "restore",
                label: "Restore Employee",
                onClick: () => setLifecycleModal({ kind: "restore", employee: emp }),
                secondary: true
              });
            } else {
              actions.push({
                key: "archive",
                kind: "archive",
                label: "Archive Employee",
                onClick: () => setLifecycleModal({ kind: "archive", employee: emp }),
                secondary: true
              });
            }
          }
        }
        return <TableRowActions actions={actions} />;
      }
    }
  ];

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Active Employees</p>
            <p className="mt-1 text-2xl font-semibold text-foreground">{stats.active}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Onboarding in Progress</p>
            <p className="mt-1 text-2xl font-semibold text-foreground">{stats.onboarding}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Pending Activation</p>
            <p className="mt-1 text-2xl font-semibold text-foreground">{stats.pendingActivation}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Archived Employees</p>
            <p className="mt-1 text-2xl font-semibold text-foreground">{stats.archived}</p>
          </CardContent>
        </Card>
      </div>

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
              className="w-36"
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

      <DeleteEligibilityDialog
        employee={deleteTarget}
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onDeleted={() => router.refresh()}
        onRequestArchive={(emp) => setLifecycleModal({ kind: "archive", employee: emp })}
      />
    </div>
  );
}
