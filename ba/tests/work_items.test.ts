import { describe, expect, it } from "vitest";
import {
  AppError,
  createLocalDevSupabaseShim,
  NotificationService,
  WorkItemService,
  type ActorContext
} from "@esperance/ba";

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
const HR = devActor("22222222-2222-4222-8222-222222222204", "hr", "Dev HR");

const ctxFor = (actor: ActorContext) => ({ actor, db: createLocalDevSupabaseShim() });

async function expectAppError(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toBeInstanceOf(AppError);
  await expect(p).rejects.toMatchObject({ code });
}

describe("WorkItemService (personal work board, inbox, planner)", () => {
  it("creates, lists in board order and validates input", async () => {
    const ctx = ctxFor(SDR);
    const a = await WorkItemService.create(ctx, { title: "  Call back Kinetix  ", listKey: "todo" });
    const b = await WorkItemService.create(ctx, { title: "Prepare deck", listKey: "todo", priority: "high" });
    expect(a.title).toBe("Call back Kinetix");
    expect(a.version).toBe(1);
    expect(b.position).toBeGreaterThan(a.position);

    const mine = await WorkItemService.listMine(ctx);
    const todo = mine.filter((i) => i.listKey === "todo").map((i) => i.id);
    expect(todo.indexOf(a.id)).toBeLessThan(todo.indexOf(b.id));

    await expectAppError(WorkItemService.create(ctx, { title: "   " }), "VALIDATION_ERROR");
    await expectAppError(WorkItemService.create(ctx, { title: "x", dueTime: "10:00" }), "VALIDATION_ERROR");
    await expectAppError(WorkItemService.create(ctx, { title: "x", dueDate: "2026-02-30" }), "VALIDATION_ERROR");
    await expectAppError(WorkItemService.create(ctx, { title: "x", listKey: "closed_won" }), "VALIDATION_ERROR");
  });

  it("moves between lists, stamps completion and rejects stale versions", async () => {
    const ctx = ctxFor(SDR);
    const item = await WorkItemService.create(ctx, { title: "Send proposal follow-up", listKey: "in_progress" });
    const done = await WorkItemService.move(ctx, item.id, { expectedVersion: 1, listKey: "done", position: 10 });
    expect(done.listKey).toBe("done");
    expect(done.completedAt).not.toBeNull();
    expect(done.version).toBe(2);

    // A second window still holding version 1 must not overwrite.
    await expectAppError(
      WorkItemService.move(ctx, item.id, { expectedVersion: 1, listKey: "todo", position: 5 }),
      "CONFLICT"
    );

    const reopened = await WorkItemService.move(ctx, item.id, { expectedVersion: 2, listKey: "todo", position: 5 });
    expect(reopened.completedAt).toBeNull();

    const activity = await WorkItemService.listActivity(ctx, item.id);
    expect(activity.some((e) => e.kind === "event" && e.body.includes("to Completed"))).toBe(true);
    await expectAppError(
      WorkItemService.move(ctx, item.id, { expectedVersion: 3, listKey: "todo", position: Number.POSITIVE_INFINITY }),
      "VALIDATION_ERROR"
    );
  });

  it("updates fields, checklist and due date without shifting date-only values", async () => {
    const ctx = ctxFor(SDR);
    const item = await WorkItemService.create(ctx, { title: "Collect requirements" });
    const updated = await WorkItemService.update(ctx, item.id, {
      expectedVersion: 1,
      dueDate: "2026-12-31",
      dueTime: "17:30",
      priority: "critical",
      checklist: [
        { id: "c1", text: "Budget", done: true },
        { id: "c2", text: "Timeline", done: false }
      ]
    });
    expect(updated.dueDate).toBe("2026-12-31");
    expect(updated.dueTime).toBe("17:30");
    expect(updated.checklist.filter((c) => c.done)).toHaveLength(1);

    // Regression: an update that doesn't mention the due date must keep it.
    const reprioritised = await WorkItemService.update(ctx, item.id, { expectedVersion: 2, priority: "low" });
    expect(reprioritised.dueDate).toBe("2026-12-31");
    expect(reprioritised.dueTime).toBe("17:30");
    const withChecklist = await WorkItemService.update(ctx, item.id, {
      expectedVersion: 3,
      checklist: [{ id: "c1", text: "Budget", done: true }]
    });
    expect(withChecklist.dueDate).toBe("2026-12-31");
    expect(await WorkItemService.listActivity(ctx, item.id)).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ body: "Due date removed." })])
    );

    const cleared = await WorkItemService.update(ctx, item.id, { expectedVersion: 4, dueDate: null });
    expect(cleared.dueDate).toBeNull();
    expect(cleared.dueTime).toBeNull();

    await expectAppError(
      WorkItemService.update(ctx, item.id, {
        expectedVersion: 5,
        checklist: [
          { id: "dup", text: "a", done: false },
          { id: "dup", text: "b", done: false }
        ]
      }),
      "VALIDATION_ERROR"
    );
  });

  it("archives and restores; archived cards leave the board and cannot be edited", async () => {
    const ctx = ctxFor(SDR);
    const item = await WorkItemService.create(ctx, { title: "Old note", listKey: "done" });
    await WorkItemService.setArchived(ctx, item.id, true);
    expect((await WorkItemService.listMine(ctx)).some((i) => i.id === item.id)).toBe(false);
    const archived = await WorkItemService.listArchived(ctx, { page: 1, pageSize: 100 });
    expect(archived.items.some((i) => i.id === item.id)).toBe(true);
    await expectAppError(WorkItemService.update(ctx, item.id, { expectedVersion: 2, title: "nope" }), "VALIDATION_ERROR");

    const restored = await WorkItemService.setArchived(ctx, item.id, false);
    expect(restored.archivedAt).toBeNull();
    expect((await WorkItemService.listMine(ctx)).some((i) => i.id === item.id)).toBe(true);
  });

  it("lets a manager assign work to a report, notifies them, and blocks others", async () => {
    const managerCtx = ctxFor(MANAGER);
    const sdrCtx = ctxFor(SDR);
    const before = await NotificationService.countUnread(sdrCtx);

    const assigned = await WorkItemService.create(managerCtx, {
      title: "Review Kinetix requirements",
      ownerId: SDR.userId,
      listKey: "todo",
      isPrivate: true
    });
    expect(assigned.ownerId).toBe(SDR.userId);
    expect(assigned.isPrivate).toBe(false); // assigned work is never private
    expect(await NotificationService.countUnread(sdrCtx)).toBe(before + 1);

    const sdrView = await WorkItemService.listMine(sdrCtx);
    const mine = sdrView.find((i) => i.id === assigned.id);
    // Resolved from the assigner's profile record, not from the request.
    expect(mine?.assignedByName).toBe("Rohan Kulkarni");
    expect(WorkItemService.summarize(sdrView, "2026-12-07").incomingAssignments).toBeGreaterThan(0);

    // SDR cannot assign upward or sideways; HR is not in the SDR's line.
    await expectAppError(WorkItemService.create(sdrCtx, { title: "x", ownerId: BDM.userId }), "FORBIDDEN");
    await expectAppError(WorkItemService.create(ctxFor(HR), { title: "x", ownerId: SDR.userId }), "FORBIDDEN");
  });

  it("keeps other employees out of someone's cards and comments", async () => {
    const sdrCtx = ctxFor(SDR);
    const bdmCtx = ctxFor(BDM);
    const item = await WorkItemService.create(sdrCtx, { title: "Private prep", isPrivate: true });

    await expectAppError(WorkItemService.getVisible(bdmCtx, item.id), "NOT_FOUND");
    await expectAppError(WorkItemService.update(bdmCtx, item.id, { expectedVersion: 1, title: "hijack" }), "FORBIDDEN");
    await expectAppError(WorkItemService.addComment(bdmCtx, item.id, { body: "hi" }), "NOT_FOUND");

    const comment = await WorkItemService.addComment(sdrCtx, item.id, { body: "Remember the budget." });
    await expectAppError(WorkItemService.editComment(bdmCtx, comment.id, { body: "edited" }), "FORBIDDEN");
    await WorkItemService.editComment(sdrCtx, comment.id, { body: "Remember the budget sheet." });
    const activity = await WorkItemService.listActivity(sdrCtx, item.id);
    const saved = activity.find((e) => e.id === comment.id);
    expect(saved?.body).toBe("Remember the budget sheet.");
    expect(saved?.editedAt).not.toBeNull();
    expect((await WorkItemService.listMine(sdrCtx)).find((i) => i.id === item.id)?.commentCount).toBe(1);

    await WorkItemService.deleteComment(sdrCtx, comment.id);
    expect((await WorkItemService.listActivity(sdrCtx, item.id)).some((e) => e.id === comment.id)).toBe(false);
  });

  it("builds the planner from tasks in range and lists overdue work", async () => {
    const ctx = ctxFor(BDM);
    const inRange = await WorkItemService.create(ctx, { title: "Week task", dueDate: "2030-01-08", dueTime: "09:15" });
    await WorkItemService.create(ctx, { title: "Out of range", dueDate: "2030-02-01" });
    const late = await WorkItemService.create(ctx, { title: "Late task", dueDate: "2020-01-01" });

    const week = WorkItemService.weekRange("2030-01-09");
    expect(week).toEqual({ from: "2030-01-07", to: "2030-01-13" });
    const planner = await WorkItemService.planner(ctx, week);
    const ids = planner.entries.map((e) => e.id);
    expect(ids).toContain(inRange.id);
    expect(planner.entries.find((e) => e.id === inRange.id)?.time).toBe("09:15");
    expect(planner.entries.some((e) => e.title === "Out of range")).toBe(false);
    expect(planner.overdue.map((e) => e.id)).toContain(late.id);
  });

  it("computes leap-year and boundary month grid ranges accurately", () => {
    const leapFeb = WorkItemService.monthGridRange("2024-02-15");
    expect(leapFeb.monthStart).toBe("2024-02-01");
    expect(leapFeb.monthEnd).toBe("2024-02-29");
    expect(leapFeb.from).toBe("2024-01-29");
    expect(leapFeb.to).toBe("2024-03-03");

    const decBoundary = WorkItemService.monthGridRange("2026-12-08");
    expect(decBoundary.monthStart).toBe("2026-12-01");
    expect(decBoundary.monthEnd).toBe("2026-12-31");
    expect(decBoundary.from).toBe("2026-11-30");
    expect(decBoundary.to).toBe("2027-01-03");
  });

  it("supports event fields, tags, workspace preferences, and role-scoped planner filtering", async () => {
    const sdrCtx = ctxFor(SDR);
    const managerCtx = ctxFor(MANAGER);
    const bdmCtx = ctxFor(BDM);
    const hrCtx = ctxFor(HR);

    const event = await WorkItemService.create(sdrCtx, {
      title: "Client Demo Prep Event",
      itemKind: "event",
      listKey: "todo",
      startDate: "2026-12-10",
      dueDate: "2026-12-11",
      dueTime: "10:30",
      endTime: "11:30",
      isAllDay: false,
      reminderMinutes: 15,
      tagIds: ["ddddddd1-dddd-4ddd-8ddd-ddddddddddd1"]
    });
    expect(event.itemKind).toBe("event");
    expect(event.startDate).toBe("2026-12-10");
    expect(event.endTime).toBe("11:30");
    expect(event.tags.some((t) => t.name === "Enterprise SLA")).toBe(true);

    // Preferences round-trip
    const initialPrefs = await WorkItemService.getPreferences(sdrCtx);
    expect(initialPrefs.plannerDefaultView).toBe("month");
    const savedPrefs = await WorkItemService.updatePreferences(sdrCtx, {
      plannerDefaultView: "week",
      boardFavorite: true
    });
    expect(savedPrefs.plannerDefaultView).toBe("week");
    expect(savedPrefs.boardFavorite).toBe(true);

    // Role isolation: SDR never sees commercial deal closures or HR interviews
    const monthRange = WorkItemService.monthGridRange("2026-12-08");
    const sdrPlanner = await WorkItemService.planner(sdrCtx, monthRange);
    expect(sdrPlanner.entries.some((e) => e.id === event.id && e.kind === "event")).toBe(true);
    expect(sdrPlanner.entries.some((e) => e.kind === "commercial" || e.kind === "onboarding" || e.kind === "interview")).toBe(false);

    // HR sees HR workspace without commercial deals or onboarding
    const hrPlanner = await WorkItemService.planner(hrCtx, monthRange);
    expect(hrPlanner.entries.some((e) => e.kind === "commercial" || e.kind === "onboarding")).toBe(false);

    // SDR cannot inspect another employee's calendar
    await expectAppError(
      WorkItemService.planner(sdrCtx, monthRange, undefined, { targetOwnerId: BDM.userId }),
      "FORBIDDEN"
    );

    // Manager can inspect SDR report calendar (non-private items only)
    const priv = await WorkItemService.create(sdrCtx, { title: "Private SDR note", dueDate: "2026-12-12", isPrivate: true });
    const mgrOnSdr = await WorkItemService.planner(managerCtx, monthRange, undefined, { targetOwnerId: SDR.userId });
    expect(mgrOnSdr.entries.some((e) => e.id === event.id)).toBe(true);
    expect(mgrOnSdr.entries.some((e) => e.id === priv.id)).toBe(false);

    // Reschedule event moves both startDate and dueDate while preserving span
    const rescheduled = (await WorkItemService.reschedulePlannerEntry(sdrCtx, {
      kind: "event",
      id: event.id,
      date: "2026-12-14",
      time: "14:00",
      endTime: "15:00"
    })) as Awaited<ReturnType<typeof WorkItemService.create>>;
    expect(rescheduled.startDate).toBe("2026-12-14");
    expect(rescheduled.dueDate).toBe("2026-12-15");
    expect(rescheduled.dueTime).toBe("14:00");
    void bdmCtx;
  });
});
