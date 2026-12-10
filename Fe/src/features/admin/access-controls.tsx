"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Button, FormField, SelectNative, Textarea } from "@/components/ui/primitives";
import { assignCustomRoleAction, assignReportingManagerAction, setCustomRoleStatusAction } from "@/features/admin/access-actions";
import { callAction } from "@/lib/action-result";

export function RoleStatusButton({ roleId, roleName, status }: { roleId: string; roleName: string; status: "active" | "archived" }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const next = status === "active" ? "archived" : "active";
  return (
    <>
      <Button size="sm" variant={next === "archived" ? "outline" : "secondary"} onClick={() => setOpen(true)}>
        {next === "archived" ? "Archive" : "Restore"}
      </Button>
      <ReasonDialog
        open={open}
        busy={busy}
        title={next === "archived" ? `Archive ${roleName}?` : `Restore ${roleName}?`}
        description={
          next === "archived"
            ? "Employees holding this role lose every permission it granted on their next request (they keep basic workspace pages). Their template role is NOT restored."
            : "Assignees regain this role's permissions on their next request."
        }
        confirmLabel={next === "archived" ? "Archive role" : "Restore role"}
        confirmVariant={next === "archived" ? "danger" : "primary"}
        onClose={() => setOpen(false)}
        onConfirm={async (reason) => {
          setBusy(true);
          try {
            await callAction(setCustomRoleStatusAction(roleId, next, reason));
            toast.success(`${roleName} ${next === "archived" ? "archived" : "restored"}.`);
            setOpen(false);
            router.refresh();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Unable to update role.");
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}

export function EmployeePicker({ people, selected }: { people: Array<{ id: string; label: string }>; selected: string | null }) {
  const router = useRouter();
  return (
    <SelectNative
      aria-label="Choose employee"
      className="w-full max-w-md"
      value={selected ?? ""}
      onChange={(e) => router.push(e.target.value ? `/admin/employee-access?employee=${e.target.value}` : "/admin/employee-access")}
    >
      <option value="">Choose an employee...</option>
      {people.map((p) => (
        <option key={p.id} value={p.id}>
          {p.label}
        </option>
      ))}
    </SelectNative>
  );
}

export function AssignRoleForm({
  userId,
  currentRoleId,
  roles,
  disabledReason
}: {
  userId: string;
  currentRoleId: string | null;
  roles: Array<{ id: string; name: string }>;
  disabledReason?: string | null;
}) {
  const router = useRouter();
  const [roleId, setRoleId] = React.useState(currentRoleId ?? "");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  if (disabledReason) return <p className="text-sm text-muted-foreground">{disabledReason}</p>;
  return (
    <form
      className="grid gap-3 md:grid-cols-[1fr_2fr_auto] md:items-end"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await callAction(assignCustomRoleAction(userId, roleId || null, reason));
          toast.success(roleId ? "Custom role assigned." : "Custom role removed; template role applies again.");
          setReason("");
          router.refresh();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Unable to change role.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormField label="Custom role" htmlFor="assign-role">
        <SelectNative id="assign-role" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
          <option value="">None (use template role)</option>
          {roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </SelectNative>
      </FormField>
      <FormField label="Reason (audit log)" htmlFor="assign-reason" required>
        <Textarea id="assign-reason" rows={1} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={400} />
      </FormField>
      <Button type="submit" loading={busy} disabled={(roleId || null) === currentRoleId}>
        Save access
      </Button>
    </form>
  );
}

export function AssignManagerForm({
  managers,
  employees
}: {
  managers: Array<{ id: string; label: string }>;
  employees: Array<{ id: string; label: string; currentManager: string | null }>;
}) {
  const router = useRouter();
  const [managerId, setManagerId] = React.useState("");
  const [selected, setSelected] = React.useState<string[]>([]);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!managerId || selected.length === 0) {
          toast.error("Choose a manager and at least one employee.");
          return;
        }
        setBusy(true);
        try {
          const res = await callAction(assignReportingManagerAction(managerId, selected, reason));
          if (res.failures.length) toast.error(`${res.updated} updated; ${res.failures.length} failed: ${res.failures[0]}`);
          else toast.success(`${res.updated} employee(s) now report to the selected manager.`);
          router.push("/admin/managers");
          router.refresh();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Unable to assign manager.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormField label="Reporting manager" htmlFor="mgr" required>
        <SelectNative id="mgr" value={managerId} onChange={(e) => setManagerId(e.target.value)} required>
          <option value="">Choose a manager...</option>
          {managers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </SelectNative>
      </FormField>
      <fieldset className="rounded-md border border-border p-3">
        <legend className="px-1 text-[13px] font-medium">Employees who will report to this manager</legend>
        <div className="max-h-72 space-y-1 overflow-auto">
          {employees
            .filter((emp) => emp.id !== managerId)
            .map((emp) => (
              <label key={emp.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={selected.includes(emp.id)}
                  onChange={(e) => setSelected((s) => (e.target.checked ? [...s, emp.id] : s.filter((x) => x !== emp.id)))}
                />
                {emp.label}
                {emp.currentManager ? <span className="text-xs text-muted-foreground">(now reports to {emp.currentManager})</span> : null}
              </label>
            ))}
        </div>
      </fieldset>
      <FormField label="Reason (audit log)" htmlFor="mgr-reason" required>
        <Textarea id="mgr-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={400} />
      </FormField>
      <div className="flex justify-end">
        <Button type="submit" loading={busy}>
          Assign manager
        </Button>
      </div>
    </form>
  );
}
