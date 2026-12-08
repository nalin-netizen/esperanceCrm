"use client";

import * as React from "react";
import { AlertTriangle, History, Target } from "lucide-react";
import { toast } from "sonner";
import {
  ALL_ROLES,
  KPI_CATALOG,
  ROLE_LABELS,
  formatInrFromPaise,
  type AppRole
} from "@esperance/ba/shared-core";
import type { PerformanceService } from "@esperance/ba";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  FormField,
  Input,
  SelectNative,
  Skeleton,
  Textarea
} from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import {
  getRoleTargetConfigurationAction,
  setRoleTargetAction,
  updateKpiConfigAction
} from "./actions";

type RoleConfig = Pick<
  Awaited<ReturnType<typeof PerformanceService.listTargetConfiguration>>,
  "role" | "canEditRoleTargets" | "metrics"
>;
type Metric = RoleConfig["metrics"][number];
type Version = Metric["versions"][number];

/** Roles that own at least one KPI, in the canonical role order (Admin has none). */
const KPI_ROLES: AppRole[] = ALL_ROLES.filter((r) => KPI_CATALOG.some((k) => k.roles.includes(r)));
const ROLES_BY_CODE = new Map(KPI_CATALOG.map((k) => [k.code, k.roles]));
const PERIODS = ["daily", "weekly", "monthly"] as const;

const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;
const nextMonthStart = (iso: string) => {
  const [y, m] = iso.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
};

function formatValue(value: number | null, unit: string) {
  if (value == null) return "Not configured";
  if (unit === "paise") return formatInrFromPaise(value);
  if (unit === "percent") return `${value}%`;
  if (unit === "hours") return `${value} h`;
  return value.toLocaleString("en-IN");
}

function currentRoleVersion(versions: Version[], today: string) {
  return versions.find((v) => v.scope === "role" && v.effectiveFrom <= today && (!v.effectiveTo || v.effectiveTo >= today));
}

type Draft = { weight: string; active: boolean };

export function PerformanceTargetSettings() {
  const [role, setRole] = React.useState<AppRole>(KPI_ROLES[0] ?? "sdr");
  const [config, setConfig] = React.useState<RoleConfig | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);
  const reload = React.useCallback(() => setReloadKey((k) => k + 1), []);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    callAction(getRoleTargetConfigurationAction(role))
      .then((data) => {
        if (!cancelled) setConfig(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "Unable to load KPI configuration.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [role, reloadKey]);

  const metrics = config?.role === role ? config.metrics : [];

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-end justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Target className="h-4 w-4" aria-hidden="true" /> Performance Targets & KPI Weights
            </CardTitle>
            <p className="mt-0.5 max-w-prose text-xs text-muted-foreground">
              Role-wide targets are effective-dated versions: a new target applies from its effective date, and completed
              periods keep the targets that applied at the time. Employee-specific targets override these. Every change is audited.
            </p>
          </div>
          <div className="w-full sm:w-80">
            <FormField label="Role" htmlFor="perf-settings-role">
              <SelectNative id="perf-settings-role" value={role} onChange={(e) => setRole(e.target.value as AppRole)}>
                {KPI_ROLES.map((r) => (
                  <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                ))}
              </SelectNative>
            </FormField>
          </div>
        </CardHeader>
      </Card>

      {loading && !metrics.length ? (
        <Card>
          <CardContent className="space-y-2 py-4">
            <Skeleton className="h-6 w-1/3" />
            <Skeleton className="h-24 w-full" />
          </CardContent>
        </Card>
      ) : loadError ? (
        <EmptyState title="Couldn't load KPI configuration" description={loadError} />
      ) : !metrics.length ? (
        <EmptyState title="No KPIs for this role" description="This role has no KPIs in the measurement catalog." />
      ) : (
        <>
          <KpiWeightsCard key={`w-${role}`} role={role} metrics={metrics} onSaved={reload} />
          <RoleTargetCard
            key={`t-${role}`}
            role={role}
            metrics={metrics}
            canEdit={config?.canEditRoleTargets ?? false}
            onSaved={reload}
          />
        </>
      )}
    </div>
  );
}

function KpiWeightsCard({ role, metrics, onSaved }: { role: AppRole; metrics: Metric[]; onSaved: () => void }) {
  const initial = React.useMemo(
    () => Object.fromEntries(metrics.map((m) => [m.code, { weight: String(m.weight ?? 0), active: m.active }])) as Record<string, Draft>,
    [metrics]
  );
  const [drafts, setDrafts] = React.useState<Record<string, Draft>>(initial);
  const [reason, setReason] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [openHistory, setOpenHistory] = React.useState<string | null>(null);
  const today = todayIst();

  React.useEffect(() => setDrafts(initial), [initial]);

  const changed = metrics.filter((m) => {
    const d = drafts[m.code];
    return d && (Number(d.weight) !== Number(m.weight ?? 0) || d.active !== m.active);
  });
  const draftTotal = metrics.reduce((s, m) => {
    const d = drafts[m.code];
    return d?.active ? s + (Number(d.weight) || 0) : s;
  }, 0);
  const savedTotal = metrics.reduce((s, m) => (m.active ? s + Number(m.weight ?? 0) : s), 0);
  const invalidWeight = metrics.some((m) => {
    const w = Number(drafts[m.code]?.weight);
    return drafts[m.code]?.weight === "" || !Number.isFinite(w) || w < 0 || w > 100;
  });
  const sharedChanged = changed.filter((m) => (ROLES_BY_CODE.get(m.code)?.length ?? 0) > 1);

  const save = async () => {
    if (saving || !changed.length) return;
    if (invalidWeight) {
      toast.error("Weights must be numbers between 0 and 100.");
      return;
    }
    if (reason.trim().length < 5) {
      toast.error("Give a reason of at least 5 characters.");
      return;
    }
    setSaving(true);
    let done = 0;
    try {
      for (const m of changed) {
        const d = drafts[m.code]!;
        const payload: Record<string, unknown> = { kpiCode: m.code, reason: reason.trim() };
        if (Number(d.weight) !== Number(m.weight ?? 0)) payload.weight = Number(d.weight);
        if (d.active !== m.active) payload.isActive = d.active;
        await callAction(updateKpiConfigAction(payload));
        done += 1;
      }
      toast.success(`Updated ${done} KPI${done === 1 ? "" : "s"}.`);
      setReason("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to update KPI configuration.";
      toast.error(done ? `Saved ${done} of ${changed.length}; then: ${msg}` : msg);
    } finally {
      setSaving(false);
      if (done) onSaved();
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>KPIs for {ROLE_LABELS[role]}</CardTitle>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Weight is each KPI&apos;s share of the overall score. Inactive KPIs are not tracked or scored.
        </p>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        <div
          role={draftTotal === 100 ? "status" : "alert"}
          className={
            draftTotal === 100
              ? "flex items-center gap-2 rounded-[6px] bg-muted/40 px-3 py-2 text-secondary-foreground"
              : "flex items-start gap-2 rounded-[6px] border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-amber-800 dark:text-amber-200"
          }
        >
          {draftTotal === 100 ? null : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          <span>
            Active weights total <strong className="tabular-nums">{draftTotal}%</strong>
            {draftTotal === 100
              ? "."
              : ` — they should add up to 100%. Overall scores for ${ROLE_LABELS[role]} will be skewed until they do.`}
            {changed.length && savedTotal !== draftTotal ? ` (saved: ${savedTotal}%)` : ""}
          </span>
        </div>

        <div className="relative overflow-x-auto rounded-[6px] border border-border">
          <table className="w-full min-w-[640px] text-left">
            <thead className="whitespace-nowrap bg-muted/40 text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">KPI</th>
                <th scope="col" className="px-3 py-2 font-medium">Weight %</th>
                <th scope="col" className="px-3 py-2 font-medium">Active</th>
                <th scope="col" className="px-3 py-2 font-medium">Default target</th>
                <th scope="col" className="px-3 py-2 font-medium">Current role target</th>
                <th scope="col" className="px-3 py-2 font-medium"><span className="sr-only">History</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {metrics.map((m) => {
                const d = drafts[m.code] ?? { weight: "0", active: true };
                const sharedWith = (ROLES_BY_CODE.get(m.code) ?? []).filter((r) => r !== role);
                const current = currentRoleVersion(m.versions, today);
                const roleVersions = m.versions.filter((v) => v.scope === "role");
                const isDirty = Number(d.weight) !== Number(m.weight ?? 0) || d.active !== m.active;
                return (
                  <React.Fragment key={m.code}>
                    <tr className={isDirty ? "bg-primary/5" : undefined}>
                      <td className="px-3 py-2 align-top">
                        <p className="font-medium text-foreground">{m.name}</p>
                        <p className="text-muted-foreground">
                          {m.direction === "lower_is_better" ? "Lower is better" : "Higher is better"} · {m.unit}
                        </p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {m.provisional ? <Badge tone="warning">Provisional</Badge> : null}
                          {sharedWith.length ? (
                            <Badge
                              tone="info"
                              className="h-auto whitespace-normal py-0.5 text-left"
                              title="Weight and active flag apply to every role that uses this KPI."
                            >
                              Shared with {sharedWith.map((r) => ROLE_LABELS[r]).join(", ")}
                            </Badge>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-3 py-2 align-top">
                        <Input
                          aria-label={`Weight for ${m.name}`}
                          type="number"
                          min={0}
                          max={100}
                          step="any"
                          className="h-8 w-20 tabular-nums"
                          value={d.weight}
                          onChange={(e) => setDrafts((p) => ({ ...p, [m.code]: { ...d, weight: e.target.value } }))}
                        />
                      </td>
                      <td className="px-3 py-2 align-top">
                        <label className="inline-flex cursor-pointer items-center gap-2 pt-1.5">
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-primary"
                            checked={d.active}
                            onChange={(e) => setDrafts((p) => ({ ...p, [m.code]: { ...d, active: e.target.checked } }))}
                          />
                          <span className="sr-only">Active: {m.name}</span>
                          <span aria-hidden="true" className="text-muted-foreground">{d.active ? "On" : "Off"}</span>
                        </label>
                      </td>
                      <td className="px-3 py-2 align-top tabular-nums">
                        {formatValue(m.defaultTarget, m.unit)}
                        <span className="text-muted-foreground"> / {m.defaultPeriod}</span>
                      </td>
                      <td className="px-3 py-2 align-top tabular-nums">
                        {current ? (
                          <>
                            {formatValue(current.value, m.unit)}
                            <span className="text-muted-foreground"> / {current.period}</span>
                            <p className="text-muted-foreground">since {current.effectiveFrom}</p>
                          </>
                        ) : (
                          <span className="text-muted-foreground">Uses default</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right align-top">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={`Target history for ${m.name} (${roleVersions.length})`}
                          aria-expanded={openHistory === m.code}
                          aria-controls={`history-${m.code}`}
                          disabled={!roleVersions.length}
                          onClick={() => setOpenHistory((c) => (c === m.code ? null : m.code))}
                        >
                          <History className="h-3.5 w-3.5" aria-hidden="true" /> {roleVersions.length}
                        </Button>
                      </td>
                    </tr>
                    {openHistory === m.code && roleVersions.length ? (
                      <tr id={`history-${m.code}`}>
                        <td colSpan={6} className="bg-muted/30 px-3 py-2">
                          <p className="mb-1 font-medium text-foreground">Target versions — {m.name}</p>
                          <ol className="space-y-1">
                            {roleVersions.map((v) => (
                              <li key={v.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-secondary-foreground">
                                <span className="tabular-nums font-medium text-foreground">{formatValue(v.value, m.unit)} / {v.period}</span>
                                <span className="tabular-nums">
                                  {v.effectiveFrom} → {v.effectiveTo ?? "open"}
                                </span>
                                {v === current ? <Badge tone="green">Current</Badge> : v.effectiveFrom > today ? <Badge tone="brand">Scheduled</Badge> : null}
                                {v.reason ? <span className="text-muted-foreground">— {v.reason}</span> : null}
                              </li>
                            ))}
                          </ol>
                        </td>
                      </tr>
                    ) : null}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>

        {sharedChanged.length ? (
          <p className="text-muted-foreground">
            Note: {sharedChanged.map((m) => m.name).join(", ")} {sharedChanged.length === 1 ? "is" : "are"} shared with other roles —
            changing {sharedChanged.length === 1 ? "it" : "them"} also changes those roles&apos; weight totals.
          </p>
        ) : null}

        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[240px] flex-1">
            <FormField label="Audit reason" htmlFor="kpi-weights-reason" required>
              <Input
                id="kpi-weights-reason"
                value={reason}
                maxLength={500}
                placeholder="Why are these weights changing?"
                onChange={(e) => setReason(e.target.value)}
              />
            </FormField>
          </div>
          <Button type="button" variant="outline" disabled={saving || !changed.length} onClick={() => setDrafts(initial)}>
            Discard
          </Button>
          <Button
            type="button"
            loading={saving}
            disabled={!changed.length || invalidWeight || reason.trim().length < 5}
            onClick={save}
          >
            {changed.length ? `Save ${changed.length} change${changed.length === 1 ? "" : "s"}` : "No changes"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function RoleTargetCard({
  role,
  metrics,
  canEdit,
  onSaved
}: {
  role: AppRole;
  metrics: Metric[];
  canEdit: boolean;
  onSaved: () => void;
}) {
  const today = todayIst();
  const currentMonth = monthStart(today);
  const [form, setForm] = React.useState(() => ({
    kpiCode: metrics[0]?.code ?? "",
    value: "",
    period: (metrics[0]?.defaultPeriod ?? "monthly") as string,
    effectiveFrom: nextMonthStart(today),
    reason: "",
    isCorrection: false
  }));
  const [saving, setSaving] = React.useState(false);
  const selected = metrics.find((m) => m.code === form.kpiCode);
  const backdated = form.effectiveFrom !== "" && form.effectiveFrom < currentMonth;
  const isMoney = selected?.unit === "paise";
  const numeric = Number(form.value);
  const valueValid = form.value !== "" && Number.isFinite(numeric) && numeric >= 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !selected) return;
    if (!valueValid) return toast.error("Enter a target of 0 or more.");
    if (form.reason.trim().length < 5) return toast.error("Give a reason of at least 5 characters.");
    if (backdated && !form.isCorrection) {
      return toast.error("This date is in a completed period. Tick “Authorized correction” to record it.");
    }
    setSaving(true);
    try {
      await callAction(
        setRoleTargetAction({
          kpiCode: selected.code,
          role,
          value: isMoney ? Math.round(numeric * 100) : numeric,
          period: form.period,
          effectiveFrom: form.effectiveFrom,
          reason: form.reason.trim(),
          isCorrection: backdated && form.isCorrection
        })
      );
      toast.success(`New ${ROLE_LABELS[role]} target for ${selected.name} saved.`);
      setForm((f) => ({ ...f, value: "", reason: "", isCorrection: false }));
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save target.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add a role target</CardTitle>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Creates a new version for every {ROLE_LABELS[role]} without an employee-specific target. The previous version
          ends the day before the new one starts; nothing is overwritten.
        </p>
      </CardHeader>
      <CardContent className="text-xs">
        {!canEdit ? (
          <p className="text-muted-foreground">Only Admin can change role-wide targets.</p>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <FormField label="KPI" htmlFor="role-target-kpi" required>
                <SelectNative
                  id="role-target-kpi"
                  value={form.kpiCode}
                  onChange={(e) => {
                    const m = metrics.find((x) => x.code === e.target.value);
                    setForm((f) => ({ ...f, kpiCode: e.target.value, period: m?.defaultPeriod ?? f.period }));
                  }}
                >
                  {metrics.map((m) => (
                    <option key={m.code} value={m.code}>{m.name}{m.active ? "" : " (inactive)"}</option>
                  ))}
                </SelectNative>
              </FormField>
              <FormField label={isMoney ? "Target (₹)" : selected?.unit === "percent" ? "Target (%)" : selected?.unit === "hours" ? "Target (hours)" : "Target"} htmlFor="role-target-value" required>
                <Input
                  id="role-target-value"
                  type="number"
                  min={0}
                  max={selected?.unit === "percent" ? 100 : undefined}
                  step="any"
                  inputMode="decimal"
                  value={form.value}
                  onChange={(e) => setForm((f) => ({ ...f, value: e.target.value }))}
                  required
                />
              </FormField>
              <FormField label="Period" htmlFor="role-target-period" required>
                <SelectNative id="role-target-period" value={form.period} onChange={(e) => setForm((f) => ({ ...f, period: e.target.value }))}>
                  {PERIODS.map((p) => (
                    <option key={p} value={p}>{p[0]!.toUpperCase() + p.slice(1)}</option>
                  ))}
                </SelectNative>
              </FormField>
              <FormField label="Effective from" htmlFor="role-target-from" required>
                <Input
                  id="role-target-from"
                  type="date"
                  value={form.effectiveFrom}
                  onChange={(e) => setForm((f) => ({ ...f, effectiveFrom: e.target.value }))}
                  required
                />
              </FormField>
            </div>

            {selected ? (
              <p className="text-muted-foreground">
                Current: {formatValue(currentRoleVersion(selected.versions, today)?.value ?? selected.defaultTarget, selected.unit)}
                {currentRoleVersion(selected.versions, today) ? " (role target)" : " (catalog default)"}
              </p>
            ) : null}

            {backdated ? (
              <div className="space-y-2 rounded-[6px] border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-amber-800 dark:text-amber-200">
                <p className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  This date falls in a completed period, so it changes the target that period was measured against. Only an Admin can record this, as an authorized correction.
                </p>
                <label className="flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={form.isCorrection}
                    onChange={(e) => setForm((f) => ({ ...f, isCorrection: e.target.checked }))}
                  />
                  Authorized correction
                </label>
              </div>
            ) : null}

            <FormField label="Reason" htmlFor="role-target-reason" required>
              <Textarea
                id="role-target-reason"
                value={form.reason}
                maxLength={500}
                placeholder="Why is this target changing? (recorded in the audit log)"
                onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
                className="min-h-[64px]"
                required
              />
            </FormField>

            <div className="flex justify-end">
              <Button
                type="submit"
                loading={saving}
                disabled={!valueValid || form.reason.trim().length < 5 || (backdated && !form.isCorrection)}
              >
                Add target version
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
