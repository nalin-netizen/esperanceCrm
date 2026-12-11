"use client";

import * as React from "react";
import { Search, Star, X } from "lucide-react";
import { listSelectableServicesAction } from "@/features/services/actions";
import { callAction } from "@/lib/action-result";

export interface PickableService {
  id: string;
  code: string;
  name: string;
  category: string;
}

let cache: Promise<PickableService[]> | null = null;
/** Active catalogue services, loaded once per page view. Failure is reported, never replaced by sample data. */
export function useSelectableServices() {
  const [state, setState] = React.useState<{ items: PickableService[]; loading: boolean; error: string | null }>({
    items: [],
    loading: true,
    error: null
  });
  React.useEffect(() => {
    let alive = true;
    cache ??= callAction(listSelectableServicesAction()).catch((e) => {
      cache = null;
      throw e;
    });
    cache
      .then((items) => alive && setState({ items, loading: false, error: null }))
      .catch((e) => alive && setState({ items: [], loading: false, error: e instanceof Error ? e.message : "Unable to load services." }));
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

export interface ServicePickerValue {
  serviceIds: string[];
  primaryId: string | null;
}

/**
 * Searchable multi-select of active catalogue services, grouped by category.
 * The first chosen service becomes primary; the star changes it.
 */
export function ServicePicker({
  value,
  onChange,
  exclude = [],
  disabled
}: {
  value: ServicePickerValue;
  onChange: (v: ServicePickerValue) => void;
  exclude?: string[];
  disabled?: boolean;
}) {
  const { items, loading, error } = useSelectableServices();
  const [query, setQuery] = React.useState("");
  const byId = React.useMemo(() => new Map(items.map((s) => [s.id, s])), [items]);
  const q = query.trim().toLowerCase();
  const visible = items.filter(
    (s) => !exclude.includes(s.id) && (!q || s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q) || s.code.toLowerCase().includes(q))
  );
  const groups = new Map<string, PickableService[]>();
  for (const s of visible) groups.set(s.category, [...(groups.get(s.category) ?? []), s]);

  const toggle = (id: string) => {
    if (value.serviceIds.includes(id)) {
      const ids = value.serviceIds.filter((x) => x !== id);
      onChange({ serviceIds: ids, primaryId: value.primaryId === id ? ids[0] ?? null : value.primaryId });
    } else {
      onChange({ serviceIds: [...value.serviceIds, id], primaryId: value.primaryId ?? id });
    }
  };

  if (loading) return <p className="text-xs text-muted-foreground">Loading services…</p>;
  if (error) return <p className="text-xs text-destructive">Services could not be loaded: {error}</p>;
  if (!items.length) {
    return (
      <p className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">
        No services are active yet. An Admin activates approved services in Administration → Services. You can still save the lead
        with requirements not confirmed, or describe the need under Other.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {value.serviceIds.length ? (
        <div className="flex flex-wrap gap-1.5" aria-label="Selected services">
          {value.serviceIds.map((id) => {
            const s = byId.get(id);
            const primary = value.primaryId === id;
            return (
              <span key={id} className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-xs">
                <button
                  type="button"
                  disabled={disabled}
                  title={primary ? "Primary service" : "Make primary"}
                  aria-label={primary ? `${s?.name ?? "Service"} is primary` : `Make ${s?.name ?? "service"} primary`}
                  onClick={() => onChange({ ...value, primaryId: id })}
                >
                  <Star className={`h-3 w-3 ${primary ? "fill-amber-400 text-amber-500" : "text-muted-foreground"}`} />
                </button>
                {s?.name ?? "Unavailable service"}
                <button type="button" disabled={disabled} aria-label={`Remove ${s?.name ?? "service"}`} onClick={() => toggle(id)}>
                  <X className="h-3 w-3" />
                </button>
              </span>
            );
          })}
        </div>
      ) : null}
      <div className="relative">
        <Search className="pointer-events-none absolute left-2 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
        <input
          type="search"
          value={query}
          disabled={disabled}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search services or categories"
          aria-label="Search services"
          className="h-9 w-full rounded-md border border-input bg-background pl-7 pr-2 text-sm"
        />
      </div>
      <div className="max-h-56 overflow-y-auto rounded-md border border-border p-2">
        {groups.size === 0 ? <p className="p-1 text-xs text-muted-foreground">No service matches “{query}”.</p> : null}
        {[...groups.entries()].map(([cat, list]) => (
          <fieldset key={cat} className="mb-2 last:mb-0">
            <legend className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{cat}</legend>
            {list.map((s) => (
              <label key={s.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-muted">
                <input
                  type="checkbox"
                  className="accent-primary"
                  disabled={disabled}
                  checked={value.serviceIds.includes(s.id)}
                  onChange={() => toggle(s.id)}
                />
                {s.name}
              </label>
            ))}
          </fieldset>
        ))}
      </div>
    </div>
  );
}
