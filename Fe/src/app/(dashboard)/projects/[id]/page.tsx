import { cache } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import {
  EntityCommentService,
  ProjectService,
  ReminderService,
  routes,
  WORK_ITEM_LIST_LABELS,
  WORK_REVIEW_STATUS_LABELS
} from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/kpi-card";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, ProgressBar } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button-link";
import { RecordCrumb } from "@/components/layout/record-crumb";
import { RecordUnavailable, toRecordLoadFailure, type RecordLoad } from "@/lib/record-page";
import { CommentPanel } from "@/features/collaboration/comment-panel";
import { RecordReminders } from "@/features/collaboration/reminders";
import {
  AddProjectTaskForm,
  GenerateServiceTasksControl,
  PROJECT_STATUS_UI,
  ProjectArchiveButton,
  ProjectStatusControls
} from "@/features/collaboration/projects";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };
type ProjectDetail = Awaited<ReturnType<typeof ProjectService.get>>;

const loadProject = cache(async (id: string): Promise<RecordLoad<ProjectDetail>> => {
  const ctx = await requirePageAccess("/projects/[id]");
  try {
    return { status: "ok", data: await ProjectService.get(ctx, id), viaLegacyId: false };
  } catch (err) {
    return toRecordLoadFailure(err);
  }
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const result = await loadProject(id);
  return { title: result.status === "ok" ? `${result.data.name} | Projects` : "Project" };
}

export default async function ProjectDetailPage({ params }: Params) {
  const { id } = await params;
  const result = await loadProject(id);
  if (result.status !== "ok") {
    return <RecordUnavailable status={result.status} backHref="/projects" backLabel="Back to Projects" />;
  }
  const p = result.data;
  const ctx = await requirePageAccess("/projects/[id]");
  const [comments, reminders] = await Promise.all([
    EntityCommentService.list(ctx, { entityType: "project", entityId: p.id }),
    ReminderService.list(ctx, { view: "mine", status: "open", entityType: "project", entityId: p.id })
  ]);
  const ui = PROJECT_STATUS_UI[p.status];
  const archived = Boolean(p.archivedAt);
  const closed = p.status === "completed" || p.status === "cancelled";

  return (
    <div className="space-y-6">
      <RecordCrumb title={p.name} />
      <PageHeader
        title={p.name}
        description={`${p.projectCode} · ${p.clientName} · managed by ${p.managerName}`}
        actions={
          <>
            <ButtonLink href="/projects" variant="ghost" size="sm">
              <ArrowLeft className="h-4 w-4" /> Back to Projects
            </ButtonLink>
            {p.canManage ? <ProjectArchiveButton projectId={p.id} archived={archived} /> : null}
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Status</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={ui.tone}>{ui.label}</Badge>
                {archived ? <Badge tone="neutral">Archived</Badge> : null}
                {p.services.map((s) => (
                  <Badge key={s.id} tone="info">
                    {s.serviceCode ? `${s.serviceCode} · ` : ""}{s.serviceName}
                  </Badge>
                ))}
              </div>
              {p.stats.progress !== null ? (
                <div className="space-y-1">
                  <ProgressBar value={p.stats.progress} label={`${p.stats.done} of ${p.stats.total} tasks done`} />
                  <p className="text-xs text-muted-foreground">
                    {p.stats.done}/{p.stats.total} tasks done · {p.stats.open} open
                    {p.stats.overdue ? ` · ${p.stats.overdue} overdue` : ""}
                    {p.stats.awaitingReview ? ` · ${p.stats.awaitingReview} awaiting review` : ""}
                    {p.stats.changesRequested ? ` · ${p.stats.changesRequested} with changes requested` : ""}
                  </p>
                </div>
              ) : null}
              {p.canManage && !archived ? <ProjectStatusControls projectId={p.id} transitions={p.allowedTransitions} /> : null}
              {p.deliveryNotes ? (
                <div>
                  <p className="text-xs font-medium text-muted-foreground">Delivery notes</p>
                  <p className="whitespace-pre-wrap text-sm text-secondary-foreground">{p.deliveryNotes}</p>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Work</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {p.tasks.length === 0 ? (
                <EmptyState compact title="No work yet" description={p.canManage ? "Assign the first task below." : "You have no work on this project."} />
              ) : (
                <ul className="divide-y divide-border rounded-[8px] border border-border">
                  {p.tasks.map((t) => (
                    <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground">{t.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {p.taskOwnerNames[t.ownerId] ?? "Unknown"}
                          {t.dueDate ? ` · due ${t.dueDate}` : ""}
                          {t.reviewRequired ? ` · ${WORK_REVIEW_STATUS_LABELS[t.reviewStatus]}` : ""}
                        </p>
                      </div>
                      <Badge tone={t.listKey === "done" ? "success" : t.listKey === "blocked" ? "danger" : "neutral"}>
                        {WORK_ITEM_LIST_LABELS[t.listKey]}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
              {p.canManage && !archived && !closed ? (
                <>
                  <GenerateServiceTasksControl projectId={p.id} services={p.services} />
                  <AddProjectTaskForm projectId={p.id} services={p.services} />
                </>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-6">
              <CommentPanel entityType="project" entityId={p.id} initialComments={comments} />
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="h-fit">
            <CardHeader>
              <CardTitle>Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <Row label="Project ID">
                <span className="font-mono">{p.projectCode}</span>
              </Row>
              <Row label="Client">
                <Link href={routes.client(p.clientId)} className="hover:underline">
                  {p.clientName}
                </Link>
              </Row>
              <Row label="Project manager">{p.managerName}</Row>
              <Row label="Start">{p.startDate ?? "—"}</Row>
              <Row label="Due">{p.dueDate ?? "—"}</Row>
              {p.completedAt ? <Row label="Completed">{p.completedAt.slice(0, 10)}</Row> : null}
              <Section title="Scope" text={p.scopeSummary} />
              <Section title="Requirements" text={p.requirementsSummary} />
              <Section title="Deliverables" text={p.deliverablesSummary} />
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <RecordReminders entityType="project" entityId={p.id} initialReminders={reminders} allowOwnerPick={p.canManage} />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words text-right">{children}</span>
    </div>
  );
}

function Section({ title, text }: { title: string; text: string | null }) {
  if (!text) return null;
  return (
    <div className="border-t border-border pt-3">
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      <p className="mt-1 whitespace-pre-wrap text-secondary-foreground">{text}</p>
    </div>
  );
}
