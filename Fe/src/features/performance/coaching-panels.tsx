"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarClock, CheckCircle2, ClipboardList, Flag, MessageSquare, Plus, Target } from "lucide-react";
import {
  IMPROVEMENT_PLAN_STATUS_META,
  type ImprovementPlanStatus
} from "@esperance/ba/shared-core";
import type { PerformanceService } from "@esperance/ba";
import { callAction } from "@/lib/action-result";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Drawer,
  EmptyState,
  FormField,
  Input,
  SelectNative,
  Textarea,
  type BadgeTone
} from "@/components/ui/primitives";
import {
  addImprovementActionAction,
  createImprovementPlanAction,
  createPerformanceFeedbackAction,
  reportBlockerAction,
  respondToFeedbackAction,
  reviewBlockerAction,
  setKpiTargetAction,
  updateImprovementPlanAction
} from "./actions";

type Plans = Awaited<ReturnType<typeof PerformanceService.listImprovementPlans>>;
type Feedback = Awaited<ReturnType<typeof PerformanceService.listFeedback>>;
type Blockers = Awaited<ReturnType<typeof PerformanceService.listBlockers>>;
type KpiOption = { code: string; name: string };

function useSubmit() {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const run = React.useCallback(
    async (fn: () => Promise<unknown>, success: string) => {
      setPending(true);
      try {
        await fn();
        toast.success(success);
        router.refresh();
        return true;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Something went wrong.");
        return false;
      } finally {
        setPending(false);
      }
    },
    [router]
  );
  return { pending, run };
}

const todayIso = () => {
  const d = new Date(Date.now() + 5.5 * 3600_000);
  return d.toISOString().slice(0, 10);
};
const addDaysIso = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// ---------------------------------------------------------------------------
// Improvement plans
// ---------------------------------------------------------------------------

export function ImprovementPlansPanel({
  plans,
  employeeId,
  viewer,
  kpiOptions,
  suggestedKpiCode
}: {
  plans: Plans;
  employeeId: string;
  /** "employee" = the plan owner; "coach" = manager / admin in scope; "readonly" = view only. */
  viewer: "employee" | "coach" | "readonly";
  kpiOptions: KpiOption[];
  suggestedKpiCode?: string | null;
}) {
  const [creating, setCreating] = React.useState(false);
  return (
    <Card id="plans">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2"><ClipboardList className="h-4 w-4" aria-hidden="true" /> Development Plans</CardTitle>
        {viewer === "coach" ? (
          <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" /> New plan
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3">
        {plans.length === 0 ? (
          <EmptyState
            compact
            title="No development plans"
            description={viewer === "coach" ? "Create a plan with specific, measurable actions and a review date." : "Plans agreed with your manager will appear here."}
          />
        ) : (
          plans.map((plan) => <PlanItem key={plan.id} plan={plan} viewer={viewer} />)
        )}
      </CardContent>
      {viewer === "coach" ? (
        <CreatePlanDrawer
          open={creating}
          onClose={() => setCreating(false)}
          employeeId={employeeId}
          kpiOptions={kpiOptions}
          suggestedKpiCode={suggestedKpiCode ?? null}
        />
      ) : null}
    </Card>
  );
}

function PlanItem({ plan, viewer }: { plan: Plans[number]; viewer: "employee" | "coach" | "readonly" }) {
  const { pending, run } = useSubmit();
  const [feedback, setFeedback] = React.useState("");
  const [actionTitle, setActionTitle] = React.useState("");
  const [actionDue, setActionDue] = React.useState("");
  const meta = IMPROVEMENT_PLAN_STATUS_META[plan.status];
  const statusOptions: ImprovementPlanStatus[] =
    viewer === "employee" ? ["in_progress", "under_review"] : ["not_started", "in_progress", "under_review", "completed", "needs_revision"];

  return (
    <div className="rounded-[8px] border border-border p-3.5 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{plan.improvementArea}</p>
          <p className="mt-0.5 text-muted-foreground">
            {plan.startDate} → review {plan.reviewDate}
            {plan.managerName ? ` · with ${plan.managerName}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {plan.reviewOverdue ? (
            <Badge tone="orange">
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" /> Review overdue
            </Badge>
          ) : null}
          <Badge tone={meta.tone as BadgeTone}>{meta.label}</Badge>
        </div>
      </div>
      {plan.currentPerformance ? <p className="mt-2 text-muted-foreground">Current: {plan.currentPerformance}</p> : null}
      <p className="mt-1 text-foreground">Expected: {plan.expectedPerformance}</p>

      <div className="mt-3 space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="font-medium text-foreground">Actions</span>
          <span className="tabular-nums text-muted-foreground">{plan.progress}% complete</span>
        </div>
        {plan.actions.length === 0 ? <p className="text-muted-foreground">No actions yet.</p> : null}
        <ul className="space-y-1">
          {plan.actions.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-2">
              <span className={a.isCompleted ? "text-muted-foreground line-through" : "text-foreground"}>
                {a.isCompleted ? <CheckCircle2 className="mr-1 inline h-3.5 w-3.5 text-[var(--success)]" aria-hidden="true" /> : null}
                {a.title}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {a.dueDate ? <span className={a.isOverdue ? "text-[var(--orange)]" : "text-muted-foreground"}>{a.isOverdue ? "Overdue · " : ""}{a.dueDate}</span> : null}
                {a.workItemId ? (
                  <a href={`/board?card=${a.workItemId}`} className="font-medium text-primary hover:underline">Board</a>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {plan.employeeFeedback ? <p className="mt-3 rounded-[6px] bg-muted/50 p-2"><span className="font-medium">Employee: </span>{plan.employeeFeedback}</p> : null}
      {plan.managerFeedback ? <p className="mt-2 rounded-[6px] bg-muted/50 p-2"><span className="font-medium">Manager: </span>{plan.managerFeedback}</p> : null}

      {viewer !== "readonly" && plan.status !== "completed" ? (
        <div className="mt-3 space-y-2 border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor={`status-${plan.id}`}>Plan status</label>
            <SelectNative
              id={`status-${plan.id}`}
              className="h-8 w-auto text-xs"
              value=""
              disabled={pending}
              onChange={(e) => {
                const status = e.target.value as ImprovementPlanStatus;
                if (status) void run(() => callAction(updateImprovementPlanAction(plan.id, { status })), "Plan status updated.");
              }}
            >
              <option value="">Change status…</option>
              {statusOptions
                .filter((s) => s !== plan.status)
                .map((s) => (
                  <option key={s} value={s}>{IMPROVEMENT_PLAN_STATUS_META[s].label}</option>
                ))}
            </SelectNative>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              placeholder={viewer === "employee" ? "Add your update or feedback" : "Add manager feedback"}
              aria-label="Feedback"
              maxLength={2000}
            />
            <Button
              size="sm"
              variant="secondary"
              loading={pending}
              disabled={feedback.trim().length < 2}
              onClick={async () => {
                const payload = viewer === "employee" ? { employeeFeedback: feedback } : { managerFeedback: feedback };
                if (await run(() => callAction(updateImprovementPlanAction(plan.id, payload)), "Feedback saved.")) setFeedback("");
              }}
            >
              Save
            </Button>
          </div>
          {viewer === "coach" ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input value={actionTitle} onChange={(e) => setActionTitle(e.target.value)} placeholder="New action (creates a Board card)" aria-label="New action title" maxLength={200} />
              <Input type="date" value={actionDue} onChange={(e) => setActionDue(e.target.value)} aria-label="Action due date" className="sm:w-40" />
              <Button
                size="sm"
                variant="secondary"
                loading={pending}
                disabled={actionTitle.trim().length < 3}
                onClick={async () => {
                  const ok = await run(
                    () => callAction(addImprovementActionAction(plan.id, { title: actionTitle, dueDate: actionDue || null })),
                    "Action added to the employee's Board."
                  );
                  if (ok) {
                    setActionTitle("");
                    setActionDue("");
                  }
                }}
              >
                Add
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function CreatePlanDrawer({
  open,
  onClose,
  employeeId,
  kpiOptions,
  suggestedKpiCode
}: {
  open: boolean;
  onClose: () => void;
  employeeId: string;
  kpiOptions: KpiOption[];
  suggestedKpiCode: string | null;
}) {
  const { pending, run } = useSubmit();
  const start = todayIso();
  const [form, setForm] = React.useState({
    kpiCode: suggestedKpiCode ?? "",
    improvementArea: "",
    currentPerformance: "",
    expectedPerformance: "",
    startDate: start,
    reviewDate: addDaysIso(start, 14),
    actions: ["", "", ""]
  });
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <Drawer open={open} onClose={onClose} title="New development plan" description="Specific, measurable and achievable actions with a review date. Each action becomes a Board card for the employee.">
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await run(
            () =>
              callAction(
                createImprovementPlanAction({
                  employeeId,
                  kpiCode: form.kpiCode || null,
                  improvementArea: form.improvementArea,
                  currentPerformance: form.currentPerformance || null,
                  expectedPerformance: form.expectedPerformance,
                  startDate: form.startDate,
                  reviewDate: form.reviewDate,
                  actions: form.actions.filter((a) => a.trim().length > 0).map((title) => ({ title, dueDate: form.reviewDate }))
                })
              ),
            "Development plan shared with the employee."
          );
          if (ok) onClose();
        }}
      >
        <FormField label="Related KPI" htmlFor="plan-kpi">
          <SelectNative id="plan-kpi" value={form.kpiCode} onChange={(e) => set("kpiCode", e.target.value)}>
            <option value="">General (no specific KPI)</option>
            {kpiOptions.map((k) => (
              <option key={k.code} value={k.code}>{k.name}</option>
            ))}
          </SelectNative>
        </FormField>
        <FormField label="Improvement area" htmlFor="plan-area" required>
          <Input id="plan-area" value={form.improvementArea} onChange={(e) => set("improvementArea", e.target.value)} maxLength={200} required />
        </FormField>
        <FormField label="Current performance (facts)" htmlFor="plan-current" hint="Use verified figures, not opinions.">
          <Textarea id="plan-current" value={form.currentPerformance} onChange={(e) => set("currentPerformance", e.target.value)} maxLength={500} />
        </FormField>
        <FormField label="Expected performance" htmlFor="plan-expected" required>
          <Textarea id="plan-expected" value={form.expectedPerformance} onChange={(e) => set("expectedPerformance", e.target.value)} maxLength={500} required />
        </FormField>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Start date" htmlFor="plan-start" required>
            <Input id="plan-start" type="date" value={form.startDate} onChange={(e) => set("startDate", e.target.value)} required />
          </FormField>
          <FormField label="Review date" htmlFor="plan-review" required>
            <Input id="plan-review" type="date" value={form.reviewDate} min={form.startDate} onChange={(e) => set("reviewDate", e.target.value)} required />
          </FormField>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-xs font-medium text-foreground">Actions (optional, up to 3 here; more can be added later)</legend>
          {form.actions.map((a, i) => (
            <Input
              key={i}
              value={a}
              aria-label={`Action ${i + 1}`}
              placeholder={i === 0 ? "e.g. Complete overdue follow-ups by Friday" : "Another action"}
              maxLength={200}
              onChange={(e) => set("actions", form.actions.map((x, j) => (j === i ? e.target.value : x)))}
            />
          ))}
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={pending}>Create plan</Button>
        </div>
      </form>
    </Drawer>
  );
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

export function FeedbackPanel({
  items,
  employeeId,
  viewer
}: {
  items: Feedback;
  employeeId: string;
  viewer: "employee" | "coach" | "readonly";
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <Card id="feedback">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2"><MessageSquare className="h-4 w-4" aria-hidden="true" /> Feedback</CardTitle>
        {viewer === "coach" ? (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            <Plus aria-hidden="true" /> Give feedback
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3">
        {items.length === 0 ? (
          <EmptyState compact title="No feedback yet" description="Structured feedback from your manager appears here, and you can respond to it." />
        ) : (
          items.map((f) => <FeedbackItem key={f.id} item={f} canRespond={viewer === "employee"} />)
        )}
      </CardContent>
      {viewer === "coach" ? <FeedbackDrawer open={open} onClose={() => setOpen(false)} employeeId={employeeId} /> : null}
    </Card>
  );
}

function FeedbackItem({ item, canRespond }: { item: Feedback[number]; canRespond: boolean }) {
  const { pending, run } = useSubmit();
  const [response, setResponse] = React.useState("");
  const rows: Array<[string, string | null]> = [
    ["Strengths", item.strengths],
    ["Improvement area", item.improvementArea],
    ["Evidence", item.supportingEvidence],
    ["Expected outcome", item.expectedOutcome],
    ["Agreed action", item.agreedAction],
    ["Review date", item.reviewDate]
  ];
  return (
    <div className="rounded-[8px] border border-border p-3.5 text-xs">
      <p className="text-muted-foreground">{item.authorName} · {item.createdAt.slice(0, 10)}</p>
      <dl className="mt-2 space-y-1">
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className="grid grid-cols-[120px_minmax(0,1fr)] gap-2">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="text-foreground">{v}</dd>
            </div>
          ))}
      </dl>
      {item.employeeResponse ? (
        <p className="mt-2 rounded-[6px] bg-muted/50 p-2"><span className="font-medium">Response: </span>{item.employeeResponse}</p>
      ) : canRespond ? (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Input value={response} onChange={(e) => setResponse(e.target.value)} placeholder="Your response" aria-label="Your response" maxLength={2000} />
          <Button
            size="sm"
            variant="secondary"
            loading={pending}
            disabled={response.trim().length < 2}
            onClick={() => void run(() => callAction(respondToFeedbackAction(item.id, { response })), "Response shared with your manager.")}
          >
            Respond
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function FeedbackDrawer({ open, onClose, employeeId }: { open: boolean; onClose: () => void; employeeId: string }) {
  const { pending, run } = useSubmit();
  const [f, setF] = React.useState({ strengths: "", improvementArea: "", supportingEvidence: "", expectedOutcome: "", agreedAction: "", reviewDate: "" });
  const field = (key: keyof typeof f, label: string, hint?: string) => (
    <FormField label={label} htmlFor={`fb-${key}`} hint={hint}>
      <Textarea id={`fb-${key}`} value={f[key]} onChange={(e) => setF((s) => ({ ...s, [key]: e.target.value }))} maxLength={2000} />
    </FormField>
  );
  return (
    <Drawer open={open} onClose={onClose} title="Structured feedback" description="Specific, evidence-based and constructive. The employee is notified and can respond.">
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await run(
            () => callAction(createPerformanceFeedbackAction({ employeeId, ...f, reviewDate: f.reviewDate || null })),
            "Feedback shared."
          );
          if (ok) onClose();
        }}
      >
        {field("strengths", "Strengths")}
        {field("improvementArea", "Improvement area")}
        {field("supportingEvidence", "Supporting evidence", "Reference records, dates and figures.")}
        {field("expectedOutcome", "Expected outcome")}
        {field("agreedAction", "Agreed action")}
        <FormField label="Review date" htmlFor="fb-review">
          <Input id="fb-review" type="date" value={f.reviewDate} onChange={(e) => setF((s) => ({ ...s, reviewDate: e.target.value }))} />
        </FormField>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={pending}>Share feedback</Button>
        </div>
      </form>
    </Drawer>
  );
}

// ---------------------------------------------------------------------------
// Blockers
// ---------------------------------------------------------------------------

const BLOCKER_TYPES: Array<{ value: string; label: string }> = [
  { value: "waiting_for_client", label: "Waiting for client response" },
  { value: "pending_manager_approval", label: "Pending manager approval" },
  { value: "missing_requirements", label: "Missing requirements" },
  { value: "technical_issue", label: "Technical issue" },
  { value: "delayed_internal_handover", label: "Delayed internal handover" },
  { value: "unavailable_resources", label: "Unavailable resources" },
  { value: "other", label: "Other" }
];
const BLOCKER_LABEL = Object.fromEntries(BLOCKER_TYPES.map((b) => [b.value, b.label]));
const BLOCKER_STATUS_TONE: Record<string, BadgeTone> = { open: "warning", verified: "info", resolved: "success", dismissed: "neutral" };

export function BlockersPanel({
  items,
  viewer,
  kpiOptions
}: {
  items: Blockers;
  viewer: "employee" | "coach" | "readonly";
  kpiOptions: KpiOption[];
}) {
  const { pending, run } = useSubmit();
  const [form, setForm] = React.useState({ blockerType: "waiting_for_client", kpiCode: "", description: "" });
  return (
    <Card id="blockers">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Flag className="h-4 w-4" aria-hidden="true" /> Work Blockers</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        <p className="text-muted-foreground">
          Blockers are reviewed by your manager and considered during performance discussions. They are context, not excuses, and never change the recorded figures.
        </p>
        {items.length === 0 ? <p className="text-muted-foreground">No blockers reported.</p> : null}
        <ul className="space-y-2">
          {items.map((b) => (
            <li key={b.id} className="rounded-[8px] border border-border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-foreground">{BLOCKER_LABEL[b.blockerType] ?? b.blockerType}</span>
                <Badge tone={BLOCKER_STATUS_TONE[b.status] ?? "neutral"}>{b.status.charAt(0).toUpperCase() + b.status.slice(1)}</Badge>
              </div>
              <p className="mt-1 text-muted-foreground">{b.description}</p>
              {b.status === "open" && viewer === "coach" ? (
                <div className="mt-2 flex gap-2">
                  {(["verified", "resolved", "dismissed"] as const).map((s) => (
                    <Button key={s} size="sm" variant="ghost" disabled={pending} onClick={() => void run(() => callAction(reviewBlockerAction(b.id, { status: s })), "Blocker updated.")}>
                      {s === "verified" ? "Verify" : s === "resolved" ? "Resolved" : "Dismiss"}
                    </Button>
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        {viewer === "employee" ? (
          <form
            className="space-y-2 border-t border-border pt-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await run(
                () => callAction(reportBlockerAction({ ...form, kpiCode: form.kpiCode || null })),
                "Blocker reported to your manager."
              );
              if (ok) setForm((f) => ({ ...f, description: "" }));
            }}
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <SelectNative aria-label="Blocker type" value={form.blockerType} onChange={(e) => setForm((f) => ({ ...f, blockerType: e.target.value }))}>
                {BLOCKER_TYPES.map((b) => (
                  <option key={b.value} value={b.value}>{b.label}</option>
                ))}
              </SelectNative>
              <SelectNative aria-label="Affected KPI" value={form.kpiCode} onChange={(e) => setForm((f) => ({ ...f, kpiCode: e.target.value }))}>
                <option value="">Affected KPI (optional)</option>
                {kpiOptions.map((k) => (
                  <option key={k.code} value={k.code}>{k.name}</option>
                ))}
              </SelectNative>
            </div>
            <Textarea
              aria-label="Blocker description"
              placeholder="What is blocking the work, and since when?"
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              maxLength={1000}
              className="min-h-[64px]"
            />
            <div className="flex justify-end">
              <Button type="submit" size="sm" variant="secondary" loading={pending} disabled={form.description.trim().length < 5}>
                Report blocker
              </Button>
            </div>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Targets (Manager for reports; Admin for anyone)
// ---------------------------------------------------------------------------

export function TargetEditor({
  employeeId,
  metrics
}: {
  employeeId: string;
  metrics: Array<{
    code: string;
    name: string;
    unit: string;
    defaultTarget: number | null;
    defaultPeriod: string;
    versions: Array<{ id: string; scope: "employee" | "role"; value: number; period: string; effectiveFrom: string; effectiveTo: string | null; reason: string | null }>;
  }>;
}) {
  const { pending, run } = useSubmit();
  const nextMonth = (() => {
    const t = todayIso();
    const [y, m] = t.split("-").map(Number) as [number, number];
    return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  })();
  const [form, setForm] = React.useState({ kpiCode: metrics[0]?.code ?? "", value: "", period: "monthly", effectiveFrom: nextMonth, reason: "" });
  const selected = metrics.find((m) => m.code === form.kpiCode);

  return (
    <Card id="targets">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Target className="h-4 w-4" aria-hidden="true" /> Employee Targets</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        <p className="text-muted-foreground">
          New targets apply from their effective date only. Completed periods keep the targets that applied at the time. Every change is audited.
        </p>
        {selected ? (
          <div className="rounded-[6px] border border-border p-2.5">
            <p className="font-medium text-foreground">{selected.name}</p>
            <p className="text-muted-foreground">
              Default: {selected.defaultTarget ?? "not configured"} ({selected.defaultPeriod})
            </p>
            {selected.versions.length ? (
              <ul className="mt-1 space-y-0.5 text-muted-foreground">
                {selected.versions.slice(0, 5).map((v) => (
                  <li key={v.id}>
                    {v.scope === "employee" ? "Employee" : "Role"}: {v.value} {v.period} from {v.effectiveFrom}
                    {v.effectiveTo ? ` to ${v.effectiveTo}` : ""}
                    {v.reason ? ` — ${v.reason}` : ""}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run(
              () =>
                callAction(
                  setKpiTargetAction({
                    kpiCode: form.kpiCode,
                    scope: "employee",
                    userId: employeeId,
                    value: Number(form.value),
                    period: form.period,
                    effectiveFrom: form.effectiveFrom,
                    reason: form.reason
                  })
                ),
              "Target saved."
            );
            if (ok) setForm((f) => ({ ...f, value: "", reason: "" }));
          }}
        >
          <SelectNative aria-label="KPI" value={form.kpiCode} onChange={(e) => setForm((f) => ({ ...f, kpiCode: e.target.value }))} className="sm:col-span-2">
            {metrics.map((m) => (
              <option key={m.code} value={m.code}>{m.name}</option>
            ))}
          </SelectNative>
          <Input aria-label="Target value" type="number" min={0} step="any" placeholder={selected?.unit === "paise" ? "Value in paise" : "Target value"} value={form.value} onChange={(e) => setForm((f) => ({ ...f, value: e.target.value }))} required />
          <SelectNative aria-label="Target period" value={form.period} onChange={(e) => setForm((f) => ({ ...f, period: e.target.value }))}>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </SelectNative>
          <Input aria-label="Effective from" type="date" value={form.effectiveFrom} onChange={(e) => setForm((f) => ({ ...f, effectiveFrom: e.target.value }))} required />
          <Input aria-label="Reason for change" placeholder="Reason (required)" value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} maxLength={500} required />
          <div className="flex justify-end sm:col-span-2">
            <Button type="submit" size="sm" loading={pending} disabled={!form.value || form.reason.trim().length < 5}>
              Save target
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
