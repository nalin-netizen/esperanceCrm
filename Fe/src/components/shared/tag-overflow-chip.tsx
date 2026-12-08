"use client";

import * as React from "react";
import type { TagRecord } from "@esperance/ba/shared-core";
import { TagBadge } from "@/components/shared/semantic-badges";
import { useAnchoredPopover } from "@/components/ui/use-anchored-popover";

/** "+N" chip that reveals the remaining tags in a viewport-anchored popover. */
export function TagOverflowChip({ tags }: { tags: TagRecord[] }) {
  const pop = useAnchoredPopover({ width: 240, align: "start", estimatedHeight: 120 });
  if (tags.length === 0) return null;

  return (
    <div className="relative inline-flex" onClick={(e) => e.stopPropagation()}>
      <button
        ref={pop.triggerRef}
        type="button"
        onClick={() => pop.setOpen((o) => !o)}
        aria-expanded={pop.open}
        aria-haspopup="dialog"
        aria-label={`Show ${tags.length} more tags: ${tags.map((t) => t.name).join(", ")}`}
        title={tags.map((t) => t.name).join(", ")}
        className="inline-flex min-h-[26px] shrink-0 items-center rounded-[6px] border border-[var(--neutral-border)] bg-[var(--neutral-bg)] px-2.5 py-1 text-xs font-medium leading-4 text-[var(--neutral)] transition-colors hover:bg-[var(--neutral-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        +{tags.length}
      </button>
      {pop.open ? (
        <div
          ref={pop.panelRef}
          style={pop.style}
          role="dialog"
          aria-label="Additional tags"
          className="z-50 flex flex-wrap gap-1.5 rounded-[8px] border border-border bg-popover p-2.5 text-popover-foreground shadow-lg"
        >
          {tags.map((t) => (
            <TagBadge key={t.id} tag={t} />
          ))}
        </div>
      ) : null}
    </div>
  );
}