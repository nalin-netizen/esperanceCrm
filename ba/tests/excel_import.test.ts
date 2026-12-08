import { describe, expect, it } from "vitest";
import {
  parseSpreadsheetBuffer,
  validateAndPreviewActivityRows,
  validateAndPreviewLeadRows
} from "@ba/integrations";

describe("Excel/CSV Import Validation & Deduplication", () => {
  it("parses CSV lead sheet, normalizes phones/emails, flags duplicates and invalid rows", () => {
    const csvContent = [
      "Company,Contact,Phone,Email,Status",
      "Acme Corp,Riya Sen,9876543210,riya@acme.example,hot",
      "Acme Corp,Riya Sen,9876543210,riya@acme.example,hot",
      "Bad Row,,invalid-phone,bad-email,unknown"
    ].join("\n");

    const parsed = parseSpreadsheetBuffer(Buffer.from(csvContent, "utf-8"), "leads.csv");
    expect(parsed.rows).toHaveLength(3);

    const preview = validateAndPreviewLeadRows({
      rows: parsed.rows,
      columnMapping: {
        company_name: "Company",
        contact_name: "Contact",
        phone: "Phone",
        email: "Email",
        status: "Status"
      },
      existingFingerprints: new Set()
    });

    expect(preview.counts).toEqual({ total: 3, valid: 1, duplicate: 1, failed: 1 });
    expect(preview.previewRows[0]?.normalized?.normalizedPhone).toBe("+919876543210");
    expect(preview.previewRows[1]?.status).toBe("duplicate");
    expect(preview.previewRows[2]?.status).toBe("failed");
  });

  it("validates work activity rows and prevents duplicate imports from inflating statistics", () => {
    const rows = [
      {
        Ref: "ESP-L-000001",
        WorkAt: "2026-12-03T10:30:00Z",
        Type: "call",
        Outcome: "connected",
        Duration: "180",
        ExtId: "CALL-101"
      },
      {
        Ref: "ESP-L-000001",
        WorkAt: "2026-12-03T10:30:00Z",
        Type: "call",
        Outcome: "connected",
        Duration: "180",
        ExtId: "CALL-101"
      },
      {
        Ref: "UNKNOWN-LEAD",
        WorkAt: "2026-12-03T11:00:00Z",
        Type: "call",
        Outcome: "no_answer",
        Duration: "30",
        ExtId: "CALL-102"
      }
    ];

    const lookup = new Map<string, string>([["ESP-L-000001", "lead-uuid-1"]]);
    const preview = validateAndPreviewActivityRows({
      rows,
      columnMapping: {
        lead_reference: "Ref",
        work_at: "WorkAt",
        activity_type: "Type",
        outcome: "Outcome",
        duration_seconds: "Duration",
        external_activity_ref: "ExtId"
      },
      performerId: "sales-user-1",
      leadLookupByRef: lookup,
      existingFingerprints: new Set()
    });

    expect(preview.counts).toEqual({ total: 3, valid: 1, duplicate: 1, failed: 1 });
    expect(preview.previewRows[0]?.normalized?.resolvedLeadId).toBe("lead-uuid-1");
    expect(preview.previewRows[1]?.status).toBe("duplicate");
    expect(preview.previewRows[2]?.status).toBe("failed");
  });
});
