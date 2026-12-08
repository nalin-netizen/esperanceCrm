"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { WorkItem } from "@esperance/ba";
import { ActionError, callAction } from "@/lib/action-result";
import { createWorkItemAction, moveWorkItemAction } from "./actions";
import { LIST_META, positionBetween, sortByPosition, type ListKey } from "./shared";

/**
 * Client-side state for the employee's work items, shared by the Board, the
 * Inbox and the Planner. Moves are optimistic (a card move is safe and
 * reversible); on failure only the affected card is put back.
 */
export function useWorkItems(initialItems: WorkItem[]) {
  const router = useRouter();
  const [items, setItems] = React.useState(initialItems);
  const [pending, setPending] = React.useState<ReadonlySet<string>>(new Set());
  const [announcement, setAnnouncement] = React.useState("");

  // Server re-render (revalidation, router.refresh) is the source of truth.
  React.useEffect(() => setItems(initialItems), [initialItems]);

  const applyItem = React.useCallback((saved: WorkItem) => {
    setItems((cur) => {
      const without = cur.filter((i) => i.id !== saved.id);
      return saved.archivedAt ? without : [...without, saved];
    });
  }, []);

  const inList = React.useCallback(
    (listKey: ListKey, source: WorkItem[] = items) => source.filter((i) => i.listKey === listKey).sort(sortByPosition),
    [items]
  );

  const endPositionFor = React.useCallback(
    (listKey: ListKey, excludeId: string) => {
      const list = inList(listKey).filter((i) => i.id !== excludeId);
      return positionBetween(list[list.length - 1]?.position, undefined);
    },
    [inList]
  );

  /**
   * Moves a card so it sits before `beforeId` (or at the end when null) in
   * `listKey`, using the given visible ordering for neighbours.
   */
  const moveCard = React.useCallback(
    async (
      id: string,
      listKey: ListKey,
      targetIndex: number,
      visibleTarget?: WorkItem[],
      customListId?: string | null
    ) => {
      const card = items.find((i) => i.id === id);
      if (!card || pending.has(id)) return;
      const resolvedCustomId = customListId !== undefined ? customListId : null;
      const target = (visibleTarget ?? inList(listKey)).filter((i) => i.id !== id);
      const index = Math.max(0, Math.min(targetIndex, target.length));
      const before = target[index - 1];
      const after = target[index];
      if (card.listKey === listKey && (card.customListId ?? null) === resolvedCustomId) {
        const lo = before?.position ?? Number.NEGATIVE_INFINITY;
        const hi = after?.position ?? Number.POSITIVE_INFINITY;
        if (card.position > lo && card.position < hi) return; // already there
      }
      const position = positionBetween(before?.position, after?.position);

      setItems((cur) =>
        cur.map((i) => (i.id === id ? { ...i, listKey, position, customListId: resolvedCustomId } : i))
      );
      setPending((s) => new Set(s).add(id));
      setAnnouncement(`Moved "${card.title}" to ${LIST_META[listKey].label}, position ${index + 1}.`);
      try {
        const saved = await callAction(
          moveWorkItemAction(id, {
            expectedVersion: card.version,
            listKey,
            position,
            customListId: resolvedCustomId
          })
        );
        applyItem(saved);
        if (listKey === "done" && card.listKey !== "done") toast.success(`Completed "${card.title}"`);
      } catch (err) {
        setItems((cur) => cur.map((i) => (i.id === id ? card : i)));
        setAnnouncement(`Couldn't move "${card.title}". It's back where it was.`);
        toast.error((err as Error).message);
        if (err instanceof ActionError && err.code === "CONFLICT") router.refresh();
      } finally {
        setPending((s) => {
          const next = new Set(s);
          next.delete(id);
          return next;
        });
      }
    },
    [items, pending, inList, applyItem, router]
  );

  const createCard = React.useCallback(
    async (input: {
      title: string;
      listKey: ListKey;
      description?: string | null;
      itemKind?: WorkItem["itemKind"];
      priority?: WorkItem["priority"];
      startDate?: string | null;
      dueDate?: string | null;
      dueTime?: string | null;
      endTime?: string | null;
      isAllDay?: boolean;
      reminderMinutes?: number | null;
      customListId?: string | null;
      tagIds?: string[];
      attachmentIds?: string[];
      ownerId?: string | null;
      relatedEntityType?: WorkItem["relatedEntityType"];
      relatedEntityId?: string | null;
      isPrivate?: boolean;
    }) => {
      try {
        const created = await callAction(createWorkItemAction(input));
        applyItem(created);
        setAnnouncement(`Added "${created.title}" to ${LIST_META[created.listKey].label}.`);
        return created;
      } catch (err) {
        toast.error((err as Error).message);
        return null;
      }
    },
    [applyItem]
  );

  return { items, setItems, applyItem, inList, endPositionFor, moveCard, createCard, pending, announcement };
}
