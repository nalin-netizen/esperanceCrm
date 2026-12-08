import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createLocalDevSupabaseShim,
  HRService,
  ImportService,
  KPIService,
  PickerService,
  UserService,
  type ActorContext
} from "@esperance/ba";
import { cachedRefValue, invalidateRefCache } from "@ba/utils";

const ADMIN: ActorContext = {
  userId: "22222222-2222-4222-8222-222222222201",
  email: "admin.dev@esperancetech.local",
  fullName: "Aarav Mehta",
  role: "admin",
  teamId: null,
  reportingManagerId: null,
  employmentStatus: "active",
  mustChangePassword: false
};

describe("consolidated KPI RPCs, paging, caching, and chunked imports", () => {
  it("computes consolidated sales work stats and HR dashboard summary cleanly", async () => {
    const db = createLocalDevSupabaseShim();
    const ctx = { actor: ADMIN, db };

    const [stats, hrSummary] = await Promise.all([
      KPIService.getSalesWorkStats(ctx),
      HRService.getDashboardSummary(ctx)
    ]);

    expect(stats.callsCompleted).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(stats.dealStages)).toBe(true);
    expect(hrSummary.totalEmployees).toBeGreaterThanOrEqual(7);
    expect(hrSummary.candidatesByStage).toHaveProperty("applied");
    expect(hrSummary.candidatesByStage).toHaveProperty("joined");
  });

  it("pages employees with search/role filters and supports lead search pickers", async () => {
    const db = createLocalDevSupabaseShim();
    const ctx = { actor: ADMIN, db };

    const page = await UserService.listEmployeesPage(ctx, { page: 1, pageSize: 3 });
    expect(page.items.length).toBeLessThanOrEqual(3);
    expect(page.total).toBeGreaterThanOrEqual(7);
    expect(page.totalPages).toBe(Math.ceil(page.total / 3));

    const searchPage = await UserService.listEmployeesPage(ctx, { search: "Aarav", page: 1, pageSize: 10 });
    expect(searchPage.items.some((e) => e.full_name.includes("Aarav"))).toBe(true);

    const leadOptions = await PickerService.search(ctx, "lead", "");
    expect(leadOptions.length).toBeGreaterThanOrEqual(1);
    expect(leadOptions[0]?.label).toContain("ESP-L-");
  });

  it("processes and commits 1,250-row spreadsheet import without 1,000-row truncation", async () => {
    const db = createLocalDevSupabaseShim();
    const ctx = { actor: ADMIN, db };
    const uniquePrefix = `BulkCorp-${Date.now()}`;
    const lines = ["company_name,contact_name,phone,email,lead_source,status"];
    for (let i = 0; i < 1250; i++) {
      const suffix = String(i).padStart(4, "0");
      lines.push(`${uniquePrefix} ${i},Buyer ${i},+919844${String(100000 + i).slice(0, 6)},buyer${suffix}_${Date.now()}@bulk.in,excel_import,cold`);
    }
    const buffer = Buffer.from(lines.join("\n"), "utf8");

    const preview = await ImportService.previewSpreadsheet(ctx, {
      mode: "lead_import",
      filename: "bulk_1250.csv",
      fileSizeBytes: buffer.length,
      mimeType: "text/csv",
      r2FileKey: "private/import/bulk_1250.csv",
      idempotencyKey: crypto.randomUUID(),
      buffer,
      columnMapping: {
        company_name: "company_name",
        contact_name: "contact_name",
        phone: "phone",
        email: "email",
        lead_source: "lead_source",
        status: "status"
      }
    });

    expect(preview.counts.total).toBe(1250);
    expect(preview.counts.valid).toBe(1250);

    const committed = await ImportService.commitBatch(ctx, "lead_import", String((preview.batch as { id: string }).id));
    expect(committed.added_rows).toBe(1250);
  });

  it("supports concurrent read bursts and explicit ref cache invalidation", async () => {
    const db = createLocalDevSupabaseShim();
    const ctx = { actor: ADMIN, db };
    invalidateRefCache("test:");
    const val = await cachedRefValue("test:k", 10_000, async () => 42);
    expect(val).toBe(42);

    const results = await Promise.all(
      Array.from({ length: 10 }, () => KPIService.getSalesWorkStats(ctx))
    );
    expect(results).toHaveLength(10);
    for (const r of results) {
      expect(r.newLeadsCreated).toBe(results[0]?.newLeadsCreated);
    }
  });
});
