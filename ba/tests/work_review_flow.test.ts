import { describe, expect, it } from "vitest";
import {
  AppError,
  createLocalDevSupabaseShim,
  NotificationService,
  WorkItemService,
  type ActorContext
} from "@esperance/ba";

// The local store mirrors migration 0031 (review guard trigger + submit/decide
// functions) using the same checks and error codes as Postgres.

function devActor(userId: string, role: ActorContext["role"], fullName: string = role): ActorContext {
  return {
    userId,
    email: `${role}@esperancetech.local`,
    fullName,
    role,
    teamId: null,
    reportingManagerId: null,
    employmentStatus: "active",
    mustChangePassword: false
  };
}

const MANAGER = devActor("22222222-2222-4222-8222-222222222203", "manager", "Dev Manager");
const SDR = devActor("22222222-2222-4222-8222-222222222205", "sdr", "Dev SDR");
const BDM = devActor("22222222-2222-4222-8222-222222222206", "bdm", "Dev BDM");

const ctxFor = (actor: ActorContext) => ({ actor, db: createLocalDevSupabaseShim(actor.userId) });

async function expectAppError(p: Promise<unknown>, code: string, message?: RegExp) {
  await expect(p).rejects.toBeInstanceOf(AppError);
  await expect(p).rejects.toMatchObject({ code });
  if (message) await expect(p).rejects.toThrow(message);
}

async function assignForReview(title: string) {
  return WorkItemService.create(ctxFor(MANAGER), {
    title,
    ownerId: SDR.userId,
    listKey: "todo",
    workType: "creative",
    acceptanceCriteria: "Logo in three sizes, brand colours only.",
    reviewRequired: true,
    reviewerId: MANAGER.userId
  });
}

describe("Work review flow (assign → submit → changes → resubmit → approve)", () => {
  it("runs the full cycle with versioned submissions, notifications and history", async () => {
    const managerCtx = ctxFor(MANAGER);
    const sdrCtx = ctxFor(SDR);

    const assigned = await assignForReview("Design launch banner");
    expect(assigned.reviewRequired).toBe(true);
    expect(assigned.reviewStatus).toBe("pending_submission");
    expect(assigned.reviewerId).toBe(MANAGER.userId);
    expect(assigned.workType).toBe("creative");
    expect(assigned.acceptanceCriteria).toContain("three sizes");

    // Review-required work cannot be completed by the assignee.
    await expectAppError(
      WorkItemService.move(sdrCtx, assigned.id, { expectedVersion: assigned.version, listKey: "done", position: 1 }),
      "VALIDATION_ERROR",
      /Submit it for review/
    );

    // Open checklist blocks submission.
    const withChecklist = await WorkItemService.update(sdrCtx, assigned.id, {
      expectedVersion: assigned.version,
      checklist: [{ id: "c1", text: "Export PNG", done: false }]
    });
    await expectAppError(
      WorkItemService.submitForReview(sdrCtx, assigned.id, { expectedSubmissionVersion: 0 }),
      "VALIDATION_ERROR",
      /checklist/
    );
    await WorkItemService.update(sdrCtx, assigned.id, {
      expectedVersion: withChecklist.version,
      checklist: [{ id: "c1", text: "Export PNG", done: true }]
    });

    // Only the assignee submits.
    await expectAppError(
      WorkItemService.submitForReview(managerCtx, assigned.id, { expectedSubmissionVersion: 0 }),
      "FORBIDDEN"
    );

    const unreadBefore = await NotificationService.countUnread(managerCtx);
    const v1 = await WorkItemService.submitForReview(sdrCtx, assigned.id, { expectedSubmissionVersion: 0, note: "First draft" });
    expect(v1.reviewStatus).toBe("submitted");
    expect(v1.submissionVersion).toBe(1);
    expect(v1.listKey).toBe("waiting");
    expect(await NotificationService.countUnread(managerCtx)).toBe(unreadBefore + 1);

    // Double click / stale tab: same expected version is refused.
    await expectAppError(
      WorkItemService.submitForReview(sdrCtx, assigned.id, { expectedSubmissionVersion: 0 }),
      "CONFLICT"
    );
    // Submitted work can't be dragged around while waiting for review.
    await expectAppError(
      WorkItemService.move(sdrCtx, assigned.id, { expectedVersion: v1.version, listKey: "in_progress", position: 1 }),
      "VALIDATION_ERROR"
    );

    // Appears in the reviewer's queue only.
    const queue = await WorkItemService.listReviewQueue(managerCtx);
    expect(queue.map((e) => e.item.id)).toContain(assigned.id);
    expect(queue.find((e) => e.item.id === assigned.id)?.submittedAt).not.toBeNull();
    expect((await WorkItemService.listReviewQueue(ctxFor(BDM))).map((e) => e.item.id)).not.toContain(assigned.id);

    // Non-reviewer, and the assignee themself, cannot decide.
    await expectAppError(
      WorkItemService.decideReview(ctxFor(BDM), assigned.id, { version: 1, decision: "approved" }),
      "FORBIDDEN"
    );
    await expectAppError(
      WorkItemService.decideReview(sdrCtx, assigned.id, { version: 1, decision: "approved" }),
      "FORBIDDEN"
    );
    // Changes need real feedback.
    await expectAppError(
      WorkItemService.decideReview(managerCtx, assigned.id, { version: 1, decision: "changes_requested", feedback: "fix" }),
      "VALIDATION_ERROR"
    );

    const changes = await WorkItemService.decideReview(managerCtx, assigned.id, {
      version: 1,
      decision: "changes_requested",
      feedback: "Use the darker green and add the tagline.",
      rating: 3,
      revisionDueDate: "2099-01-15"
    });
    expect(changes.reviewStatus).toBe("changes_requested");
    expect(changes.listKey).toBe("in_progress");
    expect(changes.dueDate).toBe("2099-01-15");

    // One decision per version, even if clicked twice.
    await expectAppError(
      WorkItemService.decideReview(managerCtx, assigned.id, { version: 1, decision: "approved" }),
      "CONFLICT"
    );

    const v2 = await WorkItemService.submitForReview(sdrCtx, assigned.id, { expectedSubmissionVersion: 1, note: "Darker green, tagline added" });
    expect(v2.submissionVersion).toBe(2);

    const approved = await WorkItemService.decideReview(managerCtx, assigned.id, { version: 2, decision: "approved", rating: 5 });
    expect(approved.reviewStatus).toBe("approved");
    expect(approved.listKey).toBe("done");
    expect(approved.approvedBy).toBe(MANAGER.userId);
    expect(approved.completedAt).not.toBeNull();

    // Original submission preserved; both versions with their decisions.
    const history = await WorkItemService.listSubmissions(sdrCtx, assigned.id);
    expect(history.map((h) => [h.version, h.decision])).toEqual([
      [2, "approved"],
      [1, "changes_requested"]
    ]);
    expect(history[1]?.note).toBe("First draft");
    expect(history[1]?.feedback).toContain("darker green");

    const activity = await WorkItemService.listActivity(sdrCtx, assigned.id);
    expect(activity.some((a) => a.body.startsWith("Approved version 2"))).toBe(true);
    expect(activity.some((a) => a.body.startsWith("Requested changes on version 1"))).toBe(true);
    expect((await WorkItemService.listReviewQueue(managerCtx)).map((e) => e.item.id)).not.toContain(assigned.id);

    // Reopening approved work sends it back for a new submission (no double completion credit).
    const reopened = await WorkItemService.move(sdrCtx, assigned.id, { expectedVersion: approved.version, listKey: "todo", position: 1 });
    expect(reopened.reviewStatus).toBe("pending_submission");
    expect(reopened.approvedBy).toBeNull();
  });

  it("validates review settings and who may change them", async () => {
    const managerCtx = ctxFor(MANAGER);
    const sdrCtx = ctxFor(SDR);

    await expectAppError(
      WorkItemService.create(managerCtx, { title: "No reviewer", ownerId: SDR.userId, reviewRequired: true }),
      "VALIDATION_ERROR",
      /who will review/
    );
    await expectAppError(
      WorkItemService.create(managerCtx, { title: "Self review", ownerId: SDR.userId, reviewRequired: true, reviewerId: SDR.userId }),
      "VALIDATION_ERROR",
      /can't be the person/
    );
    await expectAppError(
      WorkItemService.create(managerCtx, { title: "Bad type", ownerId: SDR.userId, workType: "Not Valid!" }),
      "VALIDATION_ERROR"
    );

    const item = await assignForReview("Settings check");
    // The assignee cannot switch off their own review.
    await expectAppError(
      WorkItemService.update(sdrCtx, item.id, { expectedVersion: item.version, reviewRequired: false }),
      "FORBIDDEN"
    );
    // The assigner can, before anything is submitted.
    const off = await WorkItemService.update(managerCtx, item.id, { expectedVersion: item.version, reviewRequired: false });
    expect(off.reviewRequired).toBe(false);
    expect(off.reviewStatus).toBe("not_required");
    const on = await WorkItemService.update(managerCtx, item.id, {
      expectedVersion: off.version,
      reviewRequired: true,
      reviewerId: MANAGER.userId
    });
    expect(on.reviewStatus).toBe("pending_submission");

    await WorkItemService.submitForReview(sdrCtx, item.id, { expectedSubmissionVersion: 0 });
    const current = await WorkItemService.getVisible(managerCtx, item.id);
    await expectAppError(
      WorkItemService.update(managerCtx, item.id, { expectedVersion: current.version, reviewRequired: false }),
      "VALIDATION_ERROR"
    );
  });

  it("lets the reviewer open the work and blocks direct writes to review fields", async () => {
    const item = await assignForReview("Reviewer visibility");
    const seen = await WorkItemService.getVisible(ctxFor(MANAGER), item.id);
    expect(seen.reviewerName).toBeTruthy();

    // A raw update that tries to self-approve is refused by the guard.
    const db = createLocalDevSupabaseShim(SDR.userId);
    const res = await db.from("work_items").update({ review_status: "approved" }).eq("id", item.id).select("*").maybeSingle();
    expect(res.error?.message).toMatch(/only change through submit/);
    const done = await db.from("work_items").update({ list_key: "done" }).eq("id", item.id).select("*").maybeSingle();
    expect(done.error?.message).toMatch(/approval/);
  });

  it("stops the assignee bypassing review with direct writes and freezes submitted work (0032)", async () => {
    const sdrCtx = ctxFor(SDR);
    const item = await assignForReview("Hardening check");
    const raw = createLocalDevSupabaseShim(SDR.userId);

    // Assignee can't switch review off or pick their own reviewer with a raw table write.
    const off = await raw.from("work_items").update({ review_required: false, reviewer_id: null }).eq("id", item.id).select("*").maybeSingle();
    expect(off.error?.code).toBe("42501");
    const swap = await raw.from("work_items").update({ reviewer_id: BDM.userId }).eq("id", item.id).select("*").maybeSingle();
    expect(swap.error?.message).toMatch(/assigned this work/);

    // Only own files can be attached to a submission.
    await expectAppError(
      WorkItemService.submitForReview(sdrCtx, item.id, {
        expectedSubmissionVersion: 0,
        attachmentIds: ["33333333-3333-4333-8333-333333333333"]
      }),
      "FORBIDDEN",
      /files you uploaded/
    );

    const auditBefore = await raw.from("audit_log").select("id").eq("entity_id", item.id).eq("action", "work.review_submitted");
    const submitted = await WorkItemService.submitForReview(sdrCtx, item.id, { expectedSubmissionVersion: 0 });
    const auditAfter = await raw.from("audit_log").select("id").eq("entity_id", item.id).eq("action", "work.review_submitted");
    expect((auditAfter.data ?? []).length).toBe((auditBefore.data ?? []).length + 1);

    // While waiting for review the work can't be edited or archived, through the service or directly.
    await expectAppError(
      WorkItemService.update(sdrCtx, item.id, { expectedVersion: submitted.version, title: "Changed after submit" }),
      "VALIDATION_ERROR",
      /waiting for review/
    );
    await expectAppError(WorkItemService.setArchived(sdrCtx, item.id, true), "VALIDATION_ERROR", /waiting for review/);
    const sneak = await raw.from("work_items").update({ description: "swapped content" }).eq("id", item.id).select("*").maybeSingle();
    expect(sneak.error?.message).toMatch(/waiting for review/);
    // The assigner can't swap the reviewer mid-review either.
    const mgrRaw = createLocalDevSupabaseShim(MANAGER.userId);
    const mgrSwap = await mgrRaw.from("work_items").update({ reviewer_id: BDM.userId }).eq("id", item.id).select("*").maybeSingle();
    expect(mgrSwap.error?.message).toMatch(/waiting for review/);

    // After a decision the assignee can work on it again.
    await WorkItemService.decideReview(ctxFor(MANAGER), item.id, {
      version: 1,
      decision: "changes_requested",
      feedback: "Please tighten the second paragraph."
    });
    const latest = await WorkItemService.getVisible(sdrCtx, item.id);
    const edited = await WorkItemService.update(sdrCtx, item.id, { expectedVersion: latest.version, description: "Tightened" });
    expect(edited.description).toBe("Tightened");
  });

  it("treats a non-review task exactly as before", async () => {
    const sdrCtx = ctxFor(SDR);
    const plain = await WorkItemService.create(sdrCtx, { title: "Plain task", listKey: "todo" });
    expect(plain.reviewStatus).toBe("not_required");
    const done = await WorkItemService.move(sdrCtx, plain.id, { expectedVersion: plain.version, listKey: "done", position: 1 });
    expect(done.listKey).toBe("done");
    await expectAppError(WorkItemService.submitForReview(sdrCtx, plain.id, { expectedSubmissionVersion: 0 }), "VALIDATION_ERROR");
  });
});
