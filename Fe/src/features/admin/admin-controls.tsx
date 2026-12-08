"use client";

import * as React from "react";
import Link from "next/link";
import { Archive, Pencil, Plus, RotateCcw, Search } from "lucide-react";
import { toast } from "sonner";
import {
  DEFAULT_KPI_THRESHOLDS,
  TAG_PALETTE,
  createTeamSchema,
  formatInrFromPaise,
  tagColorToSemanticTone,
  updateKpiThresholdsSchema,
  updateTeamSchema,
  upsertServiceSchema,
  upsertTermsTemplateSchema,
  type KpiThresholdsConfig,
  type TagCategoryKey,
  type TagColorKey,
  type TagRecord
} from "@esperance/ba/shared-core";
import { SearchSelect, type SearchSelectOption } from "@/components/forms/search-select";
import { KPIStatusBadge, StatusBadge, TagBadge } from "@/components/shared/kpi-card";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Drawer,
  EmptyState,
  FormField,
  Input,
  SelectNative,
  Textarea, tabButtonClass } from "@/components/ui/primitives";
import {
  archiveTagAction,
  createTagAction,
  restoreTagAction,
  updateTagAction
} from "@/features/crm/actions";
import {
  createTeamAction,
  markAllNotificationsReadAction,
  markNotificationReadAction,
  markNotificationUnreadAction,
  updateKpiThresholdsAction,
  updateSettingAction,
  updateTeamAction,
  upsertServiceAction,
  upsertTermsTemplateAction
} from "@/features/hr/actions";
import { PerformanceTargetSettings } from "@/features/performance/performance-target-settings";
import { RolePermissionsPanel, type RolePermissionMatrixRow } from "@/features/admin/role-permissions-panel";
import { callAction } from "@/lib/action-result";

export function CreateTeamCard() {
  const [name, setName] = React.useState("");
  const [code, setCode] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const parsed = createTeamSchema.safeParse({
      name,
      code,
      description: description || null
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Please verify team fields.");
      return;
    }
    setSaving(true);
    try {
      await callAction(
        createTeamAction({
          name: parsed.data.name,
          code: parsed.data.code,
          description: parsed.data.description ?? undefined
        })
      );
      toast.success("Team created.");
      setName("");
      setCode("");
      setDescription("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create team");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader><CardTitle>Create Team</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="grid gap-3 sm:grid-cols-4">
          <FormField label="Team Name" required><Input required value={name} onChange={(e) => setName(e.target.value)} /></FormField>
          <FormField label="Code" required><Input required placeholder="POD-B" value={code} onChange={(e) => setCode(e.target.value)} /></FormField>
          <FormField label="Description"><Input value={description} onChange={(e) => setDescription(e.target.value)} /></FormField>
          <div className="flex items-end"><Button type="submit" disabled={saving} className="w-full">{saving ? "Creating..." : "Create Team"}</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}

export function TeamsDirectoryGrid({
  teams,
  canManage
}: {
  teams: Array<Record<string, unknown>>;
  canManage: boolean;
}) {
  const [editing, setEditing] = React.useState<Record<string, unknown> | null>(null);
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [isActive, setIsActive] = React.useState(true);
  const [managerOption, setManagerOption] = React.useState<SearchSelectOption | null>(null);
  const [saving, setSaving] = React.useState(false);

  const openEdit = (t: Record<string, unknown>) => {
    const mgr = t.manager as { full_name?: string; employee_code?: string } | null;
    setEditing(t);
    setName(String(t.name || ""));
    setDescription(String(t.description || ""));
    setIsActive(Boolean(t.is_active));
    setManagerOption(
      t.manager_id
        ? {
            value: String(t.manager_id),
            label: mgr?.full_name ? `${mgr.full_name} (${mgr.employee_code ?? ""})` : String(t.manager_id).slice(0, 8)
          }
        : null
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || saving) return;
    const parsed = updateTeamSchema.safeParse({
      name,
      description: description || null,
      managerId: managerOption?.value ?? null,
      isActive
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Invalid team fields.");
      return;
    }
    setSaving(true);
    try {
      await callAction(updateTeamAction(String(editing.id), parsed.data));
      toast.success("Team updated.");
      setEditing(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update team");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {teams.map((t) => {
          const mgr = t.manager as { full_name?: string; employee_code?: string } | null;
          return (
            <Card key={String(t.id)}>
              <CardContent className="space-y-2 p-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-foreground">{String(t.name)}</span>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge value={t.is_active ? "active" : "inactive"} />
                    {canManage ? (
                      <Button size="icon" variant="ghost" onClick={() => openEdit(t)} aria-label={`Edit Team: ${String(t.name)}`} title="Edit Team">
                        <Pencil className="h-[18px] w-[18px]" />
                      </Button>
                    ) : null}
                  </div>
                </div>
                <p className="font-mono text-muted-foreground">{String(t.code)}</p>
                <p className="text-secondary-foreground">{String(t.description || "—")}</p>
                <p className="pt-1 text-muted-foreground">
                  Manager: {mgr?.full_name ? `${mgr.full_name} (${mgr.employee_code})` : "Unassigned"}
                </p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Drawer
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={`Edit Team · ${String(editing?.code ?? "")}`}
        description="Update team details, assigned team manager, or active status."
      >
        <form onSubmit={handleSave} className="space-y-4">
          <FormField label="Team Name" required>
            <Input required value={name} onChange={(e) => setName(e.target.value)} />
          </FormField>
          <FormField label="Description">
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} />
          </FormField>
          <FormField label="Team Manager">
            <SearchSelect
              kind="employee"
              value={managerOption}
              onChange={setManagerOption}
              placeholder="Search active manager by name or code..."
            />
          </FormField>
          <label className="flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="accent-primary"
            />
            Team is active
          </label>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Save Team"}</Button>
          </div>
        </form>
      </Drawer>
    </>
  );
}

export function MarkAllReadButton() {
  const [busy, setBusy] = React.useState(false);
  const onClick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await callAction(markAllNotificationsReadAction());
      toast.success("All notifications marked read.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to mark notifications read.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button variant="outline" size="sm" onClick={onClick} disabled={busy}>
      {busy ? "Marking..." : "Mark All Read"}
    </Button>
  );
}

export function NotificationReadToggleButton({
  notificationId,
  isRead
}: {
  notificationId: string;
  isRead: boolean;
}) {
  const [busy, setBusy] = React.useState(false);
  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (isRead) {
        await callAction(markNotificationUnreadAction(notificationId));
      } else {
        await callAction(markNotificationReadAction(notificationId));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update notification status.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button variant="ghost" size="sm" onClick={toggle} disabled={busy}>
      {isRead ? "Mark Unread" : "Mark Read"}
    </Button>
  );
}

export function SettingEditorCard({
  settingKey,
  initialValue,
  description
}: {
  settingKey: string;
  initialValue: Record<string, unknown>;
  description: string | null;
}) {
  const baseJson = React.useMemo(() => JSON.stringify(initialValue, null, 2), [initialValue]);
  const [jsonText, setJsonText] = React.useState(baseJson);
  const [reason, setReason] = React.useState("");
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    setJsonText(baseJson);
  }, [baseJson]);

  const isDirty = jsonText !== baseJson;

  const confirmSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const parsed: unknown = JSON.parse(jsonText);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Setting value must be a JSON object.");
      }
      await callAction(updateSettingAction(settingKey, parsed as Record<string, unknown>, reason || "Admin policy update"));
      toast.success(`Saved ${settingKey}`);
      setReason("");
      setConfirmOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Invalid JSON or permission denied");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle className="font-mono text-xs">{settingKey}</CardTitle>
          {description ? <p className="mt-1 text-xs text-muted-foreground">{description}</p> : null}
        </div>
        {isDirty ? (
          <span className="text-xs font-medium text-[var(--warning)]">Unsaved changes</span>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3">
        <textarea
          rows={4}
          value={jsonText}
          onChange={(e) => setJsonText(e.target.value)}
          className="w-full rounded-[6px] border border-border bg-background p-2.5 font-mono text-xs text-foreground"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Input
            required
            placeholder="Audit reason for policy change *"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="max-w-sm"
          />
          <Button size="sm" disabled={saving || !isDirty || !reason.trim()} onClick={() => setConfirmOpen(true)}>
            Save Policy
          </Button>
        </div>
      </CardContent>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={confirmSave}
        title={`Confirm update to ${settingKey}`}
        description="This policy change applies company-wide and will be permanently recorded in the audit log."
        confirmLabel="Apply Policy"
        busy={saving}
      />
    </Card>
  );
}

const TAG_CATEGORY_OPTIONS: Array<{ value: TagCategoryKey; label: string }> = [
  { value: "general", label: "General" },
  { value: "service", label: "Service Interest" },
  { value: "source", label: "Lead Source" },
  { value: "custom", label: "Custom" }
];

function KpiThresholdsCard({ initialThresholds }: { initialThresholds: KpiThresholdsConfig }) {
  const [form, setForm] = React.useState<KpiThresholdsConfig>(initialThresholds);
  const [reason, setReason] = React.useState("Adjusted KPI attainment tier thresholds");
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    setForm(initialThresholds);
  }, [initialThresholds]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const parsed = updateKpiThresholdsSchema.safeParse({
      exceptional: Number(form.exceptional),
      target_achieved: Number(form.target_achieved),
      on_track: Number(form.on_track),
      needs_improvement: Number(form.needs_improvement),
      below_target: Number(form.below_target)
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Thresholds must descend strictly: Exceptional > Target Achieved > On Track > Needs Improvement > Below Target.");
      return;
    }
    if (!reason.trim()) {
      toast.error("Please enter an audit reason.");
      return;
    }
    setSaving(true);
    try {
      await callAction(updateKpiThresholdsAction(parsed.data, reason.trim()));
      toast.success("KPI evaluation thresholds updated.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save KPI thresholds");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <div>
          <CardTitle>KPI Performance Tiers & Thresholds (% of Target)</CardTitle>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Drives all Employee KPI cards, Team Leaderboard badges, and Performance breakdown views.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={saving}
          onClick={() => setForm(DEFAULT_KPI_THRESHOLDS)}
        >
          Reset Defaults
        </Button>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-[6px] border border-border p-3">
              <div className="mb-2 flex items-center justify-between">
                <KPIStatusBadge level="exceptional" />
              </div>
              <FormField label="Min %">
                <Input
                  type="number"
                  min={101}
                  max={500}
                  value={form.exceptional}
                  onChange={(e) => setForm({ ...form, exceptional: Number(e.target.value) })}
                />
              </FormField>
            </div>
            <div className="rounded-[6px] border border-border p-3">
              <div className="mb-2 flex items-center justify-between">
                <KPIStatusBadge level="target_achieved" />
              </div>
              <FormField label="Min %">
                <Input
                  type="number"
                  min={50}
                  max={200}
                  value={form.target_achieved}
                  onChange={(e) => setForm({ ...form, target_achieved: Number(e.target.value) })}
                />
              </FormField>
            </div>
            <div className="rounded-[6px] border border-border p-3">
              <div className="mb-2 flex items-center justify-between">
                <KPIStatusBadge level="on_track" />
              </div>
              <FormField label="Min %">
                <Input
                  type="number"
                  min={20}
                  max={150}
                  value={form.on_track}
                  onChange={(e) => setForm({ ...form, on_track: Number(e.target.value) })}
                />
              </FormField>
            </div>
            <div className="rounded-[6px] border border-border p-3">
              <div className="mb-2 flex items-center justify-between">
                <KPIStatusBadge level="needs_improvement" />
              </div>
              <FormField label="Min %">
                <Input
                  type="number"
                  min={10}
                  max={100}
                  value={form.needs_improvement}
                  onChange={(e) => setForm({ ...form, needs_improvement: Number(e.target.value) })}
                />
              </FormField>
            </div>
            <div className="rounded-[6px] border border-border p-3">
              <div className="mb-2 flex items-center justify-between">
                <KPIStatusBadge level="below_target" />
              </div>
              <FormField label="Min %">
                <Input
                  type="number"
                  min={1}
                  max={90}
                  value={form.below_target}
                  onChange={(e) => setForm({ ...form, below_target: Number(e.target.value) })}
                />
              </FormField>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 rounded-[6px] bg-muted/40 px-3 py-2 text-xs text-secondary-foreground">
            <span>Below {form.below_target}%:</span>
            <KPIStatusBadge level="critical" />
            <span className="ml-2">No target / invalid input:</span>
            <KPIStatusBadge level="not_evaluated" />
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[260px] flex-1">
              <FormField label="Audit Reason" required>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} required />
              </FormField>
            </div>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving..." : "Save KPI Thresholds"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function TagManagerPanel({ initialTags }: { initialTags: TagRecord[] }) {
  const [tags, setTags] = React.useState<TagRecord[]>(initialTags);
  const [search, setSearch] = React.useState("");
  const [categoryFilter, setCategoryFilter] = React.useState<"all" | TagCategoryKey>("all");
  const [showArchived, setShowArchived] = React.useState(false);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [archiveTarget, setArchiveTarget] = React.useState<TagRecord | null>(null);
  const [form, setForm] = React.useState<{
    id: string;
    name: string;
    color: TagColorKey;
    category: TagCategoryKey;
    description: string;
  }>({
    id: "",
    name: "",
    color: "blue",
    category: "general",
    description: ""
  });

  React.useEffect(() => {
    setTags(initialTags);
  }, [initialTags]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return tags.filter((t) => {
      const isArchived = Boolean(t.archived_at) || t.is_active === false;
      if (!showArchived && isArchived) return false;
      if (categoryFilter !== "all" && (t.category ?? "general") !== categoryFilter) return false;
      if (q && !t.name.toLowerCase().includes(q) && !(t.description ?? "").toLowerCase().includes(q)) return false;
      return true;
    });
  }, [tags, search, categoryFilter, showArchived]);

  const openTagDrawer = (tag?: TagRecord) => {
    if (tag) {
      setForm({
        id: tag.id,
        name: tag.name,
        color: (tag.color as TagColorKey) || "blue",
        category: (tag.category as TagCategoryKey) || "general",
        description: tag.description ?? ""
      });
    } else {
      setForm({ id: "", name: "", color: "blue", category: "general", description: "" });
    }
    setDrawerOpen(true);
  };

  const handleSaveTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!form.name.trim()) {
      toast.error("Tag name is required.");
      return;
    }
    setSaving(true);
    try {
      if (form.id) {
        const updated = await callAction(
          updateTagAction(form.id, {
            name: form.name.trim(),
            color: form.color,
            category: form.category,
            description: form.description.trim() || null
          })
        );
        setTags((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        toast.success(`Updated tag "${updated.name}".`);
      } else {
        const created = await callAction(
          createTagAction({
            name: form.name.trim(),
            color: form.color,
            category: form.category,
            description: form.description.trim() || null
          })
        );
        setTags((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
        toast.success(`Created tag "${created.name}".`);
      }
      setDrawerOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save tag");
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveTag = async () => {
    if (!archiveTarget) return;
    setSaving(true);
    try {
      const updated = await callAction(archiveTagAction(archiveTarget.id, "Archived from Tag Registry"));
      setTags((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      toast.success(`Archived tag "${archiveTarget.name}".`);
      setArchiveTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to archive tag");
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreTag = async (tag: TagRecord) => {
    setSaving(true);
    try {
      const restored = await callAction(restoreTagAction(tag.id));
      setTags((prev) => prev.map((t) => (t.id === restored.id ? restored : t)));
      toast.success(`Restored tag "${tag.name}".`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to restore tag");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle>Semantic Tag Registry ({filtered.length})</CardTitle>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Controlled WCAG 2.2 AA accessible palette shared across Leads and Clients. Duplicate names are blocked.
          </p>
        </div>
        <Button size="sm" onClick={() => openTagDrawer()}>
          <Plus className="h-4 w-4" /> Create Tag
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              aria-label="Search tags"
              placeholder="Search tag name or description..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8"
            />
          </div>
          <SelectNative
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as "all" | TagCategoryKey)}
            className="w-44"
          >
            <option value="all">All Categories</option>
            {TAG_CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </SelectNative>
          <label className="flex cursor-pointer items-center gap-1.5 rounded-[6px] border border-border px-2.5 py-1.5 text-xs">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="accent-primary"
            />
            Show archived
          </label>
        </div>

        {filtered.length === 0 ? (
          <EmptyState title="No tags match filter" description="Adjust search/category or create a new semantic tag." />
        ) : (
          <div className="divide-y divide-border rounded-[6px] border border-border">
            {filtered.map((tag) => {
              const isArchived = Boolean(tag.archived_at) || tag.is_active === false;
              return (
                <div key={tag.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                    <TagBadge tag={tag} />
                    <StatusBadge domain="system" value={tag.category || "general"} />
                    {isArchived ? <StatusBadge domain="system" value="archived" /> : null}
                    {tag.description ? (
                      <span className="truncate text-muted-foreground">{tag.description}</span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button type="button" size="sm" variant="ghost" onClick={() => openTagDrawer(tag)}>
                      <Pencil className="h-4 w-4" /> Edit
                    </Button>
                    {isArchived ? (
                      <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => handleRestoreTag(tag)}>
                        <RotateCcw className="h-4 w-4" /> Restore
                      </Button>
                    ) : (
                      <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => setArchiveTarget(tag)}>
                        <Archive className="h-4 w-4" /> Archive
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={form.id ? `Edit Tag · ${form.name}` : "Create Semantic Tag"}
      >
        <form onSubmit={handleSaveTag} className="space-y-4">
          <div className="flex items-center gap-2 rounded-[6px] border border-border bg-muted/40 px-3 py-2 text-xs">
            <span className="text-muted-foreground">Live Preview:</span>
            <TagBadge tag={{ id: form.id || "preview", name: form.name.trim() || "Preview Tag", color: form.color }} />
          </div>
          <FormField label="Tag Name" required>
            <Input
              required
              maxLength={40}
              placeholder="e.g. Priority Retainer"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </FormField>
          <FormField label="Category">
            <SelectNative
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value as TagCategoryKey })}
            >
              {TAG_CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </SelectNative>
          </FormField>
          <FormField label="WCAG AA Color Palette">
            <div className="grid grid-cols-3 gap-2 pt-1">
              {TAG_PALETTE.map((swatch) => {
                const selected = form.color === swatch.key;
                const tone = tagColorToSemanticTone(swatch.key);
                return (
                  <button
                    key={swatch.key}
                    type="button"
                    onClick={() => setForm({ ...form, color: swatch.key })}
                    className={`flex items-center gap-2 rounded-[6px] border px-2 py-1.5 text-left text-xs transition-colors ${
                      selected
                        ? "border-primary bg-[var(--brand-bg)] font-semibold text-foreground"
                        : "border-border hover:bg-muted"
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: `var(--${tone})` }}
                      aria-hidden="true"
                    />
                    <span className="truncate">{swatch.label}</span>
                  </button>
                );
              })}
            </div>
          </FormField>
          <FormField label="Usage Description">
            <Textarea
              rows={2}
              placeholder="When should teams apply this tag?"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setDrawerOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Saving..." : form.id ? "Save Changes" : "Create Tag"}</Button>
          </div>
        </form>
      </Drawer>

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        onConfirm={handleArchiveTag}
        busy={saving}
        danger
        title={`Archive tag "${archiveTarget?.name ?? ""}"?`}
        description="Archived tags remain stored safely in history and can be restored anytime, but are hidden from new lead and client tagging menus."
        confirmLabel="Archive Tag"
      />
    </Card>
  );
}

const SETTINGS_SECTIONS = [
  { key: "policies", label: "General & Transfer Policies" },
  { key: "permissions", label: "Roles & Permissions" },
  { key: "tags", label: "Tag Management" },
  { key: "kpi", label: "KPI Thresholds" },
  { key: "targets", label: "Performance Targets" },
  { key: "catalogue", label: "Service Catalogue" },
  { key: "terms", label: "Terms Templates" },
  { key: "shortcuts", label: "Users, Teams & Audit" }
] as const;

export function SettingsWorkspace({
  settings,
  services,
  terms,
  initialTags = [],
  initialKpiThresholds = DEFAULT_KPI_THRESHOLDS,
  roleMatrix = []
}: {
  settings: Array<Record<string, unknown>>;
  services: Array<Record<string, unknown>>;
  terms: Array<Record<string, unknown>>;
  initialTags?: TagRecord[];
  initialKpiThresholds?: KpiThresholdsConfig;
  roleMatrix?: RolePermissionMatrixRow[];
}) {
  const [section, setSection] = React.useState<(typeof SETTINGS_SECTIONS)[number]["key"]>("policies");
  const [srvDrawerOpen, setSrvDrawerOpen] = React.useState(false);
  const [srvForm, setSrvForm] = React.useState({
    id: "",
    code: "",
    name: "",
    description: "",
    basePriceInr: "50000",
    isStandard: true,
    isActive: true
  });
  const [termsDrawerOpen, setTermsDrawerOpen] = React.useState(false);
  const [termsForm, setTermsForm] = React.useState({
    id: "",
    name: "",
    version: "",
    bodyMarkdown: "",
    isActive: true
  });
  const [saving, setSaving] = React.useState(false);

  const openServiceDrawer = (srv?: Record<string, unknown>) => {
    if (srv) {
      setSrvForm({
        id: String(srv.id),
        code: String(srv.code),
        name: String(srv.name),
        description: String(srv.description || ""),
        basePriceInr: String(Math.round(Number(srv.base_price_paise || 0) / 100)),
        isStandard: Boolean(srv.is_standard),
        isActive: Boolean(srv.is_active)
      });
    } else {
      setSrvForm({ id: "", code: "", name: "", description: "", basePriceInr: "50000", isStandard: true, isActive: true });
    }
    setSrvDrawerOpen(true);
  };

  const openTermsDrawer = (t?: Record<string, unknown>) => {
    if (t) {
      setTermsForm({
        id: String(t.id),
        name: String(t.name),
        version: String(t.version),
        bodyMarkdown: String(t.body_markdown),
        isActive: Boolean(t.is_active)
      });
    } else {
      setTermsForm({ id: "", name: "", version: "v1.1", bodyMarkdown: "", isActive: true });
    }
    setTermsDrawerOpen(true);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-4">
      <nav aria-label="Settings sections" className="space-y-1">
        {SETTINGS_SECTIONS.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => setSection(s.key)}
            className={tabButtonClass(section === s.key, "flex w-full text-left")}
          >
            {s.label}
          </button>
        ))}
      </nav>

      <div className="min-w-0 space-y-4 lg:col-span-3">
        {section === "policies" ? (
          settings.length === 0 ? (
            <EmptyState title="No policy settings configured" description="System policy settings will appear here once initialized." />
          ) : (
            settings.map((s) => (
              <SettingEditorCard
                key={String(s.key)}
                settingKey={String(s.key)}
                initialValue={(s.value as Record<string, unknown>) ?? {}}
                description={(s.description as string) ?? null}
              />
            ))
          )
        ) : null}

        {section === "permissions" ? <RolePermissionsPanel initialRows={roleMatrix} /> : null}

        {section === "tags" ? <TagManagerPanel initialTags={initialTags} /> : null}

        {section === "kpi" ? <KpiThresholdsCard initialThresholds={initialKpiThresholds} /> : null}

        {section === "targets" ? <PerformanceTargetSettings /> : null}

        {section === "catalogue" ? (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle>Service Catalogue (80% Standard / 20% Custom Baseline)</CardTitle>
              <Button size="sm" onClick={() => openServiceDrawer()}>
                <Plus className="h-3.5 w-3.5" /> Add Service
              </Button>
            </CardHeader>
            <CardContent className="divide-y divide-border p-0 text-xs">
              {services.length === 0 ? (
                <div className="p-4">
                  <EmptyState compact title="No services in catalogue" description="Add a service offering to make it selectable during client onboarding." />
                </div>
              ) : (
                services.map((srv) => (
                  <div key={String(srv.id)} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="font-medium text-foreground">
                          {String(srv.name)} <span className="font-mono text-muted-foreground">({String(srv.code)})</span>
                        </p>
                        <StatusBadge value={srv.is_active ? "active" : "inactive"} />
                      </div>
                      <p className="text-secondary-foreground">{String(srv.description || "")}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="tabular-nums font-semibold">{formatInrFromPaise(Number(srv.base_price_paise || 0))}</span>
                      <Button size="sm" variant="ghost" onClick={() => openServiceDrawer(srv)}>
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        ) : null}

        {section === "terms" ? (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle>Agreement Terms Templates</CardTitle>
              <Button size="sm" onClick={() => openTermsDrawer()}>
                <Plus className="h-3.5 w-3.5" /> Add Terms Template
              </Button>
            </CardHeader>
            <CardContent className="divide-y divide-border p-0 text-xs">
              {terms.length === 0 ? (
                <div className="p-4">
                  <EmptyState compact title="No terms templates configured" description="Add an agreement template version for new client onboarding." />
                </div>
              ) : (
                terms.map((t) => (
                  <div key={String(t.id)} className="space-y-1 px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <p className="font-semibold">{String(t.name)} · {String(t.version)}</p>
                        <StatusBadge value={t.is_active ? "active" : "inactive"} />
                      </div>
                      <Button size="sm" variant="ghost" onClick={() => openTermsDrawer(t)}>
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </Button>
                    </div>
                    <p className="whitespace-pre-line text-secondary-foreground">{String(t.body_markdown)}</p>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        ) : null}

        {section === "shortcuts" ? (
          <Card>
            <CardHeader><CardTitle>Administration Modules</CardTitle></CardHeader>
            <CardContent className="grid gap-3 text-xs sm:grid-cols-3">
              <Link href="/employees" className="rounded-[6px] border border-border p-3 hover:bg-muted">
                <p className="font-semibold">Users & Roles</p>
                <p className="mt-0.5 text-muted-foreground">Invite employees & manage access</p>
              </Link>
              <Link href="/teams" className="rounded-[6px] border border-border p-3 hover:bg-muted">
                <p className="font-semibold">Teams</p>
                <p className="mt-0.5 text-muted-foreground">Configure SDR & commercial pods</p>
              </Link>
              <Link href="/audit-logs" className="rounded-[6px] border border-border p-3 hover:bg-muted">
                <p className="font-semibold">Audit Logs</p>
                <p className="mt-0.5 text-muted-foreground">Inspect immutable system history</p>
              </Link>
            </CardContent>
          </Card>
        ) : null}
      </div>

      {/* Service Catalogue Drawer */}
      <Drawer
        open={srvDrawerOpen}
        onClose={() => setSrvDrawerOpen(false)}
        title={srvForm.id ? `Edit Service · ${srvForm.code}` : "Add Catalogue Service"}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (saving) return;
            const inr = Number(srvForm.basePriceInr);
            const parsed = upsertServiceSchema.safeParse({
              id: srvForm.id || undefined,
              code: srvForm.code,
              name: srvForm.name,
              description: srvForm.description || null,
              basePricePaise: Number.isFinite(inr) && inr >= 0 ? Math.round(inr * 100) : -1,
              isStandard: srvForm.isStandard,
              isActive: srvForm.isActive
            });
            if (!parsed.success) {
              toast.error(parsed.error.issues[0]?.message || "Invalid service details.");
              return;
            }
            setSaving(true);
            try {
              await callAction(upsertServiceAction(parsed.data));
              toast.success("Service catalogue saved.");
              setSrvDrawerOpen(false);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Unable to save service");
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-4"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Service Code" required>
              <Input required disabled={Boolean(srvForm.id)} placeholder="SEO-GROWTH" value={srvForm.code} onChange={(e) => setSrvForm({ ...srvForm, code: e.target.value })} />
            </FormField>
            <FormField label="Base Price (INR)" required>
              <Input type="number" min={0} required value={srvForm.basePriceInr} onChange={(e) => setSrvForm({ ...srvForm, basePriceInr: e.target.value })} />
            </FormField>
          </div>
          <FormField label="Service Name" required>
            <Input required value={srvForm.name} onChange={(e) => setSrvForm({ ...srvForm, name: e.target.value })} />
          </FormField>
          <FormField label="Scope Description">
            <Textarea value={srvForm.description} onChange={(e) => setSrvForm({ ...srvForm, description: e.target.value })} />
          </FormField>
          <div className="flex flex-wrap gap-4 text-xs">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={srvForm.isStandard} onChange={(e) => setSrvForm({ ...srvForm, isStandard: e.target.checked })} className="accent-primary" />
              Standard Offering (80%)
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={srvForm.isActive} onChange={(e) => setSrvForm({ ...srvForm, isActive: e.target.checked })} className="accent-primary" />
              Active in Onboarding
            </label>
          </div>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setSrvDrawerOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Save Service"}</Button>
          </div>
        </form>
      </Drawer>

      {/* Terms Template Drawer */}
      <Drawer
        open={termsDrawerOpen}
        onClose={() => setTermsDrawerOpen(false)}
        title={termsForm.id ? `Edit Terms · ${termsForm.version}` : "Add Agreement Terms Version"}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (saving) return;
            const parsed = upsertTermsTemplateSchema.safeParse({
              id: termsForm.id || undefined,
              name: termsForm.name,
              version: termsForm.version,
              bodyMarkdown: termsForm.bodyMarkdown,
              isActive: termsForm.isActive
            });
            if (!parsed.success) {
              toast.error(parsed.error.issues[0]?.message || "Invalid terms template fields.");
              return;
            }
            setSaving(true);
            try {
              await callAction(upsertTermsTemplateAction(parsed.data));
              toast.success("Terms template saved.");
              setTermsDrawerOpen(false);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Unable to save terms template");
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-4"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Template Name" required>
              <Input required placeholder="Standard Commercial MSA" value={termsForm.name} onChange={(e) => setTermsForm({ ...termsForm, name: e.target.value })} />
            </FormField>
            <FormField label="Version" required>
              <Input required placeholder="v2.0" value={termsForm.version} onChange={(e) => setTermsForm({ ...termsForm, version: e.target.value })} />
            </FormField>
          </div>
          <FormField label="Terms Body (Markdown)" required>
            <Textarea rows={6} required value={termsForm.bodyMarkdown} onChange={(e) => setTermsForm({ ...termsForm, bodyMarkdown: e.target.value })} />
          </FormField>
          <label className="flex items-center gap-2 text-xs font-medium">
            <input type="checkbox" checked={termsForm.isActive} onChange={(e) => setTermsForm({ ...termsForm, isActive: e.target.checked })} className="accent-primary" />
            Active for New Client Onboarding
          </label>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setTermsDrawerOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Save Terms"}</Button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
