"use client";

import * as React from "react";
import Link from "next/link";
import { type ColumnDef } from "@tanstack/react-table";
import { Archive, Check, Download, FileText, Pencil, Plus, RotateCcw, Send, X } from "lucide-react";
import { toast } from "sonner";
import { createProposalSchema, formatDate, formatInrFromPaise, routes, updateDraftProposalSchema, type ProposalStatus } from "@esperance/ba/shared-core";
import { PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { SearchSelect, type SearchSelectOption } from "@/components/forms/search-select";
import { DataTable } from "@/components/tables/data-table";
import { useListQueryState } from "@/components/tables/use-list-query-state";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Drawer, FormField, Input, SelectNative, Textarea } from "@/components/ui/primitives";
import { archiveProposalAction, createProposalAction, updateDraftProposalAction, updateProposalStatusAction } from "./actions";
import {
  getProposalDownloadUrlAction,
  restoreProposalAction,
  reviewProposalApprovalAction,
  submitProposalApprovalAction
} from "@/features/services/actions";

import { callAction } from "@/lib/action-result";
type ProposalRow = Record<string, unknown>;

const STATUS_OPTIONS: Array<{ key: ProposalStatus; label: string }> = [
  { key: "draft", label: "Draft" },
  { key: "sent", label: "Sent" },
  { key: "accepted", label: "Accepted" },
  { key: "rejected", label: "Rejected" }
];

export function ProposalsView({
  proposals,
  total,
  page,
  pageSize,
  statusFilter,
  archivedOnly = false,
  search,
  canManage = false,
  canApprove = false,
  canRestore = false
}: {
  /** One server-filtered page of proposal versions (newest first). */
  proposals: ProposalRow[];
  total: number;
  page: number;
  pageSize: number;
  statusFilter: string;
  archivedOnly?: boolean;
  search: string;
  canManage?: boolean;
  canApprove?: boolean;
  canRestore?: boolean;
}) {
  const listState = useListQueryState();
  const [selectedId, setSelectedId] = React.useState<string>(String(proposals[0]?.id || ""));
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [editDraftOpen, setEditDraftOpen] = React.useState(false);
  const [archiveTarget, setArchiveTarget] = React.useState<ProposalRow | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [dealOption, setDealOption] = React.useState<SearchSelectOption | null>(null);
  const [proposalFile, setProposalFile] = React.useState<File | null>(null);
  const [draftForm, setDraftForm] = React.useState({
    title: "",
    proposedValueInr: "",
    notes: ""
  });
  const [form, setForm] = React.useState({
    title: "",
    fileName: "",
    proposedValueInr: "",
    status: "sent" as ProposalStatus,
    notes: ""
  });

  const selected = proposals.find((p) => String(p.id) === selectedId) ?? proposals[0];

  const openEditDraft = (p: ProposalRow) => {
    setDraftForm({
      title: String(p.title || ""),
      proposedValueInr: p.proposed_value_paise != null ? String(Math.round(Number(p.proposed_value_paise) / 100)) : "",
      notes: p.notes ? String(p.notes) : ""
    });
    setEditDraftOpen(true);
  };

  const handleSaveDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || saving) return;
    const rupeesNum = draftForm.proposedValueInr.trim() ? Number(draftForm.proposedValueInr) : null;
    if (rupeesNum !== null && (!Number.isFinite(rupeesNum) || rupeesNum < 0)) {
      toast.error("Enter a valid non-negative proposal amount in INR.");
      return;
    }
    const parsed = updateDraftProposalSchema.safeParse({
      title: draftForm.title,
      proposedValuePaise: rupeesNum !== null ? Math.round(rupeesNum * 100) : null,
      notes: draftForm.notes || null
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Please verify draft fields.");
      return;
    }
    setSaving(true);
    try {
      await callAction(updateDraftProposalAction(String(selected.id), parsed.data));
      toast.success("Draft proposal updated.");
      setEditDraftOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update draft proposal");
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveProposal = async (reason: string) => {
    if (!archiveTarget || saving) return;
    setSaving(true);
    try {
      await callAction(archiveProposalAction(String(archiveTarget.id), reason));
      toast.success("Proposal archived.");
      setArchiveTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to archive proposal");
    } finally {
      setSaving(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const dealClientId = dealOption?.meta?.clientId;
    if (!dealOption || !dealClientId) {
      toast.error("Please select a linked commercial deal.");
      return;
    }

    const rupeesNum = form.proposedValueInr.trim() ? Number(form.proposedValueInr) : null;
    if (rupeesNum !== null && (!Number.isFinite(rupeesNum) || rupeesNum < 0)) {
      toast.error("Enter a valid non-negative proposal amount in INR.");
      return;
    }

    if (!proposalFile) {
      toast.error("Please select a proposal PDF or document to store in private Cloudflare R2 storage.");
      return;
    }

    setSaving(true);
    try {
      const mimeType = proposalFile.type || "application/pdf";
      const presignRes = await fetch("/api/files/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "private",
          entityType: "proposal",
          entityId: dealOption.value,
          filename: proposalFile.name,
          mimeType,
          sizeBytes: proposalFile.size
        })
      });
      const presigned = await presignRes.json();
      if (!presignRes.ok) {
        toast.error(presigned?.error?.message || "Unable to prepare proposal file upload.");
        return;
      }
      if (presigned.uploadUrl) {
        const upRes = await fetch(presigned.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": mimeType },
          body: proposalFile
        });
        if (!upRes.ok) {
          toast.error("Failed to upload proposal file to private storage.");
          return;
        }
      }

      const parsed = createProposalSchema.safeParse({
        dealId: dealOption.value,
        clientId: dealClientId,
        title: form.title,
        r2FileKey: String(presigned.objectKey),
        fileName: form.fileName.trim() || proposalFile.name,
        fileSizeBytes: proposalFile.size,
        proposedValuePaise: rupeesNum !== null ? Math.round(rupeesNum * 100) : null,
        status: form.status,
        notes: form.notes || null
      });

      if (!parsed.success) {
        toast.error(parsed.error.issues[0]?.message || "Please verify proposal details.");
        return;
      }

      const created = await callAction(createProposalAction(parsed.data));
      toast.success("New proposal version uploaded and created.");
      setSelectedId(String((created as { id?: string }).id || ""));
      setDrawerOpen(false);
      setProposalFile(null);
      setForm((f) => ({ ...f, title: "", fileName: "", proposedValueInr: "", notes: "" }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create proposal version");
    } finally {
      setSaving(false);
    }
  };

  const transitionStatus = async (proposalId: string, nextStatus: ProposalStatus) => {
    if (saving) return;
    setSaving(true);
    try {
      await callAction(updateProposalStatusAction(proposalId, nextStatus));
      toast.success(`Proposal marked ${nextStatus}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update proposal status");
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnDef<ProposalRow>[] = [
    {
      accessorKey: "title",
      header: "Proposal",
      cell: ({ row }) => {
        const deal = row.original.deal as { id?: string; deal_code?: string } | null;
        return (
          <div>
            <p className="font-medium">{String(row.original.title)}</p>
            {deal?.deal_code ? (
              <Link href={routes.deal({ id: String(deal.id ?? row.original.deal_id), code: deal.deal_code })} className="font-mono text-xs text-primary hover:underline">
                {deal.deal_code}
              </Link>
            ) : null}
          </div>
        );
      }
    },
    { accessorKey: "version", header: "Version", cell: ({ row }) => `v${String(row.original.version)}` },
    { accessorKey: "status", header: "Status", cell: ({ row }) => <StatusBadge value={String(row.original.status)} domain="proposal" /> },
    {
      accessorKey: "proposed_value_paise",
      header: "Value",
      cell: ({ row }) => (
        <span className="tabular-nums">
          {row.original.proposed_value_paise ? formatInrFromPaise(Number(row.original.proposed_value_paise)) : "—"}
        </span>
      )
    }
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Proposals"
        description="Document-focused proposal versioning linked to deals. Previous versions are never overwritten."
        actions={
          canManage ? (
            <Button size="sm" onClick={() => setDrawerOpen(true)}>
              <Plus className="h-4 w-4" /> Create Proposal
            </Button>
          ) : null
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <DataTable
            columns={columns}
            data={proposals}
            server={{
              total,
              page,
              pageSize,
              search,
              pending: listState.pending,
              onSearchChange: (q) => listState.update({ q }),
              onPageChange: (p) => listState.update({ page: p })
            }}
            onRowClick={(p) => setSelectedId(String(p.id))}
            isRowActive={(p) => String(p.id) === String(selected?.id)}
            searchPlaceholder="Search proposal title or file name..."
            emptyTitle={statusFilter === "all" && !search ? "No proposals uploaded yet" : "No proposals match your filters"}
            emptyDescription={
              statusFilter === "all" && !search
                ? "Create or upload a versioned proposal linked to an active deal to track sent and accepted revisions."
                : "Clear the status filter or search to see more versions."
            }
            toolbarExtra={
              <div className="flex flex-wrap items-center gap-2">
                <SelectNative
                  aria-label="Filter by status"
                  value={statusFilter}
                  onChange={(e) => listState.update({ status: e.target.value })}
                  className="w-36"
                >
                  <option value="all">All statuses</option>
                  {STATUS_OPTIONS.map((s) => (
                    <option key={s.key} value={s.key}>{s.label}</option>
                  ))}
                </SelectNative>
                <Button
                  size="sm"
                  variant={archivedOnly ? "secondary" : "outline"}
                  onClick={() => listState.update({ archived: archivedOnly ? null : "1" })}
                >
                  <Archive className="h-4 w-4" /> {archivedOnly ? "Viewing Archived" : "Archived"}
                </Button>
              </div>
            }
          />
        </div>
          {selected ? (
            <Card>
              <CardHeader><CardTitle>Version Details</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex items-center gap-2 font-semibold text-foreground">
                  <FileText className="h-4 w-4 text-primary" />
                  {String(selected.title)} (v{String(selected.version)})
                </div>
                <div className="flex justify-between"><span className="text-muted-foreground">File</span><span>{String(selected.file_name)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Status</span><StatusBadge value={String(selected.status)} domain="proposal" /></div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Internal Approval</span>
                  <Badge tone={selected.approval_status === "approved" ? "success" : selected.approval_status === "pending_approval" ? "info" : "neutral"}>
                    {String(selected.approval_status ?? "not_submitted").replace(/_/g, " ")}
                  </Badge>
                </div>
                <div className="flex justify-between"><span className="text-muted-foreground">Sent Date</span><span>{selected.sent_at ? formatDate(String(selected.sent_at)) : "Draft"}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Last Updated</span><span>{formatDate(String(selected.updated_at))}</span></div>
                {selected.approval_notes ? <p className="rounded border border-border bg-muted/40 p-2 text-xs">Approval notes: {String(selected.approval_notes)}</p> : null}
                {selected.notes ? <p className="border-t border-border pt-2 text-secondary-foreground">{String(selected.notes)}</p> : null}

                {selected.file_id ? (
                  <div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          const dl = await callAction(getProposalDownloadUrlAction(String(selected.id)));
                          if (dl.downloadUrl) window.open(dl.downloadUrl, "_blank", "noopener,noreferrer");
                          else toast.error("No download URL available.");
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : "Unable to download PDF.");
                        }
                      }}
                    >
                      <Download className="h-4 w-4" /> Download Proposal PDF
                    </Button>
                  </div>
                ) : null}

                {canManage && !selected.archived_at ? (
                  <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                    {selected.status === "draft" ? (
                      <>
                        <Button size="sm" variant="outline" disabled={saving} onClick={() => openEditDraft(selected)}>
                          <Pencil className="h-4 w-4" /> Edit Draft
                        </Button>
                        <Button size="sm" variant="outline" disabled={saving} onClick={() => transitionStatus(String(selected.id), "sent")}>
                          <Send className="h-4 w-4" /> Mark Sent
                        </Button>
                      </>
                    ) : null}
                    {(!selected.approval_status || selected.approval_status === "not_submitted" || selected.approval_status === "changes_requested") ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={saving}
                        onClick={async () => {
                          setSaving(true);
                          try {
                            await callAction(submitProposalApprovalAction(String(selected.id)));
                            toast.success("Submitted proposal for approval.");
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : "Unable to submit for approval.");
                          } finally {
                            setSaving(false);
                          }
                        }}
                      >
                        Submit for Approval
                      </Button>
                    ) : null}
                    {canApprove && selected.approval_status === "pending_approval" ? (
                      <>
                        <Button
                          size="sm"
                          disabled={saving}
                          onClick={async () => {
                            setSaving(true);
                            try {
                              await callAction(reviewProposalApprovalAction(String(selected.id), "approved"));
                              toast.success("Proposal approved.");
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : "Unable to approve proposal.");
                            } finally {
                              setSaving(false);
                            }
                          }}
                        >
                          <Check className="h-4 w-4" /> Approve Internal
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={saving}
                          onClick={async () => {
                            setSaving(true);
                            try {
                              await callAction(reviewProposalApprovalAction(String(selected.id), "changes_requested", "Revisions requested prior to client issue."));
                              toast.success("Marked changes requested.");
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : "Unable to request changes.");
                            } finally {
                              setSaving(false);
                            }
                          }}
                        >
                          Request Changes
                        </Button>
                      </>
                    ) : null}
                    {selected.status === "sent" ? (
                      <>
                        <Button size="sm" disabled={saving} onClick={() => transitionStatus(String(selected.id), "accepted")}>
                          <Check className="h-4 w-4" /> Accept
                        </Button>
                        <Button size="sm" variant="danger" disabled={saving} onClick={() => transitionStatus(String(selected.id), "rejected")}>
                          <X className="h-4 w-4" /> Reject
                        </Button>
                      </>
                    ) : null}
                    {selected.status !== "accepted" ? (
                      <Button size="sm" variant="ghost" disabled={saving} onClick={() => setArchiveTarget(selected)}>
                        <Archive className="h-4 w-4" /> Archive
                      </Button>
                    ) : null}
                  </div>
                ) : selected.archived_at && canRestore ? (
                  <div className="border-t border-border pt-3">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={saving}
                      onClick={async () => {
                        setSaving(true);
                        try {
                          await callAction(restoreProposalAction(String(selected.id)));
                          toast.success("Proposal restored.");
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : "Unable to restore proposal.");
                        } finally {
                          setSaving(false);
                        }
                      }}
                    >
                      <RotateCcw className="h-4 w-4" /> Restore Proposal
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ) : null}
      </div>

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Create Proposal Version"
        description="Appends an immutable version (v1, v2, ...) under the selected commercial deal."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <FormField label="Commercial Deal" required>
            <SearchSelect
              kind="deal"
              ariaLabel="Commercial deal"
              value={dealOption}
              onChange={setDealOption}
              placeholder="Search deal title or ESP-D code..."
            />
          </FormField>
          <FormField label="Proposal Title" required>
            <Input required placeholder="Enterprise Rollout Commercial Proposal" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Proposed Value (INR)">
              <Input type="number" min={0} placeholder="450000" value={form.proposedValueInr} onChange={(e) => setForm({ ...form, proposedValueInr: e.target.value })} />
            </FormField>
            <FormField label="Initial Status" required>
              <SelectNative value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as ProposalStatus })}>
                <option value="draft">Draft</option>
                <option value="sent">Sent to Client</option>
              </SelectNative>
            </FormField>
          </div>
          <FormField label="Proposal Document File (PDF / Image)" required>
            <Input
              required
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                setProposalFile(f);
                if (f && !form.fileName) setForm((prev) => ({ ...prev, fileName: f.name }));
              }}
            />
          </FormField>
          <FormField label="Display Filename">
            <Input placeholder="proposal.pdf" value={form.fileName} onChange={(e) => setForm({ ...form, fileName: e.target.value })} />
          </FormField>
          <FormField label="Version Notes">
            <Textarea placeholder="Pricing summary and scope deliverables..." value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button variant="outline" onClick={() => setDrawerOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Save Proposal Version"}</Button>
          </div>
        </form>
      </Drawer>

      <Drawer
        open={editDraftOpen}
        onClose={() => setEditDraftOpen(false)}
        title={`Edit Draft Proposal (v${String(selected?.version ?? "")})`}
        description="Only unpublished drafts can be edited; sent or accepted versions remain immutable."
      >
        <form onSubmit={handleSaveDraft} className="space-y-4">
          <FormField label="Proposal Title" required>
            <Input required value={draftForm.title} onChange={(e) => setDraftForm({ ...draftForm, title: e.target.value })} />
          </FormField>
          <FormField label="Proposed Value (INR)">
            <Input type="number" min={0} value={draftForm.proposedValueInr} onChange={(e) => setDraftForm({ ...draftForm, proposedValueInr: e.target.value })} />
          </FormField>
          <FormField label="Version Notes">
            <Textarea value={draftForm.notes} onChange={(e) => setDraftForm({ ...draftForm, notes: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setEditDraftOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Save Draft"}</Button>
          </div>
        </form>
      </Drawer>

      <ReasonDialog
        open={Boolean(archiveTarget)}
        title={`Archive Proposal v${String(archiveTarget?.version ?? "")}`}
        description="Soft-archives this draft/sent/rejected proposal version from active views."
        confirmLabel="Archive Proposal"
        confirmVariant="danger"
        busy={saving}
        onClose={() => setArchiveTarget(null)}
        onConfirm={handleArchiveProposal}
      />
    </div>
  );
}
