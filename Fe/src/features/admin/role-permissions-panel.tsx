"use client";

import * as React from "react";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import {
  ALL_ROLES,
  ROLE_SHORT_LABELS,
  type AccessScope,
  type AppRole,
  type PermissionAction
} from "@esperance/ba/shared-core";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, Input, SelectNative } from "@/components/ui/primitives";
import { updateRolePermissionAction } from "@/features/hr/actions";
import { callAction } from "@/lib/action-result";

export interface RolePermissionMatrixRow {
  action: PermissionAction;
  module: string;
  label: string;
  coreAdminProtected: boolean;
  scopes: Record<AppRole, AccessScope>;
  updatedAt: string | null;
}

const SCOPE_OPTIONS: Array<{ value: AccessScope; label: string }> = [
  { value: "all", label: "All (Org)" },
  { value: "team", label: "Team" },
  { value: "own", label: "Own" },
  { value: "limited", label: "Limited" },
  { value: "none", label: "Denied" }
];

export function RolePermissionsPanel({ initialRows }: { initialRows: RolePermissionMatrixRow[] }) {
  const [rows, setRows] = React.useState(initialRows);
  const [moduleFilter, setModuleFilter] = React.useState<string>("all");
  const [search, setSearch] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [pendingChange, setPendingChange] = React.useState<{
    action: PermissionAction;
    label: string;
    role: AppRole;
    nextScope: AccessScope;
  } | null>(null);

  React.useEffect(() => {
    setRows(initialRows);
  }, [initialRows]);

  const modules = React.useMemo(
    () => Array.from(new Set(rows.map((r) => r.module))),
    [rows]
  );

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (moduleFilter !== "all" && row.module !== moduleFilter) return false;
      if (!q) return true;
      return (
        row.action.toLowerCase().includes(q) ||
        row.label.toLowerCase().includes(q) ||
        row.module.toLowerCase().includes(q)
      );
    });
  }, [rows, moduleFilter, search]);

  const confirmUpdate = async (reason: string) => {
    if (!pendingChange) return;
    setBusy(true);
    try {
      await callAction(
        updateRolePermissionAction({
          role: pendingChange.role,
          action: pendingChange.action,
          scope: pendingChange.nextScope,
          reason
        })
      );
      setRows((prev) =>
        prev.map((row) =>
          row.action === pendingChange.action
            ? {
                ...row,
                scopes: { ...row.scopes, [pendingChange.role]: pendingChange.nextScope }
              }
            : row
        )
      );
      toast.success(
        `Updated ${ROLE_SHORT_LABELS[pendingChange.role]} scope for ${pendingChange.label} to ${pendingChange.nextScope}.`
      );
      setPendingChange(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update role permission.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary" />
            Database Role Permissions Matrix ({filtered.length} capabilities)
          </CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            Changes persist directly to Supabase, increment affected permission revisions, log immutable audit records, and protect core Admin security locks.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SelectNative
            aria-label="Filter by module"
            className="w-48"
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
          >
            <option value="all">All Modules</option>
            {modules.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </SelectNative>
          <Input
            className="w-52"
            placeholder="Search permission..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No matching permissions"
              description="Try clearing the module filter or search term."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-xs">
              <thead>
                <tr className="border-y border-border bg-muted/40 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-2.5">Module / Action</th>
                  {ALL_ROLES.map((role) => (
                    <th key={role} className="px-2.5 py-2.5">{ROLE_SHORT_LABELS[role]}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((row) => (
                  <tr key={row.action} className="hover:bg-muted/20">
                    <td className="px-4 py-2.5 align-top">
                      <div className="flex items-center gap-1.5 font-medium text-foreground">
                        <span>{row.label}</span>
                        {row.coreAdminProtected ? (
                          <Badge tone="brand">Core Lock</Badge>
                        ) : null}
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                        {row.action} · {row.module}
                      </p>
                    </td>
                    {ALL_ROLES.map((role) => {
                      const scope = row.scopes[role];
                      const locked = row.coreAdminProtected && role === "admin";
                      return (
                        <td key={role} className="px-2 py-2 align-middle">
                          <SelectNative
                            aria-label={`${row.action} for ${role}`}
                            disabled={busy || locked}
                            value={scope}
                            className="h-8 min-w-[96px] text-[11px]"
                            onChange={(e) => {
                              const nextScope = e.target.value as AccessScope;
                              if (nextScope === scope) return;
                              setPendingChange({
                                action: row.action,
                                label: row.label,
                                role,
                                nextScope
                              });
                            }}
                          >
                            {SCOPE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                          </SelectNative>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>

      <ReasonDialog
        open={Boolean(pendingChange)}
        title={
          pendingChange
            ? `Update ${ROLE_SHORT_LABELS[pendingChange.role]} · ${pendingChange.label}`
            : ""
        }
        description={
          pendingChange
            ? `Change effective scope to "${pendingChange.nextScope}". Every matching employee's permission revision is bumped automatically.`
            : ""
        }
        label="Audit Reason"
        confirmLabel="Persist Permission Change"
        busy={busy}
        onClose={() => setPendingChange(null)}
        onConfirm={confirmUpdate}
      />
    </Card>
  );
}
