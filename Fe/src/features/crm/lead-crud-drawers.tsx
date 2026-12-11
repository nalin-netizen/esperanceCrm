"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  createLeadSchema,
  updateLeadSchema,
  type LeadPriority,
  type LeadRecord,
  type LeadStatus,
  type LeadTemperature,
  type LeadWorkflowStatus
} from "@esperance/ba/shared";
import { assignLeadsAction, createLeadAction, updateLeadAction } from "@/features/crm/actions";
import { listLeadServicesAction, syncLeadServicesAction } from "@/features/services/actions";
import { SearchSelect, type SearchSelectOption } from "@/components/forms/search-select";
import { Button, Drawer, FormField, Input, SelectNative, Textarea } from "@/components/ui/primitives";
import { ActionError, callAction } from "@/lib/action-result";
import { ServicePicker, type ServicePickerValue } from "@/features/services/service-picker";

function toDateTimeLocal(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function LeadFormDrawer({
  open,
  lead,
  onClose
}: {
  open: boolean;
  lead?: LeadRecord | null;
  onClose: () => void;
}) {
  const isEdit = Boolean(lead);
  const [saving, setSaving] = React.useState(false);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string | undefined>>({});
  const [form, setForm] = React.useState({
    companyName: "",
    contactName: "",
    designation: "",
    phone: "",
    alternatePhone: "",
    email: "",
    website: "",
    industry: "",
    city: "",
    country: "India",
    leadSource: "outbound_call",
    status: "cold" as LeadStatus,
    temperature: "cold" as LeadTemperature,
    workflowStatus: "new" as LeadWorkflowStatus,
    priority: "medium" as LeadPriority,
    interested: false,
    nextFollowUpLocal: "",
    notes: ""
  });
  const [services, setServices] = React.useState<ServicePickerValue>({ serviceIds: [], primaryId: null });
  const [requirementsUnknown, setRequirementsUnknown] = React.useState(false);
  const [otherOn, setOtherOn] = React.useState(false);
  const [otherText, setOtherText] = React.useState("");
  const [loadingServices, setLoadingServices] = React.useState(false);
  const [servicesLoaded, setServicesLoaded] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setFieldErrors({});
    setServices({ serviceIds: [], primaryId: null });
    setRequirementsUnknown(false);
    setOtherOn(false);
    setOtherText("");
    setServicesLoaded(!lead);
    if (lead) {
      setLoadingServices(true);
      callAction(listLeadServicesAction(lead.id))
        .then((res) => {
          if (cancelled) return;
          const catIds = res.items.map((i) => i.serviceId).filter((id): id is string => Boolean(id));
          const primaryId = res.items.find((i) => i.isPrimary && i.serviceId)?.serviceId ?? catIds[0] ?? null;
          const otherItem = res.items.find((i) => i.isOther);
          setServices({ serviceIds: catIds, primaryId });
          setOtherOn(Boolean(otherItem));
          setOtherText(otherItem ? otherItem.serviceName.replace(/^Other:\s*/i, "") : "");
          setRequirementsUnknown(res.items.length === 0 && res.requirementsStatus === "not_confirmed");
          setServicesLoaded(true);
        })
        .catch(() => {
          if (!cancelled) setServicesLoaded(false);
        })
        .finally(() => {
          if (!cancelled) setLoadingServices(false);
        });
      setForm({
        companyName: lead.company_name || "",
        contactName: lead.contact_name || "",
        designation: lead.designation || "",
        phone: lead.phone || "",
        alternatePhone: lead.alternate_phone || "",
        email: lead.email || "",
        website: lead.website || "",
        industry: lead.industry || "",
        city: lead.city || "",
        country: lead.country || "India",
        leadSource: lead.lead_source || "outbound_call",
        status: lead.status || "cold",
        temperature: (lead.temperature ?? lead.status ?? "cold") as LeadTemperature,
        workflowStatus: (lead.workflow_status ?? "new") as LeadWorkflowStatus,
        priority: lead.priority || "medium",
        interested: Boolean(lead.interested),
        nextFollowUpLocal: toDateTimeLocal(lead.next_follow_up_at),
        notes: lead.notes || ""
      });
    } else {
      setForm({
        companyName: "",
        contactName: "",
        designation: "",
        phone: "",
        alternatePhone: "",
        email: "",
        website: "",
        industry: "",
        city: "",
        country: "India",
        leadSource: "outbound_call",
        status: "cold",
        temperature: "cold",
        workflowStatus: "new",
        priority: "medium",
        interested: false,
        nextFollowUpLocal: "",
        notes: ""
      });
    }
    return () => {
      cancelled = true;
    };
  }, [open, lead]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    let nextFollowUpAt: string | null = null;
    if (form.nextFollowUpLocal) {
      const dt = new Date(form.nextFollowUpLocal);
      if (Number.isNaN(dt.getTime())) {
        toast.error("Please select a valid follow-up date and time.");
        return;
      }
      nextFollowUpAt = dt.toISOString();
    }
    // Validate service selections for both Create and Edit
    const otherDescription = otherOn ? otherText.trim() : "";
    if (!requirementsUnknown && otherOn && otherDescription.length < 3) {
      setFieldErrors({ otherService: "Describe the other requirement (at least 3 characters)." });
      toast.error("Describe the other requirement, or untick Other.");
      return;
    }
    const items = requirementsUnknown
      ? []
      : [
          ...services.serviceIds.map((id) => ({ serviceId: id, isPrimary: id === services.primaryId })),
          ...(otherDescription ? [{ otherDescription, isPrimary: services.serviceIds.length === 0 }] : [])
        ];
    const servicePayload: Record<string, unknown> = !isEdit
      ? {
          services: items,
          serviceRequirementsStatus: items.length ? "partially_confirmed" : "not_confirmed"
        }
      : {};
    const schema = isEdit ? updateLeadSchema : createLeadSchema;
    const parsed = schema.safeParse({
      companyName: form.companyName,
      contactName: form.contactName,
      designation: form.designation || null,
      phone: form.phone || null,
      alternatePhone: form.alternatePhone || null,
      email: form.email || "",
      website: form.website || null,
      industry: form.industry || null,
      city: form.city || null,
      country: form.country || "India",
      leadSource: form.leadSource,
      status: form.temperature === "unclassified" ? form.status : form.temperature,
      temperature: form.temperature,
      workflowStatus: form.workflowStatus,
      priority: form.priority,
      interested: form.interested,
      nextFollowUpAt,
      notes: form.notes || null,
      ...servicePayload
    });

    if (!parsed.success) {
      const flat = parsed.error.flatten().fieldErrors;
      const mapped: Record<string, string | undefined> = {};
      for (const [k, msgs] of Object.entries(flat)) {
        mapped[k] = msgs?.[0];
      }
      setFieldErrors(mapped);
      toast.error(parsed.error.issues[0]?.message || "Please fix highlighted lead fields.");
      return;
    }

    setFieldErrors({});
    setSaving(true);
    try {
      if (isEdit && lead) {
        await callAction(updateLeadAction(lead.id, parsed.data));
        if (servicesLoaded) {
          await callAction(
            syncLeadServicesAction(lead.id, {
              items,
              requirementsStatus: items.length ? "partially_confirmed" : "not_confirmed"
            })
          );
        }
        toast.success("Lead updated.");
      } else {
        await callAction(createLeadAction(parsed.data));
        toast.success("Lead created.");
      }
      onClose();
    } catch (err) {
      if (err instanceof ActionError && err.code === "LEAD_SAVED_SERVICES_FAILED") {
        // The lead exists; closing avoids creating a duplicate on retry.
        toast.warning(err.message, { duration: 10_000 });
        onClose();
        return;
      }
      toast.error(err instanceof Error ? err.message : "Failed to save lead");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={isEdit ? `Edit Lead · ${lead?.lead_code}` : "Add New Lead"}
      description={
        isEdit
          ? "Update lead contact details, priority, and next follow-up. Original generator attribution remains locked."
          : "Creates an immutable generator attribution record (ESP-L code auto-generated)."
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <FormField label="Company Name" required error={fieldErrors.companyName}>
          <Input required value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} />
        </FormField>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Contact Name" required error={fieldErrors.contactName}>
            <Input required value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} />
          </FormField>
          <FormField label="Designation" error={fieldErrors.designation}>
            <Input value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} />
          </FormField>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Primary Phone" hint="Phone or email required" error={fieldErrors.phone}>
            <Input placeholder="+919820111222" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </FormField>
          <FormField label="Alternate Phone" error={fieldErrors.alternatePhone}>
            <Input placeholder="+919820333444" value={form.alternatePhone} onChange={(e) => setForm({ ...form, alternatePhone: e.target.value })} />
          </FormField>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Work Email" error={fieldErrors.email}>
            <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </FormField>
          <FormField label="Website URL" error={fieldErrors.website}>
            <Input placeholder="https://company.example" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} />
          </FormField>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <FormField label="Industry">
            <Input value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} />
          </FormField>
          <FormField label="City">
            <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
          </FormField>
          <FormField label="Country">
            <Input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} />
          </FormField>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Lead Source">
            <SelectNative value={form.leadSource} onChange={(e) => setForm({ ...form, leadSource: e.target.value })}>
              <option value="outbound_call">Cold Calling</option>
              <option value="linkedin">LinkedIn</option>
              <option value="instagram">Instagram</option>
              <option value="referral">Referral</option>
              <option value="inbound_web">Website Enquiry</option>
              <option value="email_outreach">Email Outreach</option>
              <option value="paid_campaign">Paid Campaign</option>
              <option value="excel_import">Spreadsheet Import</option>
              <option value="manual">Manual</option>
            </SelectNative>
          </FormField>
          <FormField label="Priority">
            <SelectNative value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value as LeadPriority })}>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
              <option value="none">None</option>
            </SelectNative>
          </FormField>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Lead Temperature">
            <SelectNative value={form.temperature} onChange={(e) => setForm({ ...form, temperature: e.target.value as LeadTemperature })}>
              <option value="hot">Hot Lead</option>
              <option value="warm">Warm Lead</option>
              <option value="cold">Cold Lead</option>
              <option value="unclassified">Unclassified</option>
            </SelectNative>
          </FormField>
          <FormField label="Workflow Status">
            <SelectNative value={form.workflowStatus} onChange={(e) => setForm({ ...form, workflowStatus: e.target.value as LeadWorkflowStatus })}>
              <option value="new">New</option>
              <option value="assigned">Assigned</option>
              <option value="contacted">Contacted</option>
              <option value="interested">Interested</option>
              <option value="follow_up_required">Follow-up Required</option>
              <option value="qualified">Qualified</option>
              <option value="nurturing">Nurturing</option>
              <option value="unreachable">Unreachable</option>
              <option value="not_interested">Not Interested</option>
              <option value="disqualified">Disqualified</option>
              <option value="converted">Converted</option>
            </SelectNative>
          </FormField>
        </div>
        <section className="space-y-2 rounded-lg border border-border p-3" aria-labelledby="lead-services-heading">
          <h3 id="lead-services-heading" className="text-sm font-semibold">Service requirements</h3>
          {loadingServices ? (
            <p className="text-xs text-muted-foreground">Loading lead services…</p>
          ) : (
            <>
              <label className="flex items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  className="accent-primary"
                  checked={requirementsUnknown}
                  onChange={(e) => setRequirementsUnknown(e.target.checked)}
                />
                Requirements not confirmed yet
              </label>
              {!requirementsUnknown ? (
                <>
                  <ServicePicker value={services} onChange={setServices} />
                  <label className="flex items-center gap-2 text-xs font-medium">
                    <input type="checkbox" className="accent-primary" checked={otherOn} onChange={(e) => setOtherOn(e.target.checked)} />
                    Other (not in the catalogue)
                  </label>
                  {otherOn ? (
                    <FormField label="Describe the requirement" required error={fieldErrors.otherService}>
                      <Input value={otherText} maxLength={300} onChange={(e) => setOtherText(e.target.value)} />
                    </FormField>
                  ) : null}
                </>
              ) : (
                <p className="text-xs text-muted-foreground">You can add services anytime later on this lead.</p>
              )}
            </>
          )}
        </section>
        <FormField label="Next Follow-Up Date & Time">
          <Input
            type="datetime-local"
            value={form.nextFollowUpLocal}
            onChange={(e) => setForm({ ...form, nextFollowUpLocal: e.target.value })}
          />
        </FormField>
        <FormField label="Notes">
          <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </FormField>
        <label className="flex items-center gap-2 text-xs font-medium">
          <input
            type="checkbox"
            checked={form.interested}
            onChange={(e) => setForm({ ...form, interested: e.target.checked })}
            className="accent-primary"
          />
          Mark Interested (automatically sets status to Hot)
        </label>
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving}>{saving ? "Saving..." : isEdit ? "Save Changes" : "Create Lead"}</Button>
        </div>
      </form>
    </Drawer>
  );
}

export function AssignLeadsDrawer({
  open,
  leadIds,
  leadLabel,
  onClose,
  onDone
}: {
  open: boolean;
  leadIds: string[];
  leadLabel: string;
  onClose: () => void;
  onDone?: () => void;
}) {
  const [assignee, setAssignee] = React.useState<SearchSelectOption | null>(null);
  const [reason, setReason] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setAssignee(null);
      setReason("");
    }
  }, [open]);

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || leadIds.length === 0) return;
    if (!assignee) {
      toast.error("Please select an active employee to assign.");
      return;
    }
    if (reason.trim().length < 3) {
      toast.error("Assignment reason must be at least 3 characters.");
      return;
    }

    setSaving(true);
    try {
      await callAction(
        assignLeadsAction({
          leadIds,
          toHandlerId: assignee.value,
          reason: reason.trim()
        })
      );
      toast.success(`Assigned ${leadLabel} to ${assignee.label}.`);
      onDone?.();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to assign leads");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={`Assign ${leadLabel}`}
      description="Updates current handler with audit logging while permanently preserving Original Generator attribution."
    >
      <form onSubmit={handleAssign} className="space-y-4">
        <FormField label="Assign To Employee" required>
          <SearchSelect
            kind="employee"
            value={assignee}
            onChange={setAssignee}
            placeholder="Search active employee by name or code..."
          />
        </FormField>
        <FormField label="Assignment Reason" required hint="Recorded in lead assignment history & audit log">
          <Textarea
            required
            minLength={3}
            placeholder="e.g. Territory coverage reallocation for West region..."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </FormField>
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving}>{saving ? "Assigning..." : "Confirm Assignment"}</Button>
        </div>
      </form>
    </Drawer>
  );
}
