/**
 * Server-safe parsing of list search params (page, pageSize, q, filters). Kept
 * out of the "use client" hook module so server pages can call these directly.
 */
type Param = string | string[] | undefined;

export const DEFAULT_PAGE_SIZE = 25;
export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
export type AllowedPageSize = (typeof PAGE_SIZE_OPTIONS)[number];

export function parsePageParam(value: Param): number {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return Number.isInteger(n) && n > 0 ? Math.min(n, 100_000) : 1;
}

export function parsePageSizeParam(
  value: Param,
  fallback: AllowedPageSize = DEFAULT_PAGE_SIZE
): AllowedPageSize {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return (PAGE_SIZE_OPTIONS as readonly number[]).includes(n)
    ? (n as AllowedPageSize)
    : fallback;
}

export function firstParam(value: Param): string {
  return ((Array.isArray(value) ? value[0] : value) ?? "").trim().slice(0, 200);
}

/** Returns `value` only if it is one of `allowed`, else undefined. */
export function oneOf<T extends string>(value: Param, allowed: readonly T[]): T | undefined {
  const v = firstParam(value);
  return (allowed as readonly string[]).includes(v) ? (v as T) : undefined;
}
