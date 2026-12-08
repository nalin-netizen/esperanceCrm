"use client";

import * as React from "react";
import { Loader2, Search, X } from "lucide-react";
import { Input } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

/**
 * Reusable debounced search input (300ms default) with clear button, Escape
 * shortcut, accessible label, and optional async loading spinner.
 */
export function SearchInput({
  value,
  onSearch,
  placeholder = "Search records...",
  ariaLabel,
  debounceMs = 300,
  pending = false,
  className
}: {
  value: string;
  onSearch: (next: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  debounceMs?: number;
  pending?: boolean;
  className?: string;
}) {
  const [draft, setDraft] = React.useState(value);
  const lastCommittedRef = React.useRef(value);

  React.useEffect(() => {
    setDraft(value);
    lastCommittedRef.current = value;
  }, [value]);

  React.useEffect(() => {
    const trimmed = draft.trim();
    if (trimmed === lastCommittedRef.current.trim()) return;
    const timer = window.setTimeout(() => {
      lastCommittedRef.current = trimmed;
      onSearch(trimmed);
    }, debounceMs);
    return () => window.clearTimeout(timer);
  }, [draft, debounceMs, onSearch]);

  const handleClear = () => {
    setDraft("");
    lastCommittedRef.current = "";
    onSearch("");
  };

  return (
    <div className={cn("relative w-full sm:w-72", className)}>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        type="search"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && draft) {
            e.preventDefault();
            handleClear();
          }
        }}
        aria-label={ariaLabel ?? placeholder}
        placeholder={placeholder}
        className="pl-9 pr-9 [&::-webkit-search-cancel-button]:hidden"
      />
      <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
        {pending ? (
          <Loader2 className="mr-1 h-4 w-4 animate-spin text-muted-foreground" aria-label="Searching" />
        ) : null}
        {draft ? (
          <button
            type="button"
            onClick={handleClear}
            aria-label="Clear search"
            title="Clear search"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-[var(--hover-bg)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
