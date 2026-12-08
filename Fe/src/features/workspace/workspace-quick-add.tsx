"use client";

import * as React from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button, Input } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { createWorkItemAction } from "./actions";

/** One-line capture for My Workspace: adds a To Do card due today, or to the Inbox. */
export function WorkspaceQuickAdd({ todayIst }: { todayIst: string }) {
  const [title, setTitle] = React.useState("");
  const [forToday, setForToday] = React.useState(true);
  const [saving, setSaving] = React.useState(false);

  return (
    <form
      className="flex flex-col gap-2 sm:flex-row sm:items-center"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!title.trim() || saving) return;
        setSaving(true);
        try {
          await callAction(
            createWorkItemAction(
              forToday ? { title: title.trim(), listKey: "todo", dueDate: todayIst } : { title: title.trim(), listKey: "inbox" }
            )
          );
          toast.success(forToday ? "Added to today's work" : "Added to your Inbox");
          setTitle("");
        } catch (err) {
          toast.error((err as Error).message);
        } finally {
          setSaving(false);
        }
      }}
    >
      <Input
        aria-label="Add a task"
        placeholder="What do you need to get done?"
        value={title}
        maxLength={200}
        onChange={(e) => setTitle(e.target.value)}
        className="h-10 flex-1"
      />
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-1.5 whitespace-nowrap text-[13px] text-secondary-foreground">
          <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" checked={forToday} onChange={(e) => setForToday(e.target.checked)} />
          Due today
        </label>
        <Button type="submit" loading={saving} disabled={!title.trim()}>
          {saving ? null : <Plus aria-hidden="true" />} Add task
        </Button>
      </div>
    </form>
  );
}
