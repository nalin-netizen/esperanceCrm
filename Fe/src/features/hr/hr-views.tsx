"use client";

import * as React from "react";
import Link from "next/link";
import { type ColumnDef } from "@tanstack/react-table";
import { Archive, Columns3, Pencil, Plus, Table2 } from "lucide-react";
import { toast } from "sonner";
import {
  createCandidateSchema,
  createJobOpeningSchema,
  formatDateTime,
  scheduleInterviewSchema,
  updateCandidateSchema,
  updateInterviewSchema,
  updateJobOpeningSchema,
  type CandidateStage
} from "@esperance/ba/shared";
import { PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { SearchSelect, type SearchSelectOption } from "@/components/forms/search-select";
import { DataTable } from "@/components/tables/data-table";
import { TableRowActions, type RowActionItem } from "@/components/tables/table-row-actions";
import { useListQueryState } from "@/components/tables/use-list-query-state";
import { Button, Card, CardContent, CardHeader, CardTitle, ConfirmDialog, Drawer, FormField, Input, SelectNative, Textarea, tabButtonClass } from "@/components/ui/primitives";
import {
  archiveCandidateAction,
  createCandidateAction,
  createJobOpeningAction,
  restoreCandidateAction,
  scheduleInterviewAction,
  updateCandidateAction,
  updateCandidateStageAction,
  updateInterviewAction,
  updateJobOpeningAction
} from "./actions";

import { callAction } from "@/lib/action-result";
import { uploadPrivateHrFile } from "./hr-file-helpers";
import { convertCandidateToOnboardingAction } from "./hrms-actions";
const CANDIDATE_STAGES: CandidateStage[] = ["applied", "screening", "interview", "offer", "joined", "rejected"];

type HrRow = Record<string, unknown>;

interface PageOf<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export function RecruitmentBoardView({
  view,
  openings = [],
  departments = [],
  board,
  tablePage,
  stageFilter,
  archivedOnly = false,
  search,
  interviews,
  interviewWhen,
  canManage
}: {
  view: "kanban" | "table";
  openings?: HrRow[];
  departments?: Array<{ id: string; name: string }>;
  /** Newest candidates per stage with exact per-stage totals (kanban view). */
  board: Array<{ stage: CandidateStage; items: HrRow[]; total: number }> | null;
  /** One database page of candidates (table view). */
  tablePage: PageOf<HrRow> | null;
  stageFilter: string;
  archivedOnly?: boolean;
  search: string;
  interviews: PageOf<HrRow>;
  interviewWhen: "upcoming" | "past";
  canManage: boolean;
}) {
  const listState = useListQueryState();
  const viewMode = view;
  const setViewMode = (mode: "kanban" | "table") =>
    listState.update(mode === "table" ? { view: "table" } : { view: null, stage: null, archived: null, q: null });
  // Drawer pickers search the database on demand (GET /api/pickers).
  const [openingOption, setOpeningOption] = React.useState<SearchSelectOption | null>(null);
  const [candidateOption, setCandidateOption] = React.useState<SearchSelectOption | null>(null);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [interviewDrawerOpen, setInterviewDrawerOpen] = React.useState(false);
  const [editingOpening, setEditingOpening] = React.useState<HrRow | null>(null);
  const [openingEditForm, setOpeningEditForm] = React.useState({
    title: "",
    department: "",
    location: "",
    openingsCount: "1",
    status: "open" as "open" | "paused" | "closed",
    description: ""
  });
  const [editingCand, setEditingCand] = React.useState<HrRow | null>(null);
  const [candEditForm, setCandEditForm] = React.useState({
    fullName: "",
    email: "",
    phone: "",
    source: "",
    notes: ""
  });
  const [archiveCandTarget, setArchiveCandTarget] = React.useState<HrRow | null>(null);
  const [restoreCandTarget, setRestoreCandTarget] = React.useState<HrRow | null>(null);
  const [editingInterview, setEditingInterview] = React.useState<HrRow | null>(null);
  const [intEditForm, setIntEditForm] = React.useState({
    status: "completed" as "scheduled" | "completed" | "cancelled" | "no_show",
    rating: "4",
    feedbackNotes: "",
    scheduledAt: ""
  });
  const [hrBusy, setHrBusy] = React.useState(false);
  const [openingTitle, setOpeningTitle] = React.useState("");
  const [candForm, setCandForm] = React.useState({
    fullName: "",
    email: "",
    phone: "",
    source: "LinkedIn"
  });
  const [resumeFile, setResumeFile] = React.useState<File | null>(null);
  const [interviewForm, setInterviewForm] = React.useState({
    roundName: "Technical Round 1",
    scheduledAt: ""
  });

  const addOpening = async (e: React.FormEvent) => {
    e.preventDefault();
    if (hrBusy) return;
    const parsed = createJobOpeningSchema.safeParse({ title: openingTitle });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Enter a valid job opening title.");
      return;
    }
    setHrBusy(true);
    try {
      await callAction(createJobOpeningAction({ title: parsed.data.title }));
      toast.success("Job opening created.");
      setOpeningTitle("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create opening");
    } finally {
      setHrBusy(false);
    }
  };

  const addCandidate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (hrBusy) return;
    if (!openingOption) {
      toast.error("Select a job opening.");
      return;
    }
    const parsed = createCandidateSchema.safeParse({
      jobOpeningId: openingOption.value,
      fullName: candForm.fullName,
      email: candForm.email,
      phone: candForm.phone || null,
      source: candForm.source || null
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Invalid candidate fields.");
      return;
    }
    setHrBusy(true);
    try {
      let resumeFileKey: string | undefined;
      let resumeFileId: string | null = null;
      if (resumeFile) {
        const uploaded = await uploadPrivateHrFile(resumeFile, "candidate_resume", parsed.data.jobOpeningId);
        if (!uploaded) return;
        resumeFileKey = uploaded.objectKey;
        resumeFileId = uploaded.fileId;
      }
      await callAction(createCandidateAction({
        jobOpeningId: parsed.data.jobOpeningId,
        fullName: parsed.data.fullName,
        email: parsed.data.email,
        phone: parsed.data.phone ?? undefined,
        source: parsed.data.source ?? undefined,
        resumeFileKey,
        resumeFileId
      }));
      toast.success("Candidate added.");
      setDrawerOpen(false);
      setCandForm((f) => ({ ...f, fullName: "", email: "", phone: "" }));
      setResumeFile(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to add candidate");
    } finally {
      setHrBusy(false);
    }
  };

  const addInterview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (hrBusy) return;
    const dt = interviewForm.scheduledAt ? new Date(interviewForm.scheduledAt) : new Date(NaN);
    if (Number.isNaN(dt.getTime())) {
      toast.error("Please select a valid interview date and time.");
      return;
    }
    if (!candidateOption) {
      toast.error("Select a candidate.");
      return;
    }
    const parsed = scheduleInterviewSchema.safeParse({
      candidateId: candidateOption.value,
      roundName: interviewForm.roundName,
      scheduledAt: dt.toISOString()
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Invalid interview details.");
      return;
    }
    setHrBusy(true);
    try {
      await callAction(scheduleInterviewAction(parsed.data));
      toast.success("Interview scheduled.");
      setInterviewDrawerOpen(false);
      setInterviewForm((f) => ({ ...f, scheduledAt: "" }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to schedule interview");
    } finally {
      setHrBusy(false);
    }
  };

  const changeStage = async (candidateId: string, stage: CandidateStage) => {
    if (hrBusy) return;
    setHrBusy(true);
    try {
      await callAction(updateCandidateStageAction(candidateId, stage));
      toast.success(`Candidate moved to ${stage}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update stage");
    } finally {
      setHrBusy(false);
    }
  };

  const candidateColumns: ColumnDef<HrRow>[] = [
    {
      accessorKey: "full_name",
      header: "Candidate",
      cell: ({ row }) => {
        const opening = row.original.opening as { title?: string } | null;
        return (
          <div>
            <p className="font-medium">{String(row.original.full_name)}</p>
            {opening?.title ? <p className="text-xs text-muted-foreground">{opening.title}</p> : null}
          </div>
        );
      }
    },
    { accessorKey: "email", header: "Email", cell: ({ row }) => String(row.original.email) },
    { accessorKey: "source", header: "Source", cell: ({ row }) => String(row.original.source || "—") },
    {
      accessorKey: "stage",
      header: "Stage",
      cell: ({ row }) =>
        canManage && !archivedOnly ? (
          <SelectNative
            aria-label={`Change stage for ${String(row.original.full_name)}`}
            value={String(row.original.stage)}
            disabled={hrBusy}
            onChange={(e) => changeStage(String(row.original.id), e.target.value as CandidateStage)}
            className="h-7 w-32 text-xs capitalize"
          >
            {CANDIDATE_STAGES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </SelectNative>
        ) : (
          <StatusBadge value={String(row.original.stage)} domain="candidate" />
        )
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      enableHiding: false,
      cell: ({ row }) => {
        if (!canManage) return null;
        const actions: RowActionItem[] = !archivedOnly
          ? [
              {
                key: "edit",
                kind: "edit",
                label: `Edit Candidate: ${String(row.original.full_name)}`,
                onClick: () => {
                  setEditingCand(row.original);
                  setCandEditForm({
                    fullName: String(row.original.full_name || ""),
                    email: String(row.original.email || ""),
                    phone: String(row.original.phone || ""),
                    source: String(row.original.source || ""),
                    notes: String(row.original.notes || "")
                  });
                }
              },
              {
                key: "archive",
                kind: "archive",
                label: "Archive Candidate",
                danger: true,
                secondary: true,
                onClick: () => setArchiveCandTarget(row.original)
              }
            ]
          : [
              {
                key: "restore",
                kind: "restore",
                label: `Restore Candidate: ${String(row.original.full_name)}`,
                onClick: () => setRestoreCandTarget(row.original)
              }
            ];
        return <TableRowActions actions={actions} />;
      }
    }
  ];

  const interviewColumns: ColumnDef<HrRow>[] = [
    {
      accessorKey: "scheduled_at",
      header: "Scheduled At",
      cell: ({ row }) => formatDateTime(String(row.original.scheduled_at))
    },
    {
      id: "candidate",
      header: "Candidate",
      cell: ({ row }) => {
        const cand = row.original.candidate as { full_name?: string } | null;
        return cand?.full_name ?? "—";
      }
    },
    { accessorKey: "round_name", header: "Round", cell: ({ row }) => String(row.original.round_name) },
    {
      accessorKey: "rating",
      header: "Rating",
      cell: ({ row }) => (row.original.rating ? `${String(row.original.rating)} / 5` : "—")
    },
    { accessorKey: "status", header: "Status", cell: ({ row }) => <StatusBadge value={String(row.original.status)} domain="meeting" /> },
    {
      id: "actions",
      header: "Feedback",
      cell: ({ row }) =>
        canManage ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setEditingInterview(row.original);
              setIntEditForm({
                status: (row.original.status as "scheduled" | "completed" | "cancelled" | "no_show") || "completed",
                rating: row.original.rating != null ? String(row.original.rating) : "4",
                feedbackNotes: String(row.original.feedback_notes || ""),
                scheduledAt: ""
              });
            }}
          >
            <Pencil className="h-4 w-4" /> Update Feedback
          </Button>
        ) : null
    }
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recruitment & Interviews"
        description="Track job openings, candidates, and interviews without exposing confidential employee data."
        actions={
          <>
            <Button variant={viewMode === "kanban" ? "secondary" : "outline"} size="sm" onClick={() => setViewMode("kanban")}>
              <Columns3 className="h-4 w-4" /> Kanban
            </Button>
            <Button variant={viewMode === "table" ? "secondary" : "outline"} size="sm" onClick={() => setViewMode("table")}>
              <Table2 className="h-4 w-4" /> Table
            </Button>
            {canManage ? (
              <>
                <Button size="sm" variant="outline" onClick={() => setInterviewDrawerOpen(true)}>
                  <Plus className="h-3.5 w-3.5" /> Schedule Interview
                </Button>
                <Button size="sm" onClick={() => setDrawerOpen(true)}>
                  <Plus className="h-3.5 w-3.5" /> Add Candidate
                </Button>
              </>
            ) : null}
          </>
        }
      />

      {canManage ? (
        <Card>
          <CardHeader><CardTitle>Job Openings ({openings.length})</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={addOpening} className="flex flex-wrap gap-2">
              <Input required placeholder="Role title (e.g. Enterprise BDM)" value={openingTitle} onChange={(e) => setOpeningTitle(e.target.value)} className="max-w-sm" />
              <Button type="submit" size="sm" disabled={hrBusy}><Plus className="h-3.5 w-3.5" /> {hrBusy ? "Creating..." : "Create Opening"}</Button>
            </form>
            {openings.length > 0 ? (
              <div className="divide-y divide-border rounded-[6px] border border-border text-xs">
                {openings.map((o) => (
                  <div key={String(o.id)} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div>
                      <span className="font-medium text-foreground">{String(o.title)}</span>
                      <span className="ml-2 text-muted-foreground">
                        {[o.department, o.location, `${String(o.openings_count || 1)} role(s)`].filter(Boolean).join(" · ")}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge value={String(o.status)} domain="job_opening" />
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setEditingOpening(o);
                          setOpeningEditForm({
                            title: String(o.title || ""),
                            department: String(o.department || ""),
                            location: String(o.location || ""),
                            openingsCount: String(o.openings_count || 1),
                            status: (o.status as "open" | "paused" | "closed") || "open",
                            description: String(o.description || "")
                          });
                        }}
                      >
                        <Pencil className="h-4 w-4" /> Edit
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {viewMode === "kanban" && board ? (
        <div
          aria-busy={listState.pending || undefined}
          className={`grid gap-3 transition-opacity md:grid-cols-3 lg:grid-cols-6 ${listState.pending ? "opacity-60" : ""}`}
        >
          {CANDIDATE_STAGES.map((stage) => {
            const column = board.find((col) => col.stage === stage);
            const stageRows = column?.items ?? [];
            const stageCount = column?.total ?? 0;
            return (
              <div key={stage} className="rounded-[8px] border border-border bg-muted p-3">
                <div className="mb-2 flex items-center justify-between text-xs font-semibold capitalize">
                  <span>{stage}</span>
                  <span className="tabular-nums text-muted-foreground">{stageCount.toLocaleString("en-IN")}</span>
                </div>
                <div className="space-y-2">
                  {stageRows.map((c) => (
                    <Card key={String(c.id)}>
                      <CardContent className="space-y-1.5 p-2.5 text-xs">
                        <p className="font-semibold">{String(c.full_name)}</p>
                        <p className="truncate text-xs text-muted-foreground">{String(c.email)}</p>
                        {canManage ? (
                          <div className="space-y-1.5">
                            <SelectNative
                              aria-label={`Change stage for ${String(c.full_name)}`}
                              value={String(c.stage)}
                              disabled={hrBusy}
                              onChange={(e) => changeStage(String(c.id), e.target.value as CandidateStage)}
                              className="h-7 text-xs"
                            >
                              {CANDIDATE_STAGES.map((s) => (
                                <option key={s} value={s}>{s}</option>
                              ))}
                            </SelectNative>
                            {c.stage === "offer" || c.stage === "interview" ? (
                              <Button
                                size="sm"
                                variant="outline"
                                className="w-full h-7 text-[11px]"
                                disabled={hrBusy}
                                onClick={async () => {
                                  const res = await callAction(convertCandidateToOnboardingAction(String(c.id), {}));
                                  if (res) toast.success("Candidate converted to HR Onboarding draft (/hr/onboarding).");
                                }}
                              >
                                Convert to Onboarding
                              </Button>
                            ) : null}
                          </div>
                        ) : null}
                      </CardContent>
                    </Card>
                  ))}
                  {stageCount > stageRows.length ? (
                    <Link
                      href={`/hr?view=table&stage=${stage}`}
                      className="block rounded-[6px] px-2 py-1.5 text-center text-xs font-medium text-primary hover:bg-card"
                    >
                      Showing {stageRows.length} of {stageCount.toLocaleString("en-IN")} · View all
                    </Link>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : tablePage ? (
        <DataTable
          columns={candidateColumns}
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
          searchPlaceholder="Search candidate name or email..."
          emptyTitle="No candidates match your filters"
          emptyDescription="Clear the stage filter or search, or add a candidate to an opening."
          toolbarExtra={
            <div className="flex flex-wrap items-center gap-2">
              <SelectNative
                aria-label="Filter by stage"
                value={stageFilter}
                onChange={(e) => listState.update({ stage: e.target.value })}
                className="w-36 capitalize"
              >
                <option value="all">All stages</option>
                {CANDIDATE_STAGES.map((s) => (
                  <option key={s} value={s}>{s}</option>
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

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Interviews</CardTitle>
          <div className="flex gap-1.5" role="group" aria-label="Interview period">
            {(["upcoming", "past"] as const).map((when) => (
              <button
                key={when}
                type="button"
                aria-pressed={interviewWhen === when}
                onClick={() => listState.update({ iwhen: when === "upcoming" ? null : when }, { pageKey: "ipage" })}
                className={tabButtonClass(interviewWhen === when, "capitalize")}
              >
                {when}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={interviewColumns}
            data={interviews.items}
            server={{
              total: interviews.total,
              page: interviews.page,
              pageSize: interviews.pageSize,
              pending: listState.pending,
              pageKey: "ipage",
              pageSizeKey: "ipsize",
              onPageChange: (p) => listState.update({ ipage: p }, { pageKey: "ipage" })
            }}
            emptyTitle={interviewWhen === "upcoming" ? "No upcoming interviews" : "No past interviews"}
            emptyDescription={
              interviewWhen === "upcoming" && canManage
                ? "Use Schedule Interview to book the next round with a candidate."
                : "Interviews appear here once they are scheduled."
            }
          />
        </CardContent>
      </Card>

      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title="Add Candidate">
        <form onSubmit={addCandidate} className="space-y-4">
          <FormField label="Job Opening" required>
            <SearchSelect
              kind="job_opening"
              ariaLabel="Job opening"
              value={openingOption}
              onChange={setOpeningOption}
              placeholder="Search opening title or department..."
            />
          </FormField>
          <FormField label="Full Name" required><Input required value={candForm.fullName} onChange={(e) => setCandForm({ ...candForm, fullName: e.target.value })} /></FormField>
          <FormField label="Email" required><Input required type="email" value={candForm.email} onChange={(e) => setCandForm({ ...candForm, email: e.target.value })} /></FormField>
          <FormField label="Phone"><Input value={candForm.phone} onChange={(e) => setCandForm({ ...candForm, phone: e.target.value })} /></FormField>
          <FormField label="Source"><Input value={candForm.source} onChange={(e) => setCandForm({ ...candForm, source: e.target.value })} /></FormField>
          <FormField label="Resume (Stored in Private R2)"><Input type="file" accept=".pdf,.doc,.docx" onChange={(e) => setResumeFile(e.target.files?.[0] ?? null)} /></FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button variant="outline" onClick={() => setDrawerOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={hrBusy}>{hrBusy ? "Adding..." : "Add Candidate"}</Button>
          </div>
        </form>
      </Drawer>

      <Drawer open={interviewDrawerOpen} onClose={() => setInterviewDrawerOpen(false)} title="Schedule Candidate Interview">
        <form onSubmit={addInterview} className="space-y-4">
          <FormField label="Candidate" required>
            <SearchSelect
              kind="candidate"
              ariaLabel="Candidate"
              value={candidateOption}
              onChange={setCandidateOption}
              placeholder="Search candidate name or email..."
            />
          </FormField>
          <FormField label="Interview Round" required>
            <Input required value={interviewForm.roundName} onChange={(e) => setInterviewForm({ ...interviewForm, roundName: e.target.value })} />
          </FormField>
          <FormField label="Scheduled Date & Time" required>
            <Input required type="datetime-local" value={interviewForm.scheduledAt} onChange={(e) => setInterviewForm({ ...interviewForm, scheduledAt: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button variant="outline" onClick={() => setInterviewDrawerOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={hrBusy}>{hrBusy ? "Scheduling..." : "Schedule Interview"}</Button>
          </div>
        </form>
      </Drawer>

      {/* Edit Job Opening Drawer */}
      <Drawer open={Boolean(editingOpening)} onClose={() => setEditingOpening(null)} title="Edit Job Opening">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!editingOpening || hrBusy) return;
            const parsed = updateJobOpeningSchema.safeParse({
              title: openingEditForm.title,
              department: openingEditForm.department || null,
              location: openingEditForm.location || null,
              openingsCount: Number(openingEditForm.openingsCount),
              status: openingEditForm.status,
              description: openingEditForm.description || null
            });
            if (!parsed.success) {
              toast.error(parsed.error.issues[0]?.message || "Invalid opening details.");
              return;
            }
            setHrBusy(true);
            try {
              await callAction(updateJobOpeningAction(String(editingOpening.id), parsed.data));
              toast.success("Job opening updated.");
              setEditingOpening(null);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Unable to update opening");
            } finally {
              setHrBusy(false);
            }
          }}
          className="space-y-4"
        >
          <FormField label="Job Title" required><Input required value={openingEditForm.title} onChange={(e) => setOpeningEditForm({ ...openingEditForm, title: e.target.value })} /></FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Department">
              <SelectNative value={openingEditForm.department} onChange={(e) => setOpeningEditForm({ ...openingEditForm, department: e.target.value })}>
                <option value="">Select department...</option>
                {openingEditForm.department && !departments.some((d) => d.name === openingEditForm.department) ? (
                  <option value={openingEditForm.department}>{openingEditForm.department}</option>
                ) : null}
                {departments.map((d) => (
                  <option key={d.id} value={d.name}>{d.name}</option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Location"><Input value={openingEditForm.location} onChange={(e) => setOpeningEditForm({ ...openingEditForm, location: e.target.value })} /></FormField>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Openings Count"><Input type="number" min={1} value={openingEditForm.openingsCount} onChange={(e) => setOpeningEditForm({ ...openingEditForm, openingsCount: e.target.value })} /></FormField>
            <FormField label="Status">
              <SelectNative value={openingEditForm.status} onChange={(e) => setOpeningEditForm({ ...openingEditForm, status: e.target.value as "open" | "paused" | "closed" })}>
                <option value="open">Open</option>
                <option value="paused">Paused</option>
                <option value="closed">Closed</option>
              </SelectNative>
            </FormField>
          </div>
          <FormField label="Description"><Textarea value={openingEditForm.description} onChange={(e) => setOpeningEditForm({ ...openingEditForm, description: e.target.value })} /></FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setEditingOpening(null)}>Cancel</Button>
            <Button type="submit" disabled={hrBusy}>{hrBusy ? "Saving..." : "Save Opening"}</Button>
          </div>
        </form>
      </Drawer>

      {/* Edit Candidate Drawer */}
      <Drawer open={Boolean(editingCand)} onClose={() => setEditingCand(null)} title="Edit Candidate Profile">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!editingCand || hrBusy) return;
            const parsed = updateCandidateSchema.safeParse({
              fullName: candEditForm.fullName,
              email: candEditForm.email,
              phone: candEditForm.phone || null,
              source: candEditForm.source || null,
              notes: candEditForm.notes || null
            });
            if (!parsed.success) {
              toast.error(parsed.error.issues[0]?.message || "Invalid candidate details.");
              return;
            }
            setHrBusy(true);
            try {
              await callAction(updateCandidateAction(String(editingCand.id), parsed.data));
              toast.success("Candidate updated.");
              setEditingCand(null);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Unable to update candidate");
            } finally {
              setHrBusy(false);
            }
          }}
          className="space-y-4"
        >
          <FormField label="Full Name" required><Input required value={candEditForm.fullName} onChange={(e) => setCandEditForm({ ...candEditForm, fullName: e.target.value })} /></FormField>
          <FormField label="Email" required><Input type="email" required value={candEditForm.email} onChange={(e) => setCandEditForm({ ...candEditForm, email: e.target.value })} /></FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Phone"><Input value={candEditForm.phone} onChange={(e) => setCandEditForm({ ...candEditForm, phone: e.target.value })} /></FormField>
            <FormField label="Source"><Input value={candEditForm.source} onChange={(e) => setCandEditForm({ ...candEditForm, source: e.target.value })} /></FormField>
          </div>
          <FormField label="Recruiter Notes"><Textarea value={candEditForm.notes} onChange={(e) => setCandEditForm({ ...candEditForm, notes: e.target.value })} /></FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setEditingCand(null)}>Cancel</Button>
            <Button type="submit" disabled={hrBusy}>{hrBusy ? "Saving..." : "Save Candidate"}</Button>
          </div>
        </form>
      </Drawer>

      {/* Update Interview Feedback Drawer */}
      <Drawer open={Boolean(editingInterview)} onClose={() => setEditingInterview(null)} title="Update Interview & Feedback">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!editingInterview || hrBusy) return;
            let scheduledAtIso: string | undefined;
            if (intEditForm.scheduledAt) {
              const dt = new Date(intEditForm.scheduledAt);
              if (Number.isNaN(dt.getTime())) {
                toast.error("Please select a valid interview date and time.");
                return;
              }
              scheduledAtIso = dt.toISOString();
            }
            const parsed = updateInterviewSchema.safeParse({
              status: intEditForm.status,
              rating: intEditForm.rating ? Number(intEditForm.rating) : null,
              feedbackNotes: intEditForm.feedbackNotes || null,
              scheduledAt: scheduledAtIso
            });
            if (!parsed.success) {
              toast.error(parsed.error.issues[0]?.message || "Invalid interview details.");
              return;
            }
            setHrBusy(true);
            try {
              await callAction(updateInterviewAction(String(editingInterview.id), parsed.data));
              toast.success("Interview feedback updated.");
              setEditingInterview(null);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Unable to update interview");
            } finally {
              setHrBusy(false);
            }
          }}
          className="space-y-4"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Interview Status">
              <SelectNative value={intEditForm.status} onChange={(e) => setIntEditForm({ ...intEditForm, status: e.target.value as "scheduled" | "completed" | "cancelled" | "no_show" })}>
                <option value="scheduled">Scheduled</option>
                <option value="completed">Completed</option>
                <option value="no_show">No Show</option>
                <option value="cancelled">Cancelled</option>
              </SelectNative>
            </FormField>
            <FormField label="Rating (1-5)">
              <SelectNative value={intEditForm.rating} onChange={(e) => setIntEditForm({ ...intEditForm, rating: e.target.value })}>
                <option value="5">5 - Strong Hire</option>
                <option value="4">4 - Hire</option>
                <option value="3">3 - Neutral</option>
                <option value="2">2 - Below Bar</option>
                <option value="1">1 - Do Not Hire</option>
              </SelectNative>
            </FormField>
          </div>
          <FormField label="Reschedule Date & Time (Optional)">
            <Input type="datetime-local" value={intEditForm.scheduledAt} onChange={(e) => setIntEditForm({ ...intEditForm, scheduledAt: e.target.value })} />
          </FormField>
          <FormField label="Interviewer Feedback Notes">
            <Textarea value={intEditForm.feedbackNotes} onChange={(e) => setIntEditForm({ ...intEditForm, feedbackNotes: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setEditingInterview(null)}>Cancel</Button>
            <Button type="submit" disabled={hrBusy}>{hrBusy ? "Saving..." : "Save Feedback"}</Button>
          </div>
        </form>
      </Drawer>

      <ReasonDialog
        open={Boolean(archiveCandTarget)}
        title={`Archive Candidate ${String(archiveCandTarget?.full_name ?? "")}`}
        description="Removes candidate from active hiring boards while retaining interview history."
        confirmLabel="Archive Candidate"
        confirmVariant="danger"
        busy={hrBusy}
        onClose={() => setArchiveCandTarget(null)}
        onConfirm={async (reason) => {
          if (!archiveCandTarget) return;
          setHrBusy(true);
          try {
            await callAction(archiveCandidateAction(String(archiveCandTarget.id), reason));
            toast.success("Candidate archived.");
            setArchiveCandTarget(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Unable to archive candidate");
          } finally {
            setHrBusy(false);
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(restoreCandTarget)}
        title={`Restore ${String(restoreCandTarget?.full_name ?? "")}?`}
        description="Returns this candidate to the hiring pipeline."
        confirmLabel="Restore Candidate"
        busy={hrBusy}
        onClose={() => setRestoreCandTarget(null)}
        onConfirm={async () => {
          if (!restoreCandTarget || hrBusy) return;
          setHrBusy(true);
          try {
            await callAction(restoreCandidateAction(String(restoreCandTarget.id)));
            toast.success("Candidate restored.");
            setRestoreCandTarget(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Unable to restore candidate");
          } finally {
            setHrBusy(false);
          }
        }}
      />
    </div>
  );
}
