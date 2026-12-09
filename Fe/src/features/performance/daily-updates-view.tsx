"use client";

import * as React from "react";
import { Check, ClipboardCheck, Clock } from "lucide-react";
import { toast } from "sonner";
import { submitDailyUpdateSchema } from "@esperance/ba/shared-core";
import { PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, FormField, Input, Textarea } from "@/components/ui/primitives";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/tables/table";
import { reviewDailyUpdateAction, submitDailyUpdateAction } from "@/features/commercial/actions";

import { callAction } from "@/lib/action-result";
const DRAFT_KEY_PREFIX = "eos_daily_update_draft_";

export function DailyUpdatesView({
  userId,
  todayIst,
  autoCounts,
  updates,
  canReview
}: {
  userId: string;
  todayIst: string;
  autoCounts: Record<string, number>;
  updates: Array<Record<string, unknown>>;
  canReview: boolean;
}) {
  const draftKey = `${DRAFT_KEY_PREFIX}${userId}_${todayIst}`;
  const [saving, setSaving] = React.useState(false);
  const [reviewTargetId, setReviewTargetId] = React.useState<string | null>(null);
  const [form, setForm] = React.useState({
    workDate: todayIst,
    summary: "",
    accomplishments: "",
    blockers: "",
    tomorrowPlan: ""
  });

  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem(draftKey);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<typeof form>;
        setForm((prev) => ({ ...prev, ...parsed }));
      }
    } catch {
      // ignore
    }
  }, [draftKey]);

  const updateField = (key: keyof typeof form, value: string) => {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      try {
        window.localStorage.setItem(`${DRAFT_KEY_PREFIX}${userId}_${prev.workDate}`, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const parsed = submitDailyUpdateSchema.safeParse({
      workDate: form.workDate,
      summary: form.summary,
      accomplishments: form.accomplishments,
      blockers: form.blockers || null,
      tomorrowPlan: form.tomorrowPlan
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Please complete required daily update fields.");
      return;
    }
    setSaving(true);
    try {
      await callAction(submitDailyUpdateAction(parsed.data));
      try {
        window.localStorage.removeItem(`${DRAFT_KEY_PREFIX}${userId}_${form.workDate}`);
      } catch {
        // ignore
      }
      toast.success("Daily work update submitted.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to submit update");
    } finally {
      setSaving(false);
    }
  };

  const confirmReview = async (notes: string) => {
    if (!reviewTargetId) return;
    setSaving(true);
    try {
      await callAction(reviewDailyUpdateAction(reviewTargetId, notes || "Reviewed"));
      toast.success("Daily update marked reviewed.");
      setReviewTargetId(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to review update");
    } finally {
      setSaving(false);
    }
  };

  const todayRecord = updates.find((u) => String(u.work_date) === todayIst);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Daily Updates"
        description="Complete in under two minutes. System counts below are read-only and derived from validated activity records."
        actions={
          <div className="flex items-center gap-2 text-xs">
            <Badge tone="warning" className="gap-1"><Clock className="h-3.5 w-3.5" /> Deadline: 7:00 PM IST</Badge>
            <StatusBadge value={String(todayRecord?.status ?? "not_submitted")} domain="daily_update" />
          </div>
        }
      />

      {/* Read-only System Auto-Counts */}
      <Card>
        <CardHeader><CardTitle>Verified System Counts ({todayIst}) — Read Only</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 text-xs">
          {Object.entries(autoCounts).map(([key, val]) => (
            <div key={key} className="rounded-[6px] border border-border bg-background p-3">
              <span className="block text-xs capitalize text-muted-foreground">
                {key.replace(/([A-Z])/g, " $1")}
              </span>
              <span className="mt-1 block tabular-nums text-xl font-semibold text-foreground">{val}</span>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Daily Work Summary</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2">
            <FormField label="Work Date (IST)" required>
              <Input type="date" required value={form.workDate} onChange={(e) => updateField("workDate", e.target.value)} />
            </FormField>
            <div />
            <FormField label="Work Summary" required className="sm:col-span-2">
              <Textarea required minLength={10} placeholder="Key outcomes and client interactions today..." value={form.summary} onChange={(e) => updateField("summary", e.target.value)} />
            </FormField>
            <FormField label="Accomplishments" required>
              <Textarea required minLength={5} value={form.accomplishments} onChange={(e) => updateField("accomplishments", e.target.value)} />
            </FormField>
            <FormField label="Blockers (Optional)">
              <Textarea value={form.blockers} onChange={(e) => updateField("blockers", e.target.value)} />
            </FormField>
            <FormField label="Tomorrow's Plan" required className="sm:col-span-2">
              <Textarea required minLength={5} value={form.tomorrowPlan} onChange={(e) => updateField("tomorrowPlan", e.target.value)} />
            </FormField>
            <div className="flex items-center justify-between sm:col-span-2 border-t border-border pt-3">
              <span className="text-xs text-muted-foreground">Draft saved automatically in this browser.</span>
              <Button type="submit" disabled={saving}>
                <ClipboardCheck className="h-3.5 w-3.5" /> {saving ? "Submitting..." : "Submit Daily Update"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Submission History</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <Table>
            <TableHeader sticky={false}>
              <tr>
                <TableHead>Date</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Summary</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Action</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {updates.map((u) => (
                <TableRow key={String(u.id)}>
                  <TableCell className="whitespace-nowrap  tabular-nums font-medium">{String(u.work_date)}</TableCell>
                  <TableCell className="uppercase">{String(u.role)}</TableCell>
                  <TableCell className="text-secondary-foreground">{String(u.summary)}</TableCell>
                  <TableCell><StatusBadge value={String(u.status)} domain="daily_update" /></TableCell>
                  <TableCell>
                    {canReview && u.status !== "reviewed" && u.status !== "not_submitted" ? (
                      <Button size="sm" variant="outline" onClick={() => setReviewTargetId(String(u.id))}>
                        <Check className="h-3.5 w-3.5" /> Review
                      </Button>
                    ) : "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <ReasonDialog
        open={Boolean(reviewTargetId)}
        title="Review Daily Work Update"
        description="Add optional manager feedback before marking this daily update reviewed."
        label="Manager Review Note (Optional)"
        placeholder="Great outreach execution today..."
        required={false}
        minLength={0}
        initialValue="Reviewed"
        confirmLabel="Mark Reviewed"
        busy={saving}
        onClose={() => setReviewTargetId(null)}
        onConfirm={confirmReview}
      />
    </div>
  );
}
