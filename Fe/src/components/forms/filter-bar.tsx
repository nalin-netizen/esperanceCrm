"use client";

import * as React from "react";
import { Filter, FilterX, X } from "lucide-react";
import { Badge, Button } from "@/components/ui/primitives";
import { SearchInput } from "@/components/forms/search-input";
import { cn } from "@/lib/utils";

export interface ActiveFilterChip {
  key: string;
  label: string;
  valueLabel: string;
  onClear: () => void;
}

/**
 * Reusable FilterBar combining SearchInput, filter selects/toggles, applied
 * filter badge count, clearable active filter chips, and a reset button.
 */
export function FilterBar({
  search,
  onSearchChange,
  searchPlaceholder = "Search records...",
  pending = false,
  activeFilters = [],
  onClearAll,
  rightSlot,
  children,
  className
}: {
  search?: string;
  onSearchChange?: (q: string) => void;
  searchPlaceholder?: string;
  pending?: boolean;
  activeFilters?: ActiveFilterChip[];
  onClearAll?: () => void;
  rightSlot?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  const count = activeFilters.length;

  return (
    <div className={cn("space-y-2.5 rounded-[8px] border border-border bg-card p-3", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          {onSearchChange !== undefined ? (
            <SearchInput
              value={search ?? ""}
              onSearch={onSearchChange}
              placeholder={searchPlaceholder}
              pending={pending}
            />
          ) : null}
          {children}
          {count > 0 && onClearAll ? (
            <Button variant="ghost" size="sm" onClick={onClearAll} className="gap-1.5">
              <FilterX className="h-4 w-4" aria-hidden="true" />
              <span>Clear Filters</span>
              <Badge tone="neutral" className="min-h-[20px] px-1.5 py-0 text-xs">
                {count}
              </Badge>
            </Button>
          ) : null}
        </div>
        {rightSlot ? <div className="flex flex-wrap items-center gap-2">{rightSlot}</div> : null}
      </div>

      {count > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
          <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
            <Filter className="h-3.5 w-3.5" aria-hidden="true" /> Active:
          </span>
          {activeFilters.map((f) => (
            <span
              key={f.key}
              className="inline-flex min-h-[26px] items-center gap-1.5 rounded-[6px] border border-border bg-muted px-2.5 py-0.5 text-xs text-foreground"
            >
              <span className="text-muted-foreground">{f.label}:</span>
              <span className="font-medium">{f.valueLabel}</span>
              <button
                type="button"
                onClick={f.onClear}
                aria-label={`Clear filter ${f.label}`}
                title={`Clear ${f.label}`}
                className="-mr-1 inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground hover:bg-[var(--hover-bg)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
