import * as React from "react";
import { assertActiveActor } from "@ba/authorization";
import { getServerEnv } from "@ba/config";
import { EosTransactionalEmail } from "@ba/emails/templates";
import { sendTransactionalEmail } from "@ba/integrations";
import { createServiceRoleSupabaseClient } from "@ba/integrations";
import { AppError } from "@ba/utils";
import { assertValidUuid, type ServiceContext, unwrapSupabaseError } from "./base";

export interface DispatchNotificationInput {
  recipientId: string;
  recipientEmail?: string;
  category: string;
  eventType: string;
  title: string;
  message: string;
  entityType?: string;
  entityId?: string;
  actionPath?: string;
  sendEmail?: boolean;
  idempotencyKey?: string;
  /**
   * In-app de-duplication key (unique per recipient, see migration 0019).
   * When set, a second dispatch with the same key is a no-op and returns false.
   */
  dedupeKey?: string;
}

export class NotificationService {
  /** Returns false only when a `dedupeKey` notification already existed. */
  static async dispatch(ctx: ServiceContext, input: DispatchNotificationInput): Promise<boolean> {
    const row: Record<string, unknown> = {
      recipient_id: input.recipientId,
      category: input.category,
      event_type: input.eventType,
      title: input.title,
      message: input.message,
      entity_type: input.entityType ?? null,
      entity_id: input.entityId ?? null,
      action_url: input.actionPath ?? null,
      is_read: false
    };
    // `notifications` has no INSERT policy (employees must not write into each
    // other's feeds), so a user-scoped insert is always denied by RLS. Callers
    // have already authorized the business action; write the in-app
    // notification server-side with the service role. Local dev (no Supabase)
    // falls back to the request's own client, which is the in-memory store.
    let notificationDb = ctx.db;
    try {
      notificationDb = createServiceRoleSupabaseClient();
    } catch {
      // service role not configured: local development store
    }
    if (input.dedupeKey) {
      row.dedupe_key = input.dedupeKey;
      const existing = await notificationDb
        .from("notifications")
        .select("id")
        .eq("recipient_id", input.recipientId)
        .eq("dedupe_key", input.dedupeKey)
        .limit(1);
      if ((existing.data ?? []).length > 0) return false;
    }
    const { error: insertError } = await notificationDb.from("notifications").insert(row);
    if (insertError) {
      // Unique-violation on the dedupe index: a concurrent run already sent it.
      if (input.dedupeKey && (insertError as { code?: string }).code === "23505") return false;
      // A missed notification must not undo the business action that already
      // committed, but it must not vanish silently either.
      console.error(`[notifications] insert failed for ${input.eventType}: ${insertError.message}`);
    }

    if (!input.sendEmail || !input.recipientEmail) return true;

    const env = getServerEnv();
    const idempotencyKey =
      input.idempotencyKey ?? `${input.eventType}:${input.recipientId}:${input.entityId ?? Date.now()}`;
    const ctaUrl = input.actionPath ? `${env.NEXT_PUBLIC_APP_URL}${input.actionPath}` : undefined;

    const sendResult = await sendTransactionalEmail({
      to: input.recipientEmail,
      subject: `[EOS] ${input.title}`,
      idempotencyKey,
      react: React.createElement(EosTransactionalEmail, {
        previewText: input.title,
        heading: input.title,
        bodyLines: [input.message],
        ctaLabel: ctaUrl ? "Open in Esperance OS" : undefined,
        ctaUrl
      })
    });

    // Record delivery attempt in outbox for retry safety
    try {
      const adminDb = createServiceRoleSupabaseClient();
      await adminDb.from("notification_outbox").upsert(
        {
          idempotency_key: idempotencyKey,
          recipient_email: input.recipientEmail,
          recipient_user_id: input.recipientId,
          template_name: input.eventType,
          subject: `[EOS] ${input.title}`,
          payload: { message: input.message, actionPath: input.actionPath ?? null },
          status: sendResult.delivered ? "sent" : "failed",
          attempt_count: 1,
          last_error: sendResult.error ?? null,
          provider_message_id: sendResult.providerMessageId ?? null,
          sent_at: sendResult.delivered ? new Date().toISOString() : null,
          next_retry_at: sendResult.delivered ? null : new Date(Date.now() + 15 * 60_000).toISOString()
        },
        { onConflict: "idempotency_key" }
      );
    } catch {
      // If service role is not configured in local dev, keep in-app notification intact
    }
    return true;
  }

  static async listForActor(ctx: ServiceContext, unreadOnly = false) {
    assertActiveActor(ctx.actor);
    let query = ctx.db
      .from("notifications")
      .select("*")
      .eq("recipient_id", ctx.actor.userId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (unreadOnly) query = query.eq("is_read", false);
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load notifications");
  }

  /** Database-paged notifications for the Notifications page. */
  static async listForActorPage(
    ctx: ServiceContext,
    filters: { unreadOnly?: boolean; page?: number; pageSize?: number } = {}
  ) {
    assertActiveActor(ctx.actor);
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25));
    const from = (page - 1) * pageSize;
    let query = ctx.db
      .from("notifications")
      .select("*", { count: "exact" })
      .eq("recipient_id", ctx.actor.userId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (filters.unreadOnly) query = query.eq("is_read", false);
    const res = await query;
    const items = unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load notifications");
    const total = res.count ?? 0;
    return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }
  /** Count-only query for the header badge (no row payload transferred). */
  static async countUnread(ctx: ServiceContext): Promise<number> {
    assertActiveActor(ctx.actor);
    const res = await ctx.db
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("recipient_id", ctx.actor.userId)
      .eq("is_read", false);
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to count unread notifications.", 500, res.error.message);
    return res.count ?? 0;
  }

  static async markRead(ctx: ServiceContext, notificationId: string) {
    assertActiveActor(ctx.actor);
    assertValidUuid(notificationId, "notification");
    const res = await ctx.db
      .from("notifications")
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq("id", notificationId)
      .eq("recipient_id", ctx.actor.userId)
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Notification not found");
  }

  static async markUnread(ctx: ServiceContext, notificationId: string) {
    assertActiveActor(ctx.actor);
    assertValidUuid(notificationId, "notification");
    const res = await ctx.db
      .from("notifications")
      .update({ is_read: false, read_at: null })
      .eq("id", notificationId)
      .eq("recipient_id", ctx.actor.userId)
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Notification not found");
  }

  static async markAllRead(ctx: ServiceContext) {
    assertActiveActor(ctx.actor);
    const res = await ctx.db
      .from("notifications")
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq("recipient_id", ctx.actor.userId)
      .eq("is_read", false);
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to mark notifications read.", 500, res.error.message);
  }
}
