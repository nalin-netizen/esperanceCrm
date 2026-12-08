"use client";

import * as React from "react";

/**
 * Viewport-fixed positioning for small popovers (row action menus, tag
 * overflow) so they are never clipped by a table's `overflow-x-auto`
 * container. Opens below the trigger, flips above when there is no room,
 * closes on outside click, Escape, scroll and resize.
 */
export function useAnchoredPopover({
  width,
  align = "end",
  estimatedHeight = 200
}: {
  width: number;
  align?: "start" | "end";
  estimatedHeight?: number;
}) {
  const [open, setOpen] = React.useState(false);
  const [style, setStyle] = React.useState<React.CSSProperties>({});
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const panelRef = React.useRef<HTMLDivElement>(null);

  const place = React.useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const gap = 4;
    const below = window.innerHeight - r.bottom;
    const top = below < estimatedHeight + gap && r.top > below ? undefined : r.bottom + gap;
    const bottom = top === undefined ? window.innerHeight - r.top + gap : undefined;
    let left = align === "end" ? r.right - width : r.left;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    setStyle({ position: "fixed", top, bottom, left, width });
  }, [align, estimatedHeight, width]);

  React.useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !panelRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const close = () => setOpen(false);
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return { open, setOpen, triggerRef, panelRef, style };
}
