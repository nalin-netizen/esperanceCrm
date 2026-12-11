import { EntityCommentService, ReminderService, type ServiceContext } from "@esperance/ba";
import type { CommentableEntityType } from "@esperance/ba/shared";
import { Card, CardContent } from "@/components/ui/primitives";
import { CommentPanel } from "./comment-panel";
import { RecordReminders } from "./reminders";

/**
 * Comments + reminders for a lead or client page (server component). Both
 * services re-check record access, so a viewer who cannot comment on the
 * record gets nothing rather than an error page.
 */
export async function RecordCollaboration({
  ctx,
  entityType,
  entityId
}: {
  ctx: ServiceContext;
  entityType: Extract<CommentableEntityType, "lead" | "client" | "deal">;
  entityId: string;
}) {
  const [comments, reminders] = await Promise.all([
    EntityCommentService.list(ctx, { entityType, entityId }).catch(() => null),
    ReminderService.list(ctx, { view: "mine", status: "open", entityType, entityId }).catch(() => null)
  ]);
  if (!comments && !reminders) return null;
  const allowOwnerPick = ["admin", "ops_manager", "manager"].includes(ctx.actor.role);

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      {comments ? (
        <Card className="lg:col-span-2">
          <CardContent className="pt-6">
            <CommentPanel entityType={entityType} entityId={entityId} initialComments={comments} />
          </CardContent>
        </Card>
      ) : null}
      {reminders ? (
        <Card className="h-fit">
          <CardContent className="pt-6">
            <RecordReminders entityType={entityType} entityId={entityId} initialReminders={reminders} allowOwnerPick={allowOwnerPick} />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
