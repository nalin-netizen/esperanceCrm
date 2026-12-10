"use client";

import * as React from "react";
import { Ban, Download, Eye, FileSignature, IdCard, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { formatDate, humanizeValue } from "@esperance/ba/shared";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { Button, FormField, SelectNative } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { openPrivateHrFile } from "../hr-file-helpers";
import {
  generateHrLetterDraftAction,
  generateIdCardAction,
  listEmployeeLettersAndCardsAction,
  revokeIdCardAction,
  transitionHrLetterAction
} from "../hrms-actions";
import type { Row } from "./document-slot";

const ONBOARDING_LETTER_TYPES = new Set(["offer_letter", "appointment_letter", "custom"]);

/**
 * Offer / appointment / annexure letters and the CR80 ID card. Both need the employee record
 * (Employee ID, designation, approved salary), so they become available once it exists.
 */
export function LettersAndIdCardSection({
  employeeId,
  employeeCode,
  templates,
  canManageLetters,
  canGenerateCard
}: {
  employeeId: string | null;
  employeeCode: string | null;
  templates: Row[];
  canManageLetters: boolean;
  canGenerateCard: boolean;
}) {
  const [letters, setLetters] = React.useState<Row[]>([]);
  const [cards, setCards] = React.useState<Row[]>([]);
  const [templateId, setTemplateId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [revokeCard, setRevokeCard] = React.useState<Row | null>(null);

  const usable = templates.filter((t) => ONBOARDING_LETTER_TYPES.has(String(t.letter_type)) || /annexure|joining|nda|agreement/i.test(String(t.title)));

  const refresh = React.useCallback(async () => {
    if (!employeeId) return;
    try {
      const res = await callAction(listEmployeeLettersAndCardsAction(employeeId));
      setLetters(res.letters as Row[]);
      setCards(res.cards as Row[]);
    } catch {
      // keep current lists on transient failure
    }
  }, [employeeId]);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!employeeId) {
    return (
      <div className="space-y-2 rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
        <p>
          Offer, appointment and salary-annexure letters and the employee ID card are generated from the employee record, which is created when
          onboarding is completed. That is also when the Employee ID (ESP-E-XXXX) is issued.
        </p>
        <p>Signed copies prepared outside EOS can be uploaded now under <strong className="text-foreground">Employment Documents</strong>.</p>
      </div>
    );
  }

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground"><FileSignature className="h-4 w-4 text-primary" /> Employment Letters</p>
        {canManageLetters ? (
          <div className="flex flex-wrap items-end gap-2">
            <FormField label="Template" className="min-w-[260px] flex-1">
              <SelectNative value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                <option value="">Select a template…</option>
                {usable.map((t) => <option key={String(t.id)} value={String(t.id)}>{String(t.title)}</option>)}
              </SelectNative>
            </FormField>
            <Button
              type="button"
              size="sm"
              disabled={!templateId || busy}
              onClick={() => void run(() => callAction(generateHrLetterDraftAction({ employeeId, templateId })), "Letter draft generated. Issue it to produce the PDF.")}
            >
              Generate Draft
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">You do not have permission to generate HR letters.</p>
        )}
        {letters.length === 0 ? (
          <p className="text-xs text-muted-foreground">No letters generated yet.</p>
        ) : (
          <div className="divide-y divide-border rounded-lg border border-border">
            {letters.map((l) => (
              <div key={String(l.id)} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <div>
                  <p className="font-medium text-foreground">{String(l.title)}</p>
                  <p className="text-xs text-muted-foreground">{String(l.letter_number ?? "")} · {humanizeValue(String(l.status))} · {formatDate(String(l.created_at))}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {l.file_id ? (
                    <>
                      <Button type="button" size="sm" variant="outline" onClick={() => void openPrivateHrFile(String(l.file_id), true)}><Eye className="h-3.5 w-3.5" /> Preview PDF</Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => void openPrivateHrFile(String(l.file_id), false)}><Download className="h-3.5 w-3.5" /> Download</Button>
                    </>
                  ) : null}
                  {canManageLetters && (l.status === "draft" || l.status === "approved") ? (
                    <Button type="button" size="sm" disabled={busy} onClick={() => void run(() => callAction(transitionHrLetterAction(String(l.id), "issue")), "Letter issued and PDF stored in private R2.")}>
                      Generate PDF & Issue
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-3">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground"><IdCard className="h-4 w-4 text-primary" /> Employee ID Card {employeeCode ? <span className="font-mono text-xs text-muted-foreground">({employeeCode})</span> : null}</p>
        {canGenerateCard ? (
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() =>
              void run(
                () => callAction(generateIdCardAction({ employeeId, appOrigin: window.location.origin })),
                cards.length > 0 ? "ID card reissued." : "ID card generated and stored in private R2."
              )
            }
          >
            {cards.length > 0 ? <><RefreshCw className="h-4 w-4" /> Reissue ID Card</> : <><IdCard className="h-4 w-4" /> Generate ID Card</>}
          </Button>
        ) : null}
        {cards.length === 0 ? (
          <p className="text-xs text-muted-foreground">No ID card issued yet. The card uses the photograph, name, Employee ID, designation and department from the employee record.</p>
        ) : (
          <div className="divide-y divide-border rounded-lg border border-border">
            {cards.map((c) => (
              <div key={String(c.id)} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <p className="text-xs text-muted-foreground">
                  {String(c.card_number ?? "Card")} · {humanizeValue(String(c.status ?? ""))} · Issued {formatDate(String(c.issued_at ?? c.created_at))}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {c.pdf_file_id ? (
                    <>
                      <Button type="button" size="sm" variant="outline" onClick={() => void openPrivateHrFile(String(c.pdf_file_id), true)}><Eye className="h-3.5 w-3.5" /> Preview</Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => void openPrivateHrFile(String(c.pdf_file_id), false)}><Download className="h-3.5 w-3.5" /> Download</Button>
                    </>
                  ) : null}
                  {canGenerateCard && (c.status === "active" || c.status === "issued") ? (
                    <Button type="button" size="sm" variant="ghost" onClick={() => setRevokeCard(c)}><Ban className="h-3.5 w-3.5 text-[var(--danger)]" /> Revoke</Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <ReasonDialog
        open={Boolean(revokeCard)}
        title="Revoke ID card"
        description="The card stops verifying. The reason is recorded in the audit log."
        confirmLabel="Revoke Card"
        confirmVariant="danger"
        busy={busy}
        onClose={() => setRevokeCard(null)}
        onConfirm={async (reason) => {
          if (!revokeCard) return;
          await run(() => callAction(revokeIdCardAction(String(revokeCard.id), reason)), "ID card revoked.");
          setRevokeCard(null);
        }}
      />
    </div>
  );
}
