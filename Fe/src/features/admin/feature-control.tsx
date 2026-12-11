"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { FeatureImpact } from "@esperance/ba";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Badge, Button, Drawer, FormField, Input, SelectNative, Textarea } from "@/components/ui/primitives";
import {
  applyFeatureChangeAction,
  previewFeatureChangeAction,
  restoreFeatureChangeAction
} from "@/features/admin/feature-control-actions";
import { callAction } from "@/lib/action-result";

type Option = { value: string; label: string };
export interface ScopeOptions {
  roles: Option[];
  customRoles: Option[];
  teams: Option[];
  departments: Option[];
  employees: Option[];
}

const SCOPE_LABELS: Record<string, string> = {
  org: "Whole organisation",
  role: "Role",
  custom_role: "Custom role",
  department: "Department",
  team: "Team",
  employee: "Employee"
};

function toIso(local: string): string | null {
  if (!local) return null;
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function FeatureChangeButton({
  featureKey,
  featureLabel,
  options,
  initial,
  label = "Change"
}: {
  featureKey: string;
  featureLabel: string;
  options: ScopeOptions;
  initial?: { scopeType: string; scopeRef: string; mode: string };
  label?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [scopeType, setScopeType] = React.useState(initial?.scopeType ?? "org");
  const [scopeRef, setScopeRef] = React.useState(initial?.scopeRef ?? "");
  const [mode, setMode] = React.useState(initial ? (initial.mode === "disabled" ? "enabled" : "disabled") : "disabled");
  const [reason, setReason] = React.useState("");
  const [from, setFrom] = React.useState("");
  const [until, setUntil] = React.useState("");
  const [impact, setImpact] = React.useState<FeatureImpact | null>(null);
  const [busy, setBusy] = React.useState(false);

  const refOptions: Option[] =
    scopeType === "role"
      ? options.roles
      : scopeType === "custom_role"
        ? options.customRoles
        : scopeType === "team"
          ? options.teams
          : scopeType === "department"
            ? options.departments
            : scopeType === "employee"
              ? options.employees
              : [];

  const payload = () => ({
    featureKey,
    scopeType: scopeType as "org",
    scopeRef: scopeType === "org" ? null : scopeRef,
    mode: mode as "enabled" | "disabled" | "inherit",
    reason: reason.trim(),
    effectiveFrom: mode === "inherit" ? null : toIso(from),
    expiresAt: mode === "inherit" ? null : toIso(until)
  });

  // Any edit invalidates the shown preview: Apply needs a fresh one.
  React.useEffect(() => setImpact(null), [scopeType, scopeRef, mode, from, until]);

  const ready = reason.trim().length >= 3 && (scopeType === "org" || Boolean(scopeRef));

  async function preview() {
    setBusy(true);
    try {
      setImpact(await callAction(previewFeatureChangeAction(payload())));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to preview the change.");
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    setBusy(true);
    try {
      await callAction(applyFeatureChangeAction(payload()));
      toast.success(`${featureLabel}: saved.`);
      setOpen(false);
      setImpact(null);
      setReason("");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save the change.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        title={`Change: ${featureLabel}`}
        description={`Key ${featureKey}. Turning a feature on never grants permissions; roles and overrides still decide who can use it.`}
      >
        <div className="space-y-4">
          <FormField label="Applies to" htmlFor="fc-scope">
            <SelectNative
              id="fc-scope"
              value={scopeType}
              onChange={(e) => {
                setScopeType(e.target.value);
                setScopeRef("");
              }}
            >
              {Object.entries(SCOPE_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </SelectNative>
          </FormField>
          {scopeType !== "org" ? (
            <FormField label={SCOPE_LABELS[scopeType]} htmlFor="fc-ref" required>
              <SelectNative id="fc-ref" value={scopeRef} onChange={(e) => setScopeRef(e.target.value)}>
                <option value="">Choose...</option>
                {refOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </SelectNative>
            </FormField>
          ) : null}
          <FormField label="Setting" htmlFor="fc-mode">
            <SelectNative id="fc-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="disabled">Disable</option>
              <option value="enabled">Enable (overrides a broader disable, except an organisation-wide one)</option>
              <option value="inherit">Inherit (remove this setting)</option>
            </SelectNative>
          </FormField>
          {mode !== "inherit" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Starts (optional)" htmlFor="fc-from" hint="Leave empty to start now.">
                <Input id="fc-from" type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
              </FormField>
              <FormField label="Ends (optional)" htmlFor="fc-until" hint="Leave empty to keep it until changed.">
                <Input id="fc-until" type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
              </FormField>
            </div>
          ) : null}
          <FormField label="Reason" htmlFor="fc-reason" required hint="Saved in the change history and audit log.">
            <Textarea id="fc-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </FormField>

          <div className="flex gap-2">
            <Button variant="secondary" disabled={!ready || busy} onClick={preview}>
              Preview impact
            </Button>
            <Button variant={mode === "disabled" ? "danger" : "primary"} disabled={!ready || busy || !impact} onClick={apply}>
              Apply change
            </Button>
          </div>

          {impact ? (
            <div className="space-y-2 rounded-md border border-border p-3 text-sm">
              <div>
                <span className="font-medium">{impact.scopeLabel}</span>: {impact.current} → {impact.proposed}
              </div>
              <div className="text-muted-foreground">
                {impact.affectedEmployees} active employee(s) in scope · {impact.employeesLosingAccess} lose access ·{" "}
                {impact.employeesGainingAccess} regain access
              </div>
              {impact.newlyBlockedFeatures.length ? (
                <div>
                  <div className="text-xs font-medium">Turned off (including dependants)</div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {impact.newlyBlockedFeatures.map((k) => (
                      <Badge key={k} tone="danger">
                        {k}
                      </Badge>
                    ))}
                  </div>
                </div>
              ) : null}
              {impact.newlyUnblockedFeatures.length ? (
                <div>
                  <div className="text-xs font-medium">Available again</div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {impact.newlyUnblockedFeatures.map((k) => (
                      <Badge key={k} tone="success">
                        {k}
                      </Badge>
                    ))}
                  </div>
                </div>
              ) : null}
              {impact.blockedPermissionActions.length ? (
                <div className="text-xs text-muted-foreground">Permission actions forced off: {impact.blockedPermissionActions.join(", ")}</div>
              ) : null}
              {impact.warnings.map((w) => (
                <div key={w} className="text-xs text-amber-700 dark:text-amber-400">
                  {w}
                </div>
              ))}
              {!impact.newlyBlockedFeatures.length && !impact.newlyUnblockedFeatures.length ? (
                <div className="text-xs text-muted-foreground">No one&apos;s availability changes with this setting.</div>
              ) : null}
            </div>
          ) : null}
        </div>
      </Drawer>
    </>
  );
}

export function RestoreHistoryButton({ historyId, summary }: { historyId: number; summary: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        Restore previous
      </Button>
      <ReasonDialog
        open={open}
        busy={busy}
        title="Restore the setting before this change?"
        description={`${summary}. This is saved as a new change; the history entry itself is kept.`}
        confirmLabel="Restore"
        onClose={() => setOpen(false)}
        onConfirm={async (reason) => {
          setBusy(true);
          try {
            await callAction(restoreFeatureChangeAction(historyId, reason));
            toast.success("Previous setting restored.");
            setOpen(false);
            router.refresh();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Unable to restore.");
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}

export function EmployeeSelect({ employees, selected }: { employees: Option[]; selected: string | null }) {
  const router = useRouter();
  return (
    <SelectNative
      aria-label="Choose employee"
      className="w-full max-w-md"
      value={selected ?? ""}
      onChange={(e) =>
        router.push(`/admin/feature-control?tab=employee${e.target.value ? `&employee=${e.target.value}` : ""}`)
      }
    >
      <option value="">Choose an employee...</option>
      {employees.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </SelectNative>
  );
}
