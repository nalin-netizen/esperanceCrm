import { describe, expect, it } from "vitest";
import {
  ActivityService,
  createLocalDevSupabaseShim,
  LeadService,
  MeetingService,
  NotificationService,
  TransferService,
  type ActorContext
} from "@esperance/ba";

function devActor(userId: string, role: ActorContext["role"]): ActorContext {
  return {
    userId,
    email: `${role}@esperancetech.local`,
    fullName: role,
    role,
    teamId: null,
    reportingManagerId: null,
    employmentStatus: "active",
    mustChangePassword: false
  };
}

const ADMIN = devActor("22222222-2222-4222-8222-222222222201", "admin");

/** Walks every page of a paged list with pageSize 1 and returns all ids in order. */
async function collectIds(fetchPage: (page: number) => Promise<{ items: Array<Record<string, unknown>>; total: number }>) {
  const first = await fetchPage(1);
  const ids = first.items.map((r) => String(r.id));
  for (let p = 2; p <= first.total; p++) {
    const res = await fetchPage(p);
    ids.push(...res.items.map((r) => String(r.id)));
  }
  return { ids, total: first.total };
}

describe("database-paged workspaces (transfers, meetings, notifications, activities)", () => {
  it("pages transfers per tab with totals that match the unpaged list", async () => {
    const ctx = { actor: ADMIN, db: createLocalDevSupabaseShim() };
    for (const view of ["all", "incoming", "outgoing", "pending_approval", "accepted"] as const) {
      const unpaged = await TransferService.listTransfers(ctx, view);
      const page = await TransferService.listTransfersPage(ctx, { view, page: 1, pageSize: 100 });
      expect(page.total).toBe(unpaged.length);
      expect(page.items.map((t) => t.id)).toEqual(unpaged.map((t) => t.id));
      if (view === "pending_approval" || view === "accepted") {
        expect(page.items.every((t) => t.status === view)).toBe(true);
      }
    }
    const { ids, total } = await collectIds((p) => TransferService.listTransfersPage(ctx, { page: p, pageSize: 1 }) as never);
    expect(ids).toHaveLength(total);
    expect(new Set(ids).size).toBe(total);
  });

  it("pages meetings with a status filter and no duplicates across pages", async () => {
    const ctx = { actor: ADMIN, db: createLocalDevSupabaseShim() };
    const leads = await LeadService.listLeads(ctx, { page: 1, pageSize: 1 });
    const leadId = String(leads.items[0]!.id);
    for (let i = 0; i < 3; i++) {
      await MeetingService.scheduleMeeting(ctx, {
        leadId,
        title: `Paged Meeting ${i}`,
        scheduledAt: new Date(Date.now() + (i + 1) * 3_600_000).toISOString()
      });
    }

    const all = await MeetingService.listMeetingsPage(ctx, { page: 1, pageSize: 100 });
    expect(all.total).toBeGreaterThanOrEqual(3);
    const scheduled = await MeetingService.listMeetingsPage(ctx, { status: "scheduled", page: 1, pageSize: 100 });
    expect(scheduled.items.every((m) => m.status === "scheduled")).toBe(true);

    const { ids, total } = await collectIds((p) => MeetingService.listMeetingsPage(ctx, { page: p, pageSize: 1 }));
    expect(ids).toHaveLength(total);
    expect(new Set(ids).size).toBe(total);
  });

  it("pages the actor's notifications and filters unread in the database", async () => {
    const ctx = { actor: ADMIN, db: createLocalDevSupabaseShim() };
    for (let i = 0; i < 3; i++) {
      await NotificationService.dispatch(ctx, {
        recipientId: ADMIN.userId,
        category: "imports",
        eventType: "paged.test",
        title: `Paged Notification ${i}`,
        message: "Paging test"
      });
    }
    const page1 = await NotificationService.listForActorPage(ctx, { page: 1, pageSize: 2 });
    expect(page1.items).toHaveLength(2);
    expect(page1.total).toBeGreaterThanOrEqual(3);
    expect(page1.totalPages).toBe(Math.ceil(page1.total / 2));
    expect(page1.items.every((n) => n.recipient_id === ADMIN.userId)).toBe(true);

    const unread = await NotificationService.listForActorPage(ctx, { unreadOnly: true, page: 1, pageSize: 100 });
    expect(unread.items.every((n) => n.is_read === false)).toBe(true);
    expect(unread.total).toBe(await NotificationService.countUnread(ctx));
  });

  it("filters the activities work queue in the database (today / upcoming / overdue)", async () => {
    const ctx = { actor: ADMIN, db: createLocalDevSupabaseShim() };
    const nowIso = new Date().toISOString();
    const upcoming = await ActivityService.listActivities(ctx, { view: "upcoming", nowIso, page: 1, pageSize: 100 });
    const overdue = await ActivityService.listActivities(ctx, { view: "overdue", nowIso, page: 1, pageSize: 100 });
    const all = await ActivityService.listActivities(ctx, { view: "all", page: 1, pageSize: 100 });
    expect(upcoming.items.every((a) => String(a.scheduled_follow_up_at) >= nowIso)).toBe(true);
    expect(overdue.items.every((a) => a.scheduled_follow_up_at != null && String(a.scheduled_follow_up_at) < nowIso)).toBe(true);
    expect(upcoming.total + overdue.total).toBeLessThanOrEqual(all.total);
  });
});
