"use client";

import * as React from "react";
import { MessageSquare, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { EntityComment } from "@esperance/ba";
import type { CommentableEntityType } from "@esperance/ba/shared";
import { Button, ConfirmDialog, EmptyState, Textarea } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { addCommentAction, deleteCommentAction, editCommentAction } from "./actions";

function formatWhen(iso: string) {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata"
  }).format(new Date(iso));
}

/**
 * Comment thread for a lead, client, deal, proposal or project. The server
 * re-checks record access on every read and write; this component only shows
 * Edit/Delete where the server said the user may use them.
 */
export function CommentPanel({
  entityType,
  entityId,
  initialComments,
  title = "Comments"
}: {
  entityType: CommentableEntityType;
  entityId: string;
  initialComments: EntityComment[];
  title?: string;
}) {
  const [comments, setComments] = React.useState(initialComments);
  const [draft, setDraft] = React.useState("");
  const [posting, setPosting] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editDraft, setEditDraft] = React.useState("");
  const [savingEdit, setSavingEdit] = React.useState(false);
  const [deleteId, setDeleteId] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const inputId = React.useId();

  React.useEffect(() => setComments(initialComments), [initialComments]);

  async function post(e: React.FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body) return;
    setPosting(true);
    try {
      const created = await callAction(addCommentAction({ entityType, entityId, body }));
      setComments((prev) => [...prev, created]);
      setDraft("");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setPosting(false);
    }
  }

  async function saveEdit(id: string) {
    const body = editDraft.trim();
    if (!body) return;
    setSavingEdit(true);
    try {
      const updated = await callAction(editCommentAction(id, body));
      setComments((prev) => prev.map((c) => (c.id === id ? updated : c)));
      setEditingId(null);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSavingEdit(false);
    }
  }

  async function confirmDelete() {
    if (!deleteId) return;
    setDeleting(true);
    try {
      await callAction(deleteCommentAction(deleteId));
      setComments((prev) => prev.filter((c) => c.id !== deleteId));
      setDeleteId(null);
      toast.success("Comment deleted.");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section aria-label={title} className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <MessageSquare className="h-4 w-4" aria-hidden="true" /> {title}
        <span className="text-xs font-normal text-muted-foreground">({comments.length})</span>
      </h3>

      {comments.length === 0 ? (
        <EmptyState compact title="No comments yet" description="Record call notes, client requests and next steps here." />
      ) : (
        <ol className="space-y-2">
          {comments.map((c) => (
            <li key={c.id} className="rounded-[8px] border border-border bg-card p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-[13px] font-semibold text-foreground">{c.authorName}</p>
                <p className="text-xs text-muted-foreground">
                  {formatWhen(c.createdAt)}
                  {c.editedAt ? " · edited" : ""}
                </p>
              </div>
              {editingId === c.id ? (
                <div className="mt-2 space-y-2">
                  <Textarea
                    aria-label="Edit comment"
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.target.value)}
                    rows={3}
                    maxLength={4000}
                  />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="outline" onClick={() => setEditingId(null)} disabled={savingEdit}>
                      Cancel
                    </Button>
                    <Button size="sm" onClick={() => saveEdit(c.id)} loading={savingEdit} disabled={!editDraft.trim()}>
                      Save
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="mt-1 whitespace-pre-wrap break-words text-sm text-secondary-foreground">{c.body}</p>
              )}
              {editingId !== c.id && (c.canEdit || c.canDelete) ? (
                <div className="mt-2 flex gap-1">
                  {c.canEdit ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditingId(c.id);
                        setEditDraft(c.body);
                      }}
                    >
                      <Pencil aria-hidden="true" /> Edit
                    </Button>
                  ) : null}
                  {c.canDelete ? (
                    <Button size="sm" variant="ghost" onClick={() => setDeleteId(c.id)}>
                      <Trash2 aria-hidden="true" /> Delete
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      )}

      <form onSubmit={post} className="space-y-2">
        <label htmlFor={inputId} className="sr-only">
          Add a comment
        </label>
        <Textarea
          id={inputId}
          placeholder="Add a comment…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={3}
          maxLength={4000}
        />
        <div className="flex justify-end">
          <Button type="submit" size="sm" loading={posting} disabled={!draft.trim()}>
            Post comment
          </Button>
        </div>
      </form>

      <ConfirmDialog
        open={Boolean(deleteId)}
        onClose={() => setDeleteId(null)}
        onConfirm={confirmDelete}
        title="Delete this comment?"
        description="It will be removed from the thread. The audit log keeps a record that it was deleted."
        confirmLabel="Delete"
        danger
        busy={deleting}
      />
    </section>
  );
}
