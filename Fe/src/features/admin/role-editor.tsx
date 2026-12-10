"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Lock, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import {
  RECORD_SCOPE_LABELS,
  RECORD_SCOPES,
  ROLE_LABELS,
  type AppRole,
  type RecordScope
} from "@esperance/ba/shared-core";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, FormField, Input, SelectNative, Textarea } from "@/components/ui/primitives";
import { createCustomRoleAction, updateCustomRoleAction } from "@/features/admin/access-actions";
import { callAction } from "@/lib/action-result";

export interface RoleEditorCatalogItem {
  action: string;
  module: string;
  label: string;
  assignable: boolean;
  sensitive: boolean;
}

export interface RoleEditorInitial {
  id: string;
  name: string;
  description: string;
  templateRole: AppRole;
  permissions: Array<{ action: string; scope: RecordScope }>;
  revision: number;
}

const TEMPLATE_CHOICES: AppRole[] = ["sdr", "sales", "bdm", "hr", "manager", "ops_manager"];

export function RoleEditor({ catalog, initial }: { catalog: RoleEditorCatalogItem[]; initial?: RoleEditorInitial }) {
  const router = useRouter();
  const [name, setName] = React.useState(initial?.name ?? "");
  const [description, setDescription] = React.useState(initial?.description ?? "");
  const [templateRole, setTemplateRole] = React.useState<AppRole>(initial?.templateRole ?? "sdr");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [filter, setFilter] = React.useState("");
  const [grants, setGrants] = React.useState<Record<string, RecordScope | "none">>(() => {
    const out: Record<string, RecordScope | "none"> = {};
    for (const p of initial?.permissions ?? []) out[p.action] = p.scope;
    return out;
  });

  const modules = React.useMemo(() => {
    const q = filter.trim().toLowerCase();
    const map = new Map<string, RoleEditorCatalogItem[]>();
    for (const item of catalog) {
      if (q && !item.label.toLowerCase().includes(q) && !item.action.includes(q) && !item.module.toLowerCase().includes(q)) continue;
      const list = map.get(item.module) ?? [];
      list.push(item);
      map.set(item.module, list);
    }
    return Array.from(map.entries());
  }, [catalog, filter]);

  const grantedCount = Object.values(grants).filter((s) => s !== "none").length;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        name,
        description,
        templateRole,
        reason,
        permissions: Object.entries(grants)
          .filter(([, scope]) => scope !== "none")
          .map(([action, scope]) => ({ action, scope: scope as RecordScope }))
      };
      if (initial) {
        await callAction(updateCustomRoleAction(initial.id, payload));
        toast.success(`Saved ${name}. Assignees pick up the change on their next request.`);
      } else {
        await callAction(createCustomRoleAction(payload));
        toast.success(`Created role ${name}.`);
      }
      router.push("/admin/roles");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save role.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-5">
      <Card>
        <CardHeader>
          <CardTitle>Role details</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <FormField label="Role name" htmlFor="role-name" required>
            <Input id="role-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. QA Designer" required minLength={3} maxLength={60} />
          </FormField>
          <FormField
            label="Template role (database floor)"
            htmlFor="role-template"
            hint="Kept on the employee's profile for row-level security. Choose the least privileged template that fits; the custom role's own grants decide what the app allows."
          >
            <SelectNative id="role-template" value={templateRole} onChange={(e) => setTemplateRole(e.target.value as AppRole)}>
              {TEMPLATE_CHOICES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </SelectNative>
          </FormField>
          <FormField label="Description" htmlFor="role-description" className="md:col-span-2">
            <Textarea id="role-description" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={300} />
          </FormField>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>Permissions ({grantedCount} granted)</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Anything not granted here is denied. Admin-only capabilities cannot be given to a custom role. Department scope is enforced as team until
              department filters exist.
            </p>
          </div>
          <Input className="w-56" placeholder="Filter permissions..." value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter permissions" />
        </CardHeader>
        <CardContent className="space-y-5">
          {modules.map(([module, items]) => (
            <fieldset key={module} className="rounded-md border border-border">
              <legend className="px-2 text-sm font-semibold">{module}</legend>
              <div className="divide-y divide-border">
                {items.map((item) => (
                  <div key={item.action} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm">
                        {item.label}
                        {item.sensitive ? (
                          <Badge tone="warning">
                            <ShieldAlert className="mr-1 h-3 w-3" aria-hidden="true" />
                            Sensitive
                          </Badge>
                        ) : null}
                      </div>
                      <code className="text-xs text-muted-foreground">{item.action}</code>
                    </div>
                    {item.assignable ? (
                      <SelectNative
                        aria-label={`Scope for ${item.label}`}
                        className="w-52"
                        value={grants[item.action] ?? "none"}
                        onChange={(e) => setGrants((g) => ({ ...g, [item.action]: e.target.value as RecordScope | "none" }))}
                      >
                        <option value="none">Not granted</option>
                        {RECORD_SCOPES.map((s) => (
                          <option key={s} value={s}>
                            {RECORD_SCOPE_LABELS[s]}
                          </option>
                        ))}
                      </SelectNative>
                    ) : (
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Lock className="h-3 w-3" aria-hidden="true" /> Admin only
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </fieldset>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 pt-5">
          <FormField label="Reason for this change (audit log)" htmlFor="role-reason" required>
            <Textarea id="role-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} required minLength={3} maxLength={400} />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => router.push("/admin/roles")}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              {initial ? "Save role" : "Create role"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}
