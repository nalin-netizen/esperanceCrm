"use client";

import * as React from "react";
import { Archive, Check, Copy, Download, Eye, Pencil, Plus, Send } from "lucide-react";
import { toast } from "sonner";
import { formatDate } from "@esperance/ba/shared";
import { PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { Button, Card, CardContent, CardHeader, CardTitle, Drawer, FormField, Input, SelectNative, Textarea, tabButtonClass } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { openPrivateHrFile } from "./hr-file-helpers";
import {
  createCompanyPolicyAction,
  createHrLetterTemplateAction,
  duplicateLetterTemplateAction,
  generateHrLetterDraftAction,
  transitionHrLetterAction,
  updateLetterTemplateAction
} from "./hrms-actions";

type Row = Record<string, unknown>;

export function HrLettersAndPoliciesView({
  templates,
  letters,
  policies,
  acknowledgements,
  employees,
  canManageTemplates = false
}: {
  templates: Row[];
  letters: Row[];
  policies: Row[];
  acknowledgements: Row[];
  employees: Array<{ id: string; employee_code: string; full_name: string }>;
  canManageTemplates?: boolean;
}) {
  const [tab, setTab] = React.useState<"letters" | "templates" | "policies">("letters");
  const [tplSearch, setTplSearch] = React.useState("");
  const [editingTpl, setEditingTpl] = React.useState<{
    id: string;
    title: string;
    letterType: string;
    subjectTemplate: string;
    bodyTemplate: string;
    requiresAcknowledgement: boolean;
    headerEnabled: boolean;
    footerEnabled: boolean;
    showLogo: boolean;
    showSignatory: boolean;
    status: "draft" | "approved" | "archived";
  } | null>(null);
  const [issueDrawer, setIssueDrawer] = React.useState(false);
  const [tplDrawer, setTplDrawer] = React.useState(false);
  const [polDrawer, setPolDrawer] = React.useState(false);
  const [previewLetter, setPreviewLetter] = React.useState<Row | null>(null);
  const [busy, setBusy] = React.useState(false);

  const [genForm, setGenForm] = React.useState({
    employeeId: employees[0]?.id ?? "",
    templateId: String(templates[0]?.id ?? ""),
    title: "",
    bodyOverride: ""
  });
  const [tplForm, setTplForm] = React.useState({
    code: "",
    letterType: "experience_letter",
    title: "",
    subjectTemplate: "",
    bodyTemplate: "Dear {{employee_name}},\n\n"
  });
  const [polForm, setPolForm] = React.useState({
    code: "",
    title: "",
    category: "conduct",
    version: "1.0",
    summary: "",
    contentMarkdown: ""
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="HR Letters & Company Policies"
        description="Dynamic {{variable}} templates, R2 PDF letter generation, issuance, and digital employee acknowledgements."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setPolDrawer(true)}><Plus className="h-4 w-4" /> New Policy</Button>
            <Button variant="outline" size="sm" onClick={() => setTplDrawer(true)}><Plus className="h-4 w-4" /> New Template</Button>
            <Button size="sm" onClick={() => setIssueDrawer(true)}><Plus className="h-4 w-4" /> Draft HR Letter</Button>
          </div>
        }
      />

      <div className="flex flex-wrap gap-1 border-b border-border pb-2">
        {([
          ["letters", `HR Letters (${letters.length})`],
          ["templates", `Letter Templates (${templates.length})`],
          ["policies", `Policies & Acknowledgements (${policies.length})`]
        ] as const).map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)} className={tabButtonClass(tab === key)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "letters" ? (
        <Card>
          <CardContent className="p-5 space-y-3">
            {letters.length === 0 ? <p className="text-sm text-muted-foreground">No HR letters generated yet.</p> : letters.map((l) => {
              const emp = (l.employee ?? {}) as { full_name?: string; employee_code?: string };
              return (
                <div key={String(l.id)} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3 text-xs">
                  <div>
                    <p className="font-semibold text-foreground">{String(l.title)} <span className="font-mono text-muted-foreground">· {String(l.letter_number)}</span></p>
                    <p className="text-muted-foreground">{emp.full_name} ({emp.employee_code}) · {String(l.letter_type).replace(/_/g, " ")}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge value={String(l.status)} />
                    <Button size="sm" variant="ghost" onClick={() => setPreviewLetter(l)} title="Preview Rendered Text"><Eye className="h-3.5 w-3.5" /></Button>
                    {l.file_id ? (
                      <Button size="sm" variant="outline" onClick={() => openPrivateHrFile(String(l.file_id))}><Download className="h-3.5 w-3.5" /> PDF</Button>
                    ) : null}
                    {l.status === "draft" ? (
                      <Button size="sm" variant="outline" onClick={async () => {
                        const r = await callAction(transitionHrLetterAction(String(l.id), "approve"));
                        if (r) toast.success("Letter approved.");
                      }}><Check className="h-3.5 w-3.5" /> Approve</Button>
                    ) : null}
                    {["draft", "approved"].includes(String(l.status)) ? (
                      <Button size="sm" disabled={busy} onClick={async () => {
                        setBusy(true);
                        try {
                          const r = await callAction(transitionHrLetterAction(String(l.id), "issue"));
                          if (r) toast.success("Letter PDF stored in R2 & issued to employee.");
                        } finally { setBusy(false); }
                      }}><Send className="h-3.5 w-3.5" /> Issue PDF</Button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      {tab === "templates" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Input
              value={tplSearch}
              onChange={(e) => setTplSearch(e.target.value)}
              placeholder="Search templates (offer, appointment, NDA, FnF, PIP, relieving...)"
              className="max-w-sm h-8 text-xs"
            />
            <span className="text-xs text-muted-foreground">Showing all {templates.length} active & archived templates</span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {templates
              .filter((t) => {
                if (!tplSearch.trim()) return true;
                const q = tplSearch.toLowerCase();
                return (
                  String(t.title ?? "").toLowerCase().includes(q) ||
                  String(t.code ?? "").toLowerCase().includes(q) ||
                  String(t.letter_type ?? "").toLowerCase().includes(q)
                );
              })
              .map((t) => (
                <Card key={String(t.id)} className={t.is_active === false ? "opacity-70" : undefined}>
                  <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
                    <div>
                      <CardTitle className="text-sm">
                        {String(t.title)} <span className="font-mono text-xs text-muted-foreground">({String(t.code)} · v{String(t.version_number ?? 1)})</span>
                      </CardTitle>
                      <p className="text-[11px] font-mono text-muted-foreground mt-0.5">{String(t.letter_type ?? "custom").replace(/_/g, " ")}</p>
                    </div>
                    <StatusBadge value={t.is_active === false ? "archived" : String(t.status ?? "approved")} />
                  </CardHeader>
                  <CardContent className="space-y-2.5 text-xs">
                    <p className="font-medium text-foreground">{String(t.subject_template)}</p>
                    <p className="whitespace-pre-wrap text-muted-foreground">{String(t.body_template).slice(0, 220)}...</p>
                    {canManageTemplates ? (
                      <div className="flex flex-wrap gap-1.5 pt-2 border-t border-border">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setEditingTpl({
                              id: String(t.id),
                              title: String(t.title ?? ""),
                              letterType: String(t.letter_type ?? "custom"),
                              subjectTemplate: String(t.subject_template ?? ""),
                              bodyTemplate: String(t.body_template ?? ""),
                              requiresAcknowledgement: Boolean(t.requires_acknowledgement ?? true),
                              headerEnabled: Boolean(t.header_enabled ?? true),
                              footerEnabled: Boolean(t.footer_enabled ?? true),
                              showLogo: Boolean(t.show_logo ?? true),
                              showSignatory: Boolean(t.show_signatory ?? true),
                              status: (String(t.status ?? "approved") as "draft" | "approved" | "archived")
                            })
                          }
                        >
                          <Pencil className="h-3 w-3 mr-1" /> Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            const r = await callAction(duplicateLetterTemplateAction(String(t.id)));
                            if (r) toast.success("Template duplicated as new draft.");
                          }}
                        >
                          <Copy className="h-3 w-3 mr-1" /> Duplicate
                        </Button>
                        {t.status !== "approved" || t.is_active === false ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              const r = await callAction(updateLetterTemplateAction(String(t.id), { status: "approved", isActive: true }));
                              if (r) toast.success("Template approved and activated.");
                            }}
                          >
                            <Check className="h-3 w-3 mr-1" /> Approve
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={async () => {
                              const r = await callAction(updateLetterTemplateAction(String(t.id), { status: "archived", isActive: false }));
                              if (r) toast.success("Template archived.");
                            }}
                          >
                            <Archive className="h-3 w-3 mr-1" /> Archive
                          </Button>
                        )}
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              ))}
          </div>
        </div>
      ) : null}

      {tab === "policies" ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle className="text-base">Active Policies</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {policies.map((p) => (
                <div key={String(p.id)} className="rounded-lg border border-border p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-foreground">{String(p.title)} (v{String(p.version)})</span>
                    <StatusBadge value={String(p.category)} />
                  </div>
                  <p className="mt-1 text-muted-foreground">{String(p.summary ?? "")}</p>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-base">Recent Employee Acknowledgements ({acknowledgements.length})</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-xs">
              {acknowledgements.length === 0 ? <p className="text-muted-foreground">No acknowledgements recorded yet.</p> : acknowledgements.map((a) => {
                const emp = (a.employee ?? {}) as { full_name?: string; employee_code?: string };
                const pol = (a.policy ?? {}) as { title?: string; version?: string };
                return (
                  <div key={String(a.id)} className="flex items-center justify-between rounded border border-border px-3 py-2">
                    <span>{emp.full_name} ({emp.employee_code}) · {pol.title} v{String(a.acknowledged_version)}</span>
                    <span className="text-muted-foreground">{formatDate(String(a.acknowledged_at))}</span>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </div>
      ) : null}

      <Drawer open={issueDrawer} onClose={() => setIssueDrawer(false)} title="Draft Official HR Letter">
        <form onSubmit={async (e) => {
          e.preventDefault();
          const res = await callAction(generateHrLetterDraftAction({
            employeeId: genForm.employeeId,
            templateId: genForm.templateId || null,
            title: genForm.title || undefined,
            bodyOverride: genForm.bodyOverride || undefined
          }));
          if (res) { toast.success("Letter draft created from employee database fields."); setIssueDrawer(false); }
        }} className="space-y-4">
          <FormField label="Employee" required>
            <SelectNative value={genForm.employeeId} onChange={(e) => setGenForm({ ...genForm, employeeId: e.target.value })}>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>)}
            </SelectNative>
          </FormField>
          <FormField label="Letter Template">
            <SelectNative value={genForm.templateId} onChange={(e) => setGenForm({ ...genForm, templateId: e.target.value })}>
              {templates.map((t) => <option key={String(t.id)} value={String(t.id)}>{String(t.title)}</option>)}
            </SelectNative>
          </FormField>
          <FormField label="Custom Body Override (Optional)"><Textarea rows={5} value={genForm.bodyOverride} onChange={(e) => setGenForm({ ...genForm, bodyOverride: e.target.value })} placeholder="Leave empty to populate from selected template..." /></FormField>
          <Button type="submit"><Eye className="h-4 w-4" /> Generate Draft</Button>
        </form>
      </Drawer>

      <Drawer open={Boolean(previewLetter)} onClose={() => setPreviewLetter(null)} title={previewLetter ? `Preview: ${String(previewLetter.title)}` : "Preview"}>
        {previewLetter ? (
          <div className="space-y-3 text-xs">
            <p className="font-semibold text-foreground">{String(previewLetter.rendered_subject)}</p>
            <div className="whitespace-pre-wrap rounded border border-border bg-muted/40 p-3 text-secondary-foreground">{String(previewLetter.rendered_body)}</div>
          </div>
        ) : null}
      </Drawer>

      <Drawer open={tplDrawer} onClose={() => setTplDrawer(false)} title="Create HR Letter Template">
        <form onSubmit={async (e) => {
          e.preventDefault();
          const res = await callAction(createHrLetterTemplateAction(tplForm));
          if (res) { toast.success("Template created."); setTplDrawer(false); }
        }} className="space-y-4">
          <FormField label="Template Code" required><Input required value={tplForm.code} onChange={(e) => setTplForm({ ...tplForm, code: e.target.value })} placeholder="PIP-STD" /></FormField>
          <FormField label="Letter Type" required>
            <SelectNative value={tplForm.letterType} onChange={(e) => setTplForm({ ...tplForm, letterType: e.target.value })}>
              {["offer_letter", "appointment_letter", "probation_confirmation", "increment_letter", "promotion_letter", "warning_letter", "pip_letter", "experience_letter", "relieving_letter", "custom"].map((x) => (
                <option key={x} value={x}>{x.replace(/_/g, " ")}</option>
              ))}
            </SelectNative>
          </FormField>
          <FormField label="Title" required><Input required value={tplForm.title} onChange={(e) => setTplForm({ ...tplForm, title: e.target.value })} /></FormField>
          <FormField label="Subject Template" required><Input required value={tplForm.subjectTemplate} onChange={(e) => setTplForm({ ...tplForm, subjectTemplate: e.target.value })} /></FormField>
          <FormField label="Body Template ({{employee_name}}, {{designation}}, {{ctc_inr}})" required><Textarea required rows={6} value={tplForm.bodyTemplate} onChange={(e) => setTplForm({ ...tplForm, bodyTemplate: e.target.value })} /></FormField>
          <Button type="submit">Save Template</Button>
        </form>
      </Drawer>

      <Drawer open={Boolean(editingTpl)} onClose={() => setEditingTpl(null)} title="Edit HR Document Template">
        {editingTpl ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                const res = await callAction(updateLetterTemplateAction(editingTpl.id, editingTpl));
                if (res) {
                  toast.success("HR document template updated and versioned.");
                  setEditingTpl(null);
                }
              } finally {
                setBusy(false);
              }
            }}
            className="space-y-3"
          >
            <FormField label="Template Title" required>
              <Input required value={editingTpl.title} onChange={(e) => setEditingTpl({ ...editingTpl, title: e.target.value })} />
            </FormField>
            <FormField label="Subject Template" required>
              <Input required value={editingTpl.subjectTemplate} onChange={(e) => setEditingTpl({ ...editingTpl, subjectTemplate: e.target.value })} />
            </FormField>
            <FormField label="Body Content (Supports {{employee_name}}, {{employee_code}}, {{designation}}, {{ctc_inr}}, {{company_name}}, {{company_address}}, {{authorized_signatory_name}})" required>
              <Textarea required rows={8} value={editingTpl.bodyTemplate} onChange={(e) => setEditingTpl({ ...editingTpl, bodyTemplate: e.target.value })} />
            </FormField>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {([
                ["showLogo", "Show Company Logo"],
                ["headerEnabled", "Enable Header"],
                ["footerEnabled", "Enable Footer"],
                ["showSignatory", "Show Signatory"],
                ["requiresAcknowledgement", "Require Acknowledgement"]
              ] as const).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 rounded border border-border px-2.5 py-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(editingTpl[key])}
                    onChange={(e) => setEditingTpl({ ...editingTpl, [key]: e.target.checked })}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <FormField label="Template Approval Status">
              <SelectNative
                value={editingTpl.status}
                onChange={(e) => setEditingTpl({ ...editingTpl, status: e.target.value as "draft" | "approved" | "archived" })}
              >
                <option value="draft">Draft</option>
                <option value="approved">Approved</option>
                <option value="archived">Archived</option>
              </SelectNative>
            </FormField>
            <Button type="submit" disabled={busy}>{busy ? "Saving..." : "Save Template Revision"}</Button>
          </form>
        ) : null}
      </Drawer>

      <Drawer open={polDrawer} onClose={() => setPolDrawer(false)} title="Create Company Policy">
        <form onSubmit={async (e) => {
          e.preventDefault();
          const res = await callAction(createCompanyPolicyAction(polForm));
          if (res) { toast.success("Policy published."); setPolDrawer(false); }
        }} className="space-y-4">
          <FormField label="Code" required><Input required value={polForm.code} onChange={(e) => setPolForm({ ...polForm, code: e.target.value })} placeholder="POL-WFH-2026" /></FormField>
          <FormField label="Title" required><Input required value={polForm.title} onChange={(e) => setPolForm({ ...polForm, title: e.target.value })} /></FormField>
          <FormField label="Category" required>
            <SelectNative value={polForm.category} onChange={(e) => setPolForm({ ...polForm, category: e.target.value })}>
              {["conduct", "it_security", "leave_attendance", "posh", "confidentiality", "expense", "other"].map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}
            </SelectNative>
          </FormField>
          <FormField label="Version"><Input value={polForm.version} onChange={(e) => setPolForm({ ...polForm, version: e.target.value })} /></FormField>
          <FormField label="Summary"><Input value={polForm.summary} onChange={(e) => setPolForm({ ...polForm, summary: e.target.value })} /></FormField>
          <FormField label="Policy Content" required><Textarea required rows={6} value={polForm.contentMarkdown} onChange={(e) => setPolForm({ ...polForm, contentMarkdown: e.target.value })} /></FormField>
          <Button type="submit">Publish Policy</Button>
        </form>
      </Drawer>
    </div>
  );
}
