"use client";

import * as React from "react";
import Link from "next/link";
import {
  Archive,
  RotateCcw,
  Check,
  Copy,
  Ellipsis,
  Eye,
  History,
  Pencil,
  Tags,
  Trash2,
  UserPlus,
  X
} from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { useAnchoredPopover } from "@/components/ui/use-anchored-popover";
import { cn } from "@/lib/utils";

export type RowActionKind =
  | "view"
  | "edit"
  | "assign"
  | "tags"
  | "approve"
  | "reject"
  | "duplicate"
  | "archive"
  | "restore"
  | "delete"
  | "history";

const ACTION_ICONS: Record<RowActionKind, React.ComponentType<{ className?: string }>> = {
  view: Eye,
  edit: Pencil,
  assign: UserPlus,
  tags: Tags,
  approve: Check,
  reject: X,
  duplicate: Copy,
  archive: Archive,
  restore: RotateCcw,
  delete: Trash2,
  history: History
};

export interface RowActionItem {
  key: string;
  kind: RowActionKind;
  label: string;
  href?: string;
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Render inside the contextual More menu instead of inline. */
  secondary?: boolean;
}

/**
 * Standardized table & card row action bar:
 * - Uniform 18px Lucide action icons inside 36px clickable targets (`size="icon"`).
 * - Secondary / destructive actions group cleanly under an accessible More menu.
 * - Stops event propagation automatically so clickable table rows do not trigger.
 */
export function TableRowActions({
  actions,
  className
}: {
  actions: RowActionItem[];
  className?: string;
}) {
  const menu = useAnchoredPopover({ width: 200, align: "end", estimatedHeight: 44 * actions.length });
  const menuOpen = menu.open;
  const setMenuOpen = menu.setOpen;

  const inline = actions.filter((a) => !a.secondary);
  const overflow = actions.filter((a) => a.secondary);

  if (actions.length === 0) return null;

  return (
    <div
      className={cn("inline-flex items-center gap-1", className)}
      onClick={(e) => e.stopPropagation()}
    >
      {inline.map((action) => {
        const Icon = ACTION_ICONS[action.kind] ?? Eye;
        if (action.href) {
          return (
            <Link
              key={action.key}
              href={action.href}
              aria-label={action.label}
              title={action.label}
              className={cn(
                "inline-flex h-9 w-9 items-center justify-center rounded-[6px] text-secondary-foreground transition-colors hover:bg-[var(--hover-bg)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                action.danger && "hover:bg-[var(--danger-bg)] hover:text-[var(--danger)]"
              )}
            >
              <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
            </Link>
          );
        }
        return (
          <Button
            key={action.key}
            type="button"
            variant="ghost"
            size="icon"
            disabled={action.disabled}
            onClick={action.onClick}
            aria-label={action.label}
            title={action.label}
            className={cn(
              action.danger && "text-[var(--danger)] hover:bg-[var(--danger-bg)] hover:text-[var(--danger)]"
            )}
          >
            <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
          </Button>
        );
      })}

      {overflow.length > 0 ? (
        <div className="relative">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="More actions"
            title="More actions"
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            ref={menu.triggerRef}
            onClick={() => setMenuOpen((o) => !o)}
          >
            <Ellipsis className="h-[18px] w-[18px]" aria-hidden="true" />
          </Button>

          {menuOpen ? (
            <div
              role="menu"
              ref={menu.panelRef}
              style={menu.style}
              className="z-50 rounded-[8px] border border-border bg-popover p-1 text-popover-foreground shadow-lg"
            >
              {overflow.map((action) => {
                const Icon = ACTION_ICONS[action.kind] ?? Eye;
                if (action.href) {
                  return (
                    <Link
                      key={action.key}
                      href={action.href}
                      role="menuitem"
                      onClick={() => setMenuOpen(false)}
                      className={cn(
                        "flex items-center gap-2 rounded-[6px] px-2.5 py-2 text-[13px] font-medium transition-colors hover:bg-[var(--hover-bg)]",
                        action.danger && "text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                      )}
                    >
                      <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                      <span>{action.label}</span>
                    </Link>
                  );
                }
                return (
                  <button
                    key={action.key}
                    type="button"
                    role="menuitem"
                    disabled={action.disabled}
                    onClick={() => {
                      setMenuOpen(false);
                      action.onClick?.();
                    }}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] font-medium transition-colors hover:bg-[var(--hover-bg)] disabled:opacity-50",
                      action.danger && "text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                    )}
                  >
                    <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                    <span>{action.label}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
