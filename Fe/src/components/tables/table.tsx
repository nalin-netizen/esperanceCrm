/**
 * EOS table primitives — the single source of table styling.
 *
 * Every table in the app (the TanStack `DataTable`, plain server-rendered
 * listings, import previews, report tables) composes these so headings, row
 * height, cell padding, hover and selected states match everywhere:
 * - heading text 13px semibold on a neutral muted band
 * - body text 14px, 16px horizontal cell padding, ~56px rows
 * - subtle row separators, no heavy borders or shadows
 */
import * as React from "react";
import { cn } from "@/lib/utils";

/** Row height shared by real rows and `TableSkeleton` rows (no layout shift on load). */
export const TABLE_ROW_HEIGHT_CLASS = "h-14";

export function TableContainer({
  className,
  busy,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { busy?: boolean }) {
  return (
    <div
      aria-busy={busy || undefined}
      className={cn(
        "overflow-x-auto rounded-[8px] border border-border bg-card transition-opacity",
        busy && "opacity-60",
        className
      )}
      {...props}
    />
  );
}

export function Table({ className, ...props }: React.TableHTMLAttributes<HTMLTableElement>) {
  return <table className={cn("w-full border-collapse text-left text-sm", className)} {...props} />;
}

export function TableHeader({ className, sticky = true, ...props }: React.HTMLAttributes<HTMLTableSectionElement> & { sticky?: boolean }) {
  return (
    <thead
      className={cn("border-b border-border bg-muted", sticky && "sticky top-0 z-10", className)}
      {...props}
    />
  );
}

export function TableBody({ className, ...props }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn("divide-y divide-border", className)} {...props} />;
}

export function TableRow({
  className,
  selected,
  interactive,
  ...props
}: React.HTMLAttributes<HTMLTableRowElement> & { selected?: boolean; interactive?: boolean }) {
  return (
    <tr
      data-state={selected ? "selected" : undefined}
      className={cn(
        "transition-colors",
        selected ? "bg-[var(--table-selected)]" : "hover:bg-[var(--table-hover)]",
        interactive && "cursor-pointer",
        className
      )}
      {...props}
    />
  );
}

export function TableHead({
  className,
  align = "left",
  ...props
}: React.ThHTMLAttributes<HTMLTableCellElement> & { align?: "left" | "right" | "center" }) {
  return (
    <th
      scope="col"
      className={cn(
        "h-11 whitespace-nowrap px-4 text-[13px] font-semibold text-secondary-foreground",
        align === "right" && "text-right",
        align === "center" && "text-center",
        className
      )}
      {...props}
    />
  );
}

export function TableCell({
  className,
  align = "left",
  numeric,
  ...props
}: React.TdHTMLAttributes<HTMLTableCellElement> & { align?: "left" | "right" | "center"; numeric?: boolean }) {
  return (
    <td
      className={cn(
        TABLE_ROW_HEIGHT_CLASS,
        "px-4 py-2 align-middle text-sm text-foreground",
        (numeric || align === "right") && "text-right",
        numeric && "tabular-nums",
        align === "center" && "text-center",
        className
      )}
      {...props}
    />
  );
}
