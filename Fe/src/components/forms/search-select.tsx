"use client";

import * as React from "react";
import { Check, ChevronsUpDown, Loader2, X } from "lucide-react";

export type SearchSelectKind = "client" | "deal" | "candidate" | "job_opening" | "lead" | "employee";

/** Mirrors PickerOption returned by GET /api/pickers. */
export interface SearchSelectOption {
  value: string;
  label: string;
  hint?: string;
  meta?: Record<string, string | null>;
}

interface SearchSelectProps {
  kind: SearchSelectKind;
  value: SearchSelectOption | null;
  onChange: (option: SearchSelectOption | null) => void;
  id?: string;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  /** Accessible name when no <label htmlFor> points at `id`. */
  ariaLabel?: string;
}

const DEBOUNCE_MS = 250;

/**
 * Type-to-search select backed by the database (GET /api/pickers). Replaces
 * <select> pickers that preloaded a capped list: typing searches every record
 * the user may see; on focus it suggests the newest matches.
 *
 * Keyboard: ArrowDown/ArrowUp move, Enter selects, Escape closes, Home/End jump.
 */
export function SearchSelect({
  kind,
  value,
  onChange,
  id,
  placeholder = "Type to search...",
  disabled = false,
  invalid = false,
  ariaLabel
}: SearchSelectProps) {
  const autoId = React.useId();
  const inputId = id ?? `search-select-${autoId}`;
  const listboxId = `${inputId}-listbox`;

  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [options, setOptions] = React.useState<SearchSelectOption[]>([]);
  const [activeIndex, setActiveIndex] = React.useState(-1);
  const [status, setStatus] = React.useState<"idle" | "loading" | "error">("idle");

  // Fetch matches whenever the list is open and the query settles.
  React.useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setStatus("loading");
      try {
        const params = new URLSearchParams({ kind, q: query.trim() });
        const res = await fetch(`/api/pickers?${params}`, { signal: controller.signal, cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { options?: SearchSelectOption[] };
        setOptions(body.options ?? []);
        setActiveIndex((body.options?.length ?? 0) > 0 ? 0 : -1);
        setStatus("idle");
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        setOptions([]);
        setStatus("error");
      }
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, kind]);

  const choose = (option: SearchSelectOption) => {
    onChange(option);
    setQuery("");
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      else setActiveIndex((i) => Math.min(options.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === "Home" && open) {
      e.preventDefault();
      setActiveIndex(options.length ? 0 : -1);
    } else if (e.key === "End" && open) {
      e.preventDefault();
      setActiveIndex(options.length - 1);
    } else if (e.key === "Enter") {
      if (open && activeIndex >= 0 && options[activeIndex]) {
        e.preventDefault();
        choose(options[activeIndex]);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        setOpen(false);
        setQuery("");
      }
    }
  };

  // While closed the input shows the chosen label; typing starts a new search.
  const displayValue = open ? query : value?.label ?? "";
  const activeId = open && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined;

  return (
    <div className="relative">
      <input
        id={inputId}
        type="text"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        aria-invalid={invalid || undefined}
        autoComplete="off"
        disabled={disabled}
        placeholder={value ? value.label : placeholder}
        value={displayValue}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          setQuery("");
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          if (!open) setOpen(true);
        }}
        onKeyDown={onKeyDown}
        className="flex h-9 w-full rounded-[6px] border border-border bg-input py-1.5 pl-3 pr-14 text-sm text-foreground transition-colors duration-150 placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60 aria-[invalid=true]:border-destructive"
      />
      <div className="pointer-events-none absolute inset-y-0 right-2 flex items-center gap-1 text-muted-foreground">
        {status === "loading" && open ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
        {value && !disabled ? (
          <button
            type="button"
            aria-label="Clear selection"
            className="pointer-events-auto rounded p-0.5 hover:text-foreground"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange(null)}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
        <ChevronsUpDown className="h-3.5 w-3.5" aria-hidden />
      </div>

      {open ? (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel ?? "Search results"}
          className="absolute z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-[8px] border border-border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          {status === "error" ? (
            <li className="px-2.5 py-2 text-xs text-destructive" role="presentation">
              Could not load results. Keep typing to retry.
            </li>
          ) : options.length === 0 ? (
            <li className="px-2.5 py-2 text-xs text-muted-foreground" role="presentation">
              {status === "loading" ? "Searching..." : query.trim() ? "No matches found." : "Nothing to choose yet."}
            </li>
          ) : (
            options.map((opt, idx) => {
              const selected = value?.value === opt.value;
              return (
                <li
                  key={opt.value}
                  id={`${listboxId}-opt-${idx}`}
                  role="option"
                  aria-selected={selected}
                  // Keep focus in the input so blur does not close before the click.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(opt)}
                  onMouseEnter={() => setActiveIndex(idx)}
                  className={`flex cursor-pointer items-start gap-2 rounded-[6px] px-2.5 py-1.5 text-xs ${
                    idx === activeIndex ? "bg-[var(--hover-bg)]" : ""
                  }`}
                >
                  <Check className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${selected ? "opacity-100" : "opacity-0"}`} aria-hidden />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{opt.label}</span>
                    {opt.hint ? <span className="block truncate text-xs text-muted-foreground">{opt.hint}</span> : null}
                  </span>
                </li>
              );
            })
          )}
        </ul>
      ) : null}
    </div>
  );
}
