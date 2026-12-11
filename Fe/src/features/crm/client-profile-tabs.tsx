"use client";

import * as React from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { Archive, FolderKanban, Pencil, Plus, RotateCcw, Tags, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import {
  clientContactSchema,
  formatInrFromPaise,
  routes,
  updateClientSchema,
  type ClientContactRecord,
  type ClientStatus,
  type LeadPriority,
  type TagRecord
} from "@esperance/ba/shared";
import type { LeadServiceItem } from "@esperance/ba";
import { PriorityBadge, ServiceBadge, StatusBadge, TagList, Timeline, type TimelineItem } from "@/components/shared/kpi-card";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import {
  Badge,
  Button,
  Card,
  CardContent,
  ConfirmDialog,
  Drawer,
  FormField,
  Input,
  SelectNative,
  Textarea, tabButtonClass } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button-link";
import {
  addClientContactAction,
  archiveClientAction,
  removeClientContactAction,
  restoreClientAction,
  setClientTagsAction,
  updateClientAction
} from "./actions";
import { callAction } from "@/lib/action-result";

const ManageTagsDrawer = dynamic(() => import("./tag-selector").then((m) => m.ManageTagsDrawer), { ssr: false });

const CLIENT_TABS = [
  "Overview",
  "Requirements",
  "Contacts",
  "Activities",
  "Meetings",
  "Transfers",
  "Deals",
  "Proposals",
  "Services",
  "Projects",
  "Documents",
  "Onboarding"
] as const;

export function ClientProfileTabs({
  client,
  employeeNames = {},
  tags,
  contacts,
  availableTags,
  requirements,
  activities,
  meetings,
  transfers,
  deals,
  proposals,
  services,
  leadServices = [],
  projects = [],
  terms,
  canCommercial,
  canArchive = false
}: {
  client: Record<string, unknown>;
  employeeNames?: Record<string, { name: string; code: string | null }>;
  tags: TagRecord[];
  contacts: ClientContactRecord[];
  availableTags: TagRecord[];
  requirements: Array<Record<string, unknown>>;
  activities: Array<Record<string, unknown>>;
  meetings: Array<Record<string, unknown>>;
  transfers: Array<Record<string, unknown>>;
  deals: Array<Record<string, unknown>>;
  proposals: Array<Record<string, unknown>>;
  services: Array<Record<string, unknown>>;
  leadServices?: LeadServiceItem[];
  projects?: Array<Record<string, unknown>>;
  terms: Array<Record<string, unknown>>;
  canCommercial: boolean;
  canArchive?: boolean;
}) {
  const clientId = String(client.id || client.client_id);
  const clientCode = String(client.client_code);
  const isArchived = Boolean(client.archived_at);

  const [activeTab, setActiveTab] = React.useState<(typeof CLIENT_TABS)[number]>("Overview");
  const [editOpen, setEditOpen] = React.useState(false);
  const [tagsOpen, setTagsOpen] = React.useState(false);
  const [contactOpen, setContactOpen] = React.useState(false);
  const [archiveOpen, setArchiveOpen] = React.useState(false);
  const [restoreOpen, setRestoreOpen] = React.useState(false);
  const [removeTarget, setRemoveTarget] = React.useState<ClientContactRecord | null>(null);
  const [busy, setBusy] = React.useState(false);

  const [editForm, setEditForm] = React.useState({
    companyName: String(client.company_name || ""),
    primaryContactName: String(client.primary_contact_name || ""),
    primaryContactPhone: String(client.primary_contact_phone || ""),
    primaryContactEmail: String(client.primary_contact_email || ""),
    website: String(client.website || ""),
    industry: String(client.industry || ""),
    city: String(client.city || ""),
    country: String(client.country || "India"),
    status: String(client.status || "prospect") as ClientStatus,
    priority: String(client.priority || "medium") as LeadPriority,
    gstin: String(client.gstin || ""),
    billingAddress: String(client.billing_address || ""),
    notes: String(client.notes || "")
  });

  const [contactForm, setContactForm] = React.useState({
    fullName: "",
    designation: "",
    phone: "",
    email: "",
    isPrimary: false
  });

  React.useEffect(() => {
    if (editOpen) {
      setEditForm({
        companyName: String(client.company_name || ""),
        primaryContactName: String(client.primary_contact_name || ""),
        primaryContactPhone: String(client.primary_contact_phone || ""),
        primaryContactEmail: String(client.primary_contact_email || ""),
        website: String(client.website || ""),
        industry: String(client.industry || ""),
        city: String(client.city || ""),
        country: String(client.country || "India"),
        status: String(client.status || "prospect") as ClientStatus,
        priority: String(client.priority || "medium") as LeadPriority,
        gstin: String(client.gstin || ""),
        billingAddress: String(client.billing_address || ""),
        notes: String(client.notes || "")
      });
    }
  }, [editOpen, client]);

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const parsed = updateClientSchema.safeParse({
      companyName: editForm.companyName,
      primaryContactName: editForm.primaryContactName,
      primaryContactPhone: editForm.primaryContactPhone || null,
      primaryContactEmail: editForm.primaryContactEmail || "",
      website: editForm.website || null,
      industry: editForm.industry || null,
      city: editForm.city || null,
      country: editForm.country || "India",
      status: editForm.status,
      priority: editForm.priority,
      gstin: editForm.gstin || null,
      billingAddress: editForm.billingAddress || null,
      notes: editForm.notes || null
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Please verify client fields.");
      return;
    }
    setBusy(true);
    try {
      await callAction(updateClientAction(clientId, parsed.data));
      toast.success("Client profile updated.");
      setEditOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update client");
    } finally {
      setBusy(false);
    }
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const parsed = clientContactSchema.safeParse({
      fullName: contactForm.fullName,
      designation: contactForm.designation || null,
      phone: contactForm.phone || null,
      email: contactForm.email || "",
      isPrimary: contactForm.isPrimary
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Please fix contact fields.");
      return;
    }
    setBusy(true);
    try {
      await callAction(addClientContactAction(clientId, parsed.data));
      toast.success("Contact person added.");
      setContactForm({ fullName: "", designation: "", phone: "", email: "", isPrimary: false });
      setContactOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to add contact");
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveContact = async () => {
    if (!removeTarget || busy) return;
    setBusy(true);
    try {
      await callAction(removeClientContactAction(clientId, removeTarget.id));
      toast.success(`Removed ${removeTarget.full_name}.`);
      setRemoveTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to remove contact");
    } finally {
      setBusy(false);
    }
  };

  const handleArchive = async (reason: string) => {
    setBusy(true);
    try {
      await callAction(archiveClientAction(clientId, reason));
      toast.success(`${clientCode} archived.`);
      setArchiveOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to archive client");
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    setBusy(true);
    try {
      await callAction(restoreClientAction(clientId));
      toast.success(`${clientCode} restored.`);
      setRestoreOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to restore client");
    } finally {
      setBusy(false);
    }
  };

  const timeline: TimelineItem[] = [
    ...activities.map((a) => ({
      id: `a-${a.id}`,
      title: String(a.activity_type),
      subtitle: (a.notes as string) || undefined,
      timestamp: String(a.work_at),
      badge: String(a.call_outcome || a.activity_type)
    })),
    ...transfers.map((t) => ({
      id: `t-${t.id}`,
      title: "Ownership Transfer",
      subtitle: String(t.reason),
      timestamp: String(t.requested_at),
      badge: String(t.status)
    }))
  ].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  const visibleTabs = canCommercial
    ? CLIENT_TABS
    : CLIENT_TABS.filter((t) => !["Deals", "Proposals", "Services", "Documents"].includes(t));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-border bg-card p-3">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge value={String(client.status)} domain="client" />
          <StatusBadge value={String(client.onboarding_status)} domain="onboarding" />
          <PriorityBadge priority={String(client.priority ?? "medium")} />
          {isArchived ? <StatusBadge value="archived" domain="system" /> : null}
          <TagList tags={tags} maxVisible={6} />
        </div>
        <div className="flex flex-wrap gap-2">
          {canCommercial && !isArchived ? (
            <>
              <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}>
                <Pencil className="h-4 w-4" /> Edit Client
              </Button>
              <Button size="sm" variant="outline" onClick={() => setTagsOpen(true)}>
                <Tags className="h-4 w-4" /> Manage Tags
              </Button>
            </>
          ) : null}
          {canArchive && !isArchived ? (
            <Button size="sm" variant="outline" onClick={() => setArchiveOpen(true)}>
              <Archive className="h-4 w-4" /> Archive
            </Button>
          ) : null}
          {canArchive && isArchived ? (
            <Button size="sm" variant="outline" onClick={() => setRestoreOpen(true)}>
              <RotateCcw className="h-4 w-4" /> Restore Client
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap gap-1 border-b border-border pb-2">
        {visibleTabs.map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            className={tabButtonClass(activeTab === tab)}
          >
            {tab}
          </button>
        ))}
      </div>

      <Card>
        <CardContent className="p-5 text-sm">
          {activeTab === "Overview" ? (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <p><span className="text-muted-foreground">Company:</span> <strong>{String(client.company_name)}</strong></p>
                  <p><span className="text-muted-foreground">Industry:</span> {String(client.industry || "—")}</p>
                  <p><span className="text-muted-foreground">Location:</span> {[client.city, client.country].filter(Boolean).join(", ") || "—"}</p>
                  <p><span className="text-muted-foreground">Website:</span> {String(client.website || "—")}</p>
                  <p><span className="text-muted-foreground">GSTIN:</span> {String(client.gstin || "Pending onboarding")}</p>
                </div>
                <div className="space-y-2">
                  <p>
                    <span className="text-muted-foreground">Lead Generated By:</span>{" "}
                    {employeeNames[String(client.original_generator_id)] ? (
                      <Link
                        href={routes.employee({
                          id: String(client.original_generator_id),
                          code: employeeNames[String(client.original_generator_id)]!.code
                        })}
                        className="font-medium text-primary hover:underline"
                      >
                        {employeeNames[String(client.original_generator_id)]!.name}
                      </Link>
                    ) : (
                      "Assigned staff"
                    )}
                  </p>
                  <p>
                    <span className="text-muted-foreground">Client Owner:</span>{" "}
                    {employeeNames[String(client.current_handler_id)] ? (
                      <Link
                        href={routes.employee({
                          id: String(client.current_handler_id),
                          code: employeeNames[String(client.current_handler_id)]!.code
                        })}
                        className="font-medium text-primary hover:underline"
                      >
                        {employeeNames[String(client.current_handler_id)]!.name}
                      </Link>
                    ) : (
                      "Assigned owner"
                    )}
                  </p>
                  <p><span className="text-muted-foreground">Client Status:</span> <StatusBadge value={String(client.status)} domain="client" /></p>
                  <p><span className="text-muted-foreground">Onboarding Status:</span> <StatusBadge value={String(client.onboarding_status)} domain="onboarding" /></p>
                </div>
              </div>
              {client.notes ? (
                <div className="border-t border-border pt-3">
                  <p className="font-medium text-foreground">Account Notes</p>
                  <p className="mt-1 whitespace-pre-wrap text-secondary-foreground">{String(client.notes)}</p>
                </div>
              ) : null}
            </div>
          ) : null}

          {activeTab === "Requirements" ? (
            requirements.length === 0 ? (
              <p className="text-muted-foreground">No requirements captured yet.</p>
            ) : (
              <div className="space-y-3">
                {requirements.map((r) => (
                  <div key={String(r.id)} className="rounded-[6px] border border-border p-3">
                    <div className="flex flex-wrap gap-1.5">
                      {Array.isArray(r.interested_services)
                        ? r.interested_services.map((srv) => <ServiceBadge key={String(srv)} name={String(srv)} />)
                        : null}
                    </div>
                    <p className="mt-1.5 text-secondary-foreground">{String(r.scope_summary)}</p>
                    {r.budget_paise ? (
                      <p className="mt-1 font-medium text-primary">
                        Budget: {formatInrFromPaise(Number(r.budget_paise))}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            )
          ) : null}

          {activeTab === "Contacts" ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="space-y-1">
                  <p className="font-semibold text-foreground">Primary Account Contact</p>
                  <p>{String(client.primary_contact_name)} · {String(client.primary_contact_phone || "—")} · {String(client.primary_contact_email || "—")}</p>
                  <p className="text-muted-foreground">Billing Address: {String(client.billing_address || "Pending onboarding")}</p>
                </div>
                {canCommercial && !isArchived ? (
                  <Button size="sm" onClick={() => setContactOpen(true)}>
                    <Plus className="h-3.5 w-3.5" /> Add Contact Person
                  </Button>
                ) : null}
              </div>

              <div className="border-t border-border pt-3">
                <p className="mb-2 flex items-center gap-1.5 font-semibold text-foreground">
                  <Users className="h-3.5 w-3.5 text-primary" /> Additional Stakeholders ({contacts.length})
                </p>
                {contacts.length === 0 ? (
                  <p className="text-muted-foreground">No additional client contacts added yet.</p>
                ) : (
                  <div className="divide-y divide-border rounded-[6px] border border-border">
                    {contacts.map((c) => (
                      <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-foreground">{c.full_name}</span>
                            {c.designation ? <span className="text-muted-foreground">({c.designation})</span> : null}
                            {c.is_primary ? <StatusBadge value="primary" domain="system" /> : null}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {[c.phone, c.email].filter(Boolean).join(" · ") || "—"}
                          </p>
                        </div>
                        {canCommercial && !isArchived ? (
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => setRemoveTarget(c)}
                            aria-label={`Remove contact ${c.full_name}`}
                            title="Remove Contact"
                            className="text-[var(--danger)] hover:bg-[var(--danger-bg)] hover:text-[var(--danger)]"
                          >
                            <Trash2 className="h-[18px] w-[18px]" />
                          </Button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}

          {activeTab === "Activities" ? <Timeline items={timeline} /> : null}

          {activeTab === "Meetings" ? (
            meetings.length === 0 ? <p className="text-muted-foreground">No meetings scheduled.</p> : (
              <div className="divide-y divide-border">
                {meetings.map((m) => (
                  <div key={String(m.id)} className="flex justify-between py-2">
                    <span>{String(m.title)}</span>
                    <StatusBadge value={String(m.status)} domain="meeting" />
                  </div>
                ))}
              </div>
            )
          ) : null}

          {activeTab === "Transfers" ? (
            transfers.length === 0 ? <p className="text-muted-foreground">No ownership transfers recorded.</p> : (
              <div className="divide-y divide-border">
                {transfers.map((t) => (
                  <div key={String(t.id)} className="flex justify-between py-2">
                    <span>{String(t.reason)}</span>
                    <StatusBadge value={String(t.status)} domain="transfer" />
                  </div>
                ))}
              </div>
            )
          ) : null}

          {activeTab === "Deals" ? (
            <div className="space-y-3">
              {canCommercial && !isArchived ? (
                <div className="flex justify-end">
                  <ButtonLink href={`${routes.deals}?clientId=${clientId}&create=1`} size="sm">
                    <Plus className="h-3.5 w-3.5" /> New Deal
                  </ButtonLink>
                </div>
              ) : null}
              {deals.length === 0 ? (
                <p className="text-muted-foreground">No commercial deals yet.</p>
              ) : (
                <div className="divide-y divide-border">
                  {deals.map((d) => (
                    <div key={String(d.id)} className="flex items-center justify-between py-2.5">
                      <Link
                        href={routes.deal({ id: String(d.id), code: d.deal_code ? String(d.deal_code) : null })}
                        className="font-medium text-foreground hover:text-primary"
                      >
                        {String(d.deal_code)} · {String(d.title)}
                      </Link>
                      <div className="flex items-center gap-2">
                        <span className="tabular-nums font-semibold">{formatInrFromPaise(Number(d.value_paise || 0))}</span>
                        <StatusBadge value={String(d.stage)} domain="deal" />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {activeTab === "Proposals" ? (
            proposals.length === 0 ? <p className="text-muted-foreground">No proposal versions uploaded.</p> : (
              <div className="divide-y divide-border">
                {proposals.map((p) => (
                  <div key={String(p.id)} className="flex items-center justify-between py-2">
                    <span>{String(p.title)} (v{String(p.version)})</span>
                    <StatusBadge value={String(p.status)} domain="proposal" />
                  </div>
                ))}
              </div>
            )
          ) : null}

          {activeTab === "Services" ? (
            <div className="space-y-4">
              {services.length > 0 ? (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Contracted Deal Services</h4>
                  <div className="divide-y divide-border rounded-md border border-border px-3">
                    {services.map((s) => (
                      <div key={String(s.id)} className="flex items-center justify-between py-2">
                        <div className="flex items-center gap-2">
                          <ServiceBadge name={String(s.service_name)} />
                          <span className="text-muted-foreground">{s.is_custom ? "(Custom)" : "(Catalogue)"}</span>
                        </div>
                        <span className="tabular-nums font-semibold">{formatInrFromPaise(Number(s.negotiated_price_paise || 0))}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Lead & Discovery Services</h4>
                {leadServices.length === 0 ? (
                  <p className="text-muted-foreground">No lead or discovery services linked yet.</p>
                ) : (
                  <div className="divide-y divide-border rounded-md border border-border px-3">
                    {leadServices.map((ls) => (
                      <div key={ls.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={ls.isPrimary ? "info" : "neutral"}>{ls.serviceName}</Badge>
                          {ls.serviceCode ? <span className="font-mono text-[11px] text-muted-foreground">{ls.serviceCode}</span> : null}
                          <Badge tone="neutral">{ls.status.replace(/_/g, " ")}</Badge>
                        </div>
                        {ls.budgetPaise != null ? (
                          <span className="tabular-nums text-xs text-muted-foreground">
                            Est. {formatInrFromPaise(ls.budgetPaise)}
                          </span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}

          {activeTab === "Projects" ? (
            <div className="space-y-3">
              {projects.length === 0 ? (
                <p className="text-muted-foreground">No delivery projects linked to this client yet.</p>
              ) : (
                <div className="divide-y divide-border rounded-md border border-border px-3">
                  {projects.map((prj) => (
                    <div key={String(prj.id)} className="flex items-center justify-between py-2.5">
                      <Link href={`/projects/${String(prj.id)}`} className="flex items-center gap-2 font-medium text-foreground hover:text-primary">
                        <FolderKanban className="size-4 text-primary" />
                        <span>{String(prj.project_code)} · {String(prj.name)}</span>
                      </Link>
                      <Badge tone="neutral">{String(prj.status).replace(/_/g, " ")}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {activeTab === "Documents" ? (
            terms.length === 0 ? <p className="text-muted-foreground">No signed commercial agreements yet.</p> : (
              <div className="space-y-2">
                {terms.map((t) => (
                  <div key={String(t.id)} className="flex justify-between rounded border border-border p-3">
                    <span>Terms {String(t.terms_version)} · Signed by {String(t.accepted_by_name)}</span>
                    <StatusBadge value={String(t.acceptance_method)} domain="system" />
                  </div>
                ))}
              </div>
            )
          ) : null}

          {activeTab === "Onboarding" ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span>Current Onboarding Status</span>
                <StatusBadge value={String(client.onboarding_status)} domain="onboarding" />
              </div>
              <ButtonLink href="/onboarding" size="sm">Open Onboarding Wizard</ButtonLink>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Edit Client Drawer */}
      <Drawer
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={`Edit Client · ${clientCode}`}
        description="Update client company profile and lifecycle metadata without changing attribution."
      >
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <FormField label="Company Name" required>
            <Input required value={editForm.companyName} onChange={(e) => setEditForm({ ...editForm, companyName: e.target.value })} />
          </FormField>
          <FormField label="Primary Contact Name" required>
            <Input required value={editForm.primaryContactName} onChange={(e) => setEditForm({ ...editForm, primaryContactName: e.target.value })} />
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Phone">
              <Input value={editForm.primaryContactPhone} onChange={(e) => setEditForm({ ...editForm, primaryContactPhone: e.target.value })} />
            </FormField>
            <FormField label="Email">
              <Input type="email" value={editForm.primaryContactEmail} onChange={(e) => setEditForm({ ...editForm, primaryContactEmail: e.target.value })} />
            </FormField>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Website">
              <Input value={editForm.website} onChange={(e) => setEditForm({ ...editForm, website: e.target.value })} />
            </FormField>
            <FormField label="Priority">
              <SelectNative value={editForm.priority} onChange={(e) => setEditForm({ ...editForm, priority: e.target.value as LeadPriority })}>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
                <option value="none">None</option>
              </SelectNative>
            </FormField>
            <FormField label="Lifecycle Status">
              <SelectNative value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value as ClientStatus })}>
                <option value="prospect">Prospect</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="lost">Lost</option>
              </SelectNative>
            </FormField>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField label="Industry">
              <Input value={editForm.industry} onChange={(e) => setEditForm({ ...editForm, industry: e.target.value })} />
            </FormField>
            <FormField label="City">
              <Input value={editForm.city} onChange={(e) => setEditForm({ ...editForm, city: e.target.value })} />
            </FormField>
            <FormField label="Country">
              <Input value={editForm.country} onChange={(e) => setEditForm({ ...editForm, country: e.target.value })} />
            </FormField>
          </div>
          <FormField label="GSTIN">
            <Input value={editForm.gstin} onChange={(e) => setEditForm({ ...editForm, gstin: e.target.value })} placeholder="15-character GSTIN" />
          </FormField>
          <FormField label="Billing Address">
            <Textarea rows={2} value={editForm.billingAddress} onChange={(e) => setEditForm({ ...editForm, billingAddress: e.target.value })} />
          </FormField>
          <FormField label="Notes">
            <Textarea value={editForm.notes} onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? "Saving..." : "Save Changes"}</Button>
          </div>
        </form>
      </Drawer>

      {/* Add Contact Person Drawer */}
      <Drawer
        open={contactOpen}
        onClose={() => setContactOpen(false)}
        title={`Add Stakeholder · ${clientCode}`}
        description="Attach an additional billing, technical, or executive contact person."
      >
        <form onSubmit={handleAddContact} className="space-y-4">
          <FormField label="Full Name" required>
            <Input required value={contactForm.fullName} onChange={(e) => setContactForm({ ...contactForm, fullName: e.target.value })} />
          </FormField>
          <FormField label="Designation">
            <Input placeholder="e.g. VP Finance" value={contactForm.designation} onChange={(e) => setContactForm({ ...contactForm, designation: e.target.value })} />
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Phone" hint="Phone or email required">
              <Input placeholder="+919820111222" value={contactForm.phone} onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })} />
            </FormField>
            <FormField label="Email">
              <Input type="email" value={contactForm.email} onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })} />
            </FormField>
          </div>
          <label className="flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={contactForm.isPrimary}
              onChange={(e) => setContactForm({ ...contactForm, isPrimary: e.target.checked })}
              className="accent-primary"
            />
            Mark as primary escalation contact
          </label>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setContactOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? "Adding..." : "Add Contact"}</Button>
          </div>
        </form>
      </Drawer>

      {tagsOpen ? (
        <ManageTagsDrawer
          open={tagsOpen}
          title={`Manage Tags · ${clientCode}`}
          availableTags={availableTags}
          selectedTagIds={tags.map((t) => t.id)}
          onClose={() => setTagsOpen(false)}
          onSave={async (tagIds) => {
            await callAction(setClientTagsAction(clientId, tagIds));
            toast.success("Client tags updated.");
          }}
        />
      ) : null}

      <ReasonDialog
        open={archiveOpen}
        title={`Archive ${clientCode}`}
        description="Soft-archives this client from active views while preserving historical contracts, transfers, and deals."
        confirmLabel="Archive Client"
        confirmVariant="danger"
        busy={busy}
        onClose={() => setArchiveOpen(false)}
        onConfirm={handleArchive}
      />

      <ConfirmDialog
        open={restoreOpen}
        title={`Restore ${clientCode}?`}
        description="Returns this client record to active visibility."
        confirmLabel="Restore Client"
        busy={busy}
        onClose={() => setRestoreOpen(false)}
        onConfirm={handleRestore}
      />

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title={`Remove contact ${removeTarget?.full_name ?? ""}?`}
        description="This stakeholder entry will be removed from the client contacts directory."
        confirmLabel="Remove Contact"
        danger
        busy={busy}
        onClose={() => setRemoveTarget(null)}
        onConfirm={handleRemoveContact}
      />
    </div>
  );
}
