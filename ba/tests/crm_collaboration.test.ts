import { describe, expect, it } from "vitest";
import {
  AppError,
  createLocalDevSupabaseShim,
  EntityCommentService,
  FileService,
  NotificationService,
  ProjectService,
  ReminderService,
  WorkItemService,
  type ActorContext
} from "@esperance/ba";

// Seeded local store (see local-dev-store.ts):
// - Manager Rohan (…203), team POD-A; SDR, BDM and Sales report to him.
// - Lead A (…3301): handler BDM, generator SDR, team ENT.  Lead B (…3302): SDR's own lead, team POD-A.
// - Client (…4401): handler BDM, team ENT.  Deal (…8801): BDM, stage proposal_sent.
const POD_A = "11111111-1111-4111-8111-111111111101";
const ENT = "11111111-1111-4111-8111-111111111102";

function actor(userId: string, role: ActorContext["role"], fullName: string, teamId: string | null, reportingManagerId: string | null): ActorContext {
  return {
    userId,
    email: `${role}@esperancetech.local`,
    fullName,
    role,
    teamId,
    reportingManagerId,
    employmentStatus: "active",
    mustChangePassword: false
  };
}

const ADMIN = actor("22222222-2222-4222-8222-222222222201", "admin", "Aarav Mehta", null, null);
const OPS = actor("22222222-2222-4222-8222-222222222202", "ops_manager", "Priya Nair", null, ADMIN.userId);
const MANAGER = actor("22222222-2222-4222-8222-222222222203", "manager", "Rohan Kulkarni", POD_A, OPS.userId);
const HR = actor("22222222-2222-4222-8222-222222222204", "hr", "Ananya Sharma", null, ADMIN.userId);
const SDR = actor("22222222-2222-4222-8222-222222222205", "sdr", "Kabir Verma", POD_A, MANAGER.userId);
const BDM = actor("22222222-2222-4222-8222-222222222206", "bdm", "Meera Iyer", ENT, MANAGER.userId);
const SALES = actor("22222222-2222-4222-8222-222222222207", "sales", "Vikram Joshi", ENT, MANAGER.userId);

const LEAD_A = "33333333-3333-4333-8333-333333333301";
const LEAD_B = "33333333-3333-4333-8333-333333333302";
const CLIENT = "44444444-4444-4444-8444-444444444401";
const DEAL = "88888888-8888-4888-8888-888888888801";

const ctxFor = (a: ActorContext) => ({ actor: a, db: createLocalDevSupabaseShim(a.userId) });

async function expectAppError(p: Promise<unknown>, code: string, message?: RegExp) {
  await expect(p).rejects.toBeInstanceOf(AppError);
  await expect(p).rejects.toMatchObject({ code });
  if (message) await expect(p).rejects.toThrow(message);
}

async function notificationsFor(a: ActorContext, eventType: string) {
  const all = await NotificationService.listForActor(ctxFor(a));
  return (all as Array<{ event_type?: string; eventType?: string; entity_id?: string }>).filter(
    (n) => (n.event_type ?? n.eventType) === eventType
  );
}

const inOneHour = () => new Date(Date.now() + 3600_000).toISOString();

describe("CRM record comments", () => {
  it("lets people with record access comment, notifies participants and only in-scope mentions", async () => {
    const c = await EntityCommentService.add(ctxFor(BDM), {
      entityType: "lead",
      entityId: LEAD_A,
      body: "Client asked for a proposal by Friday.",
      mentionIds: [SALES.userId, HR.userId]
    });
    expect(c.authorName).toBe("Meera Iyer");
    expect(c.canEdit).toBe(true);

    // Sales shares the lead's team, so the mention is delivered; HR is outside and is not.
    expect((await notificationsFor(SALES, "comment_mention")).length).toBe(1);
    expect((await notificationsFor(HR, "comment_mention")).length).toBe(0);
    // The SDR who generated the lead is a participant and hears about it.
    expect((await notificationsFor(SDR, "comment_added")).length).toBeGreaterThanOrEqual(1);

    const onA = await EntityCommentService.list(ctxFor(BDM), { entityType: "lead", entityId: LEAD_A });
    expect(onA.map((x) => x.body)).toContain("Client asked for a proposal by Friday.");
  });

  it("blocks comments outside the record scope", async () => {
    // Sales (team ENT, own scope) cannot see the SDR's POD-A lead.
    await expectAppError(
      EntityCommentService.add(ctxFor(SALES), { entityType: "lead", entityId: LEAD_B, body: "hello" }),
      "FORBIDDEN"
    );
    await expectAppError(EntityCommentService.list(ctxFor(HR), { entityType: "lead", entityId: LEAD_A }), "FORBIDDEN");
    // SDR has only limited deal access: no commenting on commercial records.
    await expectAppError(
      EntityCommentService.add(ctxFor(SDR), { entityType: "deal", entityId: DEAL, body: "Any update?" }),
      "FORBIDDEN"
    );
    await expectAppError(
      EntityCommentService.add(ctxFor(SDR), { entityType: "lead", entityId: LEAD_B, body: "   " }),
      "VALIDATION_ERROR"
    );
  });

  it("allows only the author to edit and the author or Admin to delete (soft delete)", async () => {
    const c = await EntityCommentService.add(ctxFor(SDR), { entityType: "lead", entityId: LEAD_B, body: "Called, no answer." });
    await expectAppError(EntityCommentService.edit(ctxFor(MANAGER), c.id, { body: "rewritten" }), "FORBIDDEN");
    const edited = await EntityCommentService.edit(ctxFor(SDR), c.id, { body: "Called twice, no answer." });
    expect(edited.body).toBe("Called twice, no answer.");
    expect(edited.editedAt).not.toBeNull();

    await expectAppError(EntityCommentService.remove(ctxFor(MANAGER), c.id), "FORBIDDEN");
    await EntityCommentService.remove(ctxFor(ADMIN), c.id);
    const after = await EntityCommentService.list(ctxFor(SDR), { entityType: "lead", entityId: LEAD_B });
    expect(after.find((x) => x.id === c.id)).toBeUndefined();
    await expectAppError(EntityCommentService.edit(ctxFor(SDR), c.id, { body: "again" }), "NOT_FOUND");
  });
});

describe("Reminders", () => {
  it("creates own and delegated reminders, scoped by the reporting line", async () => {
    const own = await ReminderService.create(ctxFor(SDR), {
      title: "Call back Verve",
      remindAt: inOneHour(),
      relatedEntityType: "lead",
      relatedEntityId: LEAD_B
    });
    expect(own.ownerId).toBe(SDR.userId);
    expect(own.status).toBe("pending");

    const delegated = await ReminderService.create(ctxFor(MANAGER), {
      title: "Send case study",
      remindAt: inOneHour(),
      relatedEntityType: "lead",
      relatedEntityId: LEAD_B,
      ownerId: SDR.userId
    });
    expect(delegated.ownerId).toBe(SDR.userId);
    expect((await notificationsFor(SDR, "reminder_assigned")).length).toBeGreaterThanOrEqual(1);

    // Not a manager of the SDR.
    await expectAppError(
      ReminderService.create(ctxFor(SALES), {
        title: "Nudge",
        remindAt: inOneHour(),
        relatedEntityType: "lead",
        relatedEntityId: LEAD_A,
        ownerId: SDR.userId
      }),
      "FORBIDDEN"
    );
    // Sales reports to the Manager but has nothing to do with the SDR's lead.
    await expectAppError(
      ReminderService.create(ctxFor(MANAGER), {
        title: "Follow up",
        remindAt: inOneHour(),
        relatedEntityType: "lead",
        relatedEntityId: LEAD_B,
        ownerId: SALES.userId
      }),
      "VALIDATION_ERROR"
    );

    const mine = await ReminderService.list(ctxFor(SDR));
    expect(mine.map((r) => r.id)).toEqual(expect.arrayContaining([own.id, delegated.id]));
    const team = await ReminderService.list(ctxFor(MANAGER), { view: "team" });
    expect(team.map((r) => r.id)).toEqual(expect.arrayContaining([own.id, delegated.id]));
    expect(await ReminderService.list(ctxFor(SALES), { view: "team" })).toEqual([]);
    const onLead = await ReminderService.list(ctxFor(SDR), { entityType: "lead", entityId: LEAD_B });
    expect(onLead.length).toBeGreaterThanOrEqual(2);
  });

  it("snoozes, completes, reopens, cancels and deletes with ownership checks", async () => {
    const r = await ReminderService.create(ctxFor(SDR), {
      title: "Confirm meeting time",
      remindAt: inOneHour(),
      relatedEntityType: "lead",
      relatedEntityId: LEAD_B
    });
    await expectAppError(ReminderService.complete(ctxFor(SALES), r.id), "FORBIDDEN");

    const snoozed = await ReminderService.snooze(ctxFor(SDR), r.id, { minutes: 30 });
    expect(snoozed.status).toBe("snoozed");
    expect(snoozed.snoozedUntil).not.toBeNull();

    const done = await ReminderService.complete(ctxFor(MANAGER), r.id);
    expect(done.status).toBe("completed");
    await expectAppError(ReminderService.complete(ctxFor(SDR), r.id), "CONFLICT");
    await expectAppError(ReminderService.snooze(ctxFor(SDR), r.id, { minutes: 30 }), "VALIDATION_ERROR");

    const reopened = await ReminderService.reopen(ctxFor(SDR), r.id);
    expect(reopened.status).toBe("pending");
    const moved = await ReminderService.edit(ctxFor(SDR), r.id, { remindAt: new Date(Date.now() + 7200_000).toISOString() });
    expect(new Date(moved.remindAt).getTime()).toBeGreaterThan(Date.now() + 3600_000);

    const cancelled = await ReminderService.cancel(ctxFor(SDR), r.id);
    expect(cancelled.status).toBe("cancelled");

    // The manager can manage but not delete a report's reminder they did not create.
    await expectAppError(ReminderService.remove(ctxFor(MANAGER), r.id), "FORBIDDEN");
    await ReminderService.remove(ctxFor(SDR), r.id);
    await expectAppError(ReminderService.complete(ctxFor(SDR), r.id), "NOT_FOUND");
  });

  it("dispatches each due reminder exactly once", async () => {
    const due = await ReminderService.create(ctxFor(SDR), {
      title: "Overdue follow-up",
      remindAt: new Date(Date.now() - 60_000).toISOString(),
      relatedEntityType: "lead",
      relatedEntityId: LEAD_B
    });
    expect(due.overdue).toBe(true);
    const system = ctxFor(ADMIN);
    const first = await ReminderService.dispatchDue(system);
    expect(first).toBeGreaterThanOrEqual(1);
    expect(await ReminderService.dispatchDue(system)).toBe(0);
    const dueNotes = (await notificationsFor(SDR, "reminder_due")).filter((n) => n.entity_id === LEAD_B);
    expect(dueNotes.length).toBe(first);
  });
});

describe("Projects", () => {
  it("runs a project from creation through tasks, delivery and completion", async () => {
    await expectAppError(ProjectService.create(ctxFor(SDR), { clientId: CLIENT, name: "Brand refresh" }), "FORBIDDEN");
    await expectAppError(
      ProjectService.create(ctxFor(OPS), { clientId: CLIENT, dealId: DEAL, name: "Brand refresh" }),
      "VALIDATION_ERROR",
      /won deal/
    );

    const project = await ProjectService.create(ctxFor(OPS), {
      clientId: CLIENT,
      name: "Brand refresh",
      managerId: MANAGER.userId,
      scopeSummary: "Logo, colours, social kit",
      startDate: "2026-12-01",
      dueDate: "2026-12-31"
    });
    expect(project.status).toBe("planning");
    expect(project.managerId).toBe(MANAGER.userId);
    expect((await notificationsFor(MANAGER, "project_manager_assigned")).length).toBe(1);

    // The project manager runs it and assigns work across reporting lines.
    const active = await ProjectService.changeStatus(ctxFor(MANAGER), project.id, { status: "active" });
    expect(active.status).toBe("active");
    await expectAppError(
      ProjectService.changeStatus(ctxFor(MANAGER), project.id, { status: "completed" }),
      "INVALID_TRANSITION"
    );

    const task = await ProjectService.addTask(ctxFor(MANAGER), project.id, {
      title: "Social kit templates",
      ownerId: SALES.userId,
      workType: "creative",
      dueDate: "2026-12-20"
    });
    expect(task.projectId).toBe(project.id);
    expect(task.ownerId).toBe(SALES.userId);
    // The same work item is on the assignee's board.
    const board = await WorkItemService.listMine(ctxFor(SALES));
    expect(board.map((w) => w.id)).toContain(task.id);

    // People without a role in the project cannot add work or open it.
    await expectAppError(ProjectService.addTask(ctxFor(SDR), project.id, { title: "x", ownerId: SDR.userId }), "FORBIDDEN");
    await expectAppError(ProjectService.get(ctxFor(SDR), project.id), "FORBIDDEN");

    // The assignee sees the project and only their own task.
    const memberList = await ProjectService.list(ctxFor(SALES));
    expect(memberList.map((p) => p.id)).toContain(project.id);
    const memberView = await ProjectService.get(ctxFor(SALES), project.id);
    expect(memberView.canManage).toBe(false);
    expect(memberView.tasks.map((t) => t.id)).toEqual([task.id]);

    await expectAppError(
      ProjectService.changeStatus(ctxFor(MANAGER), project.id, { status: "delivered", note: "Shipped" }),
      "VALIDATION_ERROR",
      /Finish or approve/
    );
    await WorkItemService.move(ctxFor(SALES), task.id, { expectedVersion: task.version, listKey: "done", position: 1 });

    const withProgress = await ProjectService.get(ctxFor(MANAGER), project.id);
    expect(withProgress.stats.progress).toBe(100);
    await expectAppError(
      ProjectService.changeStatus(ctxFor(MANAGER), project.id, { status: "delivered" }),
      "VALIDATION_ERROR",
      /delivery notes/
    );
    const delivered = await ProjectService.changeStatus(ctxFor(MANAGER), project.id, {
      status: "delivered",
      note: "Kit delivered via shared drive"
    });
    expect(delivered.deliveryNotes).toBe("Kit delivered via shared drive");
    const completed = await ProjectService.changeStatus(ctxFor(OPS), project.id, { status: "completed" });
    expect(completed.status).toBe("completed");
    expect(completed.completedAt).not.toBeNull();
    expect(completed.allowedTransitions).toEqual([]);

    // Closed projects take no new work.
    await expectAppError(
      ProjectService.addTask(ctxFor(MANAGER), project.id, { title: "Late extra", ownerId: SALES.userId }),
      "VALIDATION_ERROR",
      /closed/
    );

    // Project comments reuse the CRM comment service.
    const note = await EntityCommentService.add(ctxFor(SALES), { entityType: "project", entityId: project.id, body: "Files uploaded." });
    expect(note.entityType).toBe("project");
  });

  it("requires a reason to archive and keeps archived projects out of the default list", async () => {
    const p = await ProjectService.create(ctxFor(ADMIN), { clientId: CLIENT, name: "Website audit" });
    await expectAppError(ProjectService.setArchived(ctxFor(ADMIN), p.id, true), "VALIDATION_ERROR");
    await ProjectService.setArchived(ctxFor(ADMIN), p.id, true, "Duplicate request");
    expect((await ProjectService.list(ctxFor(ADMIN))).map((x) => x.id)).not.toContain(p.id);
    expect((await ProjectService.list(ctxFor(ADMIN), { archived: true })).map((x) => x.id)).toContain(p.id);
    await ProjectService.setArchived(ctxFor(ADMIN), p.id, false);
    expect((await ProjectService.list(ctxFor(ADMIN))).map((x) => x.id)).toContain(p.id);
  });
});

describe("P1-003 record and work file downloads follow record access", () => {
  async function fileOn(entityType: string, entityId: string, ownerId: string) {
    const db = createLocalDevSupabaseShim(ownerId);
    const res = await db
      .from("files")
      .insert({
        bucket_scope: "private",
        r2_object_key: `private/${entityType}/${entityId}/p1003.pdf`,
        original_filename: "p1003.pdf",
        mime_type: "application/pdf",
        size_bytes: 1000,
        owner_id: ownerId,
        entity_type: entityType,
        entity_id: entityId,
        status: "verified"
      })
      .select("*")
      .single();
    return String((res.data as { id: string }).id);
  }

  it("the client's current handler can open a file another employee uploaded", async () => {
    const fileId = await fileOn("client", CLIENT, SDR.userId);
    await expect(FileService.requestDownloadUrl(ctxFor(BDM), fileId)).resolves.toBeTruthy();
  });

  it("a work item's reviewer can open its attachments; an unrelated employee cannot", async () => {
    const item = await WorkItemService.create(ctxFor(OPS), {
      title: "P1-003 review attachment",
      ownerId: SDR.userId,
      listKey: "todo",
      reviewRequired: true,
      reviewerId: MANAGER.userId
    });
    const fileId = await fileOn("work_item", item.id, SDR.userId);
    await expect(FileService.requestDownloadUrl(ctxFor(MANAGER), fileId)).resolves.toBeTruthy();
    await expectAppError(FileService.requestDownloadUrl(ctxFor(SALES), fileId), "FORBIDDEN");
  });
});
