"use client";

import * as React from "react";
import { CalendarDays, CheckSquare, Link2, Lock, MessageSquare, Paperclip } from "lucide-react";
import type { WorkItem } from "@esperance/ba";
import { tagColorToSemanticTone } from "@esperance/ba/shared-core";
import { Badge, BADGE_TONE_CLASSES } from "@/components/ui/primitives";
import { PriorityBadge } from "@/components/shared/semantic-badges";
import { cn } from "@/lib/utils";
import { DUE_TONE, dueState, formatDue } from "./shared";
import { REVIEW_STATUS_META } from "./review-panel";

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "E";
}

/**
 * Compact Trello-style task card. Displays title, priority, up to 2 semantic tags,
 * due/overdue indicator, checklist progress, comments, attachments, related entity,
 * and assignee avatar cleanly without visual clutter.
 */
export function WorkCard({
  item,
  todayIst,
  onOpen,
  dragging = false,
  draggable = false,
  onDragStart,
  onDragEnd,
  onKeyDown
}: {
  item: WorkItem;
  todayIst: string;
  onOpen: (id: string) => void;
  dragging?: boolean;
  draggable?: boolean;
  onDragStart?: (e: React.DragEvent<HTMLElement>) => void;
  onDragEnd?: () => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLElement>) => void;
}) {
  const state = dueState(item, todayIst);
  const checklistDone = item.checklist.filter((c) => c.done).length;
  const visibleTags = item.tags.slice(0, 2);
  const extraTags = item.tags.length - visibleTags.length;

  const hasBadges =
    item.priority !== "none" ||
    visibleTags.length > 0 ||
    Boolean(item.dueDate) ||
    item.checklist.length > 0 ||
    item.commentCount > 0 ||
    item.attachments.length > 0 ||
    Boolean(item.relatedRecordLabel) ||
    Boolean(item.assignedByName) ||
    item.reviewRequired ||
    item.isPrivate;

  return (
    <button
      type="button"
      data-card-id={item.id}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onKeyDown={onKeyDown}
      onClick={() => onOpen(item.id)}
      aria-describedby="board-dnd-help"
      className={cn(
        "group block w-full cursor-pointer rounded-[8px] border border-border bg-card p-3 text-left shadow-[var(--shadow-xs)] transition-colors",
        "hover:border-[var(--primary)]/45 hover:bg-[var(--hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        dragging && "opacity-40",
        item.listKey === "done" && "bg-muted/40"
      )}
    >
      <span
        className={cn(
          "block text-[14px] font-medium leading-snug text-foreground",
          item.listKey === "done" && "text-secondary-foreground line-through decoration-muted-foreground/60"
        )}
      >
        {item.title}
      </span>

      {item.description ? (
        <span className="mt-1 line-clamp-1 block text-[12px] text-secondary-foreground">
          {item.description}
        </span>
      ) : null}

      {hasBadges ? (
        <span className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {item.priority !== "none" ? (
            <PriorityBadge priority={item.priority} className="min-h-[22px] px-1.5 py-0.5 text-[11px]" />
          ) : null}

          {item.reviewRequired && item.reviewStatus !== "pending_submission" ? (
            <Badge
              tone={REVIEW_STATUS_META[item.reviewStatus].tone}
              className="min-h-[22px] px-1.5 py-0.5 text-[11px]"
              data-testid="card-review-status"
            >
              {REVIEW_STATUS_META[item.reviewStatus].label}
            </Badge>
          ) : null}

          {visibleTags.map((tag) => (
            <Badge
              key={tag.id}
              tone={tagColorToSemanticTone(tag.color)}
              className="min-h-[22px] max-w-[110px] truncate px-1.5 py-0.5 text-[11px]"
            >
              {tag.name}
            </Badge>
          ))}
          {extraTags > 0 ? (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-secondary-foreground">
              +{extraTags}
            </span>
          ) : null}

          {item.dueDate ? (
            <Badge
              tone={DUE_TONE[state]}
              className="min-h-[22px] px-1.5 py-0.5 text-[11px]"
              title={state === "overdue" ? "Overdue" : "Due date"}
            >
              <CalendarDays className="h-3 w-3" aria-hidden="true" />
              {formatDue(item.dueDate, item.dueTime, todayIst)}
              {state === "overdue" ? <span className="sr-only"> (overdue)</span> : null}
            </Badge>
          ) : null}

          {item.relatedRecordLabel ? (
            <span
              className="inline-flex max-w-[150px] items-center gap-1 truncate rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-secondary-foreground"
              title={item.relatedRecordLabel}
            >
              <Link2 className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{item.relatedRecordLabel}</span>
            </span>
          ) : null}

          {item.checklist.length > 0 ? (
            <span
              className={cn(
                "inline-flex min-h-[22px] items-center gap-1 rounded-[5px] border px-1.5 text-[11px] font-medium tabular-nums",
                checklistDone === item.checklist.length
                  ? BADGE_TONE_CLASSES.success
                  : "border-transparent text-secondary-foreground"
              )}
              title={`${checklistDone} of ${item.checklist.length} completed`}
            >
              <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
              {checklistDone}/{item.checklist.length}
            </span>
          ) : null}

          {item.attachments.length > 0 ? (
            <span className="inline-flex items-center gap-1 text-[11px] tabular-nums text-secondary-foreground" title="Attachments">
              <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
              {item.attachments.length}
            </span>
          ) : null}

          {item.commentCount > 0 ? (
            <span className="inline-flex items-center gap-1 text-[11px] tabular-nums text-secondary-foreground" title="Comments">
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              {item.commentCount}
            </span>
          ) : null}

          {item.isPrivate ? (
            <span className="inline-flex items-center text-secondary-foreground" title="Private note">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          ) : null}

          {item.assignedByName ? (
            <span
              className="ml-auto inline-flex h-5 w-5 items-center justify-center rounded-full bg-accent text-[10px] font-semibold text-accent-foreground"
              title={`Assigned by ${item.assignedByName}`}
            >
              {initialsOf(item.assignedByName)}
            </span>
          ) : null}
        </span>
      ) : null}
    </button>
  );
}
