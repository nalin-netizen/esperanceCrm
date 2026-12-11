import type { Metadata } from "next";
import Link from "next/link";
import { FolderKanban } from "lucide-react";
import { canPerform, ProjectService, type ProjectStatus } from "@esperance/ba";
import { PageHeader } from "@/components/shared/kpi-card";
import { Badge, EmptyState, ProgressBar } from "@/components/ui/primitives";
import { requirePageAccess } from "@/lib/supabase/server";
import { firstParam } from "@/lib/list-params";
import { cn } from "@/lib/utils";
import { NewProjectButton, PROJECT_STATUS_UI } from "@/features/collaboration/projects";

export const metadata: Metadata = { title: "Projects" };
export const dynamic = "force-dynamic";

const FILTERS = [
  { key: "open", label: "Open" },
  { key: "completed", label: "Completed" },
  { key: "cancelled", label: "Cancelled" },
  { key: "all", label: "All" },
  { key: "archived", label: "Archived" }
] as const;
type FilterKey = (typeof FILTERS)[number]["key"];

export default async function ProjectsPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requirePageAccess("/projects");
  const params = await searchParams;
  const raw = firstParam(params.status);
  const filter: FilterKey = FILTERS.some((f) => f.key === raw) ? (raw as FilterKey) : "open";
  const q = firstParam(params.q) ?? "";
  const projects = await ProjectService.list(ctx, {
    status: filter === "archived" ? "all" : (filter as ProjectStatus | "open" | "all"),
    archived: filter === "archived",
    q
  });
  const canCreate = canPerform(ctx.actor, "project:manage");

  const href = (key: FilterKey) => {
    const qs = new URLSearchParams({ status: key });
    if (q) qs.set("q", q);
    return `/projects?${qs.toString()}`;
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Projects"
        description="Client delivery projects. Project work is assigned as tasks that appear on each person's board and planner."
        actions={canCreate ? <NewProjectButton /> : undefined}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Project status" className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <Link
              key={f.key}
              href={href(f.key)}
              aria-current={f.key === filter ? "page" : undefined}
              className={cn(
                "rounded-[6px] border px-3 py-1.5 text-sm font-medium",
                f.key === filter ? "border-[var(--primary)] bg-[var(--primary)]/10 text-foreground" : "border-border text-secondary-foreground hover:bg-[var(--hover-bg)]"
              )}
            >
              {f.label}
            </Link>
          ))}
        </nav>
        <form method="get" className="flex gap-2" role="search">
          <input type="hidden" name="status" value={filter} />
          <label htmlFor="project-search" className="sr-only">
            Search projects
          </label>
          <input
            id="project-search"
            name="q"
            defaultValue={q}
            placeholder="Search name or code"
            className="h-9 rounded-[6px] border border-border bg-card px-3 text-sm"
          />
        </form>
      </div>

      {projects.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title="No projects"
          description={canCreate ? "Create a project for a client to start assigning delivery work." : "Projects you manage or have work on appear here."}
        />
      ) : (
        <div className="overflow-x-auto rounded-[8px] border border-border bg-card">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Project</th>
                <th className="px-3 py-2 font-medium">Client</th>
                <th className="px-3 py-2 font-medium">Manager</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Progress</th>
                <th className="px-3 py-2 font-medium">Due</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {projects.map((p) => (
                <tr key={p.id} className="hover:bg-[var(--hover-bg)]">
                  <td className="px-3 py-2">
                    <Link href={`/projects/${p.id}`} className="font-medium text-foreground hover:underline">
                      {p.name}
                    </Link>
                    <p className="text-xs text-muted-foreground">{p.projectCode}</p>
                  </td>
                  <td className="px-3 py-2 text-secondary-foreground">{p.clientName}</td>
                  <td className="px-3 py-2 text-secondary-foreground">{p.managerName}</td>
                  <td className="px-3 py-2">
                    <Badge tone={PROJECT_STATUS_UI[p.status].tone}>{PROJECT_STATUS_UI[p.status].label}</Badge>
                  </td>
                  <td className="w-48 px-3 py-2">
                    {p.stats.progress === null ? (
                      <span className="text-xs text-muted-foreground">No tasks yet</span>
                    ) : (
                      <div className="space-y-1">
                        <ProgressBar value={p.stats.progress} label={`${p.stats.done} of ${p.stats.total} tasks done`} />
                        <p className="text-xs text-muted-foreground">
                          {p.stats.done}/{p.stats.total} done
                          {p.stats.overdue ? ` · ${p.stats.overdue} overdue` : ""}
                          {p.stats.awaitingReview ? ` · ${p.stats.awaitingReview} to review` : ""}
                        </p>
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-secondary-foreground">{p.dueDate ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
