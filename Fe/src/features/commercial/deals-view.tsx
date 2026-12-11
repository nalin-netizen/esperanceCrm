"use client";

import * as React from "react";
import Link from "next/link";
import { type ColumnDef } from "@tanstack/react-table";
import { Archive, Briefcase, Columns3, Plus, Table2 } from "lucide-react";
import { toast } from "sonner";
import {
  createDealSchema,
  formatDate,
  formatInrFromPaise,
  resolveSemanticStatus,
  routes,
  updateDealSchema,
  type DealStage,
  type EntityPriority
} from "@esperance/ba/shared-core";
import { PageHeader, PriorityBadge, StageIndicator, StatusDot } from "@/components/shared/kpi-card";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { SearchSelect, type SearchSelectOption } from "@/components/forms/search-select";
import { DataTable } from "@/components/tables/data-table";
import { TableRowActions, type RowActionItem } from "@/components/tables/table-row-actions";
import { useListQueryState } from "@/components/tables/use-list-query-state";
import { Button, Card, CardContent, ConfirmDialog, Drawer, EmptyState, FormField, Input, SelectNative, Textarea } from "@/components/ui/primitives";
import { archiveDealAction, createDealAction, restoreDealAction, updateDealAction, updateDealStageAction } from "./actions";

import { callAction } from "@/lib/action-result";
const STAGES: Array<{ key: DealStage; label: string }> = [
  { key: "meeting_completed", label: "Meeting Completed" },
  { key: "proposal_sent", label: "Proposal Sent" },
  { key: "negotiation", label: "Negotiation" },
  { key: "won", label: "Won" },
  { key: "lost", label: "Lost" }
];

type DealRow = Record<string, unknown>;

export interface DealBoardColumn {
  stage: DealStage;
  /** Newest deals in this stage (bounded). */
  items: DealRow[];
  /** Exact number of deals in this stage, from the database. */
  total: number;
  /** Exact INR total (paise) for this stage, from the database. */
  totalValuePaise: number;
}

export interface DealTablePage {
  items: DealRow[];
  total: number;
  page: number;
  pageSize: number;
}

export function DealsView({
  view,
  board,
  tablePage,
  stageFilter,
  archivedOnly = false,
  search,
  canWrite,
  canRestore = false,
  preselectedClient = null,
  openCreateOnLoad = false
}: {
  view: "kanban" | "table";
  board: DealBoardColumn[] | null;
  tablePage: DealTablePage | null;
  stageFilter: string;
  archivedOnly?: boolean;
  search: string;
  canWrite: boolean;
  canRestore?: boolean;
  preselectedClient?: SearchSelectOption | null;
  openCreateOnLoad?: boolean;
}) {
  const listState = useListQueryState();
  const viewMode = view;
  const setViewMode = (mode: "kanban" | "table") =>
    listState.update(mode === "table" ? { view: "table" } : { view: null, stage: null, archived: null, q: null });
  const [drawerOpen, setDrawerOpen] = React.useState(Boolean(openCreateOnLoad && canWrite));
  const [editingDeal, setEditingDeal] = React.useState<DealRow | null>(null);
  const [archiveTarget, setArchiveTarget] = React.useState<{ id: string; title: string } | null>(null);
  const [restoreTarget, setRestoreTarget] = React.useState<{ id: string; title: string } | null>(null);
  const [pendingWin, setPendingWin] = React.useState<{ dealId: string; title: string } | null>(null);
  const [pendingLost, setPendingLost] = React.useState<{ dealId: string; title: string } | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [clientOption, setClientOption] = React.useState<SearchSelectOption | null>(preselectedClient);
  const [form, setForm] = React.useState({
    title: "",
    valueInr: "250000",
    expectedCloseDate: "",
    priority: "medium" as EntityPriority
  });
  const [editForm, setEditForm] = React.useState({
    title: "",
    valueInr: "0",
    expectedCloseDate: "",
    priority: "medium" as EntityPriority,
    notes: ""
  });

  const openEditDeal = (d: DealRow) => {
    setEditingDeal(d);
    setEditForm({
      title: String(d.title || ""),
      valueInr: String(Math.round(Number(d.value_paise || 0) / 100)),
      expectedCloseDate: d.expected_close_date ? String(d.expected_close_date) : "",
      priority: (String(d.priority || "medium") as EntityPriority),
      notes: d.notes ? String(d.notes) : ""
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDeal || saving) return;
    const rupees = Number(editForm.valueInr);
    if (!Number.isFinite(rupees) || rupees < 0) {
      toast.error("Enter a valid non-negative deal value in INR.");
      return;
    }
    const parsed = updateDealSchema.safeParse({
      title: editForm.title,
      valuePaise: Math.round(rupees * 100),
      expectedCloseDate: editForm.expectedCloseDate || null,
      priority: editForm.priority,
      notes: editForm.notes || null
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Please verify deal fields.");
      return;
    }
    setSaving(true);
    try {
      await callAction(updateDealAction(String(editingDeal.id), parsed.data));
      toast.success("Deal updated.");
      setEditingDeal(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update deal");
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveDeal = async (reason: string) => {
    if (!archiveTarget) return;
    setSaving(true);
    try {
      await callAction(archiveDealAction(archiveTarget.id, reason));
      toast.success("Deal archived.");
      setArchiveTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to archive deal");
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreDeal = async () => {
    if (!restoreTarget) return;
    setSaving(true);
    try {
      await callAction(restoreDealAction(restoreTarget.id));
      toast.success("Deal restored.");
      setRestoreTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to restore deal");
    } finally {
      setSaving(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const leadId = clientOption?.meta?.leadId;
    if (!clientOption || !leadId) {
      toast.error("Select a client.");
      return;
    }
    const rupees = Number(form.valueInr);
    if (!Number.isFinite(rupees) || rupees < 0) {
      toast.error("Enter a valid non-negative deal value in INR.");
      return;
    }

    const parsed = createDealSchema.safeParse({
      leadId,
      clientId: clientOption.value,
      title: form.title,
      stage: "meeting_completed",
      valuePaise: Math.round(rupees * 100),
      expectedCloseDate: form.expectedCloseDate || null
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Please verify deal details.");
      return;
    }

    setSaving(true);
    try {
      await callAction(createDealAction(parsed.data));
      toast.success("Deal created.");
      setDrawerOpen(false);
      setForm((f) => ({ ...f, title: "" }));
      setClientOption(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create deal");
    } finally {
      setSaving(false);
    }
  };

  const changeStage = async (dealId: string, dealTitle: string, stage: DealStage) => {
    if (saving) return;
    if (stage === "won") {
      setPendingWin({ dealId, title: dealTitle });
      return;
    }
    if (stage === "lost") {
      setPendingLost({ dealId, title: dealTitle });
      return;
    }
    setSaving(true);
    try {
      await callAction(updateDealStageAction(dealId, { stage }));
      toast.success(`Deal moved to ${stage.replace(/_/g, " ")}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update stage");
    } finally {
      setSaving(false);
    }
  };

  const confirmLost = async (lostReason: string) => {
    if (!pendingLost) return;
    setSaving(true);
    try {
      await callAction(updateDealStageAction(pendingLost.dealId, { stage: "lost", lostReason }));
      toast.success("Deal marked Lost.");
      setPendingLost(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to mark deal Lost");
    } finally {
      setSaving(false);
    }
  };

  const confirmWin = async () => {
    if (!pendingWin || saving) return;
    setSaving(true);
    try {
      await callAction(updateDealStageAction(pendingWin.dealId, { stage: "won" }));
      toast.success("Deal marked Won! Final Onboarding is now available.");
      setPendingWin(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to mark deal Won");
    } finally {
      setSaving(false);
    }
  };

  const tableColumns: ColumnDef<DealRow>[] = [
    {
      accessorKey: "deal_code",
      header: "Deal ID",
      cell: ({ row }) => (
        <Link
          href={routes.deal({ id: String(row.original.id), code: String(row.original.deal_code ?? "") })}
          className="font-mono text-xs text-primary hover:underline"
        >
          {String(row.original.deal_code)}
        </Link>
      )
    },
    {
      accessorKey: "title",
      header: "Title",
      cell: ({ row }) => {
        const c = row.original.client as { company_name?: string } | null;
        return (
          <div>
            <Link
              href={routes.deal({ id: String(row.original.id), code: String(row.original.deal_code ?? "") })}
              className="font-medium text-foreground hover:text-primary"
            >
              {String(row.original.title)}
            </Link>
            {c?.company_name ? <p className="text-xs text-muted-foreground">{c.company_name}</p> : null}
          </div>
        );
      }
    },
    {
      accessorKey: "stage",
      header: "Stage",
      cell: ({ row }) =>
        canWrite ? (
          <SelectNative
            aria-label={`Change stage for ${String(row.original.title)}`}
            value={String(row.original.stage)}
            disabled={saving}
            onChange={(e) => changeStage(String(row.original.id), String(row.original.title), e.target.value as DealStage)}
            className="h-7 w-40 text-xs"
          >
            {STAGES.map((s) => (
              <option key={s.key} value={s.key}>{s.label}</option>
            ))}
          </SelectNative>
        ) : (
          <StageIndicator stage={String(row.original.stage)} domain="deal" />
        )
    },
    {
      accessorKey: "priority",
      header: "Priority",
      cell: ({ row }) => <PriorityBadge priority={String(row.original.priority ?? "medium")} />
    },
    {
      accessorKey: "value_paise",
      header: "Value (INR)",
      cell: ({ row }) => (
        <span className="tabular-nums font-semibold">{formatInrFromPaise(Number(row.original.value_paise || 0))}</span>
      )
    },
    {
      accessorKey: "expected_close_date",
      header: "Expected Closing Date",
      cell: ({ row }) => (
        <span className="tabular-nums">
          {row.original.expected_close_date ? formatDate(String(row.original.expected_close_date)) : "—"}
        </span>
      )
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      enableHiding: false,
      cell: ({ row }) => {
        const actions: RowActionItem[] = [];
        if (!archivedOnly && canWrite) {
          actions.push({
            key: "edit",
            kind: "edit",
            label: `Edit Deal: ${String(row.original.title)}`,
            onClick: () => openEditDeal(row.original)
          });
          if (row.original.stage !== "won" || canRestore) {
            actions.push({
              key: "archive",
              kind: "archive",
              label: "Archive Deal",
              danger: true,
              secondary: true,
              onClick: () => setArchiveTarget({ id: String(row.original.id), title: String(row.original.title) })
            });
          }
        }
        if (archivedOnly && canRestore) {
          actions.push({
            key: "restore",
            kind: "restore",
            label: `Restore Deal: ${String(row.original.title)}`,
            onClick: () => setRestoreTarget({ id: String(row.original.id), title: String(row.original.title) })
          });
        }
        return <TableRowActions actions={actions} />;
      }
    }
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Sales Pipeline"
        description="Track commercial progression from discovery through closing."
        actions={
          <>
            <Button variant={viewMode === "kanban" ? "secondary" : "outline"} size="sm" onClick={() => setViewMode("kanban")}>
              <Columns3 className="h-4 w-4" /> Kanban
            </Button>
            <Button variant={viewMode === "table" ? "secondary" : "outline"} size="sm" onClick={() => setViewMode("table")}>
              <Table2 className="h-4 w-4" /> Table
            </Button>
            {canWrite ? (
              <Button size="sm" onClick={() => setDrawerOpen(true)}>
                <Plus className="h-4 w-4" /> New Deal
              </Button>
            ) : null}
          </>
        }
      />

      {viewMode === "kanban" && board && board.every((col) => col.total === 0) ? (
        <EmptyState title="No deals in pipeline" description="Create a deal against a prospective client to begin commercial tracking." />
      ) : viewMode === "kanban" && board ? (
        <div
          aria-busy={listState.pending || undefined}
          className={`grid gap-3 transition-opacity lg:grid-cols-5 ${listState.pending ? "opacity-60" : ""}`}
        >
          {STAGES.map((stage) => {
            const column = board.find((col) => col.stage === stage.key);
            const stageDeals = column?.items ?? [];
            const stageCount = column?.total ?? 0;
            const stageTotal = column?.totalValuePaise ?? 0;
            const stageMeta = resolveSemanticStatus(stage.key, "deal");
            return (
              <div key={stage.key} className="rounded-[8px] border border-border bg-muted/50 p-3">
                <div className="mb-3 border-b border-border pb-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-foreground">
                    <StatusDot tone={stageMeta.tone} label={stage.label} />
                    <span className="tabular-nums text-muted-foreground">{stageCount.toLocaleString("en-IN")}</span>
                  </div>
                  <p className="mt-1 tabular-nums text-xs font-medium text-secondary-foreground">
                    {formatInrFromPaise(stageTotal)}
                  </p>
                </div>
                <div className="space-y-2.5">
                  {stageDeals.map((d) => {
                    const c = d.client as { company_name?: string } | null;
                    const borderTone =
                      stage.key === "won"
                        ? "border-l-[var(--success)]"
                        : stage.key === "lost"
                          ? "border-l-[var(--danger)]"
                          : stage.key === "negotiation"
                            ? "border-l-[var(--warning)]"
                            : stage.key === "proposal_sent"
                              ? "border-l-[var(--info)]"
                              : "border-l-[var(--purple)]";
                    return (
                      <Card key={String(d.id)} className={`border-l-4 ${borderTone} bg-card`}>
                        <CardContent className="space-y-2 p-3 text-xs">
                          <div className="flex items-start justify-between gap-2">
                            <Link
                              href={routes.deal({ id: String(d.id), code: String(d.deal_code ?? "") })}
                              className="font-semibold text-foreground hover:text-primary"
                            >
                              {String(d.title)}
                            </Link>
                            <PriorityBadge priority={String(d.priority ?? "medium")} />
                          </div>
                          <p className="text-xs text-secondary-foreground">
                            {c?.company_name ? `${c.company_name} · ` : ""}{String(d.deal_code)}
                          </p>
                          <p className="tabular-nums font-semibold text-foreground">
                            {formatInrFromPaise(Number(d.value_paise || 0))}
                          </p>
                          {d.expected_close_date ? (
                            <p className="text-xs text-muted-foreground">Close: {String(d.expected_close_date)}</p>
                          ) : null}
                          {canWrite ? (
                            <div className="space-y-2">
                              <SelectNative
                                aria-label={`Change stage for ${String(d.title)}`}
                                value={String(d.stage)}
                                disabled={saving}
                                onChange={(e) => changeStage(String(d.id), String(d.title), e.target.value as DealStage)}
                                className="h-7 text-xs"
                              >
                                {STAGES.map((s) => (
                                  <option key={s.key} value={s.key}>{s.label}</option>
                                ))}
                              </SelectNative>
                              <div className="flex items-center justify-end">
                                <TableRowActions
                                  actions={[
                                    {
                                      key: "edit",
                                      kind: "edit",
                                      label: `Edit Deal: ${String(d.title)}`,
                                      onClick: () => openEditDeal(d)
                                    },
                                    ...(d.stage !== "won" || canRestore
                                      ? [
                                          {
                                            key: "archive",
                                            kind: "archive" as const,
                                            label: "Archive Deal",
                                            danger: true,
                                            onClick: () => setArchiveTarget({ id: String(d.id), title: String(d.title) })
                                          }
                                        ]
                                      : [])
                                  ]}
                                />
                              </div>
                            </div>
                          ) : null}
                        </CardContent>
                      </Card>
                    );
                  })}
                  {stageCount > stageDeals.length ? (
                    <Link
                      href={`/deals?view=table&stage=${stage.key}`}
                      className="block rounded-[6px] px-2 py-1.5 text-center text-xs font-medium text-primary hover:bg-card"
                    >
                      Showing {stageDeals.length} of {stageCount.toLocaleString("en-IN")} · View all
                    </Link>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : tablePage ? (
        <DataTable
          columns={tableColumns}
          data={tablePage.items}
          server={{
            total: tablePage.total,
            page: tablePage.page,
            pageSize: tablePage.pageSize,
            search,
            pending: listState.pending,
            onSearchChange: (q) => listState.update({ q }),
            onPageChange: (p) => listState.update({ page: p })
          }}
          searchPlaceholder="Search deal title or ESP-D code..."
          emptyTitle="No deals match your filters"
          emptyDescription="Clear the stage filter or search, or create a new deal."
          toolbarExtra={
            <div className="flex flex-wrap items-center gap-2">
              <SelectNative
                aria-label="Filter by stage"
                value={stageFilter}
                onChange={(e) => listState.update({ stage: e.target.value })}
                className="w-44"
              >
                <option value="all">All stages</option>
                {STAGES.map((s) => (
                  <option key={s.key} value={s.key}>{s.label}</option>
                ))}
              </SelectNative>
              <Button
                size="sm"
                variant={archivedOnly ? "secondary" : "outline"}
                onClick={() => listState.update({ view: "table", archived: archivedOnly ? null : "1" })}
              >
                <Archive className="h-3.5 w-3.5" /> {archivedOnly ? "Viewing Archived" : "Archived"}
              </Button>
            </div>
          }
        />
      ) : null}

      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title="Create Deal">
        <form onSubmit={handleCreate} className="space-y-4">
          <FormField label="Client" required>
            <SearchSelect
              kind="client"
              ariaLabel="Client"
              value={clientOption}
              onChange={setClientOption}
              placeholder="Search company name or ESP-C code..."
            />
          </FormField>
          <FormField label="Deal Title" required>
            <Input required placeholder="Enterprise CRM & Automation Retainer" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </FormField>
          <FormField label="Deal Value (INR)" required>
            <Input type="number" min={0} required value={form.valueInr} onChange={(e) => setForm({ ...form, valueInr: e.target.value })} />
          </FormField>
          <FormField label="Expected Close Date">
            <Input type="date" value={form.expectedCloseDate} onChange={(e) => setForm({ ...form, expectedCloseDate: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button variant="outline" onClick={() => setDrawerOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>
              <Briefcase className="h-3.5 w-3.5" /> {saving ? "Creating..." : "Create Deal"}
            </Button>
          </div>
        </form>
      </Drawer>

      <ConfirmDialog
        open={Boolean(pendingWin)}
        onClose={() => setPendingWin(null)}
        onConfirm={confirmWin}
        title="Confirm Deal Closure (Won)"
        description={`Mark "${pendingWin?.title}" as Won? This unlocks Final Client Onboarding against the existing provisional client record.`}
        confirmLabel="Mark Deal Won"
        busy={saving}
      />

      <ReasonDialog
        open={Boolean(pendingLost)}
        title={`Close "${pendingLost?.title}" as Lost`}
        description="A clear commercial loss reason is required before closing a deal as Lost."
        label="Mandatory Lost Reason"
        confirmLabel="Mark Deal Lost"
        confirmVariant="danger"
        busy={saving}
        onClose={() => setPendingLost(null)}
        onConfirm={confirmLost}
      />

      <Drawer
        open={Boolean(editingDeal)}
        onClose={() => setEditingDeal(null)}
        title={`Edit Deal · ${String(editingDeal?.deal_code ?? "")}`}
        description="Update commercial title, value, expected closing date, or internal deal notes."
      >
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <FormField label="Deal Title" required>
            <Input required value={editForm.title} onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} />
          </FormField>
          <FormField label="Deal Value (INR)" required>
            <Input type="number" min={0} required value={editForm.valueInr} onChange={(e) => setEditForm({ ...editForm, valueInr: e.target.value })} />
          </FormField>
          <FormField label="Expected Close Date">
            <Input type="date" value={editForm.expectedCloseDate} onChange={(e) => setEditForm({ ...editForm, expectedCloseDate: e.target.value })} />
          </FormField>
          <FormField label="Priority">
            <SelectNative value={editForm.priority} onChange={(e) => setEditForm({ ...editForm, priority: e.target.value as EntityPriority })}>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
              <option value="none">None</option>
            </SelectNative>
          </FormField>
          <FormField label="Commercial Notes">
            <Textarea value={editForm.notes} onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setEditingDeal(null)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Save Deal"}</Button>
          </div>
        </form>
      </Drawer>

      <ReasonDialog
        open={Boolean(archiveTarget)}
        title={`Archive "${archiveTarget?.title ?? ""}"`}
        description="Soft-archives this deal from pipeline boards and totals while retaining complete history."
        confirmLabel="Archive Deal"
        confirmVariant="danger"
        busy={saving}
        onClose={() => setArchiveTarget(null)}
        onConfirm={handleArchiveDeal}
      />

      <ConfirmDialog
        open={Boolean(restoreTarget)}
        title={`Restore "${restoreTarget?.title ?? ""}"?`}
        description="Returns this deal to the active commercial pipeline."
        confirmLabel="Restore Deal"
        busy={saving}
        onClose={() => setRestoreTarget(null)}
        onConfirm={handleRestoreDeal}
      />
    </div>
  );
}
