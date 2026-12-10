"use client";

import * as React from "react";
import Link from "next/link";
import { CheckSquare, ChevronDown, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button, FormField, Input, SelectNative, Textarea } from "@/components/ui/primitives";
import { SearchSelect, type SearchSelectOption } from "@/components/forms/search-select";
import { callAction } from "@/lib/action-result";
import { createWorkItemAction } from "./actions";

export interface QuickCreateLink {
  label: string;
  href: string;
  description: string;
}

/**
 * Global "Create" menu in the header. Task is created in place; the other
 * entries are only the create flows this employee is authorized for (built
 * on the server from the permission matrix).
 */
export function QuickCreate({ links, canAssign }: { links: QuickCreateLink[]; canAssign: boolean }) {
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [taskOpen, setTaskOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  // "c" opens the task dialog (not while typing in a field).
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "c" || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      if (document.querySelector("[role=dialog],[role=alertdialog]")) return;
      e.preventDefault();
      setTaskOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="relative" ref={ref}>
      <Button size="sm" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>
        <Plus aria-hidden="true" />
        <span className="hidden sm:inline">Create</span>
        <ChevronDown className="hidden sm:block" aria-hidden="true" />
      </Button>
      {menuOpen ? (
        <div role="menu" aria-label="Create" className="absolute right-0 z-40 mt-1.5 w-72 rounded-[8px] border border-border bg-popover p-1.5 text-popover-foreground shadow-lg">
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-start gap-2.5 rounded-[6px] px-2.5 py-2 text-left hover:bg-[var(--hover-bg)]"
            onClick={() => {
              setMenuOpen(false);
              setTaskOpen(true);
            }}
          >
            <CheckSquare className="mt-0.5 h-4 w-4 text-primary" aria-hidden="true" />
            <span>
              <span className="block text-[13px] font-medium text-foreground">
                Task <kbd className="ml-1 rounded bg-muted px-1 text-[11px] text-secondary-foreground">C</kbd>
              </span>
              <span className="block text-xs text-secondary-foreground">{canAssign ? "For you or someone on your team" : "Add to your Inbox or board"}</span>
            </span>
          </button>
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              role="menuitem"
              onClick={() => setMenuOpen(false)}
              className="flex items-start gap-2.5 rounded-[6px] px-2.5 py-2 hover:bg-[var(--hover-bg)]"
            >
              <Plus className="mt-0.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <span>
                <span className="block text-[13px] font-medium text-foreground">{l.label}</span>
                <span className="block text-xs text-secondary-foreground">{l.description}</span>
              </span>
            </Link>
          ))}
        </div>
      ) : null}
      {taskOpen ? <QuickTaskDialog canAssign={canAssign} onClose={() => setTaskOpen(false)} /> : null}
    </div>
  );
}

function QuickTaskDialog({ canAssign, onClose }: { canAssign: boolean; onClose: () => void }) {
  const [title, setTitle] = React.useState("");
  const [listKey, setListKey] = React.useState<"inbox" | "todo">("inbox");
  const [dueDate, setDueDate] = React.useState("");
  const [assignee, setAssignee] = React.useState<SearchSelectOption | null>(null);
  const [reviewRequired, setReviewRequired] = React.useState(false);
  const [reviewer, setReviewer] = React.useState<SearchSelectOption | null>(null);
  const [criteria, setCriteria] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const panelRef = React.useRef<HTMLFormElement>(null);

  // Latest values via refs so parent re-renders (a new onClose each time) do not
  // re-run the mount effect, which would pull focus back to the title field
  // and close an open assignee search.
  const closeRef = React.useRef(onClose);
  const savingRef = React.useRef(saving);
  closeRef.current = onClose;
  savingRef.current = saving;

  React.useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    panelRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !savingRef.current) closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!title.trim()) {
      setError("Title is required.");
      return;
    }
    if (reviewRequired && !reviewer) {
      setError("Choose who will review this work.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const created = await callAction(
        createWorkItemAction({
          title: title.trim(),
          listKey,
          dueDate: dueDate || null,
          ownerId: assignee?.value ?? null,
          reviewRequired,
          reviewerId: reviewRequired ? reviewer?.value ?? null : null,
          acceptanceCriteria: criteria.trim() || null
        })
      );
      toast.success(assignee ? `Assigned "${created.title}" to ${assignee.label.replace(/ \(.*\)$/, "")}` : `Added "${created.title}"`);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]" role="dialog" aria-modal="true" aria-labelledby="quick-task-title">
      <div className="fixed inset-0 bg-[var(--overlay-backdrop)]" onClick={saving ? undefined : onClose} />
      <form ref={panelRef} onSubmit={submit} className="relative z-10 w-full max-w-md space-y-4 rounded-[10px] border border-border bg-[var(--elevated)] p-5 shadow-lg">
        <h2 id="quick-task-title" className="text-base font-semibold text-foreground">
          New task
        </h2>
        <FormField label="Title" htmlFor="qt-title" required error={error ?? undefined}>
          <Input id="qt-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="What needs to be done?" aria-invalid={Boolean(error)} />
        </FormField>
        <div className="grid grid-cols-2 gap-3">
          <FormField label="Add to" htmlFor="qt-list">
            <SelectNative id="qt-list" value={listKey} onChange={(e) => setListKey(e.target.value as "inbox" | "todo")}>
              <option value="inbox">Inbox</option>
              <option value="todo">To Do</option>
            </SelectNative>
          </FormField>
          <FormField label="Due date" htmlFor="qt-due">
            <Input id="qt-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </FormField>
        </div>
        {canAssign ? (
          <FormField label="Assign to" htmlFor="qt-assignee" hint="Leave empty to keep it for yourself. Only people who report to you can be chosen.">
            <SearchSelect id="qt-assignee" kind="employee" value={assignee} onChange={setAssignee} placeholder="Myself" ariaLabel="Assign to" />
          </FormField>
        ) : null}
        <label className="flex w-fit items-center gap-2 text-sm font-medium text-foreground">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[var(--primary)]"
            checked={reviewRequired}
            onChange={(e) => setReviewRequired(e.target.checked)}
          />
          Needs review before completion
        </label>
        {reviewRequired ? (
          <>
            <FormField label="Reviewer" htmlFor="qt-reviewer" required>
              <SearchSelect id="qt-reviewer" kind="employee" value={reviewer} onChange={setReviewer} placeholder="Choose reviewer" ariaLabel="Reviewer" />
            </FormField>
            <FormField label="Acceptance criteria" htmlFor="qt-criteria">
              <Textarea id="qt-criteria" rows={2} maxLength={4000} value={criteria} onChange={(e) => setCriteria(e.target.value)} />
            </FormField>
          </>
        ) : null}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            {assignee ? "Assign task" : "Add task"}
          </Button>
        </div>
      </form>
    </div>
  );
}
