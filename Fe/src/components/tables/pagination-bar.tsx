"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { PAGE_SIZE_OPTIONS } from "@/lib/list-params";
import { Button, SelectNative } from "@/components/ui/primitives";
import { useListQueryState } from "./use-list-query-state";

function buildPageWindow(current: number, totalPages: number): Array<number | "ellipsis-left" | "ellipsis-right"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const items: Array<number | "ellipsis-left" | "ellipsis-right"> = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(totalPages - 1, current + 1);

  if (left > 2) items.push("ellipsis-left");
  for (let p = left; p <= right; p += 1) items.push(p);
  if (right < totalPages - 1) items.push("ellipsis-right");
  items.push(totalPages);
  return items;
}

/**
 * Centralized Pagination component supporting:
 * - Current record range ("Showing 26-50 of 248 records")
 * - Rows-per-page selector (10, 25, 50, 100)
 * - First / Previous / Numbered Pages / Next / Last navigation
 * Works either via URL query params (default) or explicit client callbacks.
 */
export function Pagination({
  page,
  pageSize,
  total,
  pageKey = "page",
  pageSizeKey = "psize",
  pending: pendingProp,
  onPageChange,
  onPageSizeChange,
  showPageSizeSelector = true
}: {
  page: number;
  pageSize: number;
  total: number;
  pageKey?: string;
  pageSizeKey?: string;
  pending?: boolean;
  onPageChange?: (nextPage: number) => void;
  onPageSizeChange?: (nextSize: number) => void;
  showPageSizeSelector?: boolean;
}) {
  const listState = useListQueryState();
  const pending = pendingProp ?? listState.pending;
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  const safePage = Math.max(1, page);

  if (total === 0 && safePage <= 1) return null;

  const start = total === 0 ? 0 : Math.min(total, (safePage - 1) * pageSize + 1);
  const end = total === 0 ? 0 : Math.min(total, safePage * pageSize);

  const goTo = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(totalPages, nextPage));
    if (onPageChange) {
      onPageChange(clamped);
    } else {
      listState.update({ [pageKey]: clamped }, { pageKey });
    }
  };

  const changePageSize = (nextSize: number) => {
    if (onPageSizeChange) {
      onPageSizeChange(nextSize);
    } else {
      listState.update({ [pageSizeKey]: nextSize, [pageKey]: 1 }, { pageKey });
    }
  };

  const pageWindow = buildPageWindow(Math.min(safePage, totalPages), totalPages);

  return (
    <nav
      aria-label="Pagination"
      aria-busy={pending || undefined}
      className="flex flex-col gap-3 rounded-[8px] border border-border bg-card px-4 py-3 text-[13px] text-secondary-foreground sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="tabular-nums">
          {total > 0 ? (
            <>
              Showing <strong className="font-semibold text-foreground">{start.toLocaleString("en-IN")}</strong>
              –
              <strong className="font-semibold text-foreground">{end.toLocaleString("en-IN")}</strong> of{" "}
              <strong className="font-semibold text-foreground">{total.toLocaleString("en-IN")}</strong>{" "}
              {total === 1 ? "record" : "records"}
            </>
          ) : (
            "0 records on this page"
          )}
          {pending ? <span className="ml-2 text-muted-foreground">· Loading…</span> : null}
        </span>

        {showPageSizeSelector ? (
          <label className="inline-flex items-center gap-2 text-[13px] text-muted-foreground">
            <span>Rows per page</span>
            <SelectNative
              aria-label="Rows per page"
              value={String(pageSize)}
              disabled={pending}
              onChange={(e) => changePageSize(Number(e.target.value))}
              className="h-9 w-[76px] px-2 text-[13px]"
            >
              {PAGE_SIZE_OPTIONS.map((opt) => (
                <option key={opt} value={String(opt)}>
                  {opt}
                </option>
              ))}
            </SelectNative>
          </label>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <Button
          variant="outline"
          size="icon"
          disabled={safePage <= 1 || pending}
          onClick={() => goTo(1)}
          aria-label="First page"
          title="First page"
        >
          <ChevronsLeft className="h-4 w-4" />
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-9"
          disabled={safePage <= 1 || pending}
          onClick={() => goTo(safePage - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft className="h-4 w-4" />
          <span className="hidden sm:inline">Previous</span>
        </Button>

        <div className="flex items-center gap-1">
          {pageWindow.map((item) =>
            typeof item === "number" ? (
              <Button
                key={item}
                variant={item === safePage ? "primary" : "outline"}
                size="icon"
                disabled={pending}
                onClick={() => goTo(item)}
                aria-label={`Page ${item}`}
                aria-current={item === safePage ? "page" : undefined}
                className="w-auto min-w-9 px-2.5 tabular-nums"
              >
                {item}
              </Button>
            ) : (
              <span key={item} className="px-1.5 text-[13px] text-muted-foreground" aria-hidden="true">
                …
              </span>
            )
          )}
        </div>

        <Button
          variant="outline"
          size="sm"
          className="h-9"
          disabled={safePage >= totalPages || pending}
          onClick={() => goTo(safePage + 1)}
          aria-label="Next page"
        >
          <span className="hidden sm:inline">Next</span>
          <ChevronRight className="h-4 w-4" />
        </Button>
        <Button
          variant="outline"
          size="icon"
          disabled={safePage >= totalPages || pending}
          onClick={() => goTo(totalPages)}
          aria-label="Last page"
          title="Last page"
        >
          <ChevronsRight className="h-4 w-4" />
        </Button>
      </div>
    </nav>
  );
}

export { Pagination as PaginationBar };
