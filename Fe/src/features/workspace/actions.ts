"use server";

import { revalidatePath } from "next/cache";
import { ROLE_DASHBOARD_PATHS, WorkItemService, type WorkItemListKey } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { runAction } from "@/lib/server-action";

// Each action returns an ActionResult (see lib/action-result.ts); callers
// unwrap it with callAction(). Authorization happens in WorkItemService
// (owner / assigner checks) and again in Postgres RLS.

function revalidateWorkspace() {
  revalidatePath("/workspace");
  revalidatePath("/inbox");
  revalidatePath("/planner");
  revalidatePath("/board");
  for (const p of Object.values(ROLE_DASHBOARD_PATHS)) {
    revalidatePath(p);
  }
}

export async function createWorkItemAction(payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "work" });
    const item = await WorkItemService.create(ctx, payload);
    revalidateWorkspace();
    return item;
  });
}

export async function updateWorkItemAction(itemId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "work" });
    const item = await WorkItemService.update(ctx, itemId, payload);
    revalidateWorkspace();
    return item;
  });
}

export async function moveWorkItemAction(
  itemId: string,
  payload: { expectedVersion: number; listKey: string; position: number; customListId?: string | null }
) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "work" });
    const item = await WorkItemService.move(ctx, itemId, payload);
    revalidateWorkspace();
    return item;
  });
}

export async function reschedulePlannerEntryAction(payload: {
  kind: "task" | "event" | "meeting" | "follow_up" | "commercial" | "interview";
  id: string;
  date: string;
  time?: string | null;
  endTime?: string | null;
}) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "work" });
    const res = await WorkItemService.reschedulePlannerEntry(ctx, payload);
    revalidateWorkspace();
    revalidatePath("/meetings");
    revalidatePath("/leads");
    revalidatePath("/deals");
    revalidatePath("/hr");
    return res;
  });
}

export async function updateWorkspacePreferencesAction(payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "work" });
    const prefs = await WorkItemService.updatePreferences(ctx, payload);
    revalidateWorkspace();
    return prefs;
  });
}

export async function migrateBoardColumnAction(payload: {
  fromCustomListId: string;
  targetListKey: WorkItemListKey;
  targetCustomListId?: string | null;
}) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "work" });
    const moved = await WorkItemService.migrateCustomColumn(
      ctx,
      payload.fromCustomListId,
      payload.targetListKey,
      payload.targetCustomListId
    );
    revalidateWorkspace();
    return moved;
  });
}

export async function setWorkItemArchivedAction(itemId: string, archived: boolean) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "work" });
    const item = await WorkItemService.setArchived(ctx, itemId, archived);
    revalidateWorkspace();
    return item;
  });
}

export async function archiveCompletedWorkItemsAction() {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "work" });
    const count = await WorkItemService.archiveCompleted(ctx);
    revalidateWorkspace();
    return count;
  });
}

export async function getWorkItemDetailAction(itemId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "work" });
    const [item, activity] = await Promise.all([
      WorkItemService.getVisible(ctx, itemId),
      WorkItemService.listActivity(ctx, itemId)
    ]);
    return { item, activity };
  });
}

export async function addWorkItemCommentAction(itemId: string, body: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "work" });
    return WorkItemService.addComment(ctx, itemId, { body });
  });
}

export async function editWorkItemCommentAction(commentId: string, body: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "work" });
    await WorkItemService.editComment(ctx, commentId, { body });
    return true;
  });
}

export async function deleteWorkItemCommentAction(commentId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "work" });
    await WorkItemService.deleteComment(ctx, commentId);
    return true;
  });
}

// ------------------------------------------------------------ review flow
// Submit / decide go through Postgres functions (migration 0031) that check
// owner / reviewer / Admin and lock the row, so a double click or two
// reviewers can never record two decisions for one submitted version.

function revalidateReviews() {
  revalidateWorkspace();
  revalidatePath("/reviews");
  revalidatePath("/notifications");
}

export async function submitWorkForReviewAction(
  itemId: string,
  payload: { expectedSubmissionVersion: number; note?: string | null; attachmentIds?: string[] }
) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "work" });
    const item = await WorkItemService.submitForReview(ctx, itemId, payload);
    revalidateReviews();
    return item;
  });
}

export async function decideWorkReviewAction(
  itemId: string,
  payload: {
    version: number;
    decision: "approved" | "changes_requested" | "rejected";
    feedback?: string | null;
    rating?: number | null;
    revisionDueDate?: string | null;
  }
) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "work" });
    const item = await WorkItemService.decideReview(ctx, itemId, payload);
    revalidateReviews();
    return item;
  });
}

export async function getWorkItemSubmissionsAction(itemId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext({ feature: "work" });
    return WorkItemService.listSubmissions(ctx, itemId);
  });
}
