"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Archive, Plus, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import type { ProjectLinkedService } from "@esperance/ba";
import { WORK_TYPES, type ProjectStatus } from "@esperance/ba/shared";
import { Button, Drawer, FormField, Input, SelectNative, Textarea } from "@/components/ui/primitives";
import { SearchSelect, type SearchSelectOption } from "@/components/forms/search-select";
import { allocateProjectTemplateTasksAction } from "@/features/services/actions";
import { callAction } from "@/lib/action-result";
import {
  addProjectTaskAction,
  archiveProjectAction,
  changeProjectStatusAction,
  createProjectAction
} from "./actions";

export const PROJECT_STATUS_UI: Record<ProjectStatus, { label: string; tone: "neutral" | "info" | "warning" | "success" | "danger" | "purple" | "emerald" }> = {
  planning: { label: "Planning", tone: "neutral" },
  active: { label: "Active", tone: "info" },
  in_review: { label: "In Review", tone: "purple" },
  delivered: { label: "Delivered", tone: "success" },
  completed: { label: "Completed", tone: "emerald" },
  on_hold: { label: "On Hold", tone: "warning" },
  cancelled: { label: "Cancelled", tone: "danger" }
};

const TRANSITION_VERBS: Partial<Record<ProjectStatus, string>> = {
  active: "Start / resume",
  in_review: "Send to review",
  delivered: "Record delivery",
  completed: "Complete project",
  on_hold: "Put on hold",
  cancelled: "Cancel project"
};

function workTypeLabel(t: string) {
  return t.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function NewProjectButton() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [client, setClient] = React.useState<SearchSelectOption | null>(null);
  const [deal, setDeal] = React.useState<SearchSelectOption | null>(null);
  const [manager, setManager] = React.useState<SearchSelectOption | null>(null);
  const [name, setName] = React.useState("");
  const [scope, setScope] = React.useState("");
  const [requirements, setRequirements] = React.useState("");
  const [deliverables, setDeliverables] = React.useState("");
  const [startDate, setStartDate] = React.useState("");
  const [dueDate, setDueDate] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const id = React.useId();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!client) {
      toast.error("Choose the client for this project.");
      return;
    }
    setSaving(true);
    try {
      const created = await callAction(
        createProjectAction({
          clientId: client.value,
          dealId: deal?.value ?? null,
          managerId: manager?.value ?? null,
          name,
          scopeSummary: scope || null,
          requirementsSummary: requirements || null,
          deliverablesSummary: deliverables || null,
          startDate: startDate || null,
          dueDate: dueDate || null
        })
      );
      toast.success("Project created.");
      setOpen(false);
      router.push(`/projects/${created.id}`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus aria-hidden="true" /> New project
      </Button>
      <Drawer open={open} onClose={() => setOpen(false)} title="New project" description="Projects group the delivery work for a client." size="lg">
        <form onSubmit={submit} className="space-y-4">
          <FormField label="Client" htmlFor={`${id}-client`} required>
            <SearchSelect id={`${id}-client`} kind="client" value={client} onChange={setClient} />
          </FormField>
          <FormField label="Won deal (optional)" htmlFor={`${id}-deal`} hint="Link the deal this project delivers. Only won deals are accepted.">
            <SearchSelect id={`${id}-deal`} kind="deal" value={deal} onChange={setDeal} />
          </FormField>
          <FormField label="Project name" htmlFor={`${id}-name`} required>
            <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} required />
          </FormField>
          <FormField label="Project manager" htmlFor={`${id}-pm`} hint="Leave empty to manage it yourself.">
            <SearchSelect id={`${id}-pm`} kind="employee" value={manager} onChange={setManager} placeholder="Myself" />
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Start date" htmlFor={`${id}-start`}>
              <Input id={`${id}-start`} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </FormField>
            <FormField label="Due date" htmlFor={`${id}-due`}>
              <Input id={`${id}-due`} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </FormField>
          </div>
          <FormField label="Approved scope" htmlFor={`${id}-scope`}>
            <Textarea id={`${id}-scope`} value={scope} onChange={(e) => setScope(e.target.value)} rows={3} maxLength={5000} />
          </FormField>
          <FormField label="Requirements" htmlFor={`${id}-req`}>
            <Textarea id={`${id}-req`} value={requirements} onChange={(e) => setRequirements(e.target.value)} rows={3} maxLength={5000} />
          </FormField>
          <FormField label="Deliverables" htmlFor={`${id}-del`}>
            <Textarea id={`${id}-del`} value={deliverables} onChange={(e) => setDeliverables(e.target.value)} rows={3} maxLength={5000} />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" loading={saving} disabled={name.trim().length < 2}>
              Create project
            </Button>
          </div>
        </form>
      </Drawer>
    </>
  );
}

export function ProjectStatusControls({ projectId, transitions }: { projectId: string; transitions: ProjectStatus[] }) {
  const router = useRouter();
  const [target, setTarget] = React.useState<ProjectStatus | null>(null);
  const [note, setNote] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const needsNote = target === "delivered" || target === "cancelled";

  if (!transitions.length) return null;

  async function apply(status: ProjectStatus, withNote?: string) {
    setSaving(true);
    try {
      await callAction(changeProjectStatusAction(projectId, { status, note: withNote ?? null }));
      toast.success(`Project moved to ${PROJECT_STATUS_UI[status].label}.`);
      setTarget(null);
      setNote("");
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {transitions.map((s) => (
          <Button
            key={s}
            size="sm"
            variant={s === "cancelled" ? "ghost" : "outline"}
            disabled={saving}
            onClick={() => (s === "delivered" || s === "cancelled" ? setTarget(s) : apply(s))}
          >
            {TRANSITION_VERBS[s] ?? PROJECT_STATUS_UI[s].label}
          </Button>
        ))}
      </div>
      {target && needsNote ? (
        <div className="space-y-2 rounded-[8px] border border-border bg-card p-3">
          <FormField label={target === "delivered" ? "Delivery notes" : "Reason for cancelling"} htmlFor="project-status-note" required>
            <Textarea id="project-status-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setTarget(null)} disabled={saving}>
              Back
            </Button>
            <Button size="sm" variant={target === "cancelled" ? "danger" : "primary"} loading={saving} disabled={!note.trim()} onClick={() => apply(target, note)}>
              {target === "delivered" ? "Record delivery" : "Cancel project"}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function ProjectArchiveButton({ projectId, archived }: { projectId: string; archived: boolean }) {
  const router = useRouter();
  const [asking, setAsking] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  async function apply(next: boolean) {
    setSaving(true);
    try {
      await callAction(archiveProjectAction(projectId, next, next ? reason : undefined));
      toast.success(next ? "Project archived." : "Project restored.");
      setAsking(false);
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (archived) {
    return (
      <Button size="sm" variant="outline" onClick={() => apply(false)} loading={saving}>
        <RotateCcw aria-hidden="true" /> Restore
      </Button>
    );
  }
  return asking ? (
    <div className="flex flex-wrap items-end gap-2">
      <FormField label="Reason for archiving" htmlFor="project-archive-reason" required>
        <Input id="project-archive-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
      </FormField>
      <Button size="sm" variant="outline" onClick={() => setAsking(false)} disabled={saving}>
        Back
      </Button>
      <Button size="sm" variant="danger" onClick={() => apply(true)} loading={saving} disabled={!reason.trim()}>
        Archive
      </Button>
    </div>
  ) : (
    <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>
      <Archive aria-hidden="true" /> Archive
    </Button>
  );
}

export function AddProjectTaskForm({
  projectId,
  services = []
}: {
  projectId: string;
  services?: ProjectLinkedService[];
}) {
  const router = useRouter();
  const [title, setTitle] = React.useState("");
  const [owner, setOwner] = React.useState<SearchSelectOption | null>(null);
  const [workType, setWorkType] = React.useState<string>("client_work");
  const [serviceId, setServiceId] = React.useState<string>(services[0]?.serviceId ?? "");
  const [dueDate, setDueDate] = React.useState("");
  const [priority, setPriority] = React.useState("medium");
  const [description, setDescription] = React.useState("");
  const [criteria, setCriteria] = React.useState("");
  const [reviewRequired, setReviewRequired] = React.useState(true);
  const [reviewer, setReviewer] = React.useState<SearchSelectOption | null>(null);
  const [saving, setSaving] = React.useState(false);
  const id = React.useId();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!owner) {
      toast.error("Choose who will do this work.");
      return;
    }
    if (reviewRequired && !reviewer) {
      toast.error("Choose who will review this work.");
      return;
    }
    setSaving(true);
    try {
      await callAction(
        addProjectTaskAction(projectId, {
          title,
          ownerId: owner.value,
          serviceId: serviceId || null,
          workType,
          priority,
          dueDate: dueDate || null,
          description: description || null,
          acceptanceCriteria: criteria || null,
          reviewRequired,
          reviewerId: reviewRequired ? reviewer?.value ?? null : null
        })
      );
      toast.success("Work assigned. It is on the assignee's board and planner.");
      setTitle("");
      setDescription("");
      setCriteria("");
      setOwner(null);
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-[8px] border border-border bg-card p-3" aria-label="Assign project work">
      <FormField label="Task" htmlFor={`${id}-title`} required>
        <Input id={`${id}-title`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required />
      </FormField>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Assign to" htmlFor={`${id}-owner`} required>
          <SearchSelect id={`${id}-owner`} kind="employee" value={owner} onChange={setOwner} />
        </FormField>
        {services.some((s) => s.serviceId) ? (
          <FormField label="Linked Service" htmlFor={`${id}-service`}>
            <SelectNative id={`${id}-service`} value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
              <option value="">General project work</option>
              {services
                .filter((s): s is ProjectLinkedService & { serviceId: string } => Boolean(s.serviceId))
                .map((s) => (
                  <option key={s.id} value={s.serviceId}>
                    {s.serviceName} {s.serviceCode ? `(${s.serviceCode})` : ""}
                  </option>
                ))}
            </SelectNative>
          </FormField>
        ) : null}
        <FormField label="Work type" htmlFor={`${id}-type`}>
          <SelectNative id={`${id}-type`} value={workType} onChange={(e) => setWorkType(e.target.value)}>
            {WORK_TYPES.map((t) => (
              <option key={t} value={t}>
                {workTypeLabel(t)}
              </option>
            ))}
          </SelectNative>
        </FormField>
        <FormField label="Due date" htmlFor={`${id}-due`}>
          <Input id={`${id}-due`} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </FormField>
        <FormField label="Priority" htmlFor={`${id}-priority`}>
          <SelectNative id={`${id}-priority`} value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="none">None</option>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="critical">Critical</option>
          </SelectNative>
        </FormField>
      </div>
      <FormField label="Instructions" htmlFor={`${id}-desc`}>
        <Textarea id={`${id}-desc`} value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={5000} />
      </FormField>
      <FormField label="Acceptance criteria" htmlFor={`${id}-criteria`}>
        <Textarea id={`${id}-criteria`} value={criteria} onChange={(e) => setCriteria(e.target.value)} rows={2} maxLength={4000} />
      </FormField>
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input type="checkbox" checked={reviewRequired} onChange={(e) => setReviewRequired(e.target.checked)} />
        Needs review before it counts as done
      </label>
      {reviewRequired ? (
        <FormField label="Reviewer" htmlFor={`${id}-reviewer`} required>
          <SearchSelect id={`${id}-reviewer`} kind="employee" value={reviewer} onChange={setReviewer} />
        </FormField>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" size="sm" loading={saving} disabled={!title.trim()}>
          Assign work
        </Button>
      </div>
    </form>
  );
}

export function GenerateServiceTasksControl({
  projectId,
  services
}: {
  projectId: string;
  services: ProjectLinkedService[];
}) {
  const router = useRouter();
  const [owner, setOwner] = React.useState<SearchSelectOption | null>(null);
  const [serviceId, setServiceId] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const catalogServices = services.filter((s): s is ProjectLinkedService & { serviceId: string } => Boolean(s.serviceId));
  if (catalogServices.length === 0) return null;

  async function runGenerate() {
    setBusy(true);
    try {
      const res = await callAction(
        allocateProjectTemplateTasksAction(projectId, {
          ...(serviceId ? { serviceId } : {}),
          ...(owner?.value ? { defaultOwnerId: owner.value } : {})
        })
      );
      toast.success(
        `Generated ${res.created.length} task(s) from workflow templates${res.skipped ? ` (${res.skipped} already existed)` : ""}.`
      );
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to generate service tasks.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-end gap-2 rounded-[8px] border border-border bg-muted/40 p-3">
      <FormField label="Service Blueprint" className="min-w-[180px] flex-1">
        <SelectNative value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
          <option value="">All linked services ({catalogServices.length})</option>
          {catalogServices.map((s) => (
            <option key={s.id} value={s.serviceId}>
              {s.serviceName}
            </option>
          ))}
        </SelectNative>
      </FormField>
      <FormField label="Default Assignee (optional)" className="min-w-[190px] flex-1">
        <SearchSelect kind="employee" value={owner} onChange={setOwner} placeholder="Defaults to Project Manager" />
      </FormField>
      <Button type="button" size="sm" variant="secondary" loading={busy} onClick={runGenerate}>
        Generate Workflow Tasks
      </Button>
    </div>
  );
}
