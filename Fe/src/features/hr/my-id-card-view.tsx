"use client";

import * as React from "react";
import { Download, ExternalLink, Printer, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, StatusBadge } from "@/components/shared/kpi-card";
import { Button, Card, CardContent, CardHeader, CardTitle, Drawer, FormField, Textarea } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { EmployeePhotoUploader } from "./employee-photo-uploader";
import { openPrivateHrFile } from "./hr-file-helpers";
import { openPrintableIdCardWindow } from "./hr-id-cards-view";
import { requestIdCardReplacementAction } from "./hrms-actions";

type Row = Record<string, unknown>;

export function MyIdCardView({
  profile,
  cards
}: {
  profile: Row;
  cards: Row[];
}) {
  const [reqDrawer, setReqDrawer] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const activeCard =
    cards.find((c) => ["active", "issued", "replacement_requested"].includes(String(c.status))) ?? cards[0] ?? null;

  const tpl = ((activeCard?.template ?? {}) as Record<string, unknown>);
  const isLandscape = tpl.orientation === "landscape";

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Official Digital ID Card"
        description={`${String(profile.full_name)} · ${String(profile.employee_code)} · Verified CR80 Esperance Identity`}
        actions={
          activeCard ? (
            <div className="flex flex-wrap gap-2">
              {activeCard.pdf_file_id ? (
                <Button size="sm" variant="outline" onClick={() => openPrivateHrFile(String(activeCard.pdf_file_id))}>
                  <Download className="h-4 w-4 mr-1" /> Download CR80 PDF
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  openPrintableIdCardWindow(
                    String(activeCard.frontSvg ?? ""),
                    String(activeCard.backSvg ?? ""),
                    `${String(profile.employee_code)}-ID-Card`,
                    isLandscape
                  )
                }
              >
                <Printer className="h-4 w-4 mr-1" /> Print CR80 Card
              </Button>
              {["active", "issued", "expired"].includes(String(activeCard.status)) ? (
                <Button size="sm" onClick={() => setReqDrawer(true)}>
                  <RefreshCw className="h-4 w-4 mr-1" /> Request Replacement
                </Button>
              ) : null}
            </div>
          ) : null
        }
      />

      {activeCard ? (
        <div className="grid gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-8">
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-base">Front & Back View (CR80 53.98 × 85.60 mm)</CardTitle>
              <div className="flex items-center gap-2">
                <StatusBadge value={String(activeCard.status)} />
                {activeCard.qr_verification_token ? (
                  <a
                    href={`/verify/card/${String(activeCard.qr_verification_token)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-xs hover:bg-muted"
                  >
                    <ExternalLink className="h-3 w-3" /> QR Verify
                  </a>
                ) : null}
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid gap-6 sm:grid-cols-2 items-start justify-items-center rounded-xl bg-muted/40 p-6 border border-border">
                <div
                  className={isLandscape ? "w-full max-w-[340px]" : "w-full max-w-[245px]"}
                  dangerouslySetInnerHTML={{ __html: String(activeCard.frontSvg ?? "") }}
                />
                <div
                  className={isLandscape ? "w-full max-w-[340px]" : "w-full max-w-[245px]"}
                  dangerouslySetInnerHTML={{ __html: String(activeCard.backSvg ?? "") }}
                />
              </div>
            </CardContent>
          </Card>

          <div className="lg:col-span-4 space-y-4">
            <Card>
              <CardHeader><CardTitle className="text-base">Credential Details</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-xs">
                <div className="flex justify-between"><span className="text-muted-foreground">Card Version</span><span className="font-mono font-semibold">v{String(activeCard.version_number)} (N° {String(activeCard.card_number)})</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Issued Month</span><span className="font-mono">{String(activeCard.issued_month_label)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Valid Thru</span><span className="font-mono">{String(activeCard.valid_thru_label)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Base Location</span><span>{String(activeCard.base_location)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Blood Group</span><span className="font-mono">{String(activeCard.blood_group ?? "Not set")}</span></div>
              </CardContent>
            </Card>

            <EmployeePhotoUploader
              employeeId={String(profile.id)}
              currentAvatarFileId={profile.avatar_file_id ? String(profile.avatar_file_id) : null}
              currentBloodGroup={activeCard.blood_group ? String(activeCard.blood_group) : null}
            />
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <Card>
            <CardContent className="p-6 text-sm text-muted-foreground">
              Your digital ID card has not been issued yet by HR. Upload your photograph and blood group below so HR can issue your CR80 card immediately.
            </CardContent>
          </Card>
          <EmployeePhotoUploader
            employeeId={String(profile.id)}
            currentAvatarFileId={profile.avatar_file_id ? String(profile.avatar_file_id) : null}
          />
        </div>
      )}

      <Drawer open={reqDrawer} onClose={() => setReqDrawer(false)} title="Request ID Card Replacement">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!activeCard) return;
            const res = await callAction(requestIdCardReplacementAction(String(activeCard.id), reason));
            if (res) {
              toast.success("Replacement request sent to HR.");
              setReqDrawer(false);
            }
          }}
          className="space-y-4"
        >
          <FormField label="Reason for Replacement" required>
            <Textarea required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Updated photograph, lost physical badge, designation change..." />
          </FormField>
          <Button type="submit">Submit Replacement Request</Button>
        </form>
      </Drawer>
    </div>
  );
}
