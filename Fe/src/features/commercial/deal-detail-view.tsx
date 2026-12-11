"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, CheckCircle2, Download, FileText, FolderKanban, Plus, Trash2 } from "lucide-react";
import { formatDate, formatInrFromPaise, routes, type DealStage } from "@esperance/ba/shared";
import { SERVICE_BILLING_LABELS, SERVICE_BILLING_MODELS, type ServiceBillingModel } from "@esperance/ba/shared-core";
import { PageHeader, PriorityBadge, StatusBadge } from "@/components/shared/kpi-card";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Drawer, FormField, Input, SelectNative, Textarea } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button-link";
import { useSelectableServices } from "@/features/services/service-picker";
import {
  generateProposalPdfAction,
  getProposalDownloadUrlAction,
  setDealServicesAction
} from "@/features/services/actions";
import { updateDealStageAction } from "@/features/commercial/actions";
import { callAction } from "@/lib/action-result";

interface LineDraft {
  serviceId: string;
  otherDescription: string;
  billingModel: string;
  quantity: string;
  unit: string;
  unitPriceInr: string;
  deliverablesSummary: string;
}

export function DealDetailView({
  deal,
  serviceItems,
  proposals,
  project,
  canWrite,
  canProposal,
  canOnboard,
  canProject
}: {
  deal: Record<string, unknown>;
  serviceItems: Array<Record<string, unknown>>;
  proposals: Array<Record<string, unknown>>;
  project: Record<string, unknown> | null;
  canWrite: boolean;
  canProposal: boolean;
  canOnboard: boolean;
  canProject: boolean;
}) {
  const router = useRouter();
  const { items: catalogue } = useSelectableServices();
  const client = deal.client as { id?: string; client_code?: string; company_name?: string } | null;
  const dealId = String(deal.id);
  const clientId = String(deal.client_id);

  const [lines, setLines] = React.useState<LineDraft[]>(() =>
    serviceItems.map((it) => ({
      serviceId: it.service_id ? String(it.service_id) : "",
      otherDescription: it.other_description ? String(it.other_description) : "",
      billingModel: it.billing_model ? String(it.billing_model) : "one_time",
      quantity: String(it.quantity ?? 1),
      unit: it.unit ? String(it.unit) : "project",
      unitPriceInr: String(Math.round(Number(it.unit_price_paise ?? 0) / 100)),
      deliverablesSummary: it.deliverables_summary ? String(it.deliverables_summary) : ""
    }))
  );
  const [savingLines, setSavingLines] = React.useState(false);

  // Proposal PDF drawer
  const [propOpen, setPropOpen] = React.useState(false);
  const [propForm, setPropForm] = React.useState({
    title: `${String(deal.title)} Proposal`,
    scopeSummary: "",
    paymentTerms: "50% upfront on kickoff, 50% on final delivery.",
    validUntil: "",
    notes: "",
    status: "draft" as "draft" | "sent"
  });
  const [generatingPdf, setGeneratingPdf] = React.useState(false);
  const [stageBusy, setStageBusy] = React.useState(false);

  const totalPaise = lines.reduce((sum, l) => {
    const qty = Math.max(0.01, Number(l.quantity) || 1);
    const unitPaise = Math.round((Number(l.unitPriceInr) || 0) * 100);
    return sum + Math.round(qty * unitPaise);
  }, 0);

  async function handleSaveLines() {
    setSavingLines(true);
    try {
      const payload = lines
        .filter((l) => l.serviceId || l.otherDescription.trim().length >= 3)
        .map((l) => {
          const qty = Math.max(0.01, Number(l.quantity) || 1);
          const unitPricePaise = Math.max(0, Math.round((Number(l.unitPriceInr) || 0) * 100));
          return {
            ...(l.serviceId ? { serviceId: l.serviceId } : { otherDescription: l.otherDescription.trim() }),
            billingModel: (l.billingModel || null) as ServiceBillingModel | null,
            quantity: qty,
            unit: l.unit.trim() || null,
            unitPricePaise,
            totalPricePaise: Math.round(qty * unitPricePaise),
            deliverablesSummary: l.deliverablesSummary.trim() || null
          };
        });
      await callAction(setDealServicesAction(dealId, payload, true));
      toast.success("Deal service line items saved & Deal value synced.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save deal line items.");
    } finally {
      setSavingLines(false);
    }
  }

  async function handleGenerateProposal(e: React.FormEvent) {
    e.preventDefault();
    const validLines = lines.filter((l) => l.serviceId || l.otherDescription.trim().length >= 3);
    if (validLines.length === 0) {
      toast.error("Add at least one service line item before generating a Proposal PDF.");
      return;
    }
    setGeneratingPdf(true);
    try {
      const byId = new Map(catalogue.map((s) => [s.id, s]));
      const items = validLines.map((l) => {
        const svc = l.serviceId ? byId.get(l.serviceId) : undefined;
        const qty = Math.max(0.01, Number(l.quantity) || 1);
        const unitPricePaise = Math.max(0, Math.round((Number(l.unitPriceInr) || 0) * 100));
        return {
          serviceId: l.serviceId || null,
          serviceCodeSnapshot: svc?.code ?? null,
          serviceNameSnapshot: svc?.name ?? (l.otherDescription.trim() || "Custom Service"),
          descriptionSnapshot: l.deliverablesSummary.trim() || null,
          deliverablesSnapshot: l.deliverablesSummary.trim() ? [l.deliverablesSummary.trim()] : [],
          billingModel: l.billingModel || null,
          quantity: qty,
          unit: l.unit.trim() || null,
          unitPricePaise,
          lineTotalPaise: Math.round(qty * unitPricePaise)
        };
      });
      await callAction(
        generateProposalPdfAction({
          dealId,
          clientId,
          title: propForm.title,
          scopeSummary: propForm.scopeSummary || null,
          paymentTerms: propForm.paymentTerms || null,
          validUntil: propForm.validUntil || null,
          notes: propForm.notes || null,
          status: propForm.status,
          items
        })
      );
      toast.success("Proposal PDF generated & saved to private storage.");
      setPropOpen(false);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to generate Proposal PDF.");
    } finally {
      setGeneratingPdf(false);
    }
  }

  async function handleStageChange(nextStage: DealStage) {
    setStageBusy(true);
    try {
      await callAction(updateDealStageAction(dealId, { stage: nextStage }));
      toast.success(`Deal moved to ${nextStage.replace(/_/g, " ")}.`);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update deal stage.");
    } finally {
      setStageBusy(false);
    }
  }

  async function handleDownloadProposal(proposalId: string) {
    try {
      const dl = await callAction(getProposalDownloadUrlAction(proposalId));
      if (dl.downloadUrl) {
        window.open(dl.downloadUrl, "_blank", "noopener,noreferrer");
      } else {
        toast.error("No download URL available for this proposal.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to download proposal PDF.");
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${String(deal.deal_code)} · ${String(deal.title)}`}
        description={`${client?.company_name ?? "Client"} · Deal Value ${formatInrFromPaise(Number(deal.value_paise ?? 0))}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ButtonLink href={routes.deals} variant="ghost" size="sm">
              <ArrowLeft className="h-4 w-4" /> Deals
            </ButtonLink>
            {client?.id ? (
              <ButtonLink
                href={routes.client({ id: client.id, code: client.client_code ?? null })}
                variant="outline"
                size="sm"
              >
                Client Profile
              </ButtonLink>
            ) : null}
            {canProposal ? (
              <Button size="sm" variant="secondary" onClick={() => setPropOpen(true)}>
                <FileText className="h-4 w-4" /> Generate Proposal PDF
              </Button>
            ) : null}
            {deal.stage === "won" && canOnboard ? (
              <ButtonLink href={`${routes.onboarding}?dealId=${dealId}&clientId=${clientId}`} size="sm">
                <CheckCircle2 className="h-4 w-4" /> Final Onboarding
              </ButtonLink>
            ) : null}
            {deal.stage === "won" && !project && canProject ? (
              <ButtonLink href={`${routes.projects}?dealId=${dealId}&clientId=${clientId}&create=1`} variant="outline" size="sm">
                <FolderKanban className="h-4 w-4" /> Create Project
              </ButtonLink>
            ) : null}
            {project ? (
              <ButtonLink href={`/projects/${String(project.id)}`} variant="outline" size="sm">
                <FolderKanban className="h-4 w-4" /> Open Project ({String(project.project_code)})
              </ButtonLink>
            ) : null}
          </div>
        }
      />

      {/* Summary bar */}
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardContent className="p-4 text-xs">
            <p className="text-muted-foreground">Stage</p>
            <div className="mt-1.5 flex items-center gap-2">
              <StatusBadge value={String(deal.stage)} domain="deal" />
              {canWrite ? (
                <SelectNative
                  className="h-7 text-xs"
                  disabled={stageBusy}
                  value={String(deal.stage)}
                  onChange={(e) => handleStageChange(e.target.value as DealStage)}
                >
                  <option value="meeting_completed">Meeting Completed</option>
                  <option value="proposal_sent">Proposal Sent</option>
                  <option value="negotiation">Negotiation</option>
                  <option value="won">Won</option>
                  <option value="lost">Lost</option>
                </SelectNative>
              ) : null}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-xs">
            <p className="text-muted-foreground">Total Deal Value</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">{formatInrFromPaise(Number(deal.value_paise ?? 0))}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-xs">
            <p className="text-muted-foreground">Priority</p>
            <div className="mt-1.5">
              <PriorityBadge priority={String(deal.priority ?? "medium")} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-xs">
            <p className="text-muted-foreground">Expected Close Date</p>
            <p className="mt-1.5 font-medium">{deal.expected_close_date ? formatDate(String(deal.expected_close_date)) : "—"}</p>
          </CardContent>
        </Card>
      </div>

      {/* Commercial Service Line Items */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">Service Line Items & Commercial Allocation</CardTitle>
            <p className="text-xs text-muted-foreground">
              Split multi-service deals cleanly across services so revenue reports never double-count across teams.
            </p>
          </div>
          {canWrite ? (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setLines((p) => [
                    ...p,
                    {
                      serviceId: "",
                      otherDescription: "",
                      billingModel: "one_time",
                      quantity: "1",
                      unit: "project",
                      unitPriceInr: "0",
                      deliverablesSummary: ""
                    }
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5" /> Add Service Line
              </Button>
              <Button size="sm" onClick={handleSaveLines} loading={savingLines}>
                Save Line Items ({formatInrFromPaise(totalPaise)})
              </Button>
            </div>
          ) : null}
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          {lines.length === 0 ? (
            <p className="rounded-md border border-dashed border-border p-4 text-muted-foreground">
              No service line items allocated yet. Add catalogue or custom services to break down this deal cleanly.
            </p>
          ) : (
            <div className="space-y-2.5">
              {lines.map((line, i) => (
                <div key={i} className="grid grid-cols-1 gap-2 rounded-md border border-border p-3 sm:grid-cols-12">
                  <div className="sm:col-span-4">
                    <SelectNative
                      disabled={!canWrite}
                      value={line.serviceId}
                      onChange={(e) =>
                        setLines((p) => p.map((x, idx) => (idx === i ? { ...x, serviceId: e.target.value } : x)))
                      }
                    >
                      <option value="">Custom / Non-catalogue service…</option>
                      {catalogue.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.code})
                        </option>
                      ))}
                    </SelectNative>
                    {!line.serviceId ? (
                      <Input
                        className="mt-1.5"
                        disabled={!canWrite}
                        placeholder="Custom service description"
                        value={line.otherDescription}
                        onChange={(e) =>
                          setLines((p) => p.map((x, idx) => (idx === i ? { ...x, otherDescription: e.target.value } : x)))
                        }
                      />
                    ) : null}
                  </div>
                  <div className="sm:col-span-2">
                    <SelectNative
                      disabled={!canWrite}
                      value={line.billingModel}
                      onChange={(e) =>
                        setLines((p) => p.map((x, idx) => (idx === i ? { ...x, billingModel: e.target.value } : x)))
                      }
                    >
                      {SERVICE_BILLING_MODELS.map((m) => (
                        <option key={m} value={m}>
                          {SERVICE_BILLING_LABELS[m]}
                        </option>
                      ))}
                    </SelectNative>
                  </div>
                  <Input
                    className="sm:col-span-1"
                    type="number"
                    min="0.1"
                    step="0.1"
                    disabled={!canWrite}
                    value={line.quantity}
                    onChange={(e) =>
                      setLines((p) => p.map((x, idx) => (idx === i ? { ...x, quantity: e.target.value } : x)))
                    }
                    title="Quantity"
                  />
                  <Input
                    className="sm:col-span-2"
                    type="number"
                    min={0}
                    disabled={!canWrite}
                    placeholder="Unit INR"
                    value={line.unitPriceInr}
                    onChange={(e) =>
                      setLines((p) => p.map((x, idx) => (idx === i ? { ...x, unitPriceInr: e.target.value } : x)))
                    }
                    title="Unit price (INR)"
                  />
                  <div className="flex items-center justify-between gap-1 sm:col-span-3">
                    <span className="font-semibold tabular-nums">
                      {formatInrFromPaise(
                        Math.round(Math.max(0.01, Number(line.quantity) || 1) * Math.round((Number(line.unitPriceInr) || 0) * 100))
                      )}
                    </span>
                    {canWrite ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => setLines((p) => p.filter((_, idx) => idx !== i))}
                      >
                        <Trash2 className="text-[var(--danger)]" />
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Proposals linked to this deal */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Proposals ({proposals.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          {proposals.length === 0 ? (
            <p className="text-muted-foreground">No proposals generated or uploaded yet.</p>
          ) : (
            <div className="divide-y divide-border rounded-md border border-border px-3">
              {proposals.map((p) => (
                <div key={String(p.id)} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">
                      {String(p.title)} (v{String(p.version)})
                    </span>
                    <StatusBadge value={String(p.status)} domain="proposal" />
                    <Badge tone={p.approval_status === "approved" ? "success" : "neutral"}>
                      Approval: {String(p.approval_status ?? "not_submitted").replace(/_/g, " ")}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    {p.proposed_value_paise != null ? (
                      <span className="tabular-nums font-semibold">
                        {formatInrFromPaise(Number(p.proposed_value_paise))}
                      </span>
                    ) : null}
                    {p.file_id ? (
                      <Button size="sm" variant="outline" onClick={() => handleDownloadProposal(String(p.id))}>
                        <Download className="h-3.5 w-3.5" /> PDF
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Generate Proposal PDF Drawer */}
      <Drawer
        open={propOpen}
        onClose={() => setPropOpen(false)}
        title="Generate Branded Proposal PDF"
        description="Creates an immutable proposal snapshot and stores the official PDF in private Cloudflare R2 storage."
      >
        <form onSubmit={handleGenerateProposal} className="space-y-4">
          <FormField label="Proposal Title" required>
            <Input
              required
              value={propForm.title}
              onChange={(e) => setPropForm((p) => ({ ...p, title: e.target.value }))}
            />
          </FormField>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label="Initial Status">
              <SelectNative
                value={propForm.status}
                onChange={(e) => setPropForm((p) => ({ ...p, status: e.target.value as "draft" | "sent" }))}
              >
                <option value="draft">Draft</option>
                <option value="sent">Sent to Client</option>
              </SelectNative>
            </FormField>
            <FormField label="Valid Until">
              <Input
                type="date"
                value={propForm.validUntil}
                onChange={(e) => setPropForm((p) => ({ ...p, validUntil: e.target.value }))}
              />
            </FormField>
          </div>
          <FormField label="Scope Summary">
            <Textarea
              rows={3}
              value={propForm.scopeSummary}
              onChange={(e) => setPropForm((p) => ({ ...p, scopeSummary: e.target.value }))}
              placeholder="High-level executive scope and deliverables…"
            />
          </FormField>
          <FormField label="Payment Terms">
            <Textarea
              rows={2}
              value={propForm.paymentTerms}
              onChange={(e) => setPropForm((p) => ({ ...p, paymentTerms: e.target.value }))}
            />
          </FormField>
          <FormField label="Notes">
            <Textarea
              rows={2}
              value={propForm.notes}
              onChange={(e) => setPropForm((p) => ({ ...p, notes: e.target.value }))}
            />
          </FormField>
          <p className="rounded border border-border bg-muted/40 p-2.5 text-xs">
            Includes <strong>{lines.filter((l) => l.serviceId || l.otherDescription.trim().length >= 3).length}</strong> service line item(s) totaling{" "}
            <strong>{formatInrFromPaise(totalPaise)}</strong>.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPropOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={generatingPdf}>
              Generate Proposal PDF
            </Button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
