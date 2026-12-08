"use client";

import * as React from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { ROLE_LABELS, routes, type AppRole, type EmployeeStatusSnapshot, type EmploymentStatus } from "@esperance/ba/shared-core";
import { AvailabilityBadge, EmployeeAvatar, WorkLocationBadge } from "@/components/shared/attendance-presence";
import { StatusBadge } from "@/components/shared/kpi-card";
import { DataTable } from "@/components/tables/data-table";
import { TableRowActions } from "@/components/tables/table-row-actions";
import { useListQueryState } from "@/components/tables/use-list-query-state";
import { SelectNative } from "@/components/ui/primitives";

export interface EmployeeDirectoryItem {
  id: string;
  employee_code: string;
  full_name: string;
  email: string;
  role: AppRole;
  joining_date: string | null;
  employment_status: EmploymentStatus;
  liveStatus?: EmployeeStatusSnapshot | null;
}

const columns: ColumnDef<EmployeeDirectoryItem>[] = [
  {
    accessorKey: "full_name",
    header: "Employee",
    cell: ({ row }) => (
      <div className="flex min-w-[200px] items-center gap-2.5">
        <EmployeeAvatar
          name={row.original.full_name}
          presence={row.original.liveStatus?.presenceStatus ?? "offline"}
          size="sm"
        />
        <div className="min-w-0">
          <Link href={routes.employee({ id: row.original.id, code: row.original.employee_code })} className="font-medium text-foreground hover:text-primary">
            {row.original.full_name}
          </Link>
          <p className="truncate text-[13px] text-muted-foreground">{row.original.email}</p>
        </div>
      </div>
    )
  },
  {
    accessorKey: "employee_code",
    header: "Code",
    cell: ({ row }) => <span className="font-mono text-[13px]">{row.original.employee_code}</span>
  },
  { accessorKey: "role", header: "Role", cell: ({ row }) => ROLE_LABELS[row.original.role] },
  {
    id: "availability",
    header: "Location & Availability",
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
    header: "Joining Date",
    cell: ({ row }) => <span className="tabular-nums">{row.original.joining_date || "—"}</span>
  },
  {
    accessorKey: "employment_status",
    header: "Status",
    cell: ({ row }) => <StatusBadge value={row.original.employment_status} domain="employee" />
  },
  {
    id: "actions",
    header: () => <span className="sr-only">Actions</span>,
    enableHiding: false,
    cell: ({ row }) => (
      <TableRowActions
        actions={[
          { key: "view", kind: "view", label: `View Employee: ${row.original.full_name}`, href: routes.employee({ id: row.original.id, code: row.original.employee_code }) }
        ]}
      />
    )
  }
];

export function EmployeesDirectoryView({
  employees,
  total,
  page,
  pageSize,
  search,
  roleFilter,
  statusFilter
}: {
  employees: EmployeeDirectoryItem[];
  total: number;
  page: number;
  pageSize: number;
  search: string;
  roleFilter: string;
  statusFilter: string;
}) {
  const listState = useListQueryState();
  const hasFilters = roleFilter !== "all" || statusFilter !== "all" || search !== "";

  return (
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
      searchPlaceholder="Search name, email, or ESP-E code..."
      emptyTitle={hasFilters ? "No employees match your filters" : "No employees found"}
      emptyDescription={hasFilters ? "Try clearing the search query or role/status filters." : "Employee accounts created by an Admin appear here."}
      toolbarExtra={
        <>
          <SelectNative
            aria-label="Filter by role"
            value={roleFilter}
            onChange={(e) => listState.update({ role: e.target.value })}
            className="w-40"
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
            className="w-40"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active</option>
            <option value="on_notice">On Notice</option>
            <option value="inactive">Inactive</option>
            <option value="exited">Exited</option>
          </SelectNative>
        </>
      }
    />
  );
}
