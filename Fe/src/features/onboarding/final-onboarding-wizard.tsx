"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { type ColumnDef } from "@tanstack/react-table";
import { CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { finalizeOnboardingSchema, formatDate, formatInrFromPaise, type ProfileRecord } from "@esperance/ba/shared-core";
import { PageHeader, ServiceBadge, StatusBadge } from "@/components/shared/kpi-card";
import { DataTable } from "@/components/tables/data-table";
import { useListQueryState } from "@/components/tables/use-list-query-state";
import { Button, Card, CardContent, CardHeader, CardTitle, EmptyState, FormField, Input, SelectNative, Textarea, tabButtonClass } from "@/components/ui/primitives";

const STEPS = [
  "1. Client & Deal",
  "2. Service Selection",
  "3. Terms & Docs",
  "4. Activate & Handover"
];

type Row = Record<string, unknown>;

export function FinalOnboardingWizard({
  pendingDeals,
  pendingTotal,
  preselectedDealId,
  prefilledDealItems = [],
  handoverQueue,
  handoverStatus,
  catalogueServices,
  termsTemplates,
  deliveryContacts,
  canAcknowledgeHandover
}: {
  /** Won deals whose client still needs final onboarding (newest wins, bounded). */
  pendingDeals: Row[];
  /** Exact number of won deals awaiting activation. */
  pendingTotal: number;
  preselectedDealId?: string;
  prefilledDealItems?: Row[];
  /** One database page of clients in the selected handover status. */
  handoverQueue: { items: Row[]; total: number; page: number; pageSize: number };
  handoverStatus: "awaiting_handover" | "completed";
  catalogueServices: Row[];
  termsTemplates: Row[];
  deliveryContacts: Pick<ProfileRecord, "id" | "full_name" | "role">[];
  canAcknowledgeHandover: boolean;
}) {
  const pendingActivation = pendingDeals;
  const wonDeals = pendingDeals;
  const listState = useListQueryState();

  const initialDealId =
    preselectedDealId && wonDeals.some((d) => String(d.id) === preselectedDealId)
      ? preselectedDealId
      : String(pendingActivation[0]?.id || wonDeals[0]?.id || "");
  const initialDeal = wonDeals.find((d) => String(d.id) === initialDealId);
  const initialPricePaise =
    prefilledDealItems.length > 0
      ? prefilledDealItems.reduce((sum, item) => sum + Number(item.total_price_paise ?? 0), 0)
      : Number(initialDeal?.value_paise ?? 0);

  const router = useRouter();
  const [step, setStep] = React.useState<1 | 2 | 3 | 4>(1);
  const [selectedDealId, setSelectedDealId] = React.useState(initialDealId);
  const [gstin, setGstin] = React.useState("");
  const [billingAddress, setBillingAddress] = React.useState("");
  const [selectedServiceId, setSelectedServiceId] = React.useState(
    prefilledDealItems[0]?.service_id
      ? String(prefilledDealItems[0].service_id)
      : String(catalogueServices[0]?.id || "")
  );
  const [customScope, setCustomScope] = React.useState(
    prefilledDealItems
      .map((it) => `${String(it.service_name ?? "Service")}${it.deliverables_summary ? `: ${String(it.deliverables_summary)}` : ""}`)
      .join("\n")
  );
  const [negotiatedInr, setNegotiatedInr] = React.useState(
    initialPricePaise > 0 ? String(Math.round(initialPricePaise / 100)) : "0"
  );
  const [termsId, setTermsId] = React.useState(String(termsTemplates[0]?.id || ""));
  const [acceptedByName, setAcceptedByName] = React.useState("");
  const [acceptedByEmail, setAcceptedByEmail] = React.useState("");
  const [deliveryContactId, setDeliveryContactId] = React.useState(deliveryContacts[0]?.id || "");
  const [activatedCode, setActivatedCode] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [acknowledgingId, setAcknowledgingId] = React.useState<string | null>(null);

  const selectedDeal = wonDeals.find((d) => String(d.id) === selectedDealId);
  const selectedClient = (selectedDeal?.client as Record<string, unknown> | undefined) ?? undefined;
  const selectedService = catalogueServices.find((s) => String(s.id) === selectedServiceId);
  const selectedTerms = termsTemplates.find((t) => String(t.id) === termsId);

  const handleActivate = async () => {
    if (busy || !selectedDeal || !selectedClient) return;
    const priceInr = Number(negotiatedInr);
    if (!Number.isFinite(priceInr) || priceInr < 0) {
      toast.error("Enter a valid non-negative negotiated service price.");
      return;
    }

    const parsed = finalizeOnboardingSchema.safeParse({
      clientId: String(selectedClient.id),
      dealId: String(selectedDeal.id),
      gstin: gstin || null,
      billingAddress,
      services:
        prefilledDealItems.length > 0 && selectedDealId === preselectedDealId
          ? prefilledDealItems.map((it) => ({
              serviceId: it.service_id ? String(it.service_id) : null,
              serviceName: String(it.service_name ?? "Custom Service"),
              isCustom: !Boolean(it.service_id),
              customScope: (it.deliverables_summary as string | null) ?? (customScope || null),
              negotiatedPricePaise: Math.max(0, Number(it.total_price_paise ?? 0))
            }))
          : [
              {
                serviceId: selectedService ? String(selectedService.id) : null,
                serviceName: selectedService ? String(selectedService.name) : "Custom Engagement",
                isCustom: selectedService ? !Boolean(selectedService.is_standard) : true,
                customScope: customScope || null,
                negotiatedPricePaise: Math.round(priceInr * 100)
              }
            ],
      termsTemplateId: selectedTerms ? String(selectedTerms.id) : null,
      termsVersion: selectedTerms ? String(selectedTerms.version) : "v1.1",
      acceptanceMethod: "signed_pdf",
      acceptedByName,
      acceptedByEmail: acceptedByEmail || "",
      deliveryContactId
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Please complete all mandatory onboarding fields.");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || "Activation failed");
      setActivatedCode(String(data.client_code));
      toast.success(`Client ${data.client_code} activated and handed over to Operations.`);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to activate client");
    } finally {
      setBusy(false);
    }
  };

  const handleAcknowledge = async (clientId: string) => {
    if (busy || acknowledgingId !== null) return;
    setAcknowledgingId(clientId);
    try {
      const res = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "acknowledge_delivery", clientId })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || "Acknowledgement failed");
      toast.success("Delivery handover acknowledged.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Acknowledgement failed");
    } finally {
      setAcknowledgingId(null);
    }
  };

  const queueColumns: ColumnDef<Row>[] = [
    {
      accessorKey: "company_name",
      header: "Client",
      cell: ({ row }) => (
        <div>
          <p className="font-medium">{String(row.original.company_name)}</p>
          <p className="font-mono text-xs text-muted-foreground">{String(row.original.client_code)}</p>
        </div>
      )
    },
    {
      accessorKey: "onboarding_status",
      header: "Onboarding",
      cell: ({ row }) => <StatusBadge value={String(row.original.onboarding_status)} domain="onboarding" />
    },
    {
      accessorKey: "updated_at",
      header: handoverStatus === "completed" ? "Acknowledged" : "Activated",
      cell: ({ row }) => {
        const at = handoverStatus === "completed" ? row.original.delivery_acknowledged_at : row.original.updated_at;
        return at ? formatDate(String(at)) : "—";
      }
    },
    {
      id: "actions",
      header: "",
      cell: ({ row }) =>
        canAcknowledgeHandover && row.original.onboarding_status === "awaiting_handover" ? (
          <Button
            size="sm"
            disabled={busy || acknowledgingId !== null}
            onClick={() => handleAcknowledge(String(row.original.id))}
          >
            {acknowledgingId === String(row.original.id) ? "Acknowledging..." : "Acknowledge Handover"}
          </Button>
        ) : null
    }
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Client Onboarding"
        description="Finalize services, terms, and delivery handover against the existing Won client record."
      />

      {activatedCode ? (
        <Card>
          <CardContent className="space-y-2 p-6 text-xs">
            <div className="flex items-center gap-2 text-sm font-semibold text-primary">
              <CheckCircle2 className="h-5 w-5" /> Client {activatedCode} Activated & Handed Over
            </div>
            <p className="text-secondary-foreground">
              Existing client record transitioned to Active. Operations has been notified to acknowledge delivery handover.
            </p>
          </CardContent>
        </Card>
      ) : pendingActivation.length === 0 ? (
        <EmptyState
          title="No won deals awaiting activation"
          description="Close a deal as Won in Deals & Pipeline to launch final onboarding."
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {STEPS.map((label, idx) => (
                <div
                  key={label}
                  className={`rounded-[6px] border px-2.5 py-2 text-xs font-medium ${
                    idx + 1 === step
                      ? "border-primary bg-accent text-accent-foreground"
                      : idx + 1 < step
                        ? "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success)]"
                        : "border-border bg-card text-muted-foreground"
                  }`}
                >
                  {label}
                </div>
              ))}
            </div>

            <Card>
              <CardHeader><CardTitle>{STEPS[step - 1]}</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                {step === 1 ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <FormField label="Won Deal & Existing Client" required className="sm:col-span-2">
                      <SelectNative
                        aria-describedby={pendingTotal > pendingActivation.length ? "pending-activation-note" : undefined}
                        value={selectedDealId}
                        onChange={(e) => setSelectedDealId(e.target.value)}
                      >
                        {pendingActivation.map((d) => {
                          const c = d.client as Record<string, unknown> | undefined;
                          return (
                            <option key={String(d.id)} value={String(d.id)}>
                              {String(d.deal_code)} · {String(c?.company_name || "")} ({formatInrFromPaise(Number(d.value_paise || 0))})
                            </option>
                          );
                        })}
                      </SelectNative>
                      {pendingTotal > pendingActivation.length ? (
                        <p id="pending-activation-note" className="mt-1 text-xs text-muted-foreground">
                          Showing the {pendingActivation.length} most recent of {pendingTotal.toLocaleString("en-IN")} won deals awaiting activation.
                        </p>
                      ) : null}
                    </FormField>
                    <FormField label="Client GSTIN"><Input placeholder="Optional GSTIN" value={gstin} onChange={(e) => setGstin(e.target.value)} /></FormField>
                    <FormField label="Billing Address" required><Input required placeholder="Registered commercial address" value={billingAddress} onChange={(e) => setBillingAddress(e.target.value)} /></FormField>
                  </div>
                ) : null}

                {step === 2 ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <FormField label="Service Catalogue" required>
                      <SelectNative value={selectedServiceId} onChange={(e) => setSelectedServiceId(e.target.value)}>
                        {catalogueServices.map((s) => (
                          <option key={String(s.id)} value={String(s.id)}>
                            {String(s.name)} ({s.is_standard ? "Standard" : "Custom"})
                          </option>
                        ))}
                      </SelectNative>
                    </FormField>
                    <FormField label="Confirmed Price (INR)" required>
                      <Input type="number" min={0} value={negotiatedInr} onChange={(e) => setNegotiatedInr(e.target.value)} />
                    </FormField>
                    <FormField label="Custom Scope / Notes" className="sm:col-span-2">
                      <Textarea value={customScope} onChange={(e) => setCustomScope(e.target.value)} />
                    </FormField>
                  </div>
                ) : null}

                {step === 3 ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <FormField label="Terms Template Version" required className="sm:col-span-2">
                      <SelectNative value={termsId} onChange={(e) => setTermsId(e.target.value)}>
                        {termsTemplates.map((t) => (
                          <option key={String(t.id)} value={String(t.id)}>{String(t.name)} ({String(t.version)})</option>
                        ))}
                      </SelectNative>
                    </FormField>
                    <FormField label="Authorized Signatory Name" required><Input required value={acceptedByName} onChange={(e) => setAcceptedByName(e.target.value)} /></FormField>
                    <FormField label="Signatory Email"><Input type="email" value={acceptedByEmail} onChange={(e) => setAcceptedByEmail(e.target.value)} /></FormField>
                  </div>
                ) : null}

                {step === 4 ? (
                  <FormField label="Assign Operations / Delivery Contact" required>
                    <SelectNative value={deliveryContactId} onChange={(e) => setDeliveryContactId(e.target.value)}>
                      {deliveryContacts.map((p) => (
                        <option key={p.id} value={p.id}>{p.full_name} ({p.role})</option>
                      ))}
                    </SelectNative>
                  </FormField>
                ) : null}

                <div className="flex justify-between border-t border-border pt-4">
                  <Button variant="outline" size="sm" disabled={step === 1} onClick={() => setStep((s) => (s - 1) as 1 | 2 | 3 | 4)}>Back</Button>
                  {step < 4 ? (
                    <Button size="sm" onClick={() => setStep((s) => (s + 1) as 1 | 2 | 3 | 4)}>Continue</Button>
                  ) : (
                    <Button size="sm" disabled={busy} onClick={handleActivate}>
                      <CheckCircle2 className="h-3.5 w-3.5" /> {busy ? "Activating..." : "Activate & Hand Over"}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Persistent Onboarding Summary */}
          <Card className="h-fit">
            <CardHeader><CardTitle>Commercial Summary</CardTitle></CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              <div className="flex justify-between"><span className="text-muted-foreground">Client</span><span className="font-medium">{String(selectedClient?.company_name || "—")}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Client ID</span><span className="font-mono">{String(selectedClient?.client_code || "—")}</span></div>
              <div className="flex items-center justify-between gap-2"><span className="text-muted-foreground">Service</span>{selectedService?.name ? <ServiceBadge name={String(selectedService.name)} /> : <span>—</span>}</div>
              <div className="flex justify-between"><span className="text-muted-foreground">Confirmed Value</span><span className="tabular-nums font-semibold text-primary">{formatInrFromPaise((Number(negotiatedInr) || 0) * 100)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Billing Address</span><span>{billingAddress ? "Provided" : "Required"}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Signatory</span><span>{acceptedByName || "Required"}</span></div>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Operations Delivery Handover Queue</CardTitle>
          <div className="flex gap-1.5" role="group" aria-label="Handover status">
            {([
              ["awaiting_handover", "Awaiting handover"],
              ["completed", "Completed"]
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={handoverStatus === key}
                onClick={() => listState.update({ queue: key === "awaiting_handover" ? null : key }, { pageKey: "qpage" })}
                className={tabButtonClass(handoverStatus === key)}
              >
                {label}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={queueColumns}
            data={handoverQueue.items}
            server={{
              total: handoverQueue.total,
              page: handoverQueue.page,
              pageSize: handoverQueue.pageSize,
              pending: listState.pending,
              pageKey: "qpage",
              pageSizeKey: "qpsize",
              onPageChange: (p) => listState.update({ qpage: p }, { pageKey: "qpage" })
            }}
            emptyTitle={handoverStatus === "awaiting_handover" ? "Nothing awaiting handover" : "No completed handovers yet"}
            emptyDescription={
              handoverStatus === "awaiting_handover"
                ? "Clients appear here after final onboarding activates them."
                : "Clients appear here once Operations acknowledges the delivery handover."
            }
          />
        </CardContent>
      </Card>    </div>
  );
}
