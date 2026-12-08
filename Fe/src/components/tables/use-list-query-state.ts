"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

type ParamValue = string | number | null | undefined;

/**
 * List state (page, search, filters) kept in the URL so server-rendered list
 * pages can paginate/filter in the database. Updates use `router.replace`
 * inside a transition: the current rows stay on screen (with `pending` set)
 * while the next page streams in — no full reload, no history spam, and the
 * app shell stays mounted.
 */
export function useListQueryState() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = React.useTransition();

  const get = React.useCallback((key: string) => searchParams.get(key) ?? "", [searchParams]);

  const update = React.useCallback(
    (
      patch: Record<string, ParamValue>,
      /** URL key of the page number for the list being changed (when a screen has several lists). */
      options: { pageKey?: string } = {}
    ) => {
      const pageKey = options.pageKey ?? "page";
      const next = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(patch)) {
        const v = value == null ? "" : String(value);
        if (v === "" || v === "all") next.delete(key);
        else next.set(key, v);
      }
      // Any filter/search change starts that list again from its first page.
      if (!(pageKey in patch)) next.delete(pageKey);
      if (next.get(pageKey) === "1") next.delete(pageKey);
      const qs = next.toString();
      if (qs === searchParams.toString()) return;
      startTransition(() => {
        router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
      });
    },
    [pathname, router, searchParams]
  );

  return { get, update, pending };
}
