"use client";

import * as React from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { type ColumnDef } from "@tanstack/react-table";
import {
  Archive,
  ArrowLeftRight,
  Columns3,
  Download,
  FileSpreadsheet,
  FilterX,
  Flame,
  Pencil,
  PhoneCall,
  Plus,
  Table2,
  Tags,
  UserCheck
} from "lucide-react";
import { toast } from "sonner";
import {
  evaluateFollowUpTiming,
  formatDate,
  resolveSemanticStatus,
  type LeadRecord,
  type LeadWorkflowStatus,
  routes,
  type TagRecord
} from "@esperance/ba/shared";
import { DataTable } from "@/components/tables/data-table";
import { TableRowActions, type RowActionItem } from "@/components/tables/table-row-actions";
import { useListQueryState } from "@/components/tables/use-list-query-state";
import {
  LeadTemperatureBadge,
  PageHeader,
  PriorityBadge,
  SourceBadge,
  StatusBadge,
  StatusDot,
  TagList
} from "@/components/shared/kpi-card";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Badge, Button, Card, CardContent, ConfirmDialog, Drawer, SelectNative, Textarea } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button-link";
import {
  archiveLeadAction,
  bulkArchiveLeadsAction,
  bulkUpdateLeadTagsAction,
  logActivityAction,
  qualifyLeadAction,
  restoreLeadAction,
  setLeadTagsAction,
  updateLeadWorkflowStatusAction
} from "./actions";
import { callAction } from "@/lib/action-result";

const AssignLeadsDrawer = dynamic(() => import("./lead-crud-drawers").then((m) => m.AssignLeadsDrawer), { ssr: false });
const LeadFormDrawer = dynamic(() => import("./lead-crud-drawers").then((m) => m.LeadFormDrawer), { ssr: false });
const ManageTagsDrawer = dynamic(() => import("./tag-selector").then((m) => m.ManageTagsDrawer), { ssr: false });

const BOARD_STAGES: readonly LeadWorkflowStatus[] = [
  "new",
  "contacted",
  "interested",
  "follow_up_required",
  "qualified",
  "nurturing",
  "not_interested",
  "converted"
];

const TEMP_BORDER_COLOR: Record<string, string> = {
  hot: "border-l-[var(--danger)]",
  warm: "border-l-[var(--orange)]",
  cold: "border-l-[var(--info)]",
  unclassified: "border-l-[var(--border-strong)]"
};

export interface LeadBoardColumn {
  stage: LeadWorkflowStatus;
  items: LeadRecord[];
  total: number;
}

export function LeadsView({
  view = "table",
  board = null,
  leads,
  employeeNames = {},
  total,
  page,
  pageSize,
  search,
  tempFilter,
  workflowFilter = "all",
  priorityFilter,
  tagFilter,
  sourceFilter,
  serviceFilter = "all",
  serviceCategoryFilter = "all",
  serviceCategories = [],
  serviceOptions = [],
  archivedOnly,
  sortBy,
  sortOrder,
  sources,
  availableTags,
  canCreate,
  canUpdate,
  canAssign,
  canImport = canCreate,
  openCreateOnLoad = false
}: {
  view?: "table" | "board";
  board?: LeadBoardColumn[] | null;
  leads: LeadRecord[];
  employeeNames?: Record<string, { name: string; code: string | null }>;
  total: number;
  page: number;
  pageSize: number;
  search: string;
  tempFilter: string;
  workflowFilter?: string;
  priorityFilter: string;
  tagFilter: string;
  sourceFilter: string;
  serviceFilter?: string;
  serviceCategoryFilter?: string;
  serviceCategories?: Array<{ id: string; name: string }>;
  serviceOptions?: Array<{ id: string; code: string; name: string; categoryId: string }>;
  archivedOnly: boolean;
  sortBy: string;
  sortOrder: string;
  sources: string[];
  availableTags: TagRecord[];
  canCreate: boolean;
  canUpdate: boolean;
  canAssign: boolean;
  canImport?: boolean;
  /** Opens the Add Lead drawer on arrival (Quick Create links to `/leads?create=1`). */
  openCreateOnLoad?: boolean;
}) {
  const listState = useListQueryState();
  const [boardCols, setBoardCols] = React.useState<LeadBoardColumn[] | null>(board);
  const [draggingId, setDraggingId] = React.useState<string | null>(null);

  React.useEffect(() => {
    setBoardCols(board);
  }, [board]);

  const [formLead, setFormLead] = React.useState<LeadRecord | null>(null);
  const [showCreateDrawer, setShowCreateDrawer] = React.useState(openCreateOnLoad && canCreate);
  const [previewLead, setPreviewLead] = React.useState<LeadRecord | null>(null);
  const [assignState, setAssignState] = React.useState<{ ids: string[]; label: string; clear?: () => void } | null>(null);
  const [archiveTarget, setArchiveTarget] = React.useState<{ ids: string[]; label: string; clear?: () => void } | null>(null);
  const [restoreTarget, setRestoreTarget] = React.useState<LeadRecord | null>(null);
  const [taggingLead, setTaggingLead] = React.useState<LeadRecord | null>(null);
  const [bulkTagState, setBulkTagState] = React.useState<{
    ids: string[];
    label: string;
    mode: "add" | "remove";
    clear: () => void;
  } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [quickCallNote, setQuickCallNote] = React.useState("");

  const sourceOptions = React.useMemo(
    () => (sourceFilter !== "all" && !sources.includes(sourceFilter) ? [...sources, sourceFilter] : sources),
    [sources, sourceFilter]
  );

  const switchView = (nextView: "table" | "board") => {
    listState.update(nextView === "board" ? { view: "board", archived: null } : { view: null });
  };

  const handleBoardMove = async (leadId: string, toStage: LeadWorkflowStatus) => {
    if (!boardCols || !canUpdate) return;
    let sourceStage: LeadWorkflowStatus | null = null;
    let movedLead: LeadRecord | null = null;
    for (const col of boardCols) {
      const found = col.items.find((l) => l.id === leadId);
      if (found) {
        sourceStage = col.stage;
        movedLead = found;
        break;
      }
    }
    if (!movedLead || !sourceStage || sourceStage === toStage) return;

    const snapshot = boardCols;
    setBoardCols(
      boardCols.map((col) => {
        if (col.stage === sourceStage) {
          return {
            ...col,
            items: col.items.filter((i) => i.id !== leadId),
            total: Math.max(0, col.total - 1)
          };
        }
        if (col.stage === toStage) {
          const updatedItem: LeadRecord = { ...movedLead, workflow_status: toStage };
          return {
            ...col,
            items: [updatedItem, ...col.items],
            total: col.total + 1
          };
        }
        return col;
      })
    );

    try {
      await callAction(updateLeadWorkflowStatusAction(leadId, toStage));
      const meta = resolveSemanticStatus(toStage, "lead_workflow");
      toast.success(`Moved ${movedLead.lead_code} to ${meta.label}.`);
    } catch (err) {
      setBoardCols(snapshot);
      toast.error(err instanceof Error ? err.message : "Could not move lead card; restored position.");
    }
  };

  const markInterested = async (leadId: string) => {
    try {
      await callAction(qualifyLeadAction(leadId, { status: "hot", interested: true }));
      toast.success("Lead temperature set Hot.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update temperature");
    }
  };

  const handleBulkHot = async (rows: LeadRecord[], clear: () => void) => {
    if (busy) return;
    setBusy(true);
    try {
      await Promise.all(
        rows.map((row) => callAction(qualifyLeadAction(row.id, { status: "hot", interested: true })))
      );
      toast.success(`Set ${rows.length} selected leads to Hot temperature.`);
      clear();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Bulk update failed");
    } finally {
      setBusy(false);
    }
  };

  const handleQuickLogCall = async (lead: LeadRecord) => {
    if (busy) return;
    setBusy(true);
    try {
      await callAction(
        logActivityAction({
          leadId: lead.id,
          activityType: "call",
          callOutcome: "connected",
          workAt: new Date().toISOString(),
          notes: quickCallNote || "Connected call from lead preview"
        })
      );
      toast.success("Call logged.");
      setQuickCallNote("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to log call");
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveConfirm = async (reason: string) => {
    if (!archiveTarget) return;
    setBusy(true);
    try {
      if (archiveTarget.ids.length === 1) {
        await callAction(archiveLeadAction(archiveTarget.ids[0]!, reason));
      } else {
        await callAction(bulkArchiveLeadsAction(archiveTarget.ids, reason));
      }
      toast.success(`Archived ${archiveTarget.label}.`);
      archiveTarget.clear?.();
      setArchiveTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to archive lead");
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreConfirm = async () => {
    if (!restoreTarget) return;
    setBusy(true);
    try {
      await callAction(restoreLeadAction(restoreTarget.id));
      toast.success(`Restored ${restoreTarget.lead_code}.`);
      setRestoreTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to restore lead");
    } finally {
      setBusy(false);
    }
  };

  const columns: ColumnDef<LeadRecord>[] = [
    {
      accessorKey: "company_name",
      header: "Company & Tags",
      cell: ({ row }) => (
        <div className="space-y-1">
          <p className="font-medium text-foreground">{row.original.company_name}</p>
          <p className="font-mono text-xs text-muted-foreground">{row.original.lead_code}</p>
          <TagList tags={row.original.tags} maxVisible={2} />
        </div>
      )
    },
    {
      accessorKey: "contact_name",
      header: "Contact",
      cell: ({ row }) => (
        <div>
          <p>{row.original.contact_name}</p>
          <p className="text-xs text-muted-foreground">{row.original.phone || row.original.email || "—"}</p>
        </div>
      )
    },
    {
      accessorKey: "temperature",
      header: "Temp · Status · Priority",
      cell: ({ row }) => (
        <div className="flex flex-wrap items-center gap-1">
          <LeadTemperatureBadge temperature={row.original.temperature ?? row.original.status} compact />
          <StatusBadge value={row.original.workflow_status ?? (row.original.interested ? "interested" : "new")} domain="lead_workflow" />
          <PriorityBadge priority={row.original.priority ?? "medium"} />
        </div>
      )
    },
    {
      id: "services",
      header: "Services",
      cell: ({ row }) => {
        const svcs = row.original.services ?? [];
        if (!svcs.length) {
          return (
            <span className="text-xs text-muted-foreground">
              {row.original.requirements_status === "not_confirmed" ? "Not confirmed" : "—"}
            </span>
          );
        }
        const first = svcs[0]!;
        return (
          <div className="flex flex-wrap items-center gap-1">
            <Badge tone={first.isPrimary ? "info" : "neutral"}>{first.name}</Badge>
            {svcs.length > 1 ? <Badge tone="neutral">+{svcs.length - 1} more</Badge> : null}
          </div>
        );
      }
    },
    {
      accessorKey: "lead_source",
      header: "Source",
      cell: ({ row }) => <SourceBadge source={row.original.lead_source} />
    },
    {
      accessorKey: "current_handler_id",
      header: "Owner",
      cell: ({ row }) => (
        <div className="text-[13px] text-secondary-foreground">
          <p className="font-medium text-foreground" title="Current Owner">
            {employeeNames[row.original.current_handler_id]?.name ?? "Assigned owner"}
          </p>
          <p className="text-xs text-muted-foreground" title="Lead Generated By">
            Gen: {employeeNames[row.original.original_generator_id]?.name ?? "Generator"}
          </p>
        </div>
      )
    },
    {
      accessorKey: "next_follow_up_at",
      header: "Next Follow-up",
      cell: ({ row }) => {
        if (!row.original.next_follow_up_at) return <span className="text-muted-foreground">—</span>;
        const timing = evaluateFollowUpTiming(row.original.next_follow_up_at, {
          isCompleted: row.original.workflow_status === "converted"
        });
        return (
          <div className="space-y-1">
            <p className="text-[13px] text-foreground">{formatDate(row.original.next_follow_up_at)}</p>
            <StatusBadge value={timing.state} domain="activity" />
          </div>
        );
      }
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      enableHiding: false,
      cell: ({ row }) => {
        const actions: RowActionItem[] = [
          {
            key: "view",
            kind: "view",
            label: `View Lead: ${row.original.company_name}`,
            href: routes.lead({ id: row.original.id, code: row.original.lead_code })
          }
        ];
        if (!archivedOnly && canUpdate) {
          if ((row.original.temperature ?? row.original.status) !== "hot") {
            actions.push({
              key: "mark_hot",
              kind: "approve",
              label: "Mark Hot Lead",
              secondary: true,
              onClick: () => markInterested(row.original.id)
            });
          }
          actions.push({
            key: "edit",
            kind: "edit",
            label: `Edit Lead: ${row.original.company_name}`,
            onClick: () => setFormLead(row.original)
          });
          actions.push({
            key: "tags",
            kind: "tags",
            label: `Manage Tags: ${row.original.company_name}`,
            onClick: () => setTaggingLead(row.original)
          });
        }
        if (!archivedOnly && canAssign) {
          actions.push({
            key: "assign",
            kind: "assign",
            label: "Assign Lead",
            secondary: true,
            onClick: () => setAssignState({ ids: [row.original.id], label: row.original.lead_code })
          });
        }
        if (!archivedOnly && canUpdate) {
          actions.push({
            key: "archive",
            kind: "archive",
            label: "Archive Lead",
            danger: true,
            secondary: true,
            onClick: () => setArchiveTarget({ ids: [row.original.id], label: row.original.lead_code })
          });
        }
        if (archivedOnly && canAssign) {
          actions.push({
            key: "restore",
            kind: "restore",
            label: `Restore Lead: ${row.original.company_name}`,
            onClick: () => setRestoreTarget(row.original)
          });
        }
        return <TableRowActions actions={actions} />;
      }
    }
  ];

  const hasActiveFilters =
    tempFilter !== "all" ||
    workflowFilter !== "all" ||
    priorityFilter !== "all" ||
    tagFilter !== "all" ||
    sourceFilter !== "all" ||
    serviceFilter !== "all" ||
    serviceCategoryFilter !== "all" ||
    archivedOnly ||
    search !== "" ||
    sortBy !== "created_at" ||
    sortOrder !== "desc";

  return (
    <div className="space-y-5">
      <PageHeader
        title="Leads"
        description="Manage lead temperature, workflow status, priorities, tags, and assignments."
        actions={
          <>
            <Button variant={view === "table" ? "secondary" : "outline"} size="sm" onClick={() => switchView("table")}>
              <Table2 className="h-4 w-4" /> Table
            </Button>
            <Button variant={view === "board" ? "secondary" : "outline"} size="sm" onClick={() => switchView("board")}>
              <Columns3 className="h-4 w-4" /> Kanban Board
            </Button>
            {canImport ? (
              <ButtonLink href="/uploads?mode=lead_import" variant="outline" size="sm"><FileSpreadsheet className="h-4 w-4" /> Import Leads</ButtonLink>
            ) : null}
            <ButtonLink href="/api/reports/export?type=leads" native variant="outline" size="sm"><Download className="h-4 w-4" /> Export</ButtonLink>
            {canCreate ? (
              <Button size="sm" onClick={() => setShowCreateDrawer(true)}>
                <Plus className="h-4 w-4" /> Add Lead
              </Button>
            ) : null}
          </>
        }
      />

      {view === "board" && boardCols ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 rounded-[8px] border border-border bg-card p-3">
            <SelectNative
              aria-label="Filter board by temperature"
              value={tempFilter}
              onChange={(e) => listState.update({ temp: e.target.value })}
              className="w-44"
            >
              <option value="all">All temperatures</option>
              <option value="hot">Hot Lead</option>
              <option value="warm">Warm Lead</option>
              <option value="cold">Cold Lead</option>
              <option value="unclassified">Unclassified</option>
            </SelectNative>
            <SelectNative
              aria-label="Filter board by priority"
              value={priorityFilter}
              onChange={(e) => listState.update({ priority: e.target.value })}
              className="w-36"
            >
              <option value="all">All priorities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </SelectNative>
            <SelectNative
              aria-label="Filter board by tag"
              value={tagFilter}
              onChange={(e) => listState.update({ tag: e.target.value })}
              className="w-40"
            >
              <option value="all">All tags</option>
              {availableTags.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </SelectNative>
          </div>

          <div className="flex gap-3 overflow-x-auto pb-3" aria-busy={listState.pending || undefined}>
            {boardCols.map((col) => {
              const stageMeta = resolveSemanticStatus(col.stage, "lead_workflow");
              return (
                <div
                  key={col.stage}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (draggingId) {
                      void handleBoardMove(draggingId, col.stage);
                      setDraggingId(null);
                    }
                  }}
                  className="flex min-w-[272px] w-[272px] shrink-0 flex-col rounded-[8px] border border-border bg-muted/50 p-3"
                >
                  <div className="mb-3 flex items-center justify-between border-b border-border pb-2">
                    <StatusDot tone={stageMeta.tone} label={stageMeta.label} />
                    <span className="tabular-nums text-xs font-semibold text-muted-foreground">{col.total}</span>
                  </div>

                  <div className="space-y-2.5">
                    {col.items.map((l) => {
                      const temp = (l.temperature ?? l.status ?? "cold") as string;
                      const borderLeft = TEMP_BORDER_COLOR[temp] ?? "border-l-[var(--border-strong)]";
                      const followTiming = l.next_follow_up_at
                        ? evaluateFollowUpTiming(l.next_follow_up_at, { isCompleted: l.workflow_status === "converted" })
                        : null;
                      return (
                        <Card
                          key={l.id}
                          draggable={canUpdate}
                          onDragStart={() => setDraggingId(l.id)}
                          className={`border-l-4 ${borderLeft} bg-card transition-shadow hover:shadow-sm`}
                        >
                          <CardContent className="space-y-2 p-3 text-xs">
                            <div className="flex items-start justify-between gap-2">
                              <Link href={routes.lead({ id: l.id, code: l.lead_code })} className="font-semibold text-foreground hover:text-primary">
                                {l.company_name}
                              </Link>
                              <span className="font-mono text-xs text-muted-foreground">{l.lead_code}</span>
                            </div>
                            <p className="text-xs text-secondary-foreground">{l.contact_name}</p>
                            <div className="flex flex-wrap items-center gap-1">
                              <LeadTemperatureBadge temperature={temp} compact />
                              <PriorityBadge priority={l.priority ?? "medium"} />
                              <SourceBadge source={l.lead_source} />
                            </div>
                            <TagList tags={l.tags} maxVisible={2} />
                            <div className="flex items-center justify-between pt-1 text-xs text-muted-foreground">
                              <span className="truncate font-medium">
                                {employeeNames[l.current_handler_id]?.name ?? "Owner"}
                              </span>
                              {followTiming && l.next_follow_up_at ? (
                                <StatusBadge value={followTiming.state} domain="activity" />
                              ) : null}
                            </div>
                            {canUpdate ? (
                              <SelectNative
                                aria-label={`Move ${l.company_name} workflow stage`}
                                value={col.stage}
                                onChange={(e) => handleBoardMove(l.id, e.target.value as LeadWorkflowStatus)}
                                className="h-7 text-xs"
                              >
                                {BOARD_STAGES.map((st) => (
                                  <option key={st} value={st}>{resolveSemanticStatus(st, "lead_workflow").label}</option>
                                ))}
                              </SelectNative>
                            ) : null}
                          </CardContent>
                        </Card>
                      );
                    })}
                    {col.items.length === 0 ? (
                      <p className="py-6 text-center text-xs text-muted-foreground">Drop a lead here</p>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={leads}
          server={{
            total,
            page,
            pageSize,
            search,
            pending: listState.pending,
            onSearchChange: (q) => listState.update({ q }),
            onPageChange: (p) => listState.update({ page: p }),
            sort: {
              by: sortBy,
              dir: sortOrder,
              columns: ["company_name", "temperature", "next_follow_up_at"],
              onChange: (by, dir) => listState.update({ sort: by, dir })
            }
          }}
          enableSelection={(canUpdate || canAssign) && !archivedOnly}
          onRowClick={(lead) => setPreviewLead(lead)}
          searchPlaceholder="Search company, contact, or Lead ID..."
          emptyTitle={archivedOnly ? "No archived leads" : "No leads match your filters"}
          emptyDescription={
            archivedOnly
              ? "Archived leads are hidden from the active pipeline until restored."
              : "Create a lead manually, clear active filters, or import a spreadsheet."
          }
          toolbarExtra={
            <div className="flex flex-wrap items-center gap-2">
              <SelectNative
                aria-label="Filter by temperature"
                value={tempFilter}
                onChange={(e) => listState.update({ temp: e.target.value })}
                className="w-32"
              >
                <option value="all">All temps</option>
                <option value="hot">Hot Lead</option>
                <option value="warm">Warm Lead</option>
                <option value="cold">Cold Lead</option>
                <option value="unclassified">Unclassified</option>
              </SelectNative>
              <SelectNative
                aria-label="Filter by workflow status"
                value={workflowFilter}
                onChange={(e) => listState.update({ wstatus: e.target.value })}
                className="w-36"
              >
                <option value="all">All workflow</option>
                <option value="new">New</option>
                <option value="assigned">Assigned</option>
                <option value="contacted">Contacted</option>
                <option value="interested">Interested</option>
                <option value="follow_up_required">Follow-up Req</option>
                <option value="qualified">Qualified</option>
                <option value="nurturing">Nurturing</option>
                <option value="not_interested">Not Interested</option>
                <option value="converted">Converted</option>
              </SelectNative>
              <SelectNative
                aria-label="Filter by priority"
                value={priorityFilter}
                onChange={(e) => listState.update({ priority: e.target.value })}
                className="w-32"
              >
                <option value="all">All priorities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
                <option value="none">None</option>
              </SelectNative>
              <SelectNative
                aria-label="Filter by tag"
                value={tagFilter}
                onChange={(e) => listState.update({ tag: e.target.value })}
                className="w-36"
              >
                <option value="all">All tags</option>
                {availableTags.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </SelectNative>
              <SelectNative
                aria-label="Filter by source"
                value={sourceFilter}
                onChange={(e) => listState.update({ source: e.target.value })}
                className="w-36"
              >
                <option value="all">All sources</option>
                {sourceOptions.map((s) => (
                  <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
                ))}
              </SelectNative>
              {serviceCategories.length > 0 ? (
                <SelectNative
                  aria-label="Filter by service category"
                  value={serviceCategoryFilter}
                  onChange={(e) => listState.update({ scat: e.target.value, service: null })}
                  className="w-40"
                >
                  <option value="all">All categories</option>
                  {serviceCategories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </SelectNative>
              ) : null}
              {serviceOptions.length > 0 ? (
                <SelectNative
                  aria-label="Filter by service"
                  value={serviceFilter}
                  onChange={(e) => listState.update({ service: e.target.value })}
                  className="w-44"
                >
                  <option value="all">All services</option>
                  {serviceOptions
                    .filter((s) => serviceCategoryFilter === "all" || s.categoryId === serviceCategoryFilter)
                    .map((s) => (
                      <option key={s.id} value={s.id}>{s.name} ({s.code})</option>
                    ))}
                </SelectNative>
              ) : null}
              <SelectNative
                aria-label="Sort leads"
                value={`${sortBy}:${sortOrder}`}
                onChange={(e) => {
                  const [col, dir] = e.target.value.split(":");
                  listState.update({ sort: col ?? "created_at", dir: dir ?? "desc" });
                }}
                className="w-40"
              >
                <option value="created_at:desc">Newest first</option>
                <option value="updated_at:desc">Recently updated</option>
                <option value="next_follow_up_at:asc">Follow-up soonest</option>
                <option value="company_name:asc">Company A-Z</option>
                <option value="priority:asc">Priority</option>
              </SelectNative>
              <Button
                variant={archivedOnly ? "secondary" : "outline"}
                size="sm"
                onClick={() => listState.update({ archived: archivedOnly ? null : "1" })}
              >
                <Archive className="h-3.5 w-3.5" /> {archivedOnly ? "Viewing Archived" : "Archived"}
              </Button>
              {hasActiveFilters ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    listState.update({
                      temp: null,
                      wstatus: null,
                      priority: null,
                      tag: null,
                      source: null,
                      service: null,
                      scat: null,
                      archived: null,
                      sort: null,
                      dir: null,
                      q: null
                    })
                  }
                >
                  <FilterX className="h-3.5 w-3.5" /> Clear
                </Button>
              ) : null}
            </div>
          }
          bulkActions={(rows, clear) => (
            <div className="flex flex-wrap items-center gap-2">
              {canUpdate && !archivedOnly ? (
                <>
                  <Button size="sm" disabled={busy} onClick={() => handleBulkHot(rows, clear)}>
                    <Flame className="h-3.5 w-3.5" /> Set Hot
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setBulkTagState({
                        ids: rows.map((r) => r.id),
                        label: `${rows.length} selected lead${rows.length > 1 ? "s" : ""}`,
                        mode: "add",
                        clear
                      })
                    }
                  >
                    <Tags className="h-3.5 w-3.5" /> Bulk Add Tags
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setBulkTagState({
                        ids: rows.map((r) => r.id),
                        label: `${rows.length} selected lead${rows.length > 1 ? "s" : ""}`,
                        mode: "remove",
                        clear
                      })
                    }
                  >
                    Remove Tags
                  </Button>
                </>
              ) : null}
              {canAssign && !archivedOnly ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setAssignState({
                      ids: rows.map((r) => r.id),
                      label: `${rows.length} selected lead${rows.length > 1 ? "s" : ""}`,
                      clear
                    })
                  }
                >
                  <UserCheck className="h-3.5 w-3.5" /> Bulk Assign
                </Button>
              ) : null}
              {canUpdate && !archivedOnly ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setArchiveTarget({
                      ids: rows.map((r) => r.id),
                      label: `${rows.length} selected lead${rows.length > 1 ? "s" : ""}`,
                      clear
                    })
                  }
                >
                  <Archive className="h-3.5 w-3.5" /> Archive Selected
                </Button>
              ) : null}
            </div>
          )}
        />
      )}

      {showCreateDrawer || formLead ? (
        <LeadFormDrawer
          open={showCreateDrawer || Boolean(formLead)}
          lead={formLead}
          onClose={() => {
            setShowCreateDrawer(false);
            setFormLead(null);
          }}
        />
      ) : null}

      {assignState ? (
        <AssignLeadsDrawer
          open={Boolean(assignState)}
          leadIds={assignState?.ids ?? []}
          leadLabel={assignState?.label ?? ""}
          onClose={() => setAssignState(null)}
          onDone={() => assignState?.clear?.()}
        />
      ) : null}

      {taggingLead ? (
        <ManageTagsDrawer
          open={Boolean(taggingLead)}
          title={`Manage Tags · ${taggingLead?.lead_code ?? ""}`}
          availableTags={availableTags}
          selectedTagIds={(taggingLead?.tags ?? []).map((t) => t.id)}
          onClose={() => setTaggingLead(null)}
          onSave={async (tagIds) => {
            if (!taggingLead) return;
            await callAction(setLeadTagsAction(taggingLead.id, tagIds));
            toast.success("Lead tags updated.");
          }}
        />
      ) : null}

      {bulkTagState ? (
        <ManageTagsDrawer
          open={Boolean(bulkTagState)}
          title={`${bulkTagState?.mode === "remove" ? "Bulk Remove Tags" : "Bulk Add Tags"} · ${bulkTagState?.label ?? ""}`}
          description={
            bulkTagState?.mode === "remove"
              ? "Select tags to strip from all chosen leads."
              : "Select tags to apply across all chosen leads."
          }
          availableTags={availableTags}
          selectedTagIds={[]}
          onClose={() => setBulkTagState(null)}
          onSave={async (tagIds) => {
            if (!bulkTagState) return;
            if (tagIds.length === 0) {
              throw new Error("Select at least one tag.");
            }
            const res = await callAction(
              bulkUpdateLeadTagsAction({
                entityIds: bulkTagState.ids,
                tagIds,
                mode: bulkTagState.mode
              })
            );
            toast.success(`${bulkTagState.mode === "remove" ? "Removed tags from" : "Tagged"} ${res.updatedCount} leads.`);
            bulkTagState.clear();
          }}
        />
      ) : null}

      <ReasonDialog
        open={Boolean(archiveTarget)}
        title={`Archive ${archiveTarget?.label ?? ""}`}
        description="Soft-archives selected leads from active lists and KPIs while preserving complete audit & activity history."
        confirmLabel="Archive Lead"
        confirmVariant="danger"
        busy={busy}
        onClose={() => setArchiveTarget(null)}
        onConfirm={handleArchiveConfirm}
      />

      <ConfirmDialog
        open={Boolean(restoreTarget)}
        title={`Restore ${restoreTarget?.lead_code ?? ""}?`}
        description="Returns this archived lead to the active CRM pipeline."
        confirmLabel="Restore Lead"
        busy={busy}
        onClose={() => setRestoreTarget(null)}
        onConfirm={handleRestoreConfirm}
      />

      {/* Lead Preview Drawer */}
      <Drawer
        open={Boolean(previewLead)}
        onClose={() => setPreviewLead(null)}
        title={previewLead ? `${previewLead.company_name} (${previewLead.lead_code})` : ""}
        description={previewLead ? `${previewLead.contact_name}${previewLead.designation ? ` · ${previewLead.designation}` : ""}` : ""}
      >
        {previewLead ? (
          <div className="space-y-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <LeadTemperatureBadge temperature={previewLead.temperature ?? previewLead.status} />
                <StatusBadge value={previewLead.workflow_status ?? "new"} domain="lead_workflow" />
                <PriorityBadge priority={previewLead.priority || "medium"} />
              </div>
              <div className="flex flex-wrap gap-2">
                {canUpdate && !previewLead.archived_at ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const target = previewLead;
                      setPreviewLead(null);
                      setFormLead(target);
                    }}
                  >
                    <Pencil className="h-4 w-4" /> Edit Lead
                  </Button>
                ) : null}
                <ButtonLink href={`/clients/register?leadId=${previewLead.id}`} variant="outline" size="sm">Register Prospect</ButtonLink>
                <ButtonLink href={`/transfers?leadId=${previewLead.id}`} variant="outline" size="sm"><ArrowLeftRight className="h-4 w-4" /> Transfer</ButtonLink>
              </div>
            </div>

            <TagList tags={previewLead.tags} maxVisible={6} />

            <div className="space-y-2 rounded-[8px] border border-border bg-muted/40 p-3.5">
              <div className="flex justify-between"><span className="text-muted-foreground">Phone</span><span>{previewLead.phone || "—"}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Alt Phone</span><span>{previewLead.alternate_phone || "—"}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Email</span><span>{previewLead.email || "—"}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Source</span><SourceBadge source={previewLead.lead_source} /></div>
              <div className="flex justify-between"><span className="text-muted-foreground">City / Industry</span><span>{[previewLead.city, previewLead.industry].filter(Boolean).join(" · ") || "—"}</span></div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Lead Generated By</span>
                <span>{employeeNames[previewLead.original_generator_id]?.name ?? "Generator"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Assigned To</span>
                <span>{employeeNames[previewLead.current_handler_id]?.name ?? "Owner"}</span>
              </div>
            </div>

            {canUpdate && !previewLead.archived_at ? (
              <div className="space-y-2 border-t border-border pt-4">
                <p className="font-semibold text-foreground">Quick Log Connected Call</p>
                <Textarea
                  placeholder="Call notes..."
                  value={quickCallNote}
                  onChange={(e) => setQuickCallNote(e.target.value)}
                />
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={busy} onClick={() => handleQuickLogCall(previewLead)}>
                    <PhoneCall className="h-4 w-4" /> {busy ? "Logging..." : "Log Call Activity"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const target = previewLead;
                      setPreviewLead(null);
                      setArchiveTarget({ ids: [target.id], label: target.lead_code });
                    }}
                  >
                    <Archive className="h-4 w-4" /> Archive
                  </Button>
                </div>
              </div>
            ) : null}

            <div className="border-t border-border pt-4">
              <ButtonLink href={routes.lead({ id: previewLead.id, code: previewLead.lead_code })} variant="secondary" className="w-full">View Full Lead</ButtonLink>
            </div>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
