"use client";

import * as React from "react";
import { Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { TAG_PALETTE, type TagRecord } from "@esperance/ba/shared";
import { TagBadge, TagList } from "@/components/shared/semantic-badges";
import { createTagAction } from "@/features/crm/actions";
import { callAction } from "@/lib/action-result";
import { Button, Drawer, FormField, Input, SelectNative } from "@/components/ui/primitives";

export { TagList as TagPills };

export function ManageTagsDrawer({
  open,
  title,
  description = "Search, toggle, or create accessible tags without leaving your workflow.",
  availableTags,
  selectedTagIds,
  onClose,
  onSave,
  allowCreate = true
}: {
  open: boolean;
  title: string;
  description?: string;
  availableTags: TagRecord[];
  selectedTagIds: string[];
  onClose: () => void;
  onSave: (tagIds: string[]) => Promise<void>;
  allowCreate?: boolean;
}) {
  const [tags, setTags] = React.useState<TagRecord[]>(availableTags);
  const [selected, setSelected] = React.useState<string[]>(selectedTagIds);
  const [search, setSearch] = React.useState("");
  const [newName, setNewName] = React.useState("");
  const [newColor, setNewColor] = React.useState<string>("blue");
  const [newCategory, setNewCategory] = React.useState<"general" | "service" | "source" | "custom">("general");
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    setTags(availableTags);
  }, [availableTags]);

  React.useEffect(() => {
    if (open) {
      setSelected(selectedTagIds);
      setSearch("");
    }
  }, [open, selectedTagIds]);

  const filteredTags = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return tags.filter(
      (t) =>
        !t.archived_at &&
        t.is_active &&
        (!q || t.name.toLowerCase().includes(q) || (t.category ?? "general").toLowerCase().includes(q))
    );
  }, [tags, search]);

  const toggle = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleCreateTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || saving) return;
    setSaving(true);
    try {
      const created = await callAction(
        createTagAction({
          name: newName.trim(),
          color: newColor,
          category: newCategory
        })
      );
      setTags((prev) => [...prev.filter((t) => t.id !== created.id), created]);
      setSelected((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]));
      setNewName("");
      toast.success(`Tag "${created.name}" created and selected.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to create tag");
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSave(selected);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update tags");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer open={open} onClose={onClose} title={title} description={description}>
      <div className="space-y-5">
        {selected.length > 0 ? (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-foreground">Selected ({selected.length})</p>
            <div className="flex flex-wrap gap-1.5">
              {tags
                .filter((t) => selected.includes(t.id))
                .map((t) => (
                  <TagBadge key={t.id} tag={t} onRemove={toggle} />
                ))}
            </div>
          </div>
        ) : null}

        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              aria-label="Search tags"
              placeholder="Search tags by name or category..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8"
            />
          </div>
          {filteredTags.length === 0 ? (
            <p className="text-xs text-muted-foreground">No matching active tags found.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {filteredTags.map((t) => {
                const active = selected.includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggle(t.id)}
                    aria-pressed={active}
                    className={`rounded-[6px] p-0.5 transition-all ${
                      active ? "ring-2 ring-ring ring-offset-1 ring-offset-background" : "opacity-85 hover:opacity-100"
                    }`}
                  >
                    <TagBadge tag={t} />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {allowCreate ? (
          <form onSubmit={handleCreateTag} className="space-y-3 rounded-[8px] border border-border bg-muted/40 p-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Plus className="h-3.5 w-3.5" /> Create New Tag
            </p>
            <div className="grid gap-2 sm:grid-cols-3">
              <div className="sm:col-span-3">
                <FormField label="Tag Name">
                  <Input
                    placeholder="e.g. Enterprise SLA"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                </FormField>
              </div>
              <div className="sm:col-span-2">
                <FormField label="Color">
                  <SelectNative value={newColor} onChange={(e) => setNewColor(e.target.value)}>
                    {TAG_PALETTE.map((c) => (
                      <option key={c.key} value={c.key}>{c.label}</option>
                    ))}
                  </SelectNative>
                </FormField>
              </div>
              <FormField label="Category">
                <SelectNative value={newCategory} onChange={(e) => setNewCategory(e.target.value as "general" | "service" | "source" | "custom")}>
                  <option value="general">General</option>
                  <option value="service">Service</option>
                  <option value="source">Source</option>
                  <option value="custom">Custom</option>
                </SelectNative>
              </FormField>
            </div>
            <Button type="submit" variant="outline" size="sm" disabled={saving || !newName.trim()}>
              <Plus className="h-3.5 w-3.5" /> Add Tag
            </Button>
          </form>
        ) : null}

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving}>{saving ? "Saving..." : "Apply Tags"}</Button>
        </div>
      </div>
    </Drawer>
  );
}
