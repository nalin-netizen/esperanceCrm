"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, Check, Clock, X } from "lucide-react";
import { toast } from "sonner";
import { createTransferSchema, type AppRole, type ProfileRecord, type TransferRecord } from "@esperance/ba/shared-core";
import { PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { SearchSelect, type SearchSelectOption } from "@/components/forms/search-select";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Button, Card, CardContent, ConfirmDialog, Drawer, EmptyState, FormField, Input, SelectNative, Textarea, tabButtonClass } from "@/components/ui/primitives";
import { initiateTransferAction } from "@/features/crm/actions";
import { Pagination } from "@/components/tables/pagination-bar";
import { useListQueryState } from "@/components/tables/use-list-query-state";
import { TRANSFER_TABS, type TransferTabKey } from "./transfer-tabs";

import { callAction } from "@/lib/action-result";
const TABS = TRANSFER_TABS;

export function TransfersView({
  transfers,
  employeeNames = {},
  total,
  page,
  pageSize,
  activeTab,
  recipients,
  actorId,
  actorRole,
  preselectedLead
}: {
  transfers: TransferRecord[];
  employeeNames?: Record<string, { name: string; code: string | null }>;
  total: number;
  page: number;
  pageSize: number;
  activeTab: TransferTabKey;
  recipients: Pick<ProfileRecord, "id" | "full_name" | "role" | "team_id">[];
  actorId: string;
  actorRole: AppRole;
  preselectedLead?: SearchSelectOption | null;
}) {
  const router = useRouter();
  const listState = useListQueryState();
  const [drawerOpen, setDrawerOpen] = React.useState(Boolean(preselectedLead));
  const [submitting, setSubmitting] = React.useState(false);
  const [confirmAcceptId, setConfirmAcceptId] = React.useState<string | null>(null);
  const [pendingReasonAction, setPendingReasonAction] = React.useState<{
    id: string;
    action: "reject" | "cancel";
  } | null>(null);

  const [selectedLead, setSelectedLead] = React.useState<SearchSelectOption | null>(preselectedLead ?? null);
  const [form, setForm] = React.useState({
    toHandlerId: recipients[0]?.id || "",
    reason: "",
    requirementSummary: "",
    pendingTasks: "",
    followUpAt: "",
    handoverNotes: ""
  });

  const selectedRecipient = recipients.find((r) => r.id === form.toHandlerId);

  // Tab filtering and paging happen in the database (`?tab=`, `?page=`, `?psize=`).

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    let followUpAt: string | null = null;
    if (form.followUpAt) {
      const dt = new Date(form.followUpAt);
      if (Number.isNaN(dt.getTime())) {
        toast.error("Please select a valid follow-up date and time.");
        return;
      }
      followUpAt = dt.toISOString();
    }
    const parsed = createTransferSchema.safeParse({
      ...form,
      leadId: selectedLead?.value ?? "",
      followUpAt
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Please verify transfer request details.");
      return;
    }
    setSubmitting(true);
    try {
      await callAction(initiateTransferAction(parsed.data));
      toast.success("Transfer request submitted. Ownership remains unchanged until accepted.");
      setDrawerOpen(false);
      setForm((prev) => ({
        ...prev,
        reason: "",
        requirementSummary: "",
        pendingTasks: "",
        followUpAt: "",
        handoverNotes: ""
      }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Transfer request failed");
    } finally {
      setSubmitting(false);
    }
  };

  const runAction = async (
    id: string,
    action: "approve" | "accept" | "reject" | "cancel",
    reason?: string
  ) => {
    if (submitting) return;
    if ((action === "reject" || action === "cancel") && !reason) {
      setPendingReasonAction({ id, action });
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/transfers/${id}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reason ? { action, reason } : { action })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || "Transfer action failed");
      toast.success(`Transfer ${action} completed.`);
      setConfirmAcceptId(null);
      setPendingReasonAction(null);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    } finally {
      setSubmitting(false);
    }
  };

  const canApprove = ["admin", "ops_manager", "manager"].includes(actorRole);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Client Transfers"
        description="Handover ownership safely. Ownership only changes once the recipient accepts."
        actions={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <ArrowLeftRight className="h-3.5 w-3.5" /> Initiate Transfer
          </Button>
        }
      />

      <div className="flex flex-wrap gap-1.5 border-b border-border pb-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => listState.update({ tab: t.key === "incoming" ? null : t.key })}
            aria-pressed={activeTab === t.key}
            className={tabButtonClass(activeTab === t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {transfers.length === 0 ? (
        <EmptyState
          title={`No transfers in "${TABS.find((x) => x.key === activeTab)?.label}"`}
          description="Pending approvals, incoming acceptances, and completed ownership handovers appear here."
        />
      ) : (
        <div className="space-y-3">
          {transfers.map((t) => {
            const hoursPending = Math.max(0, Math.round((Date.now() - new Date(t.requested_at).getTime()) / 3600_000));
            return (
              <Card key={t.id}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge value={t.status} domain="transfer" />
                        <span className="text-[13px] font-medium text-secondary-foreground">
                          From {employeeNames[t.from_handler_id]?.name ?? "Current owner"} → To{" "}
                          {employeeNames[t.to_handler_id]?.name ?? "New owner"}
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <Clock className="h-4 w-4" /> {hoursPending}h elapsed
                        </span>
                      </div>
                      <p className="text-sm font-medium text-foreground">{t.reason}</p>
                      {t.handover_notes ? <p className="text-secondary-foreground">{t.handover_notes}</p> : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {t.status === "pending_approval" && canApprove ? (
                        <Button size="sm" disabled={submitting} onClick={() => runAction(t.id, "approve")}>
                          <Check className="h-4 w-4" /> Approve Transfer
                        </Button>
                      ) : null}
                      {t.status === "pending_acceptance" && (t.to_handler_id === actorId || actorRole === "admin" || actorRole === "ops_manager") ? (
                        <Button size="sm" disabled={submitting} onClick={() => setConfirmAcceptId(t.id)}>
                          <Check className="h-4 w-4" /> Accept Transfer
                        </Button>
                      ) : null}
                      {(t.status === "pending_approval" || t.status === "pending_acceptance") && (t.to_handler_id === actorId || canApprove) ? (
                        <Button size="sm" variant="danger" disabled={submitting} onClick={() => runAction(t.id, "reject")}>
                          <X className="h-4 w-4" /> Reject Transfer
                        </Button>
                      ) : null}
                      {(t.status === "pending_approval" || t.status === "pending_acceptance") && t.initiated_by === actorId ? (
                        <Button size="sm" variant="outline" disabled={submitting} onClick={() => runAction(t.id, "cancel")}>
                          Cancel
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  {/* Transfer Progress Timeline */}
                  <div className="grid grid-cols-4 gap-2 border-t border-border pt-2.5 text-xs">
                    <div className="font-medium text-primary">1. Requested</div>
                    <div className={t.approved_at || !t.requires_approval ? "font-medium text-primary" : "text-muted-foreground"}>
                      2. {t.requires_approval ? "Approved" : "Direct"}
                    </div>
                    <div className={t.accepted_at ? "font-medium text-primary" : "text-muted-foreground"}>
                      3. Accepted
                    </div>
                    <div className={t.status === "accepted" ? "font-medium text-primary" : "text-muted-foreground"}>
                      4. Ownership Updated
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Pagination page={page} pageSize={pageSize} total={total} pending={listState.pending} />

      {/* Transfer Initiation Drawer */}
      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Initiate Client Transfer"
        description="Current handler ownership remains intact until approval and recipient acceptance."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <FormField label="Client / Lead" required>
            <SearchSelect
              kind="lead"
              value={selectedLead}
              onChange={setSelectedLead}
              placeholder="Search lead by code, company, or contact..."
              ariaLabel="Client or Lead"
            />
          </FormField>
          <FormField label="Recipient (Manager / BDM / Sales)" required>
            <SelectNative value={form.toHandlerId} onChange={(e) => setForm({ ...form, toHandlerId: e.target.value })} required>
              {recipients.map((r) => (
                <option key={r.id} value={r.id}>{r.full_name} ({r.role.toUpperCase()})</option>
              ))}
            </SelectNative>
          </FormField>
          <FormField label="Transfer Reason" required>
            <Input required placeholder="e.g. Qualified prospect ready for BDM demo" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
          </FormField>
          <FormField label="Pending Actions">
            <Input placeholder="Next scheduled call or deliverable" value={form.pendingTasks} onChange={(e) => setForm({ ...form, pendingTasks: e.target.value })} />
          </FormField>
          <FormField label="Follow-Up Date">
            <Input type="datetime-local" value={form.followUpAt} onChange={(e) => setForm({ ...form, followUpAt: e.target.value })} />
          </FormField>
          <FormField label="Handover Notes">
            <Textarea value={form.handoverNotes} onChange={(e) => setForm({ ...form, handoverNotes: e.target.value })} />
          </FormField>

          {selectedLead && selectedRecipient ? (
            <div className="rounded-[8px] border border-border bg-background p-3 text-xs">
              <p className="font-semibold text-foreground">Handover Summary</p>
              <p className="mt-1 text-secondary-foreground">
                Transferring <strong>{selectedLead.label}</strong> to <strong>{selectedRecipient.full_name}</strong> ({selectedRecipient.role.toUpperCase()}). Original generator attribution remains preserved.
              </p>
            </div>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button variant="outline" onClick={() => setDrawerOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={submitting}>{submitting ? "Submitting..." : "Confirm Transfer Request"}</Button>
          </div>
        </form>
      </Drawer>

      <ConfirmDialog
        open={Boolean(confirmAcceptId)}
        onClose={() => setConfirmAcceptId(null)}
        onConfirm={() => confirmAcceptId && runAction(confirmAcceptId, "accept")}
        title="Accept Client Ownership"
        description="Accepting this transfer updates the active current handler to you while preserving original generator attribution."
        confirmLabel="Accept Ownership"
        busy={submitting}
      />

      <ReasonDialog
        open={Boolean(pendingReasonAction)}
        title={pendingReasonAction?.action === "cancel" ? "Cancel Transfer Request" : "Reject Client Transfer"}
        description="This action is permanently recorded in the audit log and notifies the initiator."
        label={pendingReasonAction?.action === "cancel" ? "Cancellation Reason" : "Rejection Reason"}
        confirmLabel={pendingReasonAction?.action === "cancel" ? "Cancel Transfer" : "Reject Transfer"}
        confirmVariant="danger"
        busy={submitting}
        onClose={() => setPendingReasonAction(null)}
        onConfirm={(reason) => {
          if (pendingReasonAction) {
            return runAction(pendingReasonAction.id, pendingReasonAction.action, reason);
          }
        }}
      />
    </div>
  );
}
