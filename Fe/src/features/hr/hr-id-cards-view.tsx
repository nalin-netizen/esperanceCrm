"use client";

import * as React from "react";
import { Ban, Check, Download, ExternalLink, Palette, Plus, Printer, RefreshCw, Settings } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { Button, Card, CardContent, CardHeader, CardTitle, Drawer, FormField, Input, SelectNative, Textarea, tabButtonClass } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { EmployeePhotoUploader } from "./employee-photo-uploader";
import { openPrivateHrFile } from "./hr-file-helpers";
import {
  createIdCardTemplateAction,
  generateIdCardAction,
  renderIdCardLivePreviewAction,
  revokeIdCardAction,
  updateCompanyDocumentSettingsAction,
  updateIdCardTemplateAction
} from "./hrms-actions";

type Row = Record<string, unknown>;

export function openPrintableIdCardWindow(frontSvg: string, backSvg: string, title: string, isLandscape: boolean) {
  const w = isLandscape ? "85.6mm" : "53.98mm";
  const h = isLandscape ? "53.98mm" : "85.60mm";
  const win = window.open("", "_blank", "noopener,noreferrer");
  if (!win) {
    toast.error("Please allow pop-ups to print the CR80 ID card.");
    return;
  }
  win.document.write(`<!doctype html><html><head><title>${title}</title><style>
    @page { size: ${w} ${h}; margin: 0; }
    body { margin: 0; padding: 12mm; font-family: Inter, Arial, sans-serif; background: #f3f4f6; display: flex; flex-wrap: wrap; gap: 10mm; justify-content: center; }
    .cr80 { width: ${w}; height: ${h}; break-after: page; page-break-after: always; }
    .cr80 svg { width: 100%; height: 100%; display: block; }
    @media print { body { padding: 0; background: #fff; gap: 0; } }
  </style></head><body>
    <div class="cr80">${frontSvg}</div>
    <div class="cr80">${backSvg}</div>
    <script>setTimeout(function(){ window.print(); }, 300);</script>
  </body></html>`);
  win.document.close();
}

export function HrIdCardsView({
  initialCards,
  templates,
  companySettings,
  employees,
  canEditTemplates,
  canEditCompanySettings
}: {
  initialCards: Row[];
  templates: Row[];
  companySettings: Row;
  employees: Array<{ id: string; employee_code: string; full_name: string; designation?: string | null; department?: string | null; work_location?: string | null; avatar_file_id?: string | null }>;
  canEditTemplates: boolean;
  canEditCompanySettings: boolean;
}) {
  const [tab, setTab] = React.useState<"cards" | "templates" | "company">("cards");
  const [busy, setBusy] = React.useState(false);

  // Issuance & Selection State
  const [selectedEmpId, setSelectedEmpId] = React.useState<string>(employees[0]?.id ?? "");
  const [selectedTemplateId, setSelectedTemplateId] = React.useState<string>(
    String(templates.find((t) => t.is_default)?.id ?? templates[0]?.id ?? "")
  );
  const [baseLocationOverride, setBaseLocationOverride] = React.useState("");
  const [bloodGroupOverride, setBloodGroupOverride] = React.useState("");
  const [searchQ, setSearchQ] = React.useState("");

  // Revoke drawer
  const [revokeTarget, setRevokeTarget] = React.useState<Row | null>(null);
  const [revokeReason, setRevokeReason] = React.useState("");

  // New template drawer
  const [newTplDrawer, setNewTplDrawer] = React.useState(false);
  const [newTpl, setNewTpl] = React.useState({ code: "", name: "", orientation: "portrait" as "portrait" | "landscape" });

  // Active Template Editor
  const activeTplObj = templates.find((t) => String(t.id) === selectedTemplateId) ?? templates[0] ?? {};
  const [tplDraft, setTplDraft] = React.useState({
    id: String(activeTplObj.id ?? ""),
    name: String(activeTplObj.name ?? "Esperance Official Portrait ID Card (CR80)"),
    orientation: (activeTplObj.orientation === "landscape" ? "landscape" : "portrait") as "portrait" | "landscape",
    primaryColor: String(activeTplObj.primary_color ?? "#A3E635"),
    secondaryColor: String(activeTplObj.secondary_color ?? "#11130E"),
    lightBgColor: String(activeTplObj.light_bg_color ?? "#F5F5F0"),
    taglineText: String(activeTplObj.tagline_text ?? "Become the brand buyers think of first."),
    disclaimerText: String(activeTplObj.disclaimer_text ?? "Property of Esperance. Wear visibly on premises. Non-transferable. Report loss immediately."),
    returnInstructions: String(activeTplObj.return_instructions ?? "IF FOUND, RETURN TO"),
    validityMonths: Number(activeTplObj.validity_months ?? 24),
    showBloodGroup: Boolean(activeTplObj.show_blood_group ?? true),
    showEmergencyContact: Boolean(activeTplObj.show_emergency_contact ?? true),
    showDepartment: Boolean(activeTplObj.show_department ?? true),
    showValidThru: Boolean(activeTplObj.show_valid_thru ?? true),
    showQr: Boolean(activeTplObj.show_qr ?? true),
    showSignatory: Boolean(activeTplObj.show_signatory ?? true),
    isDefault: Boolean(activeTplObj.is_default ?? true)
  });

  React.useEffect(() => {
    const found = templates.find((t) => String(t.id) === selectedTemplateId);
    if (found) {
      setTplDraft({
        id: String(found.id),
        name: String(found.name ?? ""),
        orientation: found.orientation === "landscape" ? "landscape" : "portrait",
        primaryColor: String(found.primary_color ?? "#A3E635"),
        secondaryColor: String(found.secondary_color ?? "#11130E"),
        lightBgColor: String(found.light_bg_color ?? "#F5F5F0"),
        taglineText: String(found.tagline_text ?? ""),
        disclaimerText: String(found.disclaimer_text ?? ""),
        returnInstructions: String(found.return_instructions ?? "IF FOUND, RETURN TO"),
        validityMonths: Number(found.validity_months ?? 24),
        showBloodGroup: Boolean(found.show_blood_group ?? true),
        showEmergencyContact: Boolean(found.show_emergency_contact ?? true),
        showDepartment: Boolean(found.show_department ?? true),
        showValidThru: Boolean(found.show_valid_thru ?? true),
        showQr: Boolean(found.show_qr ?? true),
        showSignatory: Boolean(found.show_signatory ?? true),
        isDefault: Boolean(found.is_default ?? false)
      });
    }
  }, [selectedTemplateId, templates]);

  // Company Brand Settings State
  const [coForm, setCoForm] = React.useState({
    companyLegalName: String(companySettings.company_legal_name ?? "Esperance Tech Pvt. Ltd."),
    brandName: String(companySettings.brand_name ?? "Esperance"),
    officeAddress: String(companySettings.office_address ?? ""),
    officialEmail: String(companySettings.official_email ?? "hello@theesperance.com"),
    officialPhone: String(companySettings.official_phone ?? ""),
    website: String(companySettings.website ?? "theesperance.com"),
    authorizedSignatoryName: String(companySettings.authorized_signatory_name ?? "Human Resources"),
    authorizedSignatoryTitle: String(companySettings.authorized_signatory_title ?? "Head of People Operations"),
    employeeIdPrefix: String(companySettings.employee_id_prefix ?? "ESP-E-"),
    employeeIdPadding: Number(companySettings.employee_id_padding ?? 4)
  });

  const [livePreview, setLivePreview] = React.useState<{ frontSvg: string; backSvg: string } | null>(null);

  const selectedEmployee = employees.find((e) => e.id === selectedEmpId);
  const activeCardForSelected =
    initialCards.find((c) => String(c.employee_id) === selectedEmpId && ["active", "issued", "replacement_requested"].includes(String(c.status))) ??
    initialCards.find((c) => String(c.employee_id) === selectedEmpId) ??
    null;

  const refreshLivePreview = async () => {
    if (!selectedEmpId) return;
    const res = await callAction(
      renderIdCardLivePreviewAction({
        employeeId: selectedEmpId,
        templateOverrides: {
          orientation: tplDraft.orientation,
          primary_color: tplDraft.primaryColor,
          secondary_color: tplDraft.secondaryColor,
          light_bg_color: tplDraft.lightBgColor,
          tagline_text: tplDraft.taglineText,
          disclaimer_text: tplDraft.disclaimerText,
          return_instructions: tplDraft.returnInstructions,
          validity_months: tplDraft.validityMonths,
          show_blood_group: tplDraft.showBloodGroup,
          show_emergency_contact: tplDraft.showEmergencyContact,
          show_department: tplDraft.showDepartment,
          show_valid_thru: tplDraft.showValidThru,
          show_qr: tplDraft.showQr,
          show_signatory: tplDraft.showSignatory
        },
        companyOverrides: {
          company_legal_name: coForm.companyLegalName,
          brand_name: coForm.brandName,
          office_address: coForm.officeAddress,
          official_email: coForm.officialEmail,
          website: coForm.website,
          authorized_signatory_name: coForm.authorizedSignatoryName
        }
      })
    );
    if (res) {
      setLivePreview(res as { frontSvg: string; backSvg: string });
      toast.success("Live template preview updated.");
    }
  };

  const filteredCards = initialCards.filter((c) => {
    if (!searchQ.trim()) return true;
    const q = searchQ.toLowerCase();
    const emp = (c.employee ?? {}) as { full_name?: string; employee_code?: string };
    return (
      String(emp.full_name ?? "").toLowerCase().includes(q) ||
      String(emp.employee_code ?? "").toLowerCase().includes(q) ||
      String(c.status ?? "").toLowerCase().includes(q)
    );
  });

  const displayFront = livePreview?.frontSvg || (activeCardForSelected ? String(activeCardForSelected.frontSvg ?? "") : "");
  const displayBack = livePreview?.backSvg || (activeCardForSelected ? String(activeCardForSelected.backSvg ?? "") : "");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Digital Employee ID Cards & Templates"
        description="CR80 Print-Ready Esperance ID cards, opaque QR verification, R2 photograph storage, and Admin-editable templates & company brand settings."
      />

      <div className="flex flex-wrap gap-1 border-b border-border pb-2">
        <button type="button" onClick={() => setTab("cards")} className={tabButtonClass(tab === "cards")}>
          Issued ID Cards ({initialCards.length})
        </button>
        {canEditTemplates ? (
          <button type="button" onClick={() => setTab("templates")} className={tabButtonClass(tab === "templates")}>
            <Palette className="h-3.5 w-3.5 mr-1 inline" /> ID Card Template Designer ({templates.length})
          </button>
        ) : null}
        {canEditCompanySettings ? (
          <button type="button" onClick={() => setTab("company")} className={tabButtonClass(tab === "company")}>
            <Settings className="h-3.5 w-3.5 mr-1 inline" /> Company Brand & ID Settings
          </button>
        ) : null}
      </div>

      {tab === "cards" ? (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-5 space-y-4">
            <Card>
              <CardHeader><CardTitle className="text-base">Generate / Reissue CR80 Card</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <FormField label="Employee" required>
                  <SelectNative value={selectedEmpId} onChange={(e) => { setSelectedEmpId(e.target.value); setLivePreview(null); }}>
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>
                    ))}
                  </SelectNative>
                </FormField>

                {selectedEmployee ? (
                  <EmployeePhotoUploader
                    employeeId={selectedEmployee.id}
                    currentAvatarFileId={selectedEmployee.avatar_file_id}
                    onUpdated={() => { void refreshLivePreview(); }}
                  />
                ) : null}

                <FormField label="ID Card Template" required>
                  <SelectNative value={selectedTemplateId} onChange={(e) => setSelectedTemplateId(e.target.value)}>
                    {templates.map((t) => (
                      <option key={String(t.id)} value={String(t.id)}>
                        {String(t.name)} ({String(t.orientation)}){t.is_default ? " · Default" : ""}
                      </option>
                    ))}
                  </SelectNative>
                </FormField>

                <div className="grid grid-cols-2 gap-3">
                  <FormField label="Base City Override">
                    <Input
                      value={baseLocationOverride}
                      onChange={(e) => setBaseLocationOverride(e.target.value)}
                      placeholder={selectedEmployee?.work_location ?? "Hyderabad"}
                    />
                  </FormField>
                  <FormField label="Blood Group (Optional)">
                    <SelectNative value={bloodGroupOverride} onChange={(e) => setBloodGroupOverride(e.target.value)}>
                      <option value="">Use Employee Profile</option>
                      {["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"].map((bg) => (
                        <option key={bg} value={bg}>{bg}</option>
                      ))}
                    </SelectNative>
                  </FormField>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={refreshLivePreview}
                    disabled={!selectedEmpId}
                  >
                    Preview Layout
                  </Button>
                  <Button
                    type="button"
                    disabled={busy || !selectedEmpId}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const res = await callAction(
                          generateIdCardAction({
                            employeeId: selectedEmpId,
                            templateId: selectedTemplateId || null,
                            bloodGroup: bloodGroupOverride || null,
                            baseLocation: baseLocationOverride || null,
                            appOrigin: window.location.origin
                          })
                        );
                        if (res) {
                          setLivePreview(null);
                          toast.success("CR80 ID card issued, PDF archived in R2, and QR activated.");
                        }
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <RefreshCw className="h-4 w-4 mr-1" />
                    {activeCardForSelected ? "Reissue New Version" : "Issue Digital ID Card"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="lg:col-span-7 space-y-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2">
                <CardTitle className="text-base">
                  {selectedEmployee ? `${selectedEmployee.full_name} — Front & Back Preview` : "Card Preview"}
                </CardTitle>
                <div className="flex flex-wrap gap-1.5">
                  {activeCardForSelected?.pdf_file_id ? (
                    <Button size="sm" variant="outline" onClick={() => openPrivateHrFile(String(activeCardForSelected.pdf_file_id))}>
                      <Download className="h-3.5 w-3.5 mr-1" /> CR80 PDF
                    </Button>
                  ) : null}
                  {displayFront && displayBack ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        openPrintableIdCardWindow(
                          displayFront,
                          displayBack,
                          `${selectedEmployee?.employee_code ?? "ID"}-Card`,
                          tplDraft.orientation === "landscape"
                        )
                      }
                    >
                      <Printer className="h-3.5 w-3.5 mr-1" /> Print CR80
                    </Button>
                  ) : null}
                  {activeCardForSelected?.qr_verification_token ? (
                    <a
                      href={`/verify/card/${String(activeCardForSelected.qr_verification_token)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium hover:bg-muted"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> Verify QR
                    </a>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent>
                {displayFront && displayBack ? (
                  <div className="grid gap-4 sm:grid-cols-2 items-start justify-items-center rounded-xl bg-muted/40 p-4 border border-border">
                    <div
                      className={tplDraft.orientation === "landscape" ? "w-full max-w-[340px]" : "w-full max-w-[240px]"}
                      dangerouslySetInnerHTML={{ __html: displayFront }}
                    />
                    <div
                      className={tplDraft.orientation === "landscape" ? "w-full max-w-[340px]" : "w-full max-w-[240px]"}
                      dangerouslySetInnerHTML={{ __html: displayBack }}
                    />
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground py-8 text-center">
                    No active card issued for this employee yet. Click <strong>Preview Layout</strong> or <strong>Issue Digital ID Card</strong>.
                  </p>
                )}
              </CardContent>
            </Card>
          </div>

          <Card className="lg:col-span-12">
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle className="text-base">Issued Card Registry & Version History</CardTitle>
              <Input
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Search employee name, ID or status..."
                className="max-w-xs h-8 text-xs"
              />
            </CardHeader>
            <CardContent className="space-y-2">
              {filteredCards.length === 0 ? (
                <p className="text-sm text-muted-foreground">No employee ID cards match your filter.</p>
              ) : (
                filteredCards.map((c) => {
                  const emp = (c.employee ?? {}) as { id?: string; full_name?: string; employee_code?: string; designation?: string };
                  return (
                    <div key={String(c.id)} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3 text-xs">
                      <div>
                        <p className="font-semibold text-foreground">
                          {emp.full_name} <span className="font-mono text-muted-foreground">({emp.employee_code}) · v{String(c.version_number)}</span>
                        </p>
                        <p className="text-muted-foreground">
                          Issued {String(c.issued_month_label)} · Valid Thru {String(c.valid_thru_label)} · Base {String(c.base_location)}
                          {c.revoke_reason ? ` · Revoked: ${String(c.revoke_reason)}` : ""}
                          {c.replacement_reason ? ` · Replacement note: ${String(c.replacement_reason)}` : ""}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge value={String(c.status)} />
                        <Button size="sm" variant="ghost" onClick={() => { setSelectedEmpId(String(c.employee_id)); setLivePreview(null); }}>
                          Preview
                        </Button>
                        {c.pdf_file_id ? (
                          <Button size="sm" variant="outline" onClick={() => openPrivateHrFile(String(c.pdf_file_id))}>
                            <Download className="h-3.5 w-3.5 mr-1" /> PDF
                          </Button>
                        ) : null}
                        {["active", "issued", "replacement_requested"].includes(String(c.status)) ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => { setRevokeTarget(c); setRevokeReason(""); }}
                          >
                            <Ban className="h-3.5 w-3.5 mr-1 text-rose-500" /> Revoke
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "templates" ? (
        <div className="grid gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-6">
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-base">Admin Editable ID Card Template</CardTitle>
              <Button size="sm" variant="outline" onClick={() => setNewTplDrawer(true)}>
                <Plus className="h-3.5 w-3.5 mr-1" /> New Template
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              <FormField label="Select Template to Edit">
                <SelectNative value={selectedTemplateId} onChange={(e) => setSelectedTemplateId(e.target.value)}>
                  {templates.map((t) => (
                    <option key={String(t.id)} value={String(t.id)}>
                      {String(t.name)} (v{String(t.version_number ?? 1)})
                    </option>
                  ))}
                </SelectNative>
              </FormField>

              <div className="grid sm:grid-cols-2 gap-3">
                <FormField label="Template Name">
                  <Input value={tplDraft.name} onChange={(e) => setTplDraft({ ...tplDraft, name: e.target.value })} />
                </FormField>
                <FormField label="CR80 Orientation">
                  <SelectNative
                    value={tplDraft.orientation}
                    onChange={(e) => setTplDraft({ ...tplDraft, orientation: e.target.value as "portrait" | "landscape" })}
                  >
                    <option value="portrait">Portrait (53.98 × 85.60 mm)</option>
                    <option value="landscape">Landscape (85.60 × 53.98 mm)</option>
                  </SelectNative>
                </FormField>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <FormField label="Primary Accent">
                  <div className="flex items-center gap-1.5">
                    <input type="color" value={tplDraft.primaryColor} onChange={(e) => setTplDraft({ ...tplDraft, primaryColor: e.target.value })} className="h-9 w-10 rounded border" />
                    <Input value={tplDraft.primaryColor} onChange={(e) => setTplDraft({ ...tplDraft, primaryColor: e.target.value })} className="font-mono text-xs" />
                  </div>
                </FormField>
                <FormField label="Back Dark Surface">
                  <div className="flex items-center gap-1.5">
                    <input type="color" value={tplDraft.secondaryColor} onChange={(e) => setTplDraft({ ...tplDraft, secondaryColor: e.target.value })} className="h-9 w-10 rounded border" />
                    <Input value={tplDraft.secondaryColor} onChange={(e) => setTplDraft({ ...tplDraft, secondaryColor: e.target.value })} className="font-mono text-xs" />
                  </div>
                </FormField>
                <FormField label="Front Surface">
                  <div className="flex items-center gap-1.5">
                    <input type="color" value={tplDraft.lightBgColor} onChange={(e) => setTplDraft({ ...tplDraft, lightBgColor: e.target.value })} className="h-9 w-10 rounded border" />
                    <Input value={tplDraft.lightBgColor} onChange={(e) => setTplDraft({ ...tplDraft, lightBgColor: e.target.value })} className="font-mono text-xs" />
                  </div>
                </FormField>
              </div>

              <FormField label="Back Card Headline / Tagline (last word highlights in primary accent)">
                <Input value={tplDraft.taglineText} onChange={(e) => setTplDraft({ ...tplDraft, taglineText: e.target.value })} />
              </FormField>

              <FormField label="Disclaimer Footer Text">
                <Textarea rows={2} value={tplDraft.disclaimerText} onChange={(e) => setTplDraft({ ...tplDraft, disclaimerText: e.target.value })} />
              </FormField>

              <div className="grid grid-cols-2 gap-3">
                <FormField label="Return Label">
                  <Input value={tplDraft.returnInstructions} onChange={(e) => setTplDraft({ ...tplDraft, returnInstructions: e.target.value })} />
                </FormField>
                <FormField label="Validity (Months)">
                  <Input type="number" min={1} max={120} value={tplDraft.validityMonths} onChange={(e) => setTplDraft({ ...tplDraft, validityMonths: Number(e.target.value) })} />
                </FormField>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 text-xs">
                {([
                  ["showBloodGroup", "Show Blood Group"],
                  ["showEmergencyContact", "Show Emergency #"],
                  ["showDepartment", "Show Department"],
                  ["showValidThru", "Show Valid Thru"],
                  ["showQr", "Show QR Code"],
                  ["showSignatory", "Show Signatory"],
                  ["isDefault", "Default Template"]
                ] as const).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 rounded border border-border px-2.5 py-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(tplDraft[key])}
                      onChange={(e) => setTplDraft({ ...tplDraft, [key]: e.target.checked })}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>

              <div className="flex flex-wrap gap-2 pt-2">
                <Button type="button" variant="outline" onClick={refreshLivePreview}>
                  Live Preview
                </Button>
                <Button
                  type="button"
                  disabled={busy || !tplDraft.id}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const res = await callAction(updateIdCardTemplateAction(tplDraft.id, tplDraft));
                      if (res) {
                        toast.success("ID card template saved to Supabase! Future cards and previews use this layout.");
                        await refreshLivePreview();
                      }
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <Check className="h-4 w-4 mr-1" /> Save Template Changes
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card className="lg:col-span-6">
            <CardHeader><CardTitle className="text-base">Live Template Preview</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {displayFront && displayBack ? (
                <div className="grid gap-4 sm:grid-cols-2 items-start justify-items-center rounded-xl bg-muted/40 p-4 border border-border">
                  <div className="w-full max-w-[230px]" dangerouslySetInnerHTML={{ __html: displayFront }} />
                  <div className="w-full max-w-[230px]" dangerouslySetInnerHTML={{ __html: displayBack }} />
                </div>
              ) : (
                <div className="text-center py-10 space-y-3">
                  <p className="text-sm text-muted-foreground">Click Live Preview to render the Front & Back CR80 SVG with your unsaved edits.</p>
                  <Button variant="outline" onClick={refreshLivePreview}>Render Preview</Button>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "company" ? (
        <Card>
          <CardHeader><CardTitle className="text-base">Centralized Company Brand, Address, Signatory & Employee ID Format</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <p className="text-xs text-muted-foreground">
              Changes saved here update automatically across Employee ID cards, QR verification, HR Letters, Payslips, and automatic Employee ID generation.
            </p>
            <div className="grid sm:grid-cols-2 gap-4">
              <FormField label="Brand Display Name"><Input value={coForm.brandName} onChange={(e) => setCoForm({ ...coForm, brandName: e.target.value })} /></FormField>
              <FormField label="Company Legal Name"><Input value={coForm.companyLegalName} onChange={(e) => setCoForm({ ...coForm, companyLegalName: e.target.value })} /></FormField>
              <FormField label="Official Email"><Input value={coForm.officialEmail} onChange={(e) => setCoForm({ ...coForm, officialEmail: e.target.value })} /></FormField>
              <FormField label="Website Domain"><Input value={coForm.website} onChange={(e) => setCoForm({ ...coForm, website: e.target.value })} /></FormField>
              <FormField label="Official Phone"><Input value={coForm.officialPhone} onChange={(e) => setCoForm({ ...coForm, officialPhone: e.target.value })} /></FormField>
              <FormField label="Authorized Signatory Name"><Input value={coForm.authorizedSignatoryName} onChange={(e) => setCoForm({ ...coForm, authorizedSignatoryName: e.target.value })} /></FormField>
              <FormField label="Signatory Title"><Input value={coForm.authorizedSignatoryTitle} onChange={(e) => setCoForm({ ...coForm, authorizedSignatoryTitle: e.target.value })} /></FormField>
              <div className="grid grid-cols-2 gap-3">
                <FormField label="Employee ID Prefix"><Input value={coForm.employeeIdPrefix} onChange={(e) => setCoForm({ ...coForm, employeeIdPrefix: e.target.value })} className="font-mono" /></FormField>
                <FormField label="Zero Padding Digits"><Input type="number" min={3} max={8} value={coForm.employeeIdPadding} onChange={(e) => setCoForm({ ...coForm, employeeIdPadding: Number(e.target.value) })} /></FormField>
              </div>
              <div className="sm:col-span-2">
                <FormField label="Return / Registered Office Address (Shown on ID Card Back & Letters)">
                  <Textarea rows={2} value={coForm.officeAddress} onChange={(e) => setCoForm({ ...coForm, officeAddress: e.target.value })} />
                </FormField>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" type="button" onClick={refreshLivePreview}>Preview on Card</Button>
              <Button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await callAction(updateCompanyDocumentSettingsAction(coForm));
                    if (res) toast.success("Company brand & document settings updated across EOS.");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <Check className="h-4 w-4 mr-1" /> Save Company Settings
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Drawer open={Boolean(revokeTarget)} onClose={() => setRevokeTarget(null)} title="Revoke Employee ID Card">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!revokeTarget) return;
            const res = await callAction(revokeIdCardAction(String(revokeTarget.id), revokeReason));
            if (res) {
              toast.success("ID card revoked and QR token deactivated.");
              setRevokeTarget(null);
            }
          }}
          className="space-y-4"
        >
          <p className="text-xs text-muted-foreground">
            Revoking this card immediately marks its QR verification page as Revoked.
          </p>
          <FormField label="Revocation Reason" required>
            <Textarea required rows={3} value={revokeReason} onChange={(e) => setRevokeReason(e.target.value)} placeholder="e.g. Lost card, role change reissue, employee exited..." />
          </FormField>
          <Button type="submit" variant="danger">Confirm Revocation</Button>
        </form>
      </Drawer>

      <Drawer open={newTplDrawer} onClose={() => setNewTplDrawer(false)} title="Create New ID Card Template">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const res = await callAction(createIdCardTemplateAction(newTpl));
            if (res) {
              toast.success("New ID card template created.");
              setNewTplDrawer(false);
            }
          }}
          className="space-y-4"
        >
          <FormField label="Template Code" required><Input required value={newTpl.code} onChange={(e) => setNewTpl({ ...newTpl, code: e.target.value })} placeholder="ESP-EVENT-2026" /></FormField>
          <FormField label="Template Name" required><Input required value={newTpl.name} onChange={(e) => setNewTpl({ ...newTpl, name: e.target.value })} /></FormField>
          <FormField label="Orientation">
            <SelectNative value={newTpl.orientation} onChange={(e) => setNewTpl({ ...newTpl, orientation: e.target.value as "portrait" | "landscape" })}>
              <option value="portrait">Portrait (53.98 × 85.60 mm)</option>
              <option value="landscape">Landscape (85.60 × 53.98 mm)</option>
            </SelectNative>
          </FormField>
          <Button type="submit">Create Template</Button>
        </form>
      </Drawer>
    </div>
  );
}
