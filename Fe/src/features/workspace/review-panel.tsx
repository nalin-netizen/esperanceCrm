"use client";

import * as React from "react";
import { CheckCircle2, ClipboardCheck, RotateCcw, Send, XCircle } from "lucide-react";
import { toast } from "sonner";
import type { WorkItem, WorkItemSubmission, WorkReviewStatus } from "@esperance/ba";
import { Badge, Button, FormField, Input, SelectNative, Textarea, type BadgeTone } from "@/components/ui/primitives";
import { SearchSelect, type SearchSelectOption } from "@/components/forms/search-select";
import { callAction } from "@/lib/action-result";
import { decideWorkReviewAction, getWorkItemSubmissionsAction, submitWorkForReviewAction, updateWorkItemAction } from "./actions";

export const REVIEW_STATUS_META: Record<WorkReviewStatus, { label: string; tone: BadgeTone }> = {
  not_required: { label: "No review", tone: "neutral" },
  pending_submission: { label: "Not submitted", tone: "neutral" },
  submitted: { label: "Pending review", tone: "info" },
  changes_requested: { label: "Changes requested", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" }
};

const DECISION_META: Record<WorkItemSubmission["decision"], { label: string; tone: BadgeTone }> = {
  pending: { label: "Waiting for review", tone: "info" },
  approved: { label: "Approved", tone: "success" },
  changes_requested: { label: "Changes requested", tone: "warning" },
  rejected: { label: "Rejected", tone: "danger" }
};

function formatStamp(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
}

/**
 * Review step for a work item: settings (assigner), submit (assignee),
 * approve / request changes / reject (reviewer or Admin) and the version history.
 * All writes go through the review Postgres functions; this panel only reflects them.
 */
export function ReviewPanel({
  item,
  currentUserId,
  isAdmin = false,
  todayIst,
  onItemChange
}: {
  item: WorkItem;
  currentUserId: string;
  isAdmin?: boolean;
  todayIst: string;
  onItemChange: (item: WorkItem) => void;
}) {
  const [submissions, setSubmissions] = React.useState<WorkItemSubmission[] | null>(null);
  const [busy, setBusy] = React.useState(false);

  const archived = Boolean(item.archivedAt);
  const isOwner = item.ownerId === currentUserId;
  const isReviewer = item.reviewerId === currentUserId;
  const isAssigner = item.createdBy === currentUserId && item.createdBy !== item.ownerId;
  const selfManaged = item.createdBy === item.ownerId && isOwner;
  // The server only lets the owner or assigner edit a card, so Admin gets the settings on those cards only.
  const canEditCard = isOwner || item.createdBy === currentUserId;
  const canManageSettings =
    !archived && (isAssigner || selfManaged || (isAdmin && canEditCard)) && item.reviewStatus !== "submitted";
  const canSubmit =
    !archived && isOwner && item.reviewRequired && (item.reviewStatus === "pending_submission" || item.reviewStatus === "changes_requested");
  const canDecide = !archived && item.reviewStatus === "submitted" && !isOwner && (isReviewer || isAdmin);
  const openChecklist = item.checklist.filter((c) => !c.done).length;

  React.useEffect(() => {
    if (!item.reviewRequired && item.submissionVersion === 0) {
      setSubmissions([]);
      return;
    }
    let cancelled = false;
    callAction(getWorkItemSubmissionsAction(item.id))
      .then((rows) => {
        if (!cancelled) setSubmissions(rows);
      })
      .catch(() => {
        if (!cancelled) setSubmissions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [item.id, item.reviewRequired, item.submissionVersion, item.reviewStatus]);

  const run = async (fn: () => Promise<WorkItem>, success: string) => {
    if (busy) return false;
    setBusy(true);
    try {
      const saved = await fn();
      onItemChange(saved);
      toast.success(success);
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!item.reviewRequired && !canManageSettings && item.submissionVersion === 0) return null;
  const meta = REVIEW_STATUS_META[item.reviewStatus];

  return (
    <section aria-labelledby="review-heading" className="space-y-4 rounded-[10px] border border-border p-4" data-testid="review-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="review-heading" className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <ClipboardCheck className="h-4 w-4" aria-hidden="true" /> Review
        </h3>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge tone={meta.tone} data-testid="review-status">
            {meta.label}
          </Badge>
          {item.reviewerName ? <span className="text-muted-foreground">Reviewer: {item.reviewerName}</span> : null}
          {item.submissionVersion > 0 ? <span className="text-muted-foreground">Version {item.submissionVersion}</span> : null}
        </div>
      </div>

      {item.acceptanceCriteria ? (
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Acceptance criteria</p>
          <p className="whitespace-pre-wrap text-sm text-foreground">{item.acceptanceCriteria}</p>
        </div>
      ) : null}

      {canManageSettings ? <ReviewSettings item={item} busy={busy} run={run} /> : null}

      {canSubmit ? (
        <SubmitForm item={item} busy={busy} openChecklist={openChecklist} run={run} />
      ) : isOwner && item.reviewStatus === "submitted" ? (
        <p className="text-sm text-muted-foreground">Submitted. {item.reviewerName ?? "Your reviewer"} has been notified.</p>
      ) : null}

      {canDecide ? <DecisionForm item={item} busy={busy} todayIst={todayIst} run={run} /> : null}

      {submissions && submissions.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Submission history</p>
          <ol className="space-y-2" data-testid="submission-history">
            {submissions.map((s) => (
              <li key={s.id} className="rounded-[8px] border border-border px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-foreground">
                    Version {s.version} · {s.submittedByName}
                  </span>
                  <Badge tone={DECISION_META[s.decision].tone}>{DECISION_META[s.decision].label}</Badge>
                </div>
                <p className="text-xs text-muted-foreground">Submitted {formatStamp(s.submittedAt)}</p>
                {s.note ? <p className="mt-1 whitespace-pre-wrap">{s.note}</p> : null}
                {s.decidedAt ? (
                  <div className="mt-2 border-t border-border pt-2">
                    <p className="text-xs text-muted-foreground">
                      {s.decidedByName} · {formatStamp(s.decidedAt)}
                      {s.rating ? ` · Rating ${s.rating}/5` : ""}
                      {s.revisionDueDate ? ` · Revise by ${s.revisionDueDate}` : ""}
                    </p>
                    {s.feedback ? <p className="mt-1 whitespace-pre-wrap">{s.feedback}</p> : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </section>
  );
}

type Runner = (fn: () => Promise<WorkItem>, success: string) => Promise<boolean>;

function ReviewSettings({ item, busy, run }: { item: WorkItem; busy: boolean; run: Runner }) {
  const [required, setRequired] = React.useState(item.reviewRequired);
  const [reviewer, setReviewer] = React.useState<SearchSelectOption | null>(
    item.reviewerId ? { value: item.reviewerId, label: item.reviewerName ?? "Reviewer" } : null
  );
  const [criteria, setCriteria] = React.useState(item.acceptanceCriteria ?? "");
  const lockedOn = item.submissionVersion > 0;

  React.useEffect(() => {
    setRequired(item.reviewRequired);
    setReviewer(item.reviewerId ? { value: item.reviewerId, label: item.reviewerName ?? "Reviewer" } : null);
    setCriteria(item.acceptanceCriteria ?? "");
  }, [item.reviewRequired, item.reviewerId, item.reviewerName, item.acceptanceCriteria]);

  const dirty =
    required !== item.reviewRequired ||
    (reviewer?.value ?? null) !== item.reviewerId ||
    criteria.trim() !== (item.acceptanceCriteria ?? "");

  const save = () => {
    if (required && !reviewer) {
      toast.error("Choose who will review this work.");
      return;
    }
    void run(
      () =>
        callAction(
          updateWorkItemAction(item.id, {
            expectedVersion: item.version,
            reviewRequired: required,
            reviewerId: required ? reviewer?.value ?? null : null,
            acceptanceCriteria: criteria.trim() ? criteria.trim() : null
          })
        ),
      "Review settings saved"
    );
  };

  return (
    <div className="space-y-3 rounded-[8px] bg-[var(--muted)] p-3">
      <label className="flex w-fit items-center gap-2 text-sm font-medium text-foreground">
        <input
          type="checkbox"
          className="h-4 w-4 accent-[var(--primary)]"
          checked={required}
          disabled={busy || lockedOn}
          onChange={(e) => setRequired(e.target.checked)}
          data-testid="review-required"
        />
        Needs review before it can be completed
      </label>
      {required ? (
        <FormField label="Reviewer" htmlFor="review-reviewer" hint="Must be an active employee other than the person doing the work.">
          <SearchSelect id="review-reviewer" kind="employee" value={reviewer} onChange={setReviewer} placeholder="Choose reviewer" ariaLabel="Reviewer" />
        </FormField>
      ) : null}
      <FormField label="Acceptance criteria" htmlFor="review-criteria">
        <Textarea
          id="review-criteria"
          rows={3}
          maxLength={4000}
          value={criteria}
          disabled={busy}
          onChange={(e) => setCriteria(e.target.value)}
          placeholder="What must be true for this work to be accepted?"
        />
      </FormField>
      <div className="flex justify-end">
        <Button size="sm" variant="outline" disabled={!dirty} loading={busy} onClick={save}>
          Save review settings
        </Button>
      </div>
    </div>
  );
}

function SubmitForm({ item, busy, openChecklist, run }: { item: WorkItem; busy: boolean; openChecklist: number; run: Runner }) {
  const [note, setNote] = React.useState("");
  const resubmit = item.reviewStatus === "changes_requested";
  return (
    <div className="space-y-3">
      <FormField
        label={resubmit ? "What did you change?" : "Note for the reviewer"}
        htmlFor="review-submit-note"
        hint={openChecklist > 0 ? `Complete the ${openChecklist} open checklist item(s) first.` : "Attach files in the Attachments section before submitting."}
      >
        <Textarea id="review-submit-note" rows={3} maxLength={4000} value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} />
      </FormField>
      <div className="flex justify-end">
        <Button
          size="sm"
          loading={busy}
          disabled={openChecklist > 0}
          onClick={async () => {
            const ok = await run(
              () =>
                callAction(
                  submitWorkForReviewAction(item.id, {
                    expectedSubmissionVersion: item.submissionVersion,
                    note: note.trim() || null,
                    attachmentIds: item.attachmentIds
                  })
                ),
              resubmit ? "Resubmitted for review" : "Submitted for review"
            );
            if (ok) setNote("");
          }}
          data-testid="submit-for-review"
        >
          <Send className="h-4 w-4" aria-hidden="true" /> {resubmit ? "Resubmit for review" : "Submit for review"}
        </Button>
      </div>
    </div>
  );
}

function DecisionForm({ item, busy, todayIst, run }: { item: WorkItem; busy: boolean; todayIst: string; run: Runner }) {
  const [feedback, setFeedback] = React.useState("");
  const [rating, setRating] = React.useState("");
  const [revisionDue, setRevisionDue] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  const decide = async (decision: "approved" | "changes_requested" | "rejected") => {
    if (decision !== "approved" && feedback.trim().length < 10) {
      setError("Explain what needs to change (at least 10 characters).");
      return;
    }
    setError(null);
    const label = decision === "approved" ? "Work approved" : decision === "changes_requested" ? "Changes requested" : "Work rejected";
    const ok = await run(
      () =>
        callAction(
          decideWorkReviewAction(item.id, {
            version: item.submissionVersion,
            decision,
            feedback: feedback.trim() || null,
            rating: rating ? Number(rating) : null,
            revisionDueDate: decision === "changes_requested" && revisionDue ? revisionDue : null
          })
        ),
      label
    );
    if (ok) {
      setFeedback("");
      setRating("");
      setRevisionDue("");
    }
  };

  return (
    <div className="space-y-3 rounded-[8px] border border-[var(--info-border,var(--border))] p-3" data-testid="review-decision">
      <p className="text-sm font-medium text-foreground">Review version {item.submissionVersion}</p>
      <FormField label="Feedback" htmlFor="review-feedback" error={error ?? undefined} hint="Required when requesting changes or rejecting.">
        <Textarea id="review-feedback" rows={3} maxLength={4000} value={feedback} disabled={busy} onChange={(e) => setFeedback(e.target.value)} />
      </FormField>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Rating (optional)" htmlFor="review-rating">
          <SelectNative id="review-rating" value={rating} disabled={busy} onChange={(e) => setRating(e.target.value)}>
            <option value="">No rating</option>
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={String(n)}>
                {n} / 5
              </option>
            ))}
          </SelectNative>
        </FormField>
        <FormField label="Revision due (if requesting changes)" htmlFor="review-revision-due">
          <Input id="review-revision-due" type="date" min={todayIst} value={revisionDue} disabled={busy} onChange={(e) => setRevisionDue(e.target.value)} />
        </FormField>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="outline" loading={busy} onClick={() => void decide("rejected")}>
          <XCircle className="h-4 w-4" aria-hidden="true" /> Reject
        </Button>
        <Button size="sm" variant="outline" loading={busy} onClick={() => void decide("changes_requested")}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> Request changes
        </Button>
        <Button size="sm" loading={busy} onClick={() => void decide("approved")} data-testid="approve-work">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Approve
        </Button>
      </div>
    </div>
  );
}
