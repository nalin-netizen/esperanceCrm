"use client";

import * as React from "react";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";
import { adminCreateEmployeeSchema, ALL_ROLES, ROLE_LABELS } from "@esperance/ba/shared";
import { Button, Drawer, FormField, Input, SelectNative } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { adminCreateEmployeeAction } from "./actions";

function generateBrowserTempPassword(length = 14): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%^&*-_";
  const all = upper + lower + digits + symbols;
  const arr = new Uint32Array(length);
  crypto.getRandomValues(arr);
  const chars = [
    upper[arr[0]! % upper.length]!,
    lower[arr[1]! % lower.length]!,
    digits[arr[2]! % digits.length]!,
    symbols[arr[3]! % symbols.length]!
  ];
  for (let i = 4; i < length; i++) {
    chars.push(all[arr[i]! % all.length]!);
  }
  return chars.join("");
}

export function AdminCreateEmployeeDrawer({
  open,
  teams,
  managers,
  departments,
  designations,
  onClose,
  onCreated
}: {
  open: boolean;
  teams: Array<{ id: string; name: string }>;
  managers: Array<{ id: string; full_name: string }>;
  departments: Array<{ id: string; name: string }>;
  designations: Array<{ id: string; name: string }>;
  onClose: () => void;
  onCreated: (creds: { email: string; temporaryPassword: string; fullName: string }) => void;
}) {
  const [saving, setSaving] = React.useState(false);
  const [form, setForm] = React.useState({
    fullName: "",
    employeeCode: "",
    email: "",
    phone: "",
    role: "sdr",
    designation: "",
    department: "",
    teamId: teams[0]?.id ?? "",
    reportingManagerId: managers[0]?.id ?? "",
    joiningDate: new Date().toISOString().slice(0, 10),
    employmentStatus: "active" as "active" | "inactive",
    temporaryPassword: ""
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const payloadCandidate = {
      fullName: form.fullName,
      employeeCode: form.employeeCode || null,
      email: form.email,
      phone: form.phone || null,
      role: form.role,
      designation: form.designation || null,
      department: form.department || null,
      teamId: form.teamId || null,
      reportingManagerId: form.reportingManagerId || null,
      joiningDate: form.joiningDate || null,
      employmentStatus: form.employmentStatus,
      temporaryPassword: form.temporaryPassword || undefined
    };

    const parsed = adminCreateEmployeeSchema.safeParse(payloadCandidate);
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Please verify employee onboarding fields.");
      return;
    }

    setSaving(true);
    try {
      const res = await callAction(adminCreateEmployeeAction(parsed.data));
      onCreated({
        email: String(res.profile.email ?? ""),
        fullName: String(res.profile.full_name ?? ""),
        temporaryPassword: res.temporaryPassword
      });
      onClose();
      setForm({
        fullName: "",
        employeeCode: "",
        email: "",
        phone: "",
        role: "sdr",
        designation: "",
        department: "",
        teamId: teams[0]?.id ?? "",
        reportingManagerId: managers[0]?.id ?? "",
        joiningDate: new Date().toISOString().slice(0, 10),
        employmentStatus: "active",
        temporaryPassword: ""
      });
      toast.success("Employee account created.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create employee account");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Create Employee Account"
      description="Provision employee login, role, team, and temporary password."
    >
      <form onSubmit={handleCreate} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Full Name" required>
            <Input required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
          </FormField>
          <FormField label="Employee ID" hint="Auto-generated if blank">
            <Input placeholder="e.g. ESP-E-0010" value={form.employeeCode} onChange={(e) => setForm({ ...form, employeeCode: e.target.value })} />
          </FormField>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Work Email" required>
            <Input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </FormField>
          <FormField label="Phone Number">
            <Input placeholder="+9198XXXXXXXX" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </FormField>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <FormField label="Assigned Role" required>
            <SelectNative value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              {ALL_ROLES.map((r) => (
                <option key={r} value={r}>{ROLE_LABELS[r]}</option>
              ))}
            </SelectNative>
          </FormField>
          <FormField label="Department">
            <SelectNative value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })}>
              <option value="">Select department...</option>
              {departments.map((d) => (
                <option key={d.id} value={d.name}>{d.name}</option>
              ))}
            </SelectNative>
          </FormField>
          <FormField label="Designation">
            <SelectNative value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })}>
              <option value="">Select designation...</option>
              {designations.map((d) => (
                <option key={d.id} value={d.name}>{d.name}</option>
              ))}
            </SelectNative>
          </FormField>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Assigned Team">
            <SelectNative value={form.teamId} onChange={(e) => setForm({ ...form, teamId: e.target.value })}>
              <option value="">No team</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </SelectNative>
          </FormField>
          <FormField label="Reporting Manager">
            <SelectNative value={form.reportingManagerId} onChange={(e) => setForm({ ...form, reportingManagerId: e.target.value })}>
              <option value="">None</option>
              {managers.map((m) => (
                <option key={m.id} value={m.id}>{m.full_name}</option>
              ))}
            </SelectNative>
          </FormField>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Joining Date" required>
            <Input type="date" required value={form.joiningDate} onChange={(e) => setForm({ ...form, joiningDate: e.target.value })} />
          </FormField>
          <FormField label="Account Status" required>
            <SelectNative value={form.employmentStatus} onChange={(e) => setForm({ ...form, employmentStatus: e.target.value as "active" | "inactive" })}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </SelectNative>
          </FormField>
        </div>
        <FormField
          label="Temporary Password"
          hint="Leave blank to auto-generate a 14-character temporary password (or enter at least 12 characters with mixed case + number)."
        >
          <div className="flex gap-2">
            <Input
              type="text"
              minLength={12}
              placeholder="Auto-generated if blank"
              value={form.temporaryPassword}
              onChange={(e) => setForm({ ...form, temporaryPassword: e.target.value })}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setForm({ ...form, temporaryPassword: generateBrowserTempPassword() })}
            >
              <KeyRound className="h-3.5 w-3.5" /> Generate
            </Button>
          </div>
        </FormField>
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving}>{saving ? "Provisioning..." : "Create Account"}</Button>
        </div>
      </form>
    </Drawer>
  );
}
