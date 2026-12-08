"use client";

import * as React from "react";
import { ShieldAlert, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  CORE_ADMIN_PROTECTED_ACTIONS,
  formatDateTime,
  PERMISSION_CATALOG,
  ROLE_SHORT_LABELS,
  type AccessScope,
  type AppRole,
  type EmployeePermissionOverrideRecord,
  type PermissionAction,
  type PermissionOverrideMode
} from "@esperance/ba/shared-core";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, FormField, Input, SelectNative } from "@/components/ui/primitives";
import { upsertEmployeePermissionOverrideAction } from "@/features/hr/actions";
import { callAction } from "@/lib/action-result";

export function EmployeePermissionOverridesPanel({
  employeeId,
  employeeName,
  role,
  roleScopes,
  initialOverrides,
  permissionRevision
}: {
  employeeId: string;
  employeeName: string;
  role: AppRole;
  roleScopes: Record<string, AccessScope>;
  initialOverrides: EmployeePermissionOverrideRecord[];
  permissionRevision: number;
}) {
  const [overrides, setOverrides] = React.useState(initialOverrides);
  const [revision, setRevision] = React.useState(permissionRevision);
  const [action, setAction] = React.useState<PermissionAction>(PERMISSION_CATALOG[0]!.action);
  const [mode, setMode] = React.useState<PermissionOverrideMode>("allow");
  const [scope, setScope] = React.useState<AccessScope>("own");
  const [isTemporary, setIsTemporary] = React.useState(false);
  const [expiresLocal, setExpiresLocal] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [resetTarget, setResetTarget] = React.useState<string | null>(null);

  React.useEffect(() => {
    setOverrides(initialOverrides);
    setRevision(permissionRevision);
  }, [initialOverrides, permissionRevision]);

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (isTemporary && !expiresLocal) {
      toast.error("Select an expiration timestamp for temporary access.");
      return;
    }
    setBusy(true);
    try {
      const expiresAt = isTemporary && expiresLocal ? new Date(expiresLocal).toISOString() : null;
      const saved = await callAction(
        upsertEmployeePermissionOverrideAction(employeeId, {
          action,
          mode,
          scope: mode === "allow" ? scope : null,
          isTemporary,
          expiresAt,
          reason
        })
      );
      if ("reset" in saved) {
        setOverrides((prev) => prev.filter((o) => o.action !== action));
      } else {
        setOverrides((prev) => [
          ...prev.filter((o) => o.action !== action),
          saved as EmployeePermissionOverrideRecord
        ]);
      }
      setRevision((r) => r + 1);
      setReason("");
      setExpiresLocal("");
      setIsTemporary(false);
      toast.success(`Saved permission override for ${employeeName}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save permission override.");
    } finally {
      setBusy(false);
    }
  };

  const confirmReset = async (why: string) => {
    if (!resetTarget) return;
    setBusy(true);
    try {
      await callAction(
        upsertEmployeePermissionOverrideAction(employeeId, {
          action: resetTarget,
          mode: "inherit",
          reason: why
        })
      );
      setOverrides((prev) => prev.filter((o) => o.action !== resetTarget));
      setRevision((r) => r + 1);
      toast.success(`Reset ${resetTarget} to inherit ${ROLE_SHORT_LABELS[role]} default.`);
      setResetTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to reset override.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-primary" />
            Individual Permission Overrides
          </CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            Base role: <strong>{ROLE_SHORT_LABELS[role]}</strong> · Revision <span className="font-mono">v{revision}</span>. Grant temporary or permanent exceptions above/below role defaults.
          </p>
        </div>
        <Badge tone="neutral">{overrides.length} active override{overrides.length === 1 ? "" : "s"}</Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={handleSaveOverride} className="grid gap-3 rounded-[8px] border border-border bg-muted/20 p-3 sm:grid-cols-2">
          <FormField label="Capability" required>
            <SelectNative value={action} onChange={(e) => setAction(e.target.value as PermissionAction)}>
              {PERMISSION_CATALOG.map((item) => (
                <option key={item.action} value={item.action}>
                  {item.module} · {item.label} (role: {roleScopes[item.action] ?? "none"})
                </option>
              ))}
            </SelectNative>
          </FormField>

          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Override Mode" required>
              <SelectNative value={mode} onChange={(e) => setMode(e.target.value as PermissionOverrideMode)}>
                <option value="allow">Allow (Grant Scope)</option>
                <option value="deny" disabled={role === "admin" && CORE_ADMIN_PROTECTED_ACTIONS.has(action)}>
                  Deny Access
                </option>
                <option value="inherit">Inherit Role Default</option>
              </SelectNative>
            </FormField>

            {mode === "allow" ? (
              <FormField label="Data Scope" required>
                <SelectNative value={scope} onChange={(e) => setScope(e.target.value as AccessScope)}>
                  <option value="all">All (Org)</option>
                  <option value="team">Team</option>
                  <option value="own">Own</option>
                  <option value="limited">Limited</option>
                </SelectNative>
              </FormField>
            ) : (
              <div className="flex items-end pb-2 text-xs text-muted-foreground">
                {mode === "deny" ? "Access blocked regardless of role." : "Reverts to role matrix policy."}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs sm:col-span-2">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={isTemporary}
                onChange={(e) => setIsTemporary(e.target.checked)}
                className="accent-primary"
              />
              Temporary time-boxed access
            </label>
            {isTemporary ? (
              <Input
                type="datetime-local"
                className="w-60"
                required
                value={expiresLocal}
                onChange={(e) => setExpiresLocal(e.target.value)}
              />
            ) : null}
          </div>

          <FormField label="Audit Reason" required className="sm:col-span-2">
            <Input
              required
              placeholder="Explain why this individual exception is needed..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </FormField>

          <div className="flex justify-end sm:col-span-2">
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? "Saving..." : "Save Permission Override"}
            </Button>
          </div>
        </form>

        {overrides.length === 0 ? (
          <p className="text-xs text-muted-foreground">No individual permission exceptions configured; inheriting all {ROLE_SHORT_LABELS[role]} defaults.</p>
        ) : (
          <div className="divide-y divide-border rounded-[8px] border border-border">
            {overrides.map((ovr) => {
              const expired = ovr.expires_at ? Date.parse(ovr.expires_at) <= Date.now() : false;
              return (
                <div key={ovr.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-foreground">{ovr.action}</span>
                      <Badge tone={ovr.mode === "deny" ? "danger" : "success"}>
                        {ovr.mode === "allow" ? `Allow: ${ovr.scope}` : ovr.mode}
                      </Badge>
                      {ovr.is_temporary ? (
                        <Badge tone={expired ? "neutral" : "warning"}>
                          {expired ? "Expired" : `Expires ${formatDateTime(ovr.expires_at!)}`}
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-muted-foreground">
                      Reason: {ovr.reason} · Role default: {roleScopes[ovr.action] ?? "none"}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setResetTarget(ovr.action)}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Reset to Inherit
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      <ReasonDialog
        open={Boolean(resetTarget)}
        title={`Reset "${resetTarget ?? ""}" to Inherit?`}
        description="Removes this individual exception so the employee inherits their current role permission policy."
        label="Audit Reason"
        confirmLabel="Reset to Inherit"
        busy={busy}
        onClose={() => setResetTarget(null)}
        onConfirm={confirmReset}
      />
    </Card>
  );
}
