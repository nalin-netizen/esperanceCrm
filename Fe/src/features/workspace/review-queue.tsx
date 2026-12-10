"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ClipboardCheck } from "lucide-react";
import type { WorkItem, WorkReviewQueueEntry } from "@esperance/ba";
import { Badge, EmptyState } from "@/components/ui/primitives";
import { CardDetailDrawer } from "./card-detail-drawer";
import { REVIEW_STATUS_META } from "./review-panel";
import { DUE_TONE, dueState, formatDue } from "./shared";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const EMPTY_COPY: Record<string, string> = {
  submitted: "Nothing is waiting for your review.",
  changes_requested: "No work is currently waiting on requested changes.",
  approved: "No approved work yet.",
  rejected: "No rejected work."
};

function formatStamp(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
}

/** Review queue table. Opening a row shows the shared card drawer with the review panel. */
export function ReviewQueue({
  entries,
  status,
  currentUserId,
  isAdmin,
  todayIst,
  initialCardId
}: {
  entries: WorkReviewQueueEntry[];
  status: string;
  currentUserId: string;
  isAdmin: boolean;
  todayIst: string;
  initialCardId: string | null;
}) {
  const router = useRouter();
  const [openId, setOpenId] = React.useState<string | null>(initialCardId && UUID_RE.test(initialCardId) ? initialCardId : null);
  const [changed, setChanged] = React.useState(false);
  const openItem = entries.find((e) => e.item.id === openId)?.item ?? null;

  const close = () => {
    setOpenId(null);
    if (changed) {
      setChanged(false);
      router.refresh();
    }
  };

  return (
    <>
      {entries.length === 0 ? (
        <EmptyState title="All clear" description={EMPTY_COPY[status] ?? "Nothing here."} icon={ClipboardCheck} />
      ) : (
        <div className="overflow-x-auto rounded-[10px] border border-border">
          <table className="w-full text-sm" data-testid="review-queue">
            <thead className="bg-[var(--muted)] text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2">Work</th>
                <th scope="col" className="px-3 py-2">Employee</th>
                <th scope="col" className="px-3 py-2">Type</th>
                <th scope="col" className="px-3 py-2">Version</th>
                <th scope="col" className="px-3 py-2">Submitted</th>
                <th scope="col" className="px-3 py-2">Due</th>
                <th scope="col" className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {entries.map(({ item, ownerName, submittedAt }) => {
                const meta = REVIEW_STATUS_META[item.reviewStatus];
                return (
                  <tr key={item.id} className="border-t border-border hover:bg-[var(--hover-bg)]">
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        className="text-left font-medium text-primary hover:underline"
                        onClick={() => setOpenId(item.id)}
                      >
                        {item.title}
                      </button>
                      {item.relatedRecordLabel ? <div className="text-xs text-muted-foreground">{item.relatedRecordLabel}</div> : null}
                    </td>
                    <td className="px-3 py-2">{ownerName}</td>
                    <td className="px-3 py-2 capitalize">{item.workType.replace(/_/g, " ")}</td>
                    <td className="px-3 py-2 tabular-nums">{item.submissionVersion}</td>
                    <td className="px-3 py-2">{formatStamp(submittedAt)}</td>
                    <td className="px-3 py-2">
                      {item.dueDate ? (
                        <Badge tone={DUE_TONE[dueState(item, todayIst)]}>{formatDue(item.dueDate, item.dueTime, todayIst)}</Badge>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <CardDetailDrawer
        cardId={openId}
        initialItem={openItem}
        currentUserId={currentUserId}
        todayIst={todayIst}
        isAdmin={isAdmin}
        onClose={close}
        onItemChange={(_next: WorkItem) => setChanged(true)}
        endPositionFor={() => Date.now()}
      />
    </>
  );
}
