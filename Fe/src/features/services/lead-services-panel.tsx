"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Briefcase, Plus, Star, Trash2 } from "lucide-react";
import type {
  LeadRequirementStatus,
  LeadServiceItem,
  LeadServiceStatus
} from "@esperance/ba";
import {
  LEAD_REQUIREMENT_STATUSES,
  LEAD_SERVICE_STATUS_LABELS,
  LEAD_SERVICE_STATUSES,
  formatInrFromPaise
} from "@esperance/ba/shared-core";
import {
  addLeadServiceAction,
  removeLeadServiceAction,
  setLeadRequirementsStatusAction,
  updateLeadServiceAction
} from "@/features/services/actions";
import { useSelectableServices } from "@/features/services/service-picker";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, FormField, Input, SelectNative, Textarea } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";

const REQ_LABELS: Record<LeadRequirementStatus, string> = {
  not_confirmed: "Requirements Not Confirmed",
  partially_confirmed: "Partially Confirmed",
  confirmed: "Confirmed"
};

export function LeadServicesPanel({
  leadId,
  initialItems,
  initialReqStatus,
  canUpdate
}: {
  leadId: string;
  initialItems: LeadServiceItem[];
  initialReqStatus: LeadRequirementStatus;
  canUpdate: boolean;
}) {
  const router = useRouter();
  const { items: catalogue } = useSelectableServices();
  const [busy, setBusy] = React.useState(false);
  const [showAdd, setShowAdd] = React.useState(false);
  const [addMode, setAddMode] = React.useState<"catalog" | "other">("catalog");
  const [selectedServiceId, setSelectedServiceId] = React.useState("");
  const [otherDesc, setOtherDesc] = React.useState("");
  const [reqs, setReqs] = React.useState("");
  const [budgetInr, setBudgetInr] = React.useState("");
  const [timeline, setTimeline] = React.useState("");
  const [editingItem, setEditingItem] = React.useState<LeadServiceItem | null>(null);
  const [editForm, setEditForm] = React.useState({
    status: "interested" as LeadServiceStatus,
    requirements: "",
    budgetInr: "",
    expectedTimeline: "",
    notes: ""
  });

  const existingIds = new Set(initialItems.map((i) => i.serviceId).filter(Boolean));
  const addableServices = catalogue.filter((s) => !existingIds.has(s.id));

  async function handleReqStatus(next: LeadRequirementStatus) {
    setBusy(true);
    try {
      await callAction(setLeadRequirementsStatusAction(leadId, next));
      toast.success("Requirement confirmation updated.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update requirement status.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const budgetPaise = budgetInr.trim() ? Math.round(Number(budgetInr) * 100) : null;
      await callAction(
        addLeadServiceAction(leadId, {
          ...(addMode === "catalog" ? { serviceId: selectedServiceId } : { otherDescription: otherDesc.trim() }),
          isPrimary: initialItems.length === 0,
          requirements: reqs.trim() || null,
          budgetPaise,
          expectedTimeline: timeline.trim() || null
        })
      );
      toast.success("Service requirement added.");
      setShowAdd(false);
      setSelectedServiceId("");
      setOtherDesc("");
      setReqs("");
      setBudgetInr("");
      setTimeline("");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to add service.");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(item: LeadServiceItem) {
    setEditingItem(item);
    setEditForm({
      status: item.status,
      requirements: item.requirements ?? "",
      budgetInr: item.budgetPaise != null ? String(Math.round(item.budgetPaise / 100)) : "",
      expectedTimeline: item.expectedTimeline ?? "",
      notes: item.notes ?? ""
    });
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingItem) return;
    setBusy(true);
    try {
      await callAction(
        updateLeadServiceAction(leadId, editingItem.id, {
          status: editForm.status,
          requirements: editForm.requirements.trim() || null,
          budgetPaise: editForm.budgetInr.trim() ? Math.round(Number(editForm.budgetInr) * 100) : null,
          expectedTimeline: editForm.expectedTimeline.trim() || null,
          notes: editForm.notes.trim() || null
        })
      );
      toast.success("Service details updated.");
      setEditingItem(null);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update service.");
    } finally {
      setBusy(false);
    }
  }

  async function setPrimary(itemId: string) {
    setBusy(true);
    try {
      await callAction(updateLeadServiceAction(leadId, itemId, { isPrimary: true }));
      toast.success("Primary service updated.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to set primary service.");
    } finally {
      setBusy(false);
    }
  }

  async function removeItem(itemId: string) {
    setBusy(true);
    try {
      await callAction(removeLeadServiceAction(leadId, itemId));
      toast.success("Service removed from lead.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to remove service.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
            <Briefcase className="size-4 text-primary" /> Interested Services & Requirements
          </CardTitle>
          <Badge
            tone={
              initialReqStatus === "confirmed"
                ? "success"
                : initialReqStatus === "partially_confirmed"
                  ? "info"
                  : "warning"
            }
          >
            {REQ_LABELS[initialReqStatus]}
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canUpdate ? (
            <>
              <SelectNative
                className="h-8 w-44 text-xs"
                value={initialReqStatus}
                disabled={busy}
                onChange={(e) => handleReqStatus(e.target.value as LeadRequirementStatus)}
                aria-label="Requirements confirmation status"
              >
                {LEAD_REQUIREMENT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {REQ_LABELS[s]}
                  </option>
                ))}
              </SelectNative>
              <Button size="sm" variant="outline" onClick={() => setShowAdd((v) => !v)}>
                <Plus className="size-3.5" /> Add Service
              </Button>
            </>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="space-y-3 text-xs">
        {showAdd && canUpdate ? (
          <form onSubmit={handleAdd} className="space-y-3 rounded-md border border-border bg-muted/40 p-3">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={addMode === "catalog" ? "secondary" : "ghost"}
                onClick={() => setAddMode("catalog")}
              >
                Catalogue Service
              </Button>
              <Button
                type="button"
                size="sm"
                variant={addMode === "other" ? "secondary" : "ghost"}
                onClick={() => setAddMode("other")}
              >
                Other Requirement
              </Button>
            </div>
            {addMode === "catalog" ? (
              <FormField label="Service" required>
                <SelectNative
                  value={selectedServiceId}
                  onChange={(e) => setSelectedServiceId(e.target.value)}
                  required
                >
                  <option value="">Select active service…</option>
                  {addableServices.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.category} · {s.name} ({s.code})
                    </option>
                  ))}
                </SelectNative>
              </FormField>
            ) : (
              <FormField label="Custom Service Need" required>
                <Input
                  value={otherDesc}
                  onChange={(e) => setOtherDesc(e.target.value)}
                  placeholder="Describe custom service request"
                  required
                  minLength={3}
                />
              </FormField>
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <FormField label="Estimated Budget (INR)">
                <Input
                  type="number"
                  min={0}
                  value={budgetInr}
                  onChange={(e) => setBudgetInr(e.target.value)}
                  placeholder="e.g. 50000"
                />
              </FormField>
              <FormField label="Expected Timeline">
                <Input
                  value={timeline}
                  onChange={(e) => setTimeline(e.target.value)}
                  placeholder="e.g. Q4 / 4 weeks"
                />
              </FormField>
            </div>
            <FormField label="Requirement Notes">
              <Textarea
                rows={2}
                value={reqs}
                onChange={(e) => setReqs(e.target.value)}
                placeholder="Specific deliverables or scope details mentioned by lead…"
              />
            </FormField>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowAdd(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" loading={busy}>
                Save Service
              </Button>
            </div>
          </form>
        ) : null}

        {initialItems.length === 0 ? (
          <p className="rounded-md border border-dashed border-border p-3 text-muted-foreground">
            No services attached yet. Add catalogue services or keep status as Requirements Not Confirmed until discovery.
          </p>
        ) : (
          <div className="divide-y divide-border rounded-md border border-border">
            {initialItems.map((item) => (
              <div key={item.id} className="space-y-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.isPrimary ? <Star className="size-3.5 fill-[var(--warning)] text-[var(--warning)]" /> : null}
                    {item.serviceCode ? (
                      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">{item.serviceCode}</span>
                    ) : null}
                    <span className="font-semibold text-foreground">{item.serviceName}</span>
                    <Badge tone="neutral">{LEAD_SERVICE_STATUS_LABELS[item.status]}</Badge>
                    {!item.serviceActive ? <Badge tone="warning">Archived / Disabled</Badge> : null}
                  </div>
                  {canUpdate ? (
                    <div className="flex items-center gap-1">
                      {!item.isPrimary ? (
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPrimary(item.id)}>
                          Make Primary
                        </Button>
                      ) : null}
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => startEdit(item)}>
                        Edit
                      </Button>
                      {item.status !== "proposed" && item.status !== "accepted" ? (
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => removeItem(item.id)} title="Remove">
                          <Trash2 className="size-3.5 text-[var(--danger)]" />
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground">
                  {item.budgetPaise != null ? <span>Budget: {formatInrFromPaise(item.budgetPaise)}</span> : null}
                  {item.expectedTimeline ? <span>Timeline: {item.expectedTimeline}</span> : null}
                </div>
                {item.requirements ? <p className="text-secondary-foreground">{item.requirements}</p> : null}

                {editingItem?.id === item.id ? (
                  <form onSubmit={handleSaveEdit} className="mt-2 space-y-2 rounded border border-border bg-muted/40 p-2.5">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <FormField label="Stage">
                        <SelectNative
                          value={editForm.status}
                          onChange={(e) => setEditForm((p) => ({ ...p, status: e.target.value as LeadServiceStatus }))}
                        >
                          {LEAD_SERVICE_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {LEAD_SERVICE_STATUS_LABELS[st]}
                            </option>
                          ))}
                        </SelectNative>
                      </FormField>
                      <FormField label="Est. Budget (INR)">
                        <Input
                          type="number"
                          min={0}
                          value={editForm.budgetInr}
                          onChange={(e) => setEditForm((p) => ({ ...p, budgetInr: e.target.value }))}
                        />
                      </FormField>
                      <FormField label="Timeline">
                        <Input
                          value={editForm.expectedTimeline}
                          onChange={(e) => setEditForm((p) => ({ ...p, expectedTimeline: e.target.value }))}
                        />
                      </FormField>
                    </div>
                    <FormField label="Requirements">
                      <Textarea
                        rows={2}
                        value={editForm.requirements}
                        onChange={(e) => setEditForm((p) => ({ ...p, requirements: e.target.value }))}
                      />
                    </FormField>
                    <div className="flex justify-end gap-2">
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEditingItem(null)}>
                        Cancel
                      </Button>
                      <Button type="submit" size="sm" loading={busy}>
                        Save Changes
                      </Button>
                    </div>
                  </form>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
