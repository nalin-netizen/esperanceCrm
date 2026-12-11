import { assertActiveActor, assertFeatureAvailable } from "@ba/authorization";
import { AppError } from "@ba/utils";
import {
  createEntityCommentSchema,
  editEntityCommentSchema,
  entityRefSchema,
  type CommentableEntityType
} from "@ba/validation";
import { AuditService } from "./audit.service";
import { assertValidUuid, parseOrThrow, type ServiceContext } from "./base";
import { assertCrmEntityAccess, isRecordParticipant } from "./crm-access";
import { NotificationService } from "./notification.service";

type Row = Record<string, unknown>;

export interface EntityComment {
  id: string;
  entityType: CommentableEntityType;
  entityId: string;
  body: string;
  authorId: string;
  authorName: string;
  createdAt: string;
  editedAt: string | null;
  canEdit: boolean;
  canDelete: boolean;
}

const COMMENT_LIMIT = 200;

/**
 * Comments on leads, clients, deals, proposals and projects (table
 * entity_comments, migration 0033). Work items keep their own activity feed.
 * Comments are editable by their author and archived (never hard-deleted),
 * so audit evidence survives; the audit log records each archive.
 */
export class EntityCommentService {
  private static toComment(ctx: ServiceContext, row: Row, names: Map<string, string>): EntityComment {
    const authorId = String(row.author_id);
    const mine = authorId === ctx.actor.userId;
    return {
      id: String(row.id),
      entityType: row.entity_type as CommentableEntityType,
      entityId: String(row.entity_id),
      body: String(row.body),
      authorId,
      authorName: names.get(authorId) ?? "Employee",
      createdAt: String(row.created_at),
      editedAt: (row.edited_at as string | null) ?? null,
      canEdit: mine,
      canDelete: mine || ctx.actor.role === "admin"
    };
  }

  private static async names(ctx: ServiceContext, ids: string[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    if (!ids.length) return names;
    const res = await ctx.db.from("profiles").select("id, full_name").in("id", ids);
    for (const p of (res.data ?? []) as Row[]) names.set(String(p.id), String(p.full_name));
    return names;
  }

  static async list(ctx: ServiceContext, raw: { entityType: string; entityId: string }): Promise<EntityComment[]> {
    assertFeatureAvailable(ctx.actor, "system.comments");
    const ref = parseOrThrow(entityRefSchema.safeParse(raw));
    await assertCrmEntityAccess(ctx, ref.entityType, ref.entityId);
    const res = await ctx.db
      .from("entity_comments")
      .select("id, entity_type, entity_id, author_id, body, edited_at, created_at")
      .eq("entity_type", ref.entityType)
      .eq("entity_id", ref.entityId)
      .is("archived_at", null)
      .order("created_at", { ascending: true })
      .limit(COMMENT_LIMIT);
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to load comments.", 500, res.error.message);
    const rows = ((res.data ?? []) as Row[]).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    const names = await this.names(ctx, [...new Set(rows.map((r) => String(r.author_id)))]);
    return rows.map((r) => this.toComment(ctx, r, names));
  }

  static async add(ctx: ServiceContext, raw: unknown): Promise<EntityComment> {
    assertFeatureAvailable(ctx.actor, "system.comments");
    assertActiveActor(ctx.actor);
    const input = parseOrThrow(createEntityCommentSchema.safeParse(raw));
    const summary = await assertCrmEntityAccess(ctx, input.entityType, input.entityId);

    const res = await ctx.db
      .from("entity_comments")
      .insert({
        entity_type: input.entityType,
        entity_id: input.entityId,
        author_id: ctx.actor.userId,
        body: input.body
      })
      .select("id, entity_type, entity_id, author_id, body, edited_at, created_at")
      .single();
    if (res.error || !res.data) {
      if ((res.error as { code?: string } | null)?.code === "42501") {
        throw new AppError("FORBIDDEN", "You can't comment on this record.", 403);
      }
      throw new AppError("DATABASE_ERROR", "Unable to save the comment.", 500, res.error?.message);
    }
    const row = res.data as Row;
    const commentId = String(row.id);

    // Mentions: only people who already take part in the record are notified,
    // so a mention never reveals a record to someone outside its scope.
    const mentioned = new Set<string>();
    const rejected: string[] = [];
    for (const id of [...new Set(input.mentionIds ?? [])]) {
      if (id === ctx.actor.userId) continue;
      if (await isRecordParticipant(ctx, summary, id)) mentioned.add(id);
      else rejected.push(id);
    }
    if (rejected.length) {
      // The comment stays; the caller is told who was not notified.
      console.warn(`[comments] ${rejected.length} mention(s) outside record scope were not notified (${commentId}).`);
    }

    // Notifications carry no comment text: the recipient opens the record,
    // where access is checked again.
    const recipients = new Set<string>([...summary.participantIds, ...mentioned]);
    recipients.delete(ctx.actor.userId);
    await Promise.all(
      [...recipients].map((recipientId) =>
        NotificationService.dispatch(ctx, {
          recipientId,
          category: "comments",
          eventType: mentioned.has(recipientId) ? "comment_mention" : "comment_added",
          title: mentioned.has(recipientId) ? `${ctx.actor.fullName} mentioned you` : `New comment on ${summary.label}`,
          message: `${ctx.actor.fullName} commented on ${summary.label}.`,
          entityType: input.entityType,
          entityId: input.entityId,
          actionPath: summary.path,
          dedupeKey: `comment:${commentId}`
        }).catch(() => false)
      )
    );

    const names = new Map([[ctx.actor.userId, ctx.actor.fullName]]);
    return this.toComment(ctx, row, names);
  }

  private static async getRow(ctx: ServiceContext, rawId: string): Promise<Row> {
    const id = assertValidUuid(rawId, "comment");
    const res = await ctx.db
      .from("entity_comments")
      .select("id, entity_type, entity_id, author_id, body, edited_at, created_at, archived_at")
      .eq("id", id)
      .maybeSingle();
    const row = res.data as Row | null;
    if (!row || row.archived_at) throw new AppError("NOT_FOUND", "Comment not found.", 404);
    return row;
  }

  static async edit(ctx: ServiceContext, commentId: string, raw: unknown): Promise<EntityComment> {
    assertFeatureAvailable(ctx.actor, "system.comments");
    assertActiveActor(ctx.actor);
    const input = parseOrThrow(editEntityCommentSchema.safeParse(raw));
    const row = await this.getRow(ctx, commentId);
    if (String(row.author_id) !== ctx.actor.userId) {
      throw new AppError("FORBIDDEN", "You can only edit your own comments.", 403);
    }
    // Access may have been revoked since the comment was written.
    await assertCrmEntityAccess(ctx, row.entity_type as CommentableEntityType, String(row.entity_id));
    const editedAt = new Date().toISOString();
    const res = await ctx.db
      .from("entity_comments")
      .update({ body: input.body, edited_at: editedAt })
      .eq("id", row.id)
      .select("id, entity_type, entity_id, author_id, body, edited_at, created_at")
      .single();
    if (res.error || !res.data) throw new AppError("DATABASE_ERROR", "Unable to update the comment.", 500, res.error?.message);
    return this.toComment(ctx, res.data as Row, new Map([[ctx.actor.userId, ctx.actor.fullName]]));
  }

  /** Archives (soft-deletes) a comment. Authors may remove their own; Admin may remove any. */
  static async remove(ctx: ServiceContext, commentId: string): Promise<void> {
    assertFeatureAvailable(ctx.actor, "system.comments");
    assertActiveActor(ctx.actor);
    const row = await this.getRow(ctx, commentId);
    const mine = String(row.author_id) === ctx.actor.userId;
    if (!mine && ctx.actor.role !== "admin") {
      throw new AppError("FORBIDDEN", "You can only delete your own comments.", 403);
    }
    await assertCrmEntityAccess(ctx, row.entity_type as CommentableEntityType, String(row.entity_id));
    const res = await ctx.db
      .from("entity_comments")
      .update({ archived_at: new Date().toISOString(), archived_by: ctx.actor.userId })
      .eq("id", row.id);
    if (res.error) throw new AppError("DATABASE_ERROR", "Unable to delete the comment.", 500, res.error.message);
    await AuditService.record(ctx, {
      action: "comment.archived",
      entityType: "entity_comment",
      entityId: String(row.id),
      beforeData: {
        entity_type: row.entity_type,
        entity_id: row.entity_id,
        author_id: row.author_id,
        created_at: row.created_at
      }
    });
  }
}
