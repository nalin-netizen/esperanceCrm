"use client";

import * as React from "react";
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type RowSelectionState,
  type SortingState,
  type VisibilityState
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronsUpDown, Columns3 } from "lucide-react";
import { Button, EmptyState } from "@/components/ui/primitives";
import { SearchInput } from "@/components/forms/search-input";
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS } from "@/lib/list-params";
import { Pagination } from "./pagination-bar";
import { Table, TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow } from "./table";

interface DataTableProps<TData, TValue> {
  columns: ColumnDef<TData, TValue>[];
  data: TData[];
  searchPlaceholder?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  /** Client mode only: initial rows per page (server mode takes it from `server.pageSize`). */
  pageSize?: number;
  enableSelection?: boolean;
  onRowClick?: (row: TData) => void;
  /** Highlights the row the user is viewing (e.g. in a side detail panel). */
  isRowActive?: (row: TData) => boolean;
  toolbarExtra?: React.ReactNode;
  bulkActions?: (selectedRows: TData[], clearSelection: () => void) => React.ReactNode;
  /** Hide the Columns visibility menu (small fixed tables). */
  hideColumnMenu?: boolean;
  /**
   * Server mode: `data` is one page already filtered by the database. Search,
   * paging and (when `sort` is given) sorting are delegated to the caller,
   * usually URL params via `useListQueryState`.
   */
  server?: ServerPagination;
}

export interface ServerSort {
  /** Current server sort column id (matches a column id / accessorKey). */
  by: string;
  dir: "asc" | "desc" | string;
  /** Column ids the database can sort by. Other headers are not clickable. */
  columns: readonly string[];
  onChange: (by: string, dir: "asc" | "desc") => void;
}

export interface ServerPagination {
  total: number;
  page: number;
  pageSize: number;
  /** Omit both to hide the search box (lists without a search). */
  search?: string;
  onSearchChange?: (value: string) => void;
  onPageChange: (page: number) => void;
  /** Defaults to updating the `pageSizeKey` URL param and resetting the page. */
  onPageSizeChange?: (size: number) => void;
  /** URL keys, for screens with more than one paged list. */
  pageKey?: string;
  pageSizeKey?: string;
  sort?: ServerSort;
  pending?: boolean;
}

function SortIcon({ state }: { state: false | "asc" | "desc" }) {
  if (state === "asc") return <ArrowUp className="h-4 w-4 text-foreground" aria-hidden="true" />;
  if (state === "desc") return <ArrowDown className="h-4 w-4 text-foreground" aria-hidden="true" />;
  return <ChevronsUpDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />;
}

/**
 * Global EOS data table (TanStack Table). One implementation for every
 * listing: shared table primitives, debounced SearchInput, column visibility,
 * row selection + bulk actions, accessible sorting and the shared Pagination.
 */
export function DataTable<TData, TValue>({
  columns,
  data,
  searchPlaceholder = "Search records...",
  emptyTitle = "No records found",
  emptyDescription = "Adjust your filters or add a new record to get started.",
  emptyAction,
  pageSize = DEFAULT_PAGE_SIZE,
  enableSelection = false,
  onRowClick,
  isRowActive,
  toolbarExtra,
  bulkActions,
  hideColumnMenu = false,
  server
}: DataTableProps<TData, TValue>) {
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [globalFilter, setGlobalFilter] = React.useState("");
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>({});
  const [rowSelection, setRowSelection] = React.useState<RowSelectionState>({});
  const [showColumnMenu, setShowColumnMenu] = React.useState(false);
  const columnMenuRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!showColumnMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (columnMenuRef.current && !columnMenuRef.current.contains(e.target as Node)) setShowColumnMenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowColumnMenu(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [showColumnMenu]);

  const tableColumns = React.useMemo(() => {
    if (!enableSelection) return columns;
    const selectCol: ColumnDef<TData, unknown> = {
      id: "_select",
      enableSorting: false,
      enableHiding: false,
      header: ({ table }) => (
        <input
          type="checkbox"
          aria-label="Select all rows on page"
          checked={table.getIsAllPageRowsSelected()}
          onChange={table.getToggleAllPageRowsSelectedHandler()}
          className="h-4 w-4 cursor-pointer rounded accent-primary"
        />
      ),
      cell: ({ row }) => (
        <input
          type="checkbox"
          aria-label="Select row"
          checked={row.getIsSelected()}
          onChange={row.getToggleSelectedHandler()}
          onClick={(e) => e.stopPropagation()}
          className="h-4 w-4 cursor-pointer rounded accent-primary"
        />
      )
    };
    return [selectCol as ColumnDef<TData, TValue>, ...columns];
  }, [columns, enableSelection]);

  // A new server page means new rows: drop selections that pointed at old ones.
  React.useEffect(() => {
    if (server) setRowSelection({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const serverSort = server?.sort;
  const serverSortState: SortingState = React.useMemo(
    () => (serverSort ? [{ id: serverSort.by, desc: serverSort.dir !== "asc" }] : []),
    [serverSort]
  );

  const table = useReactTable({
    data,
    columns: tableColumns,
    state: server
      ? {
          sorting: serverSortState,
          columnVisibility,
          rowSelection,
          pagination: { pageIndex: server.page - 1, pageSize: server.pageSize }
        }
      : { sorting, globalFilter, columnVisibility, rowSelection },
    manualPagination: Boolean(server),
    manualFiltering: Boolean(server),
    // Server pages are ordered by the database; sorting one page in the browser
    // would misrepresent the full result, so only DB-sortable columns sort.
    manualSorting: Boolean(server),
    enableSorting: server ? Boolean(serverSort) : true,
    pageCount: server ? Math.max(1, Math.ceil(server.total / server.pageSize)) : undefined,
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    enableRowSelection: enableSelection,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize } }
  });

  const isHeaderSortable = (columnId: string, canSort: boolean) => {
    if (columnId === "_select") return false;
    if (server) return Boolean(serverSort?.columns.includes(columnId));
    return canSort;
  };

  const toggleSort = (columnId: string, fallback: ((e: unknown) => void) | undefined) => (e: React.MouseEvent) => {
    if (server && serverSort) {
      const nextDir = serverSort.by === columnId && serverSort.dir === "asc" ? "desc" : "asc";
      serverSort.onChange(columnId, nextDir);
      return;
    }
    fallback?.(e);
  };

  const selectedRows = table.getSelectedRowModel().rows.map((r) => r.original);
  const recordCount = server ? server.total : table.getFilteredRowModel().rows.length;
  const rows = table.getRowModel().rows;
  const hideableColumns = table.getAllLeafColumns().filter((col) => col.id !== "_select" && col.getCanHide());
  const showSearch = !(server && !server.onSearchChange);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          {showSearch ? (
            <SearchInput
              value={server ? server.search ?? "" : globalFilter}
              onSearch={server ? server.onSearchChange! : setGlobalFilter}
              debounceMs={server ? 300 : 0}
              pending={server?.pending}
              placeholder={searchPlaceholder}
            />
          ) : null}
          {toolbarExtra}
        </div>

        <div className="flex items-center gap-2">
          <span className="tabular-nums text-[13px] text-muted-foreground">
            {recordCount.toLocaleString("en-IN")} {recordCount === 1 ? "record" : "records"}
          </span>
          {!hideColumnMenu && hideableColumns.length > 1 ? (
            <div className="relative" ref={columnMenuRef}>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowColumnMenu((s) => !s)}
                aria-expanded={showColumnMenu}
                aria-haspopup="true"
              >
                <Columns3 className="h-4 w-4" aria-hidden="true" /> Columns
              </Button>
              {showColumnMenu ? (
                <div className="absolute right-0 z-20 mt-1 w-52 rounded-[8px] border border-border bg-popover p-1.5 text-popover-foreground shadow-lg">
                  {hideableColumns.map((col) => (
                    <label
                      key={col.id}
                      className="flex cursor-pointer items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] hover:bg-[var(--hover-bg)]"
                    >
                      <input
                        type="checkbox"
                        checked={col.getIsVisible()}
                        onChange={col.getToggleVisibilityHandler()}
                        className="h-4 w-4 accent-primary"
                      />
                      <span className="truncate capitalize">{col.id.replace(/_/g, " ")}</span>
                    </label>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {selectedRows.length > 0 && bulkActions ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--brand-border)] bg-accent px-4 py-2 text-[13px] text-accent-foreground">
          <span className="font-medium">{selectedRows.length} selected</span>
          <div className="flex items-center gap-2">{bulkActions(selectedRows, () => setRowSelection({}))}</div>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />
      ) : (
        <TableContainer busy={server?.pending}>
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  {headerGroup.headers.map((header) => {
                    const sortable = !header.isPlaceholder && isHeaderSortable(header.column.id, header.column.getCanSort());
                    const sortState = header.column.getIsSorted();
                    return (
                      <TableHead
                        key={header.id}
                        aria-sort={
                          sortable ? (sortState === "asc" ? "ascending" : sortState === "desc" ? "descending" : "none") : undefined
                        }
                        className={header.column.id === "_select" ? "w-12" : undefined}
                      >
                        {header.isPlaceholder ? null : sortable ? (
                          <button
                            type="button"
                            onClick={toggleSort(header.column.id, header.column.getToggleSortingHandler())}
                            className="-mx-1 inline-flex items-center gap-1.5 rounded-[4px] px-1 py-0.5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {flexRender(header.column.columnDef.header, header.getContext())}
                            <SortIcon state={sortState} />
                          </button>
                        ) : (
                          flexRender(header.column.columnDef.header, header.getContext())
                        )}
                      </TableHead>
                    );
                  })}
                </tr>
              ))}
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const active = row.getIsSelected() || Boolean(isRowActive?.(row.original));
                return (
                  <TableRow
                    key={row.id}
                    selected={active}
                    interactive={Boolean(onRowClick)}
                    onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                    aria-current={isRowActive?.(row.original) || undefined}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id} className={cell.column.id === "_select" ? "w-12" : undefined}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {server ? (
        <Pagination
          page={server.page}
          pageSize={server.pageSize}
          total={server.total}
          pending={server.pending}
          pageKey={server.pageKey}
          pageSizeKey={server.pageSizeKey ?? "psize"}
          onPageChange={server.onPageChange}
          onPageSizeChange={server.onPageSizeChange}
        />
      ) : recordCount > PAGE_SIZE_OPTIONS[0] ? (
        // Small in-memory tables (detail tabs, settings) stay footer-free.
        <Pagination
          page={table.getState().pagination.pageIndex + 1}
          pageSize={table.getState().pagination.pageSize}
          total={recordCount}
          pending={false}
          onPageChange={(p) => table.setPageIndex(p - 1)}
          onPageSizeChange={(s) => {
            table.setPageSize(s);
            table.setPageIndex(0);
          }}
        />
      ) : null}
    </div>
  );
}
