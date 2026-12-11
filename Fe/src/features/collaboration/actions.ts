"use server";

import { revalidatePath } from "next/cache";
import {
  EntityCommentService,
  ProjectService,
  ReminderService,
  type CommentableEntityType
} from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { revalidateDashboards, runAction } from "@/lib/server-action";

// Each action returns an ActionResult; callers unwrap it with callAction().

const RECORD_PATHS: Record<string, string> = {
  lead: "/leads/[id]",
  client: "/clients/[id]",
  project: "/projects/[id]"
};

function revalidateRecord(entityType: string) {
  const path = RECORD_PATHS[entityType];
  if (path) revalidatePath(path, "page");
}

// ---------------------------------------------------------------- comments

export async function listCommentsAction(entityType: CommentableEntityType, entityId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    return EntityCommentService.list(ctx, { entityType, entityId });
  });
}

export async function addCommentAction(payload: {
  entityType: CommentableEntityType;
  entityId: string;
  body: string;
  mentionIds?: string[];
}) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const comment = await EntityCommentService.add(ctx, payload);
    revalidateRecord(payload.entityType);
    return comment;
  });
}

export async function editCommentAction(commentId: string, body: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    return EntityCommentService.edit(ctx, commentId, { body });
  });
}

export async function deleteCommentAction(commentId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    await EntityCommentService.remove(ctx, commentId);
    return true;
  });
}

// --------------------------------------------------------------- reminders

function revalidateReminders(entityType?: string) {
  revalidatePath("/reminders");
  if (entityType) revalidateRecord(entityType);
  revalidateDashboards();
}

export async function createReminderAction(payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const reminder = await ReminderService.create(ctx, payload);
    revalidateReminders(reminder.relatedEntityType);
    return reminder;
  });
}

export async function editReminderAction(reminderId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const reminder = await ReminderService.edit(ctx, reminderId, payload);
    revalidateReminders(reminder.relatedEntityType);
    return reminder;
  });
}

export async function reminderStateAction(
  reminderId: string,
  op: "complete" | "cancel" | "reopen" | "snooze",
  minutes?: number
) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const reminder =
      op === "complete"
        ? await ReminderService.complete(ctx, reminderId)
        : op === "cancel"
          ? await ReminderService.cancel(ctx, reminderId)
          : op === "reopen"
            ? await ReminderService.reopen(ctx, reminderId)
            : await ReminderService.snooze(ctx, reminderId, { minutes: minutes ?? 60 });
    revalidateReminders(reminder.relatedEntityType);
    return reminder;
  });
}

export async function deleteReminderAction(reminderId: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    await ReminderService.remove(ctx, reminderId);
    revalidateReminders();
    return true;
  });
}

// ---------------------------------------------------------------- projects

function revalidateProjects() {
  revalidatePath("/projects");
  revalidatePath("/projects/[id]", "page");
  revalidateDashboards();
}

export async function createProjectAction(payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const project = await ProjectService.create(ctx, payload);
    revalidateProjects();
    return { id: project.id };
  });
}

export async function updateProjectAction(projectId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    await ProjectService.update(ctx, projectId, payload);
    revalidateProjects();
    return true;
  });
}

export async function changeProjectStatusAction(projectId: string, payload: { status: string; note?: string | null }) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    await ProjectService.changeStatus(ctx, projectId, payload);
    revalidateProjects();
    return true;
  });
}

export async function archiveProjectAction(projectId: string, archived: boolean, reason?: string) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    await ProjectService.setArchived(ctx, projectId, archived, reason);
    revalidateProjects();
    return true;
  });
}

export async function addProjectTaskAction(projectId: string, payload: Record<string, unknown>) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const task = await ProjectService.addTask(ctx, projectId, payload);
    revalidateProjects();
    revalidatePath("/board");
    revalidatePath("/planner");
    return { id: task.id };
  });
}
